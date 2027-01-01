\set ON_ERROR_STOP on
-- Read-only catalog checks. Effective rights include inherited and PUBLIC grants.
DO $verify$
DECLARE
  api oid := 'omm_api'::regrole;
  obj record;
  permission text;
  expected boolean;
  got boolean;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_roles WHERE oid = api AND rolcanlogin AND NOT
      (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls)
  ) OR EXISTS (SELECT FROM pg_auth_members WHERE member = api OR roleid = api)
    OR NOT has_database_privilege(api, current_database(), 'CONNECT')
    OR has_database_privilege(api, current_database(), 'CREATE')
    OR NOT has_schema_privilege(api, 'public', 'USAGE')
    OR EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_temp_' AND has_schema_privilege(api, oid, 'CREATE'))
  THEN
    RAISE EXCEPTION 'Invalid omm_api role or schema permissions';
  END IF;

  FOR obj IN
    SELECT c.*, c.relname IN ('omm_spaces','omm_terminals','omm_browsers','omm_wakes','omm_charges','omm_model_settings') AS private_table,
      c.relname = 'omm_host_inventory' AS inventory
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','v','p','m','f')
  LOOP
    IF obj.relowner = api OR (obj.private_table AND NOT (obj.relrowsecurity AND obj.relforcerowsecurity))
      OR (obj.inventory AND (obj.relkind <> 'v' OR NOT coalesce('security_barrier=true' = ANY(obj.reloptions),false)))
    THEN
      RAISE EXCEPTION 'Invalid owner, policy or inventory for %', obj.relname;
    END IF;

    FOREACH permission IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']
    LOOP
      expected := (obj.private_table AND permission IN ('SELECT','INSERT','UPDATE'))
        OR (permission = 'DELETE' AND obj.relname IN ('omm_browsers','omm_terminals'))
        OR (permission = 'SELECT' AND obj.inventory);
      got := has_table_privilege(api, obj.oid, permission);
      IF expected IS DISTINCT FROM got OR has_table_privilege(api, obj.oid, permission || ' WITH GRANT OPTION')
        OR (NOT expected AND CASE WHEN permission IN ('SELECT','INSERT','UPDATE','REFERENCES')
          THEN has_any_column_privilege(api, obj.oid, permission) ELSE false END)
      THEN
        RAISE EXCEPTION 'Invalid omm_api permission % on %', permission, obj.relname;
      END IF;
    END LOOP;
  END LOOP;

  IF (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND
      ((relkind = 'r' AND relname IN ('omm_spaces','omm_terminals','omm_browsers','omm_wakes','omm_charges','omm_model_settings'))
       OR (relkind = 'v' AND relname = 'omm_host_inventory'))) <> 7
  THEN
    RAISE EXCEPTION 'Missing private runtime migrations';
  END IF;
END
$verify$;
\echo OMM_API_ROLE_CHECK=PASS
