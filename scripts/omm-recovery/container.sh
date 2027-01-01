#!/usr/bin/env bash
# One-shot worker only. No secrets in Docker environment or command arguments.
set -Eeuo pipefail
umask 077

case "${1:-}" in
  backup)
    export PGHOST=postgres PGPORT=5432 PGDATABASE=mira_cloud PGUSER=mira_cloud
    export OMM_OFFLINE=1 PGCONNECT_TIMEOUT=10 PGPASSFILE=/tmp/pgpass
    node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const password = readFileSync("/run/secrets/db_password","utf8").replace(/\n$/,"");
if (!password || /[\r\n\0]/.test(password)) throw new Error("Invalid maintenance secret");
writeFileSync(process.env.PGPASSFILE,"postgres:5432:mira_cloud:mira_cloud:"+password.replace(/[\\:]/g,"\\$&")+"\n",
  {mode:0o600,flag:"wx"});
JS
    count=$(psql -X -qAt -w -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL row_security=off;
SET LOCAL lock_timeout='5s';
DELETE FROM public.omm_browsers WHERE until <= statement_timestamp();
SELECT count(*) FROM public.omm_spaces;
COMMIT;
SQL
    )
    [[ "$count" =~ ^[0-9]+$ ]]
    if [[ "$count" == 0 ]]; then
      [[ -f /spaces/.omm-volume && ! -L /spaces/.omm-volume ]]
      [[ -z "$(find /spaces -mindepth 1 -maxdepth 1 ! -name .omm-volume -print -quit)" ]]
      : > /work/empty
      echo OMM_BACKUP_EMPTY=1
      exit 0
    fi
    exec node scripts/omm-recovery/cli.mjs backup /work/archive /spaces /run/secrets/omm_backup_key
    ;;
  drill)
    # This branch has no external network, production mount or password.
    export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres OMM_DRILL_PRESET=1
    install -d -m 0700 -o postgres -g postgres /tmp/pg
    gosu postgres initdb -D /tmp/pg --no-locale -E UTF8 -A trust >/dev/null
    gosu postgres pg_ctl -D /tmp/pg -l /tmp/pg/log -o "-h 127.0.0.1 -k /tmp/pg" -w start >/dev/null
    trap 'gosu postgres pg_ctl -D /tmp/pg -m fast -w stop >/dev/null' EXIT
    node scripts/omm-recovery/rehearse.mjs build /work/archive /tmp/drill.key
    ;;
  *) echo 'Expected backup or drill' >&2; exit 2 ;;
esac
