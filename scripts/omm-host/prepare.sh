#!/usr/bin/env bash
# Run on the pinned host, under the release lock. No credential in argv.
set +x
set -Eeuo pipefail
umask 077
sha=$1
mode=$2
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$mode" =~ ^(rehearse|private)$ && "$(id -u)" == 0 ]]
root=/opt/mira-cloud
bundle="$root/staging/$sha"
secrets="$root/secrets"
private="$root/private"
source_dir="$bundle/source"
input="$bundle/.private-input"
test -f "$input" && test ! -L "$input" && test "$(stat -c '%u:%a' "$input")" = 0:600
mapfile -t rows < "$input"
rm -f "$input"
test "${#rows[@]}" = 6
[[ "${rows[0]}" =~ ^[A-Za-z0-9_-]{43}$ ]]
for i in 1 2 3; do [[ "${rows[$i]}" =~ ^[0-9a-f]{64}$ ]]; done
[[ "${rows[1]}" != "${rows[2]}" ]]
if getent group 45046 >/dev/null; then echo 'Reserved private group already in use' >&2; exit 1; fi
previous=$(cat "$private/state" 2>/dev/null || true)
if [[ "$mode" == rehearse ]]; then
  [[ -z "$previous" || "$previous" == rehearse ]]
  [[ ! -e "$private/admitted" ]]
else
  [[ "${rows[4]}" =~ ^[0-9a-f]{64}$ ]]
  if [[ "$previous" == rehearse ]]; then
    [[ "${rows[5]}" =~ ^[0-9a-f]{64}$ ]]
    test "$(sha256sum "$private/outgoing/latest.tar" | cut -d' ' -f1)" = "${rows[5]}"
    test "$(cat "$private/drill.sha256")" = "${rows[5]}"
  else
    [[ "$previous" == private ]]
    cmp -s "$secrets/omm_admission" <(printf '%s' "${rows[4]}")
  fi
fi
if [[ ! -e "$private" ]]; then
  test "$mode" = rehearse
  install -d -m 0700 "$private"
  install -d -m 0700 -o 1000 -g 1000 "$private/spaces"
  install -d -m 0750 -o 0 -g 1000 "$private/outgoing"
  cat /proc/sys/kernel/random/uuid > "$private/spaces/.omm-volume"
  chown 1000:1000 "$private/spaces/.omm-volume"
  openssl rand -hex 32 > "$secrets/omm_db_password"
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > "$secrets/omm_seal_key"
  printf '%s' "${rows[0]}" > "$secrets/mira_cloud_key"
  # Unattainable owner until a cross-host recovery is acknowledged.
  openssl rand -hex 32 > "$secrets/omm_admission"
  for name in omm_db_password omm_seal_key mira_cloud_key omm_admission; do
    chown 0:45046 "$secrets/$name"
    chmod 0440 "$secrets/$name"
  done
  python3 -c 'import sys;sys.stdout.buffer.write(bytes.fromhex(sys.stdin.read()))' <<< "${rows[1]}" > "$secrets/omm_backup_key"
  python3 -c 'import sys;sys.stdout.buffer.write(bytes.fromhex(sys.stdin.read()))' <<< "${rows[2]}" > "$secrets/omm_drill_key"
fi
cmp -s "$secrets/mira_cloud_key" <(printf '%s' "${rows[0]}")
for name in omm_backup_key omm_drill_key; do
  test "$(stat -c '%u:%a:%s' "$secrets/$name")" = "0:600:32"
done
test "$(od -An -v -tx1 "$secrets/omm_backup_key" | tr -d ' \n')" = "${rows[1]}"
test "$(od -An -v -tx1 "$secrets/omm_drill_key" | tr -d ' \n')" = "${rows[2]}"
if [[ "$mode" == rehearse && ! -f "$private/drill.sha256" ]]; then
  bash "$source_dir/scripts/omm-recovery/host-backup.sh" "$sha" drill
  sha256sum "$private/outgoing/latest.tar" | cut -d' ' -f1 > "$private/drill.sha256"
fi
export OMM_ORIGIN=https://cloud.tomzlab.cn MIRA_AUTH_ORIGIN=https://cloud-auth.tomzlab.cn
export MIRA_CLOUD_CLIENT=mira-cloud:omm MIRA_CLOUD_DEPLOYMENT=omm-tencent OMM_NODE=tx-one
OMM_VOLUME=$(cat "$private/spaces/.omm-volume")
export OMM_VOLUME OMM_PULL_SHA256="${rows[3]}"
[[ "$OMM_VOLUME" =~ ^[a-f0-9-]{36}$ ]]
cd "$source_dir"
export OMM_REHEARSAL=off
if [[ "$mode" == rehearse ]]; then export OMM_REHEARSAL=on; fi
layers=(-f deploy/mira-cloud/compose.yaml -f deploy/mira-cloud/compose.private.yaml
        -f deploy/mira-cloud/compose.offsite.yaml)
if [[ "$mode" == private ]]; then
  layers+=(-f deploy/mira-cloud/compose.mira-ai.yaml)
fi
docker compose -p mira-cloud --profile migration "${layers[@]}" config --format json > "$bundle/next.json"
docker run --rm -i --network none --read-only --user 0:0 --entrypoint node \
  -v "$source_dir/scripts/omm-host:/check:ro" \
  -v "$private:$private:ro" -v "$secrets:$secrets:ro" \
  "mira-cloud-api:$sha" /check/check.mjs < "$bundle/next.json"
if [[ "$mode" == private && "$previous" == rehearse ]]; then
  printf '%s' "${rows[4]}" > "$secrets/.next-admission"
  chown 0:45046 "$secrets/.next-admission"
  chmod 0440 "$secrets/.next-admission"
fi
mv "$bundle/next.json" "$bundle/$mode.json"
