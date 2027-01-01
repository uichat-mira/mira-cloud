#!/usr/bin/env bash
# Explicit prod-only manual deployment, built on the pinned Tencent VPS.
# This intentionally transfers no Docker image archive over SCP.
set -Eeuo pipefail
umask 077
mode="${OMM_RELEASE_MODE:-public}"
case "$mode" in public|rehearse|private) ;; *) exit 2 ;; esac

sha="${GITHUB_SHA:?}"
[[ "$GITHUB_REF" = refs/heads/prod && "$sha" =~ ^[a-f0-9]{40}$ ]] || exit 2
test -n "${TX_DEPLOY_HOST:-}" && test -n "${SSHPASS:-}" || {
  echo 'Tencent Organization SSH secrets unavailable' >&2
  exit 1
}
test "$TX_DEPLOY_USER" = root || {
  echo 'Tencent deploy principal must be explicitly authorized root' >&2
  exit 1
}

sudo apt-get update -qq >/dev/null
sudo apt-get install -y -qq sshpass >/dev/null
known="$RUNNER_TEMP/mira-cloud-tx-known"
bash scripts/mira-cloud-pin-tencent.sh "$known"
echo 'TX_DEPLOY_HOST_KEY_PIN=VERIFIED'

ssh_args=(-o StrictHostKeyChecking=yes
  -o "UserKnownHostsFile=$known"
  -o GlobalKnownHostsFile=/dev/null
  -o HostKeyAlgorithms=ssh-ed25519
  -o PubkeyAuthentication=no
  -o PreferredAuthentications=password
  -o NumberOfPasswordPrompts=1
  -o ConnectTimeout=15
  -o ServerAliveInterval=15
  -o ServerAliveCountMax=3)
remote="$TX_DEPLOY_USER@$TX_DEPLOY_HOST"

# GitHub.com TLS from Tencent is intermittent; ship only the verified Git tree,
# never an assembled container image or untracked checkout files.
archive="$RUNNER_TEMP/mira-cloud-source-$sha.tar.gz"
git archive --format=tar "$sha" | gzip -1 > "$archive"
test -s "$archive"
archive_digest="$(sha256sum "$archive" | awk '{print $1}')"
[[ "$archive_digest" =~ ^[a-f0-9]{64}$ ]] || exit 2
sshpass -e ssh -p 22 "${ssh_args[@]}" "$remote" \
  "install -d -m 0700 /opt/mira-cloud/staging/$sha"
sshpass -e scp -P 22 "${ssh_args[@]}" "$archive" \
  "$remote:/opt/mira-cloud/staging/$sha/source.tar.gz"
echo 'TX_SMALL_SOURCE_ARCHIVE_TRANSFER=PASS'

# Pull pinned Docker Official Images from ECR Public: Docker Hub times out on this VPS.
# Only runtime base images and npm dependencies are downloaded; VPS caches them.
# The protected runner forwards setup values over the pinned channel only.
# Never interpolate credentials in the remote command, environment or archive.
if [[ "$mode" != public ]]; then
  [[ "$OMM_CLOUD_KEY" =~ ^[a-zA-Z0-9_-]{43}$ ]]
  for value in "$OMM_BACKUP_KEY_HEX" "$OMM_DRILL_KEY_HEX" "$OMM_PULL_SHA256"; do
    [[ "$value" =~ ^[a-f0-9]{64}$ ]]
  done
  [[ "$OMM_BACKUP_KEY_HEX" != "$OMM_DRILL_KEY_HEX" ]]
  if [[ "$mode" == private ]]; then
    [[ "$OMM_OWNER_SHA256" =~ ^[a-f0-9]{64}$ ]]
    [[ -z "$OMM_RESTORED_ARCHIVE" || "$OMM_RESTORED_ARCHIVE" =~ ^[a-f0-9]{64}$ ]]
  else
    OMM_OWNER_SHA256=
    OMM_RESTORED_ARCHIVE=
  fi
  printf '%s\n' "$OMM_CLOUD_KEY" "$OMM_BACKUP_KEY_HEX" "$OMM_DRILL_KEY_HEX" \
    "$OMM_PULL_SHA256" "$OMM_OWNER_SHA256" "$OMM_RESTORED_ARCHIVE" |
    sshpass -e ssh -p 22 "${ssh_args[@]}" "$remote" \
      "umask 077; cat > /opt/mira-cloud/staging/$sha/.private-input"
