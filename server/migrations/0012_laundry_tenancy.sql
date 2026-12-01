-- Row-level security for laundry and linen (see 0001_tenancy.sql).
SELECT apply_tenancy('laundry_prices');
--> statement-breakpoint
SELECT apply_tenancy('laundry_tickets');
--> statement-breakpoint
SELECT apply_tenancy('laundry_lines');
--> statement-breakpoint
SELECT apply_tenancy('linen_items');
--> statement-breakpoint
SELECT apply_tenancy('linen_moves');
--> statement-breakpoint
ALTER TABLE laundry_prices ADD CONSTRAINT laundry_prices_price CHECK (price >= 0);
--> statement-breakpoint
ALTER TABLE laundry_tickets ADD CONSTRAINT laundry_tickets_status
  CHECK (status IN ('received', 'washing', 'ready', 'returned', 'cancelled'));
--> statement-breakpoint
ALTER TABLE laundry_tickets ADD CONSTRAINT laundry_tickets_total CHECK (total >= 0);
--> statement-breakpoint
ALTER TABLE laundry_lines ADD CONSTRAINT laundry_lines_amount CHECK (quantity > 0 AND amount = quantity * unit_price);
--> statement-breakpoint
ALTER TABLE linen_items ADD CONSTRAINT linen_items_par CHECK (par >= 0);
--> statement-breakpoint
ALTER TABLE linen_moves ADD CONSTRAINT linen_moves_kind
  CHECK (kind IN ('bought', 'to_laundry', 'from_laundry', 'discarded', 'count'));
--> statement-breakpoint
CREATE TRIGGER linen_moves_append_only BEFORE UPDATE OR DELETE ON linen_moves
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER laundry_lines_append_only BEFORE UPDATE OR DELETE ON laundry_lines
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
