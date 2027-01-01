\set ON_ERROR_STOP on
-- After migrations, with the database administrator. Never run as the API.
-- No password is set or rotated here. Use psql's \password on first provision.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $setup$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'omm_api') THEN
    CREATE ROLE omm_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS;
    COMMENT ON ROLE omm_api IS 'mira-cloud private API v1';
  ELSIF shobj_description('omm_api'::regrole, 'pg_authid') IS DISTINCT FROM 'mira-cloud private API v1' THEN
    RAISE EXCEPTION 'Existing unmanaged omm_api role';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO omm_api', current_database());
END
$setup$;

GRANT USAGE ON SCHEMA public TO omm_api;
GRANT SELECT, INSERT, UPDATE ON public.omm_spaces,
  public.omm_wakes, public.omm_charges, public.omm_model_settings TO omm_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.omm_browsers, public.omm_terminals TO omm_api;
GRANT SELECT ON public.omm_host_inventory TO omm_api;

-- Abort the whole grant if authority is broader than the runtime contract.
\ir verify.sql
COMMIT;
