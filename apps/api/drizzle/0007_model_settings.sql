CREATE TABLE "omm_model_settings" (
	"owner" text PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"sealed" text NOT NULL,
	CONSTRAINT "model_settings_valid" CHECK ("omm_model_settings"."revision" > 0 and length("omm_model_settings"."sealed") > 0)
);
--> statement-breakpoint
ALTER TABLE "omm_model_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "omm_charges" DROP CONSTRAINT "charge_tokens";--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "provider_id" text;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "model_role" text;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "model_revision" integer;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "input_nano" integer;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "output_nano" integer;--> statement-breakpoint
ALTER TABLE "omm_model_settings" ADD CONSTRAINT "omm_model_settings_owner_omm_spaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."omm_spaces"("owner") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD CONSTRAINT "charge_terms" CHECK (("omm_charges"."model_revision" is null and "omm_charges"."provider_id" is null and "omm_charges"."model_role" is null
          and "omm_charges"."input_nano" is null and "omm_charges"."output_nano" is null
          and ("omm_charges"."model" is null or ("omm_charges"."reserved" = 0 and coalesce("omm_charges"."actual", 0) = 0)))
        or ("omm_charges"."model" is not null and "omm_charges"."provider_id" is not null and "omm_charges"."model_role" is not null
          and coalesce("omm_charges"."model_revision", -1) >= 0 and coalesce("omm_charges"."input_nano", -1) between 0 and 1000000
          and coalesce("omm_charges"."output_nano", -1) between 0 and 1000000));--> statement-breakpoint
ALTER TABLE "omm_charges" ADD CONSTRAINT "charge_tokens" CHECK (("omm_charges"."model" is null and "omm_charges"."reserved_tokens" = 0 and "omm_charges"."input_tokens" is null and "omm_charges"."output_tokens" is null)
        or ("omm_charges"."model" is not null and "omm_charges"."reserved_tokens" > 0
          and (("omm_charges"."state" = 'settled' and coalesce("omm_charges"."input_tokens", 0) > 0 and coalesce("omm_charges"."output_tokens", 0) > 0)
            or ("omm_charges"."state" <> 'settled' and "omm_charges"."input_tokens" is null and "omm_charges"."output_tokens" is null))));--> statement-breakpoint
CREATE POLICY "model_settings_owner" ON "omm_model_settings" AS PERMISSIVE FOR ALL TO public USING ("omm_model_settings"."owner" = current_setting('omm.owner', true)) WITH CHECK ("omm_model_settings"."owner" = current_setting('omm.owner', true));