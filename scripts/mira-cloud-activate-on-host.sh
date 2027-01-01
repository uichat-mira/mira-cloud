#!/usr/bin/env bash
# Production-only fixed release activation. Executed by verified Tencent root SSH.
set -Eeuo pipefail
umask 077

sha="${1:?40-char release SHA required}"
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || exit 2
[[ "$(id -u)" -eq 0 && "$(hostname)" = "VM-0-17-ubuntu" ]] || exit 3
root=/opt/mira-cloud
mode=${2:-public}
case "$mode" in public|rehearse|private) ;; *) exit 2 ;; esac
exec 9>"$root/private.lock"
flock -n 9
bundle="$root/staging/$sha"
release="$sha"
old_mode=public
if [[ -e "$root/private" ]]; then
  [[ "$mode" != public ]] || { echo "Private installation requires an explicit private release" >&2; exit 1; }
  if [[ -f "$root/private/state" ]]; then
    old_mode=$(cat "$root/private/state")
    [[ "$old_mode" == private || "$old_mode" == rehearse ]]
  fi
fi
if [[ "$mode" != public ]]; then release="$sha-$mode"; fi
www=/srv/www/cloud.tomzlab.cn
caddy_file=/etc/caddy/Caddyfile
site_file=/etc/caddy/sites/mira-cloud.caddy
marker='# Managed Mira Cloud import (cloud.tomzlab.cn)'
backup="$root/backups/$(date -u +%Y%m%dT%H%M%SZ)-$sha"
compose="$bundle/compose.yaml"
test -d "$bundle" && test -f "$compose"
cd "$bundle"
sha256sum -c checksums.sha256 >/dev/null
echo 'TX_RELEASE_ARTIFACT_CHECKSUMS=PASS'
install -d -m 0700 "$root/secrets" "$root/backups" "$root/staging"
install -d -m 0755 "$www" "$www/releases" /etc/caddy/sites
# Caddy runs unprivileged and must traverse the root-owned /srv/www parent.
# 0711 permits traversal by known path without exposing directory listings.
chmod 0711 /srv/www
test "$(stat -c '%a' "$root/secrets")" = 700
if getent group 45045 >/dev/null; then
  echo 'Host group 45045 unexpectedly exists; refusing shared-secret access' >&2
  exit 1
fi
if test ! -s "$root/secrets/db_password"; then
  openssl rand -hex 24 > "$root/secrets/db_password"
fi
chown 0:45045 "$root/secrets/db_password"
chmod 0640 "$root/secrets/db_password"
test "$(stat -c '%a' "$root/secrets/db_password")" = 640
export MIRA_CLOUD_SHA="$sha"
if [[ "$mode" != public ]]; then
  bash "$bundle/source/scripts/omm-host/prepare.sh" "$sha" "$mode"
  compose="$bundle/$mode.json"
fi
docker compose -p mira-cloud -f "$compose" config --quiet

test -f "$caddy_file"
test "$(systemctl is-active caddy)" = active
caddy validate --config "$caddy_file" --adapter caddyfile >/dev/null
test ! -e "$www/releases/$release" || test -f "$www/releases/$release/index.html"
if test ! -f "$www/releases/$release/index.html"; then
  mkdir -p "$www/releases/$release"
  tar -xzf web.tar.gz -C "$www/releases/$release"
fi
test -f "$www/releases/$release/index.html"
chmod -R a+rX "$www/releases/$release"
# Image is built from the exact pinned prod commit on this host.
docker image inspect "mira-cloud-api:$sha" >/dev/null

install -d -m 0700 "$backup"
cp -a "$caddy_file" "$backup/Caddyfile.before"
old_site=absent
if test -e "$site_file"; then
  grep -Fq '# Managed only by the Mira Cloud production deployment workflow.' "$site_file" || {
    echo 'Existing unmanaged Caddy site collision' >&2
    exit 1
  }
  cp -a "$site_file" "$backup/site.before"
  old_site=present
fi
old_web="$(readlink -f "$www/current" 2>/dev/null || true)"
old_release="$(cat "$root/current-release" 2>/dev/null || true)"
if test -n "$old_release"; then
  [[ "$old_release" =~ ^[a-f0-9]{40}$ ]] || exit 1
  old_compose="$root/staging/$old_release/compose.yaml"
  if [[ "$old_mode" != public ]]; then
    old_compose="$root/staging/$old_release/$old_mode.json"
    test -s "$old_compose"
    if [[ "$old_mode" == private ]]; then
      bash "$root/staging/$old_release/source/scripts/omm-recovery/host-backup.sh" "$old_release"
    fi
  else
    test -f "$old_compose"
    MIRA_CLOUD_SHA="$old_release" docker compose -p mira-cloud \
      -f "$old_compose" exec -T postgres \
      pg_dump -U mira_cloud -d mira_cloud --exclude-table-data=public.omm_browsers \
        --exclude-table-data=public.omm_terminals --exclude-table-data=public.omm_model_settings | gzip -1 > "$backup/db-before.sql.gz"
    test -s "$backup/db-before.sql.gz"
    gzip -t "$backup/db-before.sql.gz"
    echo 'TX_PREUPGRADE_LOGICAL_DB_BACKUP=PASS'
  fi
fi

apply_caddy_config() {
  caddy validate --config "$caddy_file" --adapter caddyfile >/dev/null
  if caddy reload --config "$caddy_file" --adapter caddyfile >/dev/null 2>&1; then
    echo 'TX_CADDY_APPLY_MODE=admin-reload'
    return 0
  fi
  echo 'TX_CADDY_ADMIN_RELOAD_UNAVAILABLE; using validated systemd restart'
  systemctl restart caddy
  test "$(systemctl is-active caddy)" = active
  echo 'TX_CADDY_APPLY_MODE=systemd-restart'
}

