-- TENANCY AND SAFETY RULES, kept by the database itself.
--
-- 1. Row-level security on every company table. The app sets two values at the start of
--    each transaction (see src/data/db.ts):
--      app.company_id  the logged-in company        -> only its rows are visible or writable
--      app.scope       'platform' for the few named cross-company jobs (login, Super Admin)
--    With neither set, every company table looks empty and refuses writes.
--    FORCE makes the rules apply to the table owner too.
-- 2. Two stays can never hold the same room on overlapping nights (exclusion constraint).
-- 3. A journal entry's debits always equal its credits (deferred constraint trigger).
-- 4. The audit log can only be added to.

CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_company() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.company_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_is_platform() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.scope', true), '') = 'platform'
$$;
--> statement-breakpoint
-- Turns on the rules for one table with a company_id column. New company tables call this
-- in their own migration; test/db/tenancy.test.ts fails for any table that does not.
CREATE OR REPLACE FUNCTION apply_tenancy(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS tenant ON %s', tbl);
  EXECUTE format(
    'CREATE POLICY tenant ON %s USING (company_id = app_company() OR app_is_platform()) WITH CHECK (company_id = app_company() OR app_is_platform())',
    tbl
  );
END
$$;
--> statement-breakpoint
SELECT apply_tenancy(c.oid)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
WHERE n.nspname = 'public' AND c.relkind = 'r';
--> statement-breakpoint
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE companies FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant ON companies USING (id = app_company() OR app_is_platform()) WITH CHECK (id = app_company() OR app_is_platform());
--> statement-breakpoint
-- 2. No double booking.
ALTER TABLE stays ADD CONSTRAINT stays_no_overlap EXCLUDE USING gist (
  room_id WITH =,
  daterange(arrival, departure, '[)') WITH &&
) WHERE (status IN ('reserved', 'in_house'));
--> statement-breakpoint
ALTER TABLE stays ADD CONSTRAINT stays_dates CHECK (departure >= arrival);
--> statement-breakpoint
ALTER TABLE charges ADD CONSTRAINT charges_amounts CHECK (quantity > 0 AND amount = quantity * unit_amount AND vat_amount >= 0 AND vat_amount <= amount);
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payments_amount CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payments_target CHECK ((stay_id IS NULL) <> (order_id IS NULL));
--> statement-breakpoint
ALTER TABLE expenses ADD CONSTRAINT expenses_amount CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE journal_lines ADD CONSTRAINT journal_lines_side CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0));
--> statement-breakpoint
-- 3. Balanced entries, checked when the transaction commits.
CREATE OR REPLACE FUNCTION journal_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  diff bigint;
BEGIN
  SELECT coalesce(sum(debit), 0) - coalesce(sum(credit), 0) INTO diff
  FROM journal_lines WHERE entry_id = NEW.entry_id;
  IF diff <> 0 THEN
    RAISE EXCEPTION 'journal entry % is not balanced (difference %)', NEW.entry_id, diff;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_lines_balanced
AFTER INSERT OR UPDATE ON journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% can only be added to', TG_TABLE_NAME;
END
$$;
--> statement-breakpoint
-- 4. Append-only records.
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER journal_lines_append_only BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION refuse_change();
