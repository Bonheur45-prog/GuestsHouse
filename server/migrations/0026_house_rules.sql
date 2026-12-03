ALTER TABLE "stays" ADD COLUMN "rules_method" text;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "rules_signed_name" text;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "rules_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "signature_key" text;--> statement-breakpoint
-- A method is one of the known ways, and comes with the moment it was given.
ALTER TABLE "stays" ADD CONSTRAINT "stays_rules_method" CHECK (
  ("rules_method" IS NULL AND "rules_accepted_at" IS NULL)
  OR ("rules_method" IN ('typed', 'drawn', 'email') AND "rules_accepted_at" IS NOT NULL)
);