rollback() {
  rc=$?
  trap - ERR
  echo 'TX_DEPLOY_ACTIVATION_FAILED; attempting non-destructive Caddy/Web/API rollback' >&2
  cp -a "$backup/Caddyfile.before" "$caddy_file"
  if test "$old_site" = present; then
    cp -a "$backup/site.before" "$site_file"
  else
    rm -f "$site_file"
  fi
  if test -n "$old_web" && test -d "$old_web"; then
    ln -sfn "$old_web" "$www/current.restore"
    mv -Tf "$www/current.restore" "$www/current"
  else
    rm -f "$www/current"
  fi
  if [[ -e "$backup/admission.before" ]]; then
    cp -a "$backup/admission.before" "$root/secrets/omm_admission"
  fi
  if test -n "$old_release"; then
    MIRA_CLOUD_SHA="$old_release" docker compose -p mira-cloud \
      -f "$old_compose" up -d --force-recreate --no-deps api || echo TX_API_ROLLBACK_FAILED >&2
  else
    docker compose -p mira-cloud -f "$compose" stop api >/dev/null 2>&1 || true
  fi
  if caddy validate --config "$caddy_file" --adapter caddyfile >/dev/null 2>&1; then
    if ! caddy reload --config "$caddy_file" --adapter caddyfile >/dev/null 2>&1; then
      systemctl restart caddy >/dev/null 2>&1 || true
    fi
  fi
  echo 'TX_DEPLOY_FAILED_ROLLBACK_ATTEMPTED; database migration is never automatically reversed' >&2
  exit "$rc"
}
trap rollback ERR

docker compose -p mira-cloud -f "$compose" up -d postgres
docker compose -p mira-cloud -f "$compose" --profile migration run --rm migrate
if [[ "$mode" != public ]]; then
  role="$bundle/source/scripts/omm-host/role.sh"
  if [[ "$old_mode" == public ]]; then
    # Initial conversion of a public demo instance, never an existing tenant.
    count=$(docker compose -p mira-cloud -f "$compose" exec -T postgres \
      psql -XAtq -v ON_ERROR_STOP=1 -U mira_cloud -d mira_cloud -c 'SELECT count(*) FROM omm_spaces')
    [[ "$count" == 0 ]]
    bash "$role" provision "$compose" < "$root/secrets/omm_db_password"
  fi
  bash "$role" verify "$compose"
  if [[ "$mode" == private && "$old_mode" == rehearse ]]; then
    bash "$bundle/source/scripts/omm-host/timer.sh" "$sha"
    touch "$root/private/admitted"
    cp -a "$root/secrets/omm_admission" "$backup/admission.before"
    mv "$root/secrets/.next-admission" "$root/secrets/omm_admission"
  fi
fi
docker compose -p mira-cloud -f "$compose" up -d --force-recreate --no-deps api
for _ in $(seq 1 40); do
  if curl --noproxy '*' --fail --silent --show-error --max-time 3 \
      http://127.0.0.1:34170/api/v1/ready >/dev/null 2>&1; then break; fi
  sleep 2
done
curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:34170/api/v1/health |
  grep -Fq '"status":"alive"'
curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:34170/api/v1/ready |
  grep -Fq '"status":"ready"'
if [[ "$mode" != public ]]; then
  [[ "$(curl --noproxy '*' -sS --max-time 5 -o /dev/null -w '%{http_code}' -H 'x-omm-request: 1' \
    http://127.0.0.1:34170/api/v1/session)" == 401 ]]
  echo TX_PRIVATE_API_SESSION_GUARD=PASS
fi
if [[ "$mode" == private ]]; then
  [[ "$(curl --noproxy '*' -sS --max-time 5 -o /dev/null -w '%{http_code}' -H 'x-omm-request: 1' \
    http://127.0.0.1:34170/api/v1/models)" == 401 ]]
  echo TX_PRIVATE_MODEL_GUARD=PASS
fi
echo 'TX_DOCKER_API_AND_POSTGRESQL_READY=PASS'

cp -a cloud.tomzlab.cn.caddy "$site_file"
chmod 0644 "$site_file"
if ! grep -Fq "$marker" "$caddy_file"; then
  if grep -Fq 'cloud.tomzlab.cn' "$caddy_file"; then
    echo 'Cloud domain already exists outside managed import; refusing duplicate' >&2
    exit 1
  fi
  printf '\n%s\nimport %s\n' "$marker" "$site_file" >> "$caddy_file"
fi
caddy validate --config "$caddy_file" --adapter caddyfile >/dev/null
ln -sfn "$www/releases/$release" "$www/current.next"
mv -Tf "$www/current.next" "$www/current"
apply_caddy_config

if [[ "$old_mode" == private ]]; then
  bash "$bundle/source/scripts/omm-host/timer.sh" "$sha"
fi
if [[ "$mode" != public ]]; then
  printf '%s\n' "$mode" > "$root/private/next"
  mv "$root/private/next" "$root/private/state"
fi
printf '%s\n' "$sha" > "$root/current-release"
chmod 0600 "$root/current-release"
echo "TX_DEPLOYED_SOURCE_SHA=$sha"
echo 'TX_CADDY_CONFIG_VALID_AND_RELOADED=PASS'
echo 'TX_LOCAL_WEB_API_DB_DEPLOYMENT=PASS'
