CREATE TABLE "omm_charges" (
	"owner" text NOT NULL,
	"occurrence" text NOT NULL,
	"operation" text NOT NULL,
	"period" text NOT NULL,
	"reserved" integer NOT NULL,
	"actual" integer,
	"state" text NOT NULL,
	"started" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "omm_charges_owner_occurrence_operation_pk" PRIMARY KEY("owner","occurrence","operation"),
	CONSTRAINT "charge_state" CHECK ("omm_charges"."reserved" >= 0 and (("omm_charges"."state"='settled' and "omm_charges"."actual" is not null and "omm_charges"."actual" >= 0) or ("omm_charges"."state" in ('reserved','unknown') and "omm_charges"."actual" is null)))
);
--> statement-breakpoint
ALTER TABLE "omm_charges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "omm_wakes" (
	"space_id" uuid PRIMARY KEY NOT NULL,
	"node" text NOT NULL,
	"writer" uuid,
	"lease_epoch" integer DEFAULT 0 NOT NULL,
	"event_seq" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"next_wake_at" timestamp with time zone,
	"dirty" boolean DEFAULT true NOT NULL,
	"retry_at" timestamp with time zone,
	"fault" text,
	"failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lease_pair" CHECK (("omm_wakes"."lease_until" is null) = ("omm_wakes"."writer" is null))
);
--> statement-breakpoint
ALTER TABLE "omm_wakes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "omm_spaces" ADD COLUMN "host_registered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD CONSTRAINT "omm_charges_owner_omm_spaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."omm_spaces"("owner") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "omm_wakes" ADD CONSTRAINT "omm_wakes_space_id_omm_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."omm_spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "omm_charge_month" ON "omm_charges" USING btree ("owner","period");--> statement-breakpoint
CREATE INDEX "omm_wake_due" ON "omm_wakes" USING btree ("node","next_wake_at");--> statement-breakpoint
CREATE INDEX "omm_wake_dirty" ON "omm_wakes" USING btree ("node","retry_at","lease_until") WHERE "omm_wakes"."dirty";--> statement-breakpoint
CREATE POLICY "cost_owner" ON "omm_charges" AS PERMISSIVE FOR ALL TO public USING ("omm_charges"."owner" = current_setting('omm.owner', true)) WITH CHECK ("omm_charges"."owner" = current_setting('omm.owner', true));--> statement-breakpoint
CREATE POLICY "wake_node" ON "omm_wakes" AS PERMISSIVE FOR ALL TO public USING ("omm_wakes"."node" = current_setting('omm.node', true)) WITH CHECK ("omm_wakes"."node" = current_setting('omm.node', true));