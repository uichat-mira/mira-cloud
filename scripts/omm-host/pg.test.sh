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
INSERT INTO omm_model_settings(owner,revision,sealed) VALUES ('sample-a',1,'sample');
UPDATE omm_model_settings SET revision=2 WHERE owner='sample-a';
INSERT INTO omm_charges(owner, occurrence, operation, period, reserved, state)
  VALUES ('sample-a','sample','read','2027-01',0,'reserved');
SET LOCAL omm.owner = 'sample-b';
DO $$
BEGIN
  IF EXISTS (SELECT FROM omm_spaces) OR EXISTS (SELECT FROM omm_charges)
    OR EXISTS (SELECT FROM omm_model_settings)
    OR (SELECT count(*) FROM omm_host_inventory) <> 1
  THEN RAISE EXCEPTION 'owner or inventory scope mismatch'; END IF;
  BEGIN
    INSERT INTO omm_spaces(owner,node,volume) VALUES ('other','node-a',gen_random_uuid());
    RAISE EXCEPTION 'foreign insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE omm_model_settings SET sealed='other';
    IF FOUND THEN RAISE EXCEPTION 'foreign settings update accepted'; END IF;
    INSERT INTO omm_model_settings(owner,revision,sealed) VALUES ('sample-a',3,'other');
    RAISE EXCEPTION 'foreign settings insert accepted';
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
# Reproduce a pre-existing managed 06 role in a second empty DB. Existing
# unpriced charges must survive the constraint change and role verification.
db -c 'CREATE DATABASE omm_upgrade'
upgrade_db() { psql -X -q -h "$tmp" -U isolated -d omm_upgrade -v ON_ERROR_STOP=1 "$@"; }
for migration in apps/api/drizzle/000[0-6]_*.sql; do upgrade_db -f "$migration"; done
upgrade_db <<'SQL'
GRANT SELECT, INSERT, UPDATE ON omm_spaces,omm_charges,omm_wakes TO omm_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON omm_browsers,omm_terminals TO omm_api;
GRANT SELECT ON omm_host_inventory TO omm_api;
INSERT INTO omm_spaces(owner,node,volume) VALUES ('legacy','node-a',gen_random_uuid());
INSERT INTO omm_charges(owner,occurrence,operation,period,reserved,actual,state,model,
  reserved_tokens,input_tokens,output_tokens)
  VALUES ('legacy','day','local-brief','2027-01',0,0,'settled','local',4096,24,8);
SQL
for migration in apps/api/drizzle/000[78]_*.sql; do upgrade_db -f "$migration"; done
upgrade_db -f scripts/omm-host/verify.sql
upgrade_db <<'SQL'
SET ROLE omm_api;
SET omm.owner='legacy';
INSERT INTO omm_model_settings(owner,revision,sealed) VALUES('legacy',1,'sample');
DO $$
BEGIN
  IF (SELECT count(*) FROM omm_charges WHERE input_tokens = 24 AND output_tokens = 8
      AND actual = 0 AND provider_id IS NULL) <> 1
  THEN RAISE EXCEPTION 'legacy usage changed'; END IF;
END $$;
SQL
db -c 'GRANT DELETE ON omm_spaces TO omm_api'
if db -f scripts/omm-host/verify.sql 2>"$tmp/error"; then exit 1; fi
grep -q 'Invalid omm_api permission DELETE' "$tmp/error"
db -c 'REVOKE DELETE ON omm_spaces FROM omm_api; ALTER ROLE omm_api BYPASSRLS'
if db -f scripts/omm-host/role.sql 2>"$tmp/error"; then exit 1; fi
grep -q 'Invalid omm_api role' "$tmp/error"
echo 'OMM_API_ROLE_ISOLATION=PASS'
