-- Row-level security for the Stage 2 company tables (see 0001_tenancy.sql).
SELECT apply_tenancy('notifications');
--> statement-breakpoint
SELECT apply_tenancy('messages');
--> statement-breakpoint
SELECT apply_tenancy('message_reads');
--> statement-breakpoint
-- A message goes to a property's group or to one person, never both and never neither.
ALTER TABLE messages ADD CONSTRAINT messages_one_target CHECK ((property_id IS NULL) <> (to_user_id IS NULL));
--> statement-breakpoint
ALTER TABLE messages ADD CONSTRAINT messages_body CHECK (length(body) BETWEEN 1 AND 2000);
--> statement-breakpoint
-- Messages are never changed or removed.
CREATE TRIGGER messages_append_only BEFORE UPDATE OR DELETE ON messages
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
