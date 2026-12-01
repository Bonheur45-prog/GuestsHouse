-- Row-level security for shared devices (see 0001_tenancy.sql).
SELECT apply_tenancy('shared_devices');
--> statement-breakpoint
ALTER TABLE users ADD CONSTRAINT users_pin_failures CHECK (pin_failures >= 0);
