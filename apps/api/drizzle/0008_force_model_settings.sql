ALTER TABLE "omm_model_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Existing private deployments verify their runtime role without reprovisioning
-- it. Only extend a role already managed in this database, once, at upgrade.
DO $upgrade$
BEGIN
  IF EXISTS (
    SELECT FROM pg_roles r
    WHERE rolname = 'omm_api'
      AND shobj_description(r.oid, 'pg_authid') = 'mira-cloud private API v1'
      AND has_table_privilege(r.oid, 'public.omm_spaces', 'UPDATE')
  ) THEN
    GRANT SELECT, INSERT, UPDATE ON public.omm_model_settings TO omm_api;
  END IF;
END
$upgrade$;
