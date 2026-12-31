CREATE TABLE "omm_browsers" (
	"slot" text PRIMARY KEY NOT NULL,
	"binding" text,
	"flow" text,
	"attempt" uuid,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "omm_browsers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "omm_spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"marker" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node" text NOT NULL,
	"volume" uuid NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "omm_spaces_owner_unique" UNIQUE("owner")
);
--> statement-breakpoint
ALTER TABLE "omm_spaces" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "omm_terminals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"purpose" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"sealed" text NOT NULL,
	"phase" text DEFAULT 'active' NOT NULL,
	"changed" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terminal_kind" CHECK ("omm_terminals"."purpose" in ('interactive','offline')),
	CONSTRAINT "terminal_phase" CHECK ("omm_terminals"."phase" in ('active','refreshing','uncertain'))
);
--> statement-breakpoint
ALTER TABLE "omm_terminals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "omm_terminals" ADD CONSTRAINT "omm_terminals_owner_omm_spaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."omm_spaces"("owner") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_hosted_terminal" ON "omm_terminals" USING btree ("owner") WHERE "omm_terminals"."purpose" = 'offline';--> statement-breakpoint
CREATE POLICY "browser_slot" ON "omm_browsers" AS PERMISSIVE FOR ALL TO public USING ("omm_browsers"."slot" = current_setting('omm.browser', true)) WITH CHECK ("omm_browsers"."slot" = current_setting('omm.browser', true));--> statement-breakpoint
CREATE POLICY "space_owner" ON "omm_spaces" AS PERMISSIVE FOR ALL TO public USING ("omm_spaces"."owner" = current_setting('omm.owner', true)) WITH CHECK ("omm_spaces"."owner" = current_setting('omm.owner', true));--> statement-breakpoint
CREATE POLICY "terminal_owner" ON "omm_terminals" AS PERMISSIVE FOR ALL TO public USING ("omm_terminals"."owner" = current_setting('omm.owner', true)) WITH CHECK ("omm_terminals"."owner" = current_setting('omm.owner', true));