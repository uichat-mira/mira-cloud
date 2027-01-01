ALTER TABLE "omm_charges" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "reserved_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "input_tokens" integer;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD COLUMN "output_tokens" integer;--> statement-breakpoint
ALTER TABLE "omm_charges" ADD CONSTRAINT "charge_tokens" CHECK (("omm_charges"."model" is null and "omm_charges"."reserved_tokens" = 0 and "omm_charges"."input_tokens" is null and "omm_charges"."output_tokens" is null)
        or ("omm_charges"."model" is not null and "omm_charges"."reserved_tokens" > 0 and "omm_charges"."reserved" = 0
          and (("omm_charges"."state" = 'settled' and "omm_charges"."actual" = 0 and coalesce("omm_charges"."input_tokens", 0) > 0 and coalesce("omm_charges"."output_tokens", 0) > 0)
            or ("omm_charges"."state" <> 'settled' and "omm_charges"."input_tokens" is null and "omm_charges"."output_tokens" is null))));