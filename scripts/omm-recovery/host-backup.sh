#!/usr/bin/env bash
# Production host only. The release workflow already holds this lock on fd 9.
set +x
set -Eeuo pipefail
umask 077
sha=${1:-}
mode=${2:-backup}
[[ $# -le 2 && "$sha" =~ ^[0-9a-f]{40}$ && "$mode" =~ ^(backup|drill)$ ]] || exit 2
[[ "$(id -u)" == 0 && "$(hostname)" == VM-0-17-ubuntu ]] || exit 3
root=/opt/mira-cloud
bundle="$root/staging/$sha"
private="$root/private"
out="$private/outgoing"
secrets="$root/secrets"
image="mira-cloud-recovery:$sha"
lock="$root/private.lock"
[[ ! -L "$lock" ]]
if [[ ! /proc/$$/fd/9 -ef "$lock" ]]; then exec 9>>"$lock"; fi
flock -n 9
[[ "$(cat "$bundle/source-verified.sha")" == "$sha" ]]
cd "$bundle/source/scripts/omm-recovery"

state=public
if [[ -f "$private/state" ]]; then state=$(cat "$private/state"); fi
if [[ "$mode" == backup ]]; then
  case "$state" in
    public|rehearse) echo OMM_BACKUP_SKIPPED=inactive; exit 0 ;;
    private) [[ "$(cat "$root/current-release")" == "$sha" ]] ;;
    *) exit 1 ;;
  esac
else
  [[ "$state" == public || "$state" == rehearse ]]
  [[ ! -e "$private/drill.sha256" && ! -e "$out/latest.tar" && ! -e "$out/previous.tar" ]]
fi
for dir in "$private" "$secrets" "$out"; do
  [[ -d "$dir" && "$(realpath -e "$dir")" == "$dir" ]]
done
[[ "$(stat -c '%u:%g:%a' "$private")" == 0:0:700 ]]
[[ "$(stat -c '%u:%g:%a' "$out")" == 0:1000:750 ]]
[[ "$(stat -c '%d' "$private")" == "$(stat -c '%d' "$out")" ]]
for name in latest.tar previous.tar; do
  [[ ! -L "$out/$name" ]]
  if [[ -e "$out/$name" ]]; then
    [[ -f "$out/$name" && "$(stat -c '%u:%g:%a:%h' "$out/$name")" == 1000:1000:400:1 ]]
  fi
done
key="omm_${mode}_key"
[[ -f "$secrets/$key" && ! -L "$secrets/$key" ]]
[[ "$(stat -c '%u:%a:%h:%s' "$secrets/$key")" == 0:600:1:32 ]]
docker image inspect "$image" >/dev/null

stage=$(mktemp -d "$private/.export.XXXXXXXX")
restart=
worker="omm-recovery-${stage##*.}"
restart_api() {
  [[ -n "$restart" ]] || return 0
  docker start "$restart" >/dev/null || return 1
  restart=
  for ((n=0;n<40;n++)); do
    if curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:34170/api/v1/ready 2>/dev/null |
        grep -Fq '"status":"ready"'; then return 0; fi
    sleep 2
  done
  echo OMM_BACKUP_API_NOT_READY >&2
  return 1
}
cleanup() {
  local rc=$?
  trap - EXIT HUP INT TERM
  # A killed docker client can leave its one-shot worker holding the snapshot.
  if docker container inspect "$worker" >/dev/null 2>&1; then
    docker rm -f "$worker" >/dev/null || rc=1
  fi
  restart_api || rc=1
  rm -rf -- "$stage"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
args=(--rm --name "$worker" --pull never --read-only --tmpfs /tmp:size=256m
  --security-opt no-new-privileges:true --cpus=1 --memory=1024m --pids-limit=96
  --mount "type=bind,src=$stage,dst=/work"
  --mount "type=bind,src=$secrets/$key,dst=/run/secrets/$key,readonly")
manifest=manifest.gcm
if [[ "$mode" == drill ]]; then
  manifest=drill-manifest.gcm
  args+=(--network none)
else
  [[ -f "$secrets/db_password" && ! -L "$secrets/db_password" ]]
  [[ "$(realpath -e "$private/spaces")" == "$private/spaces" ]]
  args+=(--network mira-cloud_internal --cap-drop ALL --cap-add DAC_OVERRIDE
    --mount "type=bind,src=$private/spaces,dst=/spaces,readonly"
    --mount "type=bind,src=$secrets/db_password,dst=/run/secrets/db_password,readonly")
  compose=(docker compose -p mira-cloud -f "$bundle/private.json")
  api=$("${compose[@]}" ps -q api)
  [[ "$api" =~ ^[a-f0-9]{12,64}$ ]]
  [[ "$(docker inspect -f '{{.Config.Image}}' "$api")" == "mira-cloud-api:$sha" ]]
  [[ "$(docker network inspect -f '{{.Internal}}' mira-cloud_internal)" == true ]]
  # Stop this exact writer, never recreate it from a different Compose model.
  restart=$api
  docker stop --time 90 "$api" >/dev/null
  [[ "$(docker inspect -f '{{.State.ExitCode}}' "$api")" == 0 ]]
fi
docker run "${args[@]}" "$image" "$mode"
restart_api
# Empty accounts leave the last successfully published generation untouched.
if [[ "$mode" == backup && -f "$stage/empty" && ! -e "$stage/archive" ]]; then
  echo OMM_BACKUP_SKIPPED=empty
  exit 0
fi
bash ./publish.sh "$stage" "$out" "$manifest"
echo "OMM_BACKUP_PUBLISHED=$mode"
