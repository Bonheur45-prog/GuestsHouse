-- Row-level security for repair jobs (see 0001_tenancy.sql).
SELECT apply_tenancy('maintenance_jobs');
--> statement-breakpoint
SELECT apply_tenancy('maintenance_events');
--> statement-breakpoint
ALTER TABLE maintenance_jobs ADD CONSTRAINT maintenance_jobs_priority CHECK (priority IN ('low', 'normal', 'urgent'));
--> statement-breakpoint
ALTER TABLE maintenance_jobs ADD CONSTRAINT maintenance_jobs_status
  CHECK (status IN ('open', 'in_progress', 'waiting', 'done', 'cancelled'));
--> statement-breakpoint
-- A job is about a room or a named place.
ALTER TABLE maintenance_jobs ADD CONSTRAINT maintenance_jobs_where CHECK (room_id IS NOT NULL OR place IS NOT NULL);
--> statement-breakpoint
-- Holding a room needs a room.
ALTER TABLE maintenance_jobs ADD CONSTRAINT maintenance_jobs_hold CHECK (NOT holds_room OR room_id IS NOT NULL);
--> statement-breakpoint
CREATE TRIGGER maintenance_events_append_only BEFORE UPDATE OR DELETE ON maintenance_events
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
