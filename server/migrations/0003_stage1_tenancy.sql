-- Row-level security for the new company tables (see 0001_tenancy.sql).
SELECT apply_tenancy('rate_plans');
--> statement-breakpoint
SELECT apply_tenancy('rate_periods');
--> statement-breakpoint
SELECT apply_tenancy('stay_nights');
--> statement-breakpoint
SELECT apply_tenancy('bookings');
--> statement-breakpoint
SELECT apply_tenancy('accounts');
--> statement-breakpoint
SELECT apply_tenancy('account_payments');
--> statement-breakpoint
ALTER TABLE rate_periods ADD CONSTRAINT rate_periods_dates CHECK (end_day >= start_day);
--> statement-breakpoint
ALTER TABLE stay_nights ADD CONSTRAINT stay_nights_amount CHECK (amount >= 0);
--> statement-breakpoint
ALTER TABLE account_payments ADD CONSTRAINT account_payments_amount CHECK (amount > 0);
--> statement-breakpoint
-- A bill moved to a company account is a payment of method "account" and names the account.
ALTER TABLE payments ADD CONSTRAINT payments_account CHECK ((method = 'account') = (account_id IS NOT NULL));