fi
sshpass -e ssh -p 22 "${ssh_args[@]}" "$remote" "bash -se -- '$sha' '$archive_digest' '$mode'" <<'REMOTE'
set -Eeuo pipefail
umask 077
sha="$1"
expected_source_digest="$2"
mode="$3"
trap 'rm -f "/opt/mira-cloud/staging/$sha/.private-input"' EXIT
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$expected_source_digest" =~ ^[a-f0-9]{64}$ ]] || exit 2
test "$(id -u)" -eq 0
test "$(hostname)" = VM-0-17-ubuntu
test "$(uname -m)" = x86_64
test "$(systemctl is-active caddy)" = active
command -v git >/dev/null
command -v docker >/dev/null
docker compose version >/dev/null
test "$(df -Pm / | awk 'NR==2 {print $4}')" -ge 5000
test "$(free -m | awk '/^Mem:/ {print $2}')" -ge 3000
echo 'TX_ROOT_GIT_BUILD_PREFLIGHT=PASS'

bundle="/opt/mira-cloud/staging/$sha"
repo="$bundle/source"
archive="$bundle/source.tar.gz"
install -d -m 0700 "$bundle"
test -s "$archive"
printf '%s  %s\n' "$expected_source_digest" "$archive" | sha256sum -c - >/dev/null
echo 'TX_SOURCE_ARCHIVE_SHA256=PASS'
# Source is a git archive of the exact protected prod commit verified on Actions.
# Do not reuse incomplete / stale clones left by earlier failed GitHub TLS requests.
if test -d "$repo"; then
  test "$(cat "$bundle/source-verified.sha" 2>/dev/null || true)" = "$sha" || {
    rm -rf -- "$repo"
  }
fi
if test ! -d "$repo"; then
  install -d -m 0700 "$repo"
  tar -xzf "$archive" --no-same-owner --no-same-permissions -C "$repo"
  test -f "$repo/apps/api/Dockerfile"
  test -f "$repo/pnpm-lock.yaml"
  printf '%s\n' "$sha" > "$bundle/source-verified.sha"
fi
echo "TX_EXACT_PROD_ARCHIVE_SHA=$sha"

# Prefer cached layers. Sequential builds avoid memory contention on 2c/4GiB.
docker build --platform linux/amd64 -f "$repo/apps/api/Dockerfile" \
  -t "mira-cloud-api:$sha" "$repo"
echo 'TX_ON_HOST_API_DOCKER_BUILD=PASS'

docker run --rm --memory=2300m --cpus=1.5 \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e NODE_OPTIONS=--max-old-space-size=1400 \
  -v "$repo:/workspace" -w /workspace \
  public.ecr.aws/docker/library/node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df sh -c \
    'corepack enable && pnpm install --frozen-lockfile --filter @mira-cloud/web... && pnpm --filter @mira-cloud/web build'
test -f "$repo/apps/web/dist/index.html"
echo 'TX_ON_HOST_WEB_BUILD=PASS'

# Build small activation bundle on-host, with no docker-save/SCP.
web="$repo/apps/web/dist"
if [[ "$mode" != public ]]; then
  docker build --build-arg API_IMAGE="mira-cloud-api:$sha" -f "$repo/scripts/omm-recovery/Dockerfile" \
    -t "mira-cloud-recovery:$sha" "$repo"
fi
if [[ "$mode" == private ]]; then
  web=$(mktemp -d "$bundle/private-web.XXXXXX")
  docker run --rm --network none --user 0:0 --entrypoint node -v "$repo:/workspace:ro" \
    -v "$web:/output" -w /workspace "mira-cloud-api:$sha" \
    scripts/omm-web-entry.mjs apps/web/dist/index.html /output/index.html
fi
cp "$web/index.html" "$bundle/expected.html"
tar -czf "$bundle/web.tar.gz" -C "$web" .
cp "$repo/deploy/mira-cloud/compose.yaml" "$bundle/compose.yaml"
cp "$repo/deploy/mira-cloud/cloud.tomzlab.cn.caddy" "$bundle/cloud.tomzlab.cn.caddy"
cp "$repo/scripts/mira-cloud-activate-on-host.sh" "$bundle/activate.sh"
(cd "$bundle" && sha256sum web.tar.gz compose.yaml cloud.tomzlab.cn.caddy \
  activate.sh > checksums.sha256 && sha256sum -c checksums.sha256 >/dev/null)
echo 'TX_ON_HOST_RELEASE_BUNDLE_READY=PASS'
bash "$bundle/activate.sh" "$sha" "$mode"
REMOTE
echo 'TX_PRODUCTION_ACTIVATION_EXIT=0'

# Keep the exact on-host build as the reference, independent of the public route.
sshpass -e scp -P 22 "${ssh_args[@]}" \
  "$remote:/opt/mira-cloud/staging/$sha/expected.html" \
  "$RUNNER_TEMP/mira-cloud-$sha.html"
test -s "$RUNNER_TEMP/mira-cloud-$sha.html"
