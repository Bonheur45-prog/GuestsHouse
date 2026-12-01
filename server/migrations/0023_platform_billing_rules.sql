-- Stage 5: the platform's own tables. Invoices, payments and support grants belong to one
-- company each: row-level security as everywhere. Plans and announcements may be read by
-- everyone and changed only by the platform. Settings and the platform log are platform only.
SELECT set_config('app.scope', 'platform', true);
--> statement-breakpoint
SELECT apply_tenancy('platform_invoices');
--> statement-breakpoint
SELECT apply_tenancy('platform_payments');
--> statement-breakpoint
SELECT apply_tenancy('support_grants');
--> statement-breakpoint
ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE plans FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY everyone_reads ON plans FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY platform_writes ON plans USING (app_is_platform()) WITH CHECK (app_is_platform());
--> statement-breakpoint
ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE announcements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY everyone_reads ON announcements FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY platform_writes ON announcements USING (app_is_platform()) WITH CHECK (app_is_platform());
--> statement-breakpoint
ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE platform_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_only ON platform_settings USING (app_is_platform()) WITH CHECK (app_is_platform());
--> statement-breakpoint
ALTER TABLE platform_audit ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE platform_audit FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_only ON platform_audit USING (app_is_platform()) WITH CHECK (app_is_platform());
--> statement-breakpoint
CREATE TRIGGER platform_audit_append_only BEFORE UPDATE OR DELETE ON platform_audit
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER platform_payments_append_only BEFORE UPDATE OR DELETE ON platform_payments
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
ALTER TABLE platform_settings ADD CONSTRAINT platform_settings_one_row CHECK (id = 1);
--> statement-breakpoint
ALTER TABLE platform_invoices ADD CONSTRAINT platform_invoices_status CHECK (status IN ('open', 'paid', 'void'));
--> statement-breakpoint
ALTER TABLE platform_invoices ADD CONSTRAINT platform_invoices_kind
  CHECK (kind IN ('subscription', 'setup', 'maintenance', 'other'));
--> statement-breakpoint
ALTER TABLE platform_invoices ADD CONSTRAINT platform_invoices_amount CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE platform_payments ADD CONSTRAINT platform_payments_amount CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE companies ADD CONSTRAINT companies_billing_cycle CHECK (billing_cycle IN ('monthly', 'yearly'));
--> statement-breakpoint
ALTER TABLE companies ADD CONSTRAINT companies_plan FOREIGN KEY (plan_id) REFERENCES plans (id);
--> statement-breakpoint
ALTER TABLE announcements ADD CONSTRAINT announcements_tone CHECK (tone IN ('info', 'warning'));
--> statement-breakpoint
-- TODO(founder): starting prices; change them in the platform screen, Plans.
INSERT INTO plans (id, key, name, description, monthly_price, yearly_price, setup_fee, currency, modules, max_rooms, max_properties, sort_order) VALUES
  ('01938a00-0000-7000-8000-000000000001', 'starter', 'Starter', 'Front desk, money and housekeeping for a small guesthouse.',
   25000, 250000, 50000, 'RWF', ARRAY['frontdesk', 'money', 'admin', 'housekeeping'], 10, 1, 1),
  ('01938a00-0000-7000-8000-000000000002', 'business', 'Business', 'Adds the restaurant, stock, laundry and maintenance.',
   60000, 600000, 50000, 'RWF', ARRAY['frontdesk', 'money', 'admin', 'housekeeping', 'restaurant', 'stock', 'laundry', 'maintenance'], 40, 3, 2),
  ('01938a00-0000-7000-8000-000000000003', 'premium', 'Premium', 'Everything, VAT included, with no limit on rooms or properties.',
   120000, 1200000, 50000, 'RWF', ARRAY['frontdesk', 'money', 'admin', 'housekeeping', 'restaurant', 'stock', 'laundry', 'maintenance', 'tax'], NULL, NULL, 3);
--> statement-breakpoint
INSERT INTO platform_settings (id, values) VALUES (1, '{"howToPay": "", "invoiceFooter": "Thank you for using GuestsHouse.", "supportEmail": ""}');
