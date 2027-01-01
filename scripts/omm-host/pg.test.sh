#!/bin/bash
# Dedicated, transient cluster. Neither local TCP nor the caller's DB is used.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d /tmp/omm-pg.XXXXXXXX)
cleanup() {
  if test -s "$tmp/db/postmaster.pid"; then
    pg_ctl -D "$tmp/db" -m fast -w stop >/dev/null
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
unset PGHOSTADDR PGSERVICE PGOPTIONS PGPASSWORD
initdb -U isolated -D "$tmp/db" --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
pg_ctl -D "$tmp/db" -l "$tmp/log" -o "-h '' -k $tmp" -w start >/dev/null
db() { psql -X -q -h "$tmp" -U isolated -d postgres -v ON_ERROR_STOP=1 "$@"; }
for migration in apps/api/drizzle/*.sql; do db -f "$migration"; done
db -f scripts/omm-host/role.sql
db -f scripts/omm-host/role.sql
db -f scripts/omm-host/verify.sql
db <<'SQL'
BEGIN;
SET LOCAL ROLE omm_api;
SET LOCAL omm.owner = 'sample-a';
SET LOCAL omm.node = 'node-a';
INSERT INTO omm_spaces(owner, node, volume, active, host_registered)
  VALUES ('sample-a','node-a',gen_random_uuid(), true, true);
INSERT INTO omm_wakes(space_id, node) SELECT id, node FROM omm_host_inventory;
INSERT INTO omm_charges(owner, occurrence, operation, period, reserved, state)
  VALUES ('sample-a','sample','read','2027-01',0,'reserved');
SET LOCAL omm.owner = 'sample-b';
DO $$
BEGIN
  IF EXISTS (SELECT FROM omm_spaces) OR EXISTS (SELECT FROM omm_charges)
    OR (SELECT count(*) FROM omm_host_inventory) <> 1
  THEN RAISE EXCEPTION 'owner or inventory scope mismatch'; END IF;
  BEGIN
    INSERT INTO omm_spaces(owner,node,volume) VALUES ('other','node-a',gen_random_uuid());
    RAISE EXCEPTION 'foreign insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
SET LOCAL omm.node = 'node-b';
DO $$
BEGIN
  IF EXISTS (SELECT FROM omm_host_inventory) OR EXISTS (SELECT FROM omm_wakes)
  THEN RAISE EXCEPTION 'foreign node visible'; END IF;
END $$;
ROLLBACK;
SQL
db -c 'GRANT DELETE ON omm_spaces TO omm_api'
if db -f scripts/omm-host/verify.sql 2>"$tmp/error"; then exit 1; fi
grep -q 'Invalid omm_api permission DELETE' "$tmp/error"
db -c 'REVOKE DELETE ON omm_spaces FROM omm_api; ALTER ROLE omm_api BYPASSRLS'
if db -f scripts/omm-host/role.sql 2>"$tmp/error"; then exit 1; fi
grep -q 'Invalid omm_api role' "$tmp/error"
echo 'OMM_API_ROLE_ISOLATION=PASS'
