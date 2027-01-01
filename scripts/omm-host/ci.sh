#!/usr/bin/env bash
# Run only after the public Compose smoke on a disposable GitHub Actions runner.
set +x
set -Eeuo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true && "${MIRA_CLOUD_SHA:-}" == ci-smoke ]] || exit 2
cd "$(dirname "$0")/../.."
private=/opt/mira-cloud/private
secrets=/opt/mira-cloud/secrets
files=(omm_db_password omm_admission mira_cloud_key omm_seal_key)
sudo test ! -e "$private" && sudo test ! -L "$private" || exit 2
for name in "${files[@]}"; do
  sudo test ! -e "$secrets/$name" && sudo test ! -L "$secrets/$name" || exit 2
done

base=deploy/mira-cloud/compose.yaml
public=(docker compose -p mira-cloud -f "$base")
api=(curl -q --noproxy '*' -sS --max-time 5)
url=http://127.0.0.1:34170/api/v1
[[ "$(docker inspect -f '{{.Config.Image}}' "$("${public[@]}" ps -q api)")" == mira-cloud-api:ci-smoke ]]
"${api[@]}" -f "$url/session" | jq -e '.enabled == false' >/dev/null
db=("${public[@]}" exec -T postgres psql -X -Atq -v ON_ERROR_STOP=1 -U mira_cloud -d mira_cloud)
[[ "$("${db[@]}" -c 'SELECT count(*) FROM omm_browsers')" == 0 ]]

export OMM_ORIGIN=https://desk.invalid MIRA_AUTH_ORIGIN=https://issuer.invalid
export MIRA_CLOUD_CLIENT=mira-cloud:ci MIRA_CLOUD_DEPLOYMENT=ci OMM_NODE=ci-node
OMM_VOLUME=$(node -p 'require("node:crypto").randomUUID()')
export OMM_VOLUME
compose=("${public[@]}" -f deploy/mira-cloud/compose.private.yaml -f deploy/mira-cloud/compose.mira-ai.yaml)
cleanup() {
  # The workflow owns the database, container diagnostics and final Compose down.
  "${public[@]}" stop api >/dev/null
  for name in "${files[@]}"; do sudo rm -f "$secrets/$name"; done
  sudo rm -f "$private/spaces/.omm-volume"
  sudo rmdir "$private/spaces" "$private"
}
sudo mkdir -m 0700 "$private"
sudo install -d -o 1000 -g 1000 -m 0700 "$private/spaces"
trap cleanup EXIT
printf '%s\n' "$OMM_VOLUME" | sudo tee "$private/spaces/.omm-volume" >/dev/null
sudo chown 1000:1000 "$private/spaces/.omm-volume"
sudo chmod 0600 "$private/spaces/.omm-volume"
for name in "${files[@]}"; do
  case "$name" in
    omm_db_password|omm_admission) encoding=hex ;;
    *) encoding=base64url ;;
  esac
  node -p 'require("node:crypto").randomBytes(32).toString(process.argv[1])' "$encoding" |
    sudo tee "$secrets/$name" >/dev/null
  sudo chown 0:45046 "$secrets/$name"
  sudo chmod 0440 "$secrets/$name"
done

"${compose[@]}" --profile migration config --format json |
  sudo "$(command -v node)" scripts/omm-host/check.mjs
"${public[@]}" stop api
sudo cat "$secrets/omm_db_password" | bash scripts/omm-host/role.sh provision "$base"
bash scripts/omm-host/role.sh verify "$base"
"${compose[@]}" up -d --no-deps --force-recreate api
for _ in {1..25}; do
  if "${api[@]}" -f "$url/ready" 2>/dev/null | jq -e '.status == "ready"' >/dev/null; then break; fi
  sleep 2
done
"${api[@]}" -f "$url/ready" | jq -e '.status == "ready"' >/dev/null
"${compose[@]}" exec -T api sh -e <<'CHECK'
  test ! -e /run/secrets/db_password
  test -r /run/secrets/omm_db_password
  test -w /var/lib/omm/spaces
  test -z "${DATABASE_URL+x}"
CHECK
[[ "$("${api[@]}" -o /dev/null -w '%{http_code}' -H 'x-omm-request: 1' "$url/session")" == 401 ]]

# No provider credential or external model call is needed to prove the route is guarded.
[[ "$("${api[@]}" -o /dev/null -w '%{http_code}' -H 'x-omm-request: 1' "$url/models")" == 401 ]]
[[ "$("${db[@]}" -c 'SELECT count(*) FROM omm_model_settings')" == 0 ]]
# Do not follow an authorization URL. Only the local start and encrypted slot are tested.
"${api[@]}" -f -X POST -H 'Content-Length: 0' -H 'x-omm-request: 1' -H "Origin: $OMM_ORIGIN" "$url/auth/login" |
  jq -e --arg issuer "$MIRA_AUTH_ORIGIN" '.url | startswith($issuer + "/v1/oauth/authorize?")' >/dev/null
[[ "$("${db[@]}" -c 'SELECT count(*) FROM omm_browsers WHERE flow IS NOT NULL AND binding IS NULL')" == 1 ]]
[[ "$("${db[@]}" -c "SELECT DISTINCT usename FROM pg_stat_activity WHERE application_name = 'mira-cloud-core'")" == omm_api ]]
echo 'PRIVATE_DOCKER_COMPOSE_LOGIN_START_T3=PASS'
