-- Row-level security for housekeeping and lost and found (see 0001_tenancy.sql).
SELECT apply_tenancy('hk_assignments');
--> statement-breakpoint
SELECT apply_tenancy('room_cleanings');
--> statement-breakpoint
SELECT apply_tenancy('lost_items');
--> statement-breakpoint
ALTER TABLE lost_items ADD CONSTRAINT lost_items_status CHECK (status IN ('kept', 'returned', 'disposed'));
--> statement-breakpoint
ALTER TABLE lost_items ADD CONSTRAINT lost_items_where CHECK (room_id IS NOT NULL OR place IS NOT NULL);
