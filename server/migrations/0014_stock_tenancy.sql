-- Row-level security for stock (see 0001_tenancy.sql).
SELECT apply_tenancy('suppliers');
--> statement-breakpoint
SELECT apply_tenancy('stock_items');
--> statement-breakpoint
SELECT apply_tenancy('stock_deliveries');
--> statement-breakpoint
SELECT apply_tenancy('stock_moves');
--> statement-breakpoint
SELECT apply_tenancy('supplier_payments');
--> statement-breakpoint
ALTER TABLE stock_items ADD CONSTRAINT stock_items_category CHECK (category IN ('food', 'drink', 'cleaning', 'other'));
--> statement-breakpoint
ALTER TABLE stock_items ADD CONSTRAINT stock_items_levels CHECK (low_level >= 0 AND average_cost >= 0);
--> statement-breakpoint
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind CHECK (kind IN ('receive', 'use', 'waste', 'count'));
--> statement-breakpoint
-- Receiving adds, using and throwing away take away; a count may go either way.
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_sign CHECK (
  (kind = 'receive' AND quantity > 0) OR (kind IN ('use', 'waste') AND quantity < 0) OR kind = 'count'
);
--> statement-breakpoint
ALTER TABLE stock_deliveries ADD CONSTRAINT stock_deliveries_total CHECK (total >= 0);
--> statement-breakpoint
ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_amount CHECK (amount > 0);
--> statement-breakpoint
CREATE TRIGGER stock_moves_append_only BEFORE UPDATE OR DELETE ON stock_moves
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER stock_deliveries_append_only BEFORE UPDATE OR DELETE ON stock_deliveries
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
