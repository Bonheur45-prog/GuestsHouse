CREATE TABLE "momo_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"environment" text DEFAULT 'sandbox' NOT NULL,
	"target_environment" text DEFAULT 'sandbox' NOT NULL,
	"api_user" text NOT NULL,
	"subscription_key_enc" text NOT NULL,
	"api_key_enc" text NOT NULL,
	"currency" text NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "momo_accounts_company_id_unique" UNIQUE("company_id")
);
--> statement-breakpoint
CREATE TABLE "momo_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"stay_id" uuid,
	"amount" integer NOT NULL,
	"currency" text DEFAULT 'RWF' NOT NULL,
	"phone" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"financial_transaction_id" text,
	"payment_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone,
	"checks" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "momo_accounts" ADD CONSTRAINT "momo_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_accounts" ADD CONSTRAINT "momo_accounts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_requests" ADD CONSTRAINT "momo_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_requests" ADD CONSTRAINT "momo_requests_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_requests" ADD CONSTRAINT "momo_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "momo_requests_company" ON "momo_requests" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "momo_requests_stay" ON "momo_requests" USING btree ("stay_id");--> statement-breakpoint
-- Each company sees only its own MoMo account and requests.
SELECT apply_tenancy('momo_accounts');--> statement-breakpoint
SELECT apply_tenancy('momo_requests');--> statement-breakpoint
ALTER TABLE "momo_accounts" ADD CONSTRAINT "momo_accounts_environment" CHECK ("environment" IN ('sandbox', 'production'));--> statement-breakpoint
ALTER TABLE "momo_requests" ADD CONSTRAINT "momo_requests_status" CHECK ("status" IN ('pending', 'successful', 'failed'));--> statement-breakpoint
ALTER TABLE "momo_requests" ADD CONSTRAINT "momo_requests_amount" CHECK ("amount" > 0);--> statement-breakpoint
-- A request is recorded on the bill only once it succeeded.
ALTER TABLE "momo_requests" ADD CONSTRAINT "momo_requests_recorded" CHECK ("recorded_at" IS NULL OR "status" = 'successful');
