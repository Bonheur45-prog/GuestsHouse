-- Purchase orders and their lines belong to a company: row-level security as everywhere else.
SELECT apply_tenancy('purchase_orders');
--> statement-breakpoint
SELECT apply_tenancy('purchase_order_lines');
--> statement-breakpoint
ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_status
  CHECK (status IN ('ordered', 'partly_received', 'received', 'cancelled'));
--> statement-breakpoint
ALTER TABLE purchase_order_lines ADD CONSTRAINT purchase_order_lines_positive CHECK (quantity > 0 AND unit_cost >= 0);
--> statement-breakpoint
-- What was ordered is never changed afterwards.
CREATE TRIGGER purchase_order_lines_append_only BEFORE UPDATE OR DELETE ON purchase_order_lines
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE UNIQUE INDEX purchase_orders_number ON purchase_orders (company_id, number);
--> statement-breakpoint
CREATE UNIQUE INDEX stock_items_barcode ON stock_items (company_id, property_id, barcode) WHERE barcode IS NOT NULL;
