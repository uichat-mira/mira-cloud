ALTER TABLE omm_wakes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE omm_charges FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Only the migration owner can project this minimal inventory across accounts.
-- Grant the runtime SELECT on the view, never membership of the owner role.
CREATE POLICY inventory_owner ON omm_spaces FOR SELECT TO CURRENT_USER
  USING (active AND node = current_setting('omm.node', true));
--> statement-breakpoint
CREATE VIEW omm_host_inventory WITH (security_barrier=true) AS
  SELECT id, owner, node FROM omm_spaces
  WHERE active AND host_registered AND node = current_setting('omm.node', true);
