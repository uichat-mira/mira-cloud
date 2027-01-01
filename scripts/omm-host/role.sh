#!/usr/bin/env bash
# Use the existing cluster and migration owner. Never pass a password in argv or SQL.
set +x
set -Eeuo pipefail
[[ $# == 2 && -f "$2" && -n "${MIRA_CLOUD_SHA:-}" ]] || exit 2
here=$(cd "$(dirname "$0")" && pwd)
admin=(docker compose -p mira-cloud -f "$2" exec -T postgres
  psql -X -q -v ON_ERROR_STOP=1 -U mira_cloud -d mira_cloud)

case "$1" in
  verify)
    "${admin[@]}" < "$here/verify.sql"
    ;;
  provision)
    # Exactly one 32-byte lowercase hex password, supplied by the secret store.
    [[ ! -t 0 ]] || exit 2
    unset password extra
    IFS= read -r password || [[ -n "$password" ]] || exit 2
    [[ "$password" =~ ^[0-9a-f]{64}$ ]] || exit 2
    if IFS= read -r extra || [[ -n "$extra" ]]; then exit 2; fi

    # Resolve the relative include on the host without mounting scripts in Postgres.
    (
      cd "$here"
      grep -Fxq '\ir verify.sql' role.sql
      sed -e '/^\\ir verify\.sql$/r verify.sql' -e '/^\\ir verify\.sql$/d' role.sql
    ) | "${admin[@]}" >/dev/null
    # With -T, psql reads both \password prompts from stdin. libpq derives the
    # SCRAM verifier locally, so the cleartext never reaches a server log.
    if ! printf '%s\n%s\n' "$password" "$password" |
        "${admin[@]}" -c "SET password_encryption = 'scram-sha-256'" \
          -c '\password omm_api' >/dev/null 2>&1; then
      echo 'Could not set private API password' >&2
      exit 1
    fi
    unset password
    "${admin[@]}" < "$here/verify.sql"
    ;;
  *) exit 2 ;;
esac
