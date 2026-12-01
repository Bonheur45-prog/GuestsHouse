-- A row may only point at a property or a room of its own company.
-- Foreign keys are checked without row-level security, so on their own they would accept
-- another company's property id taken from a request. These triggers close that gap for
-- every company table with a property_id or room_id column, now and in the future.
CREATE OR REPLACE FUNCTION guard_property() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.property_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'property % is not part of this company', NEW.property_id USING ERRCODE = 'GH404';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_room() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.room_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM rooms r WHERE r.id = NEW.room_id AND r.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'room % is not part of this company', NEW.room_id USING ERRCODE = 'GH404';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION apply_tenancy(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS tenant ON %s', tbl);
  EXECUTE format(
    'CREATE POLICY tenant ON %s USING (company_id = app_company() OR app_is_platform()) WITH CHECK (company_id = app_company() OR app_is_platform())',
    tbl
  );
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = tbl AND attname = 'property_id' AND NOT attisdropped) THEN
    EXECUTE format('DROP TRIGGER IF EXISTS guard_property ON %s', tbl);
    EXECUTE format('CREATE TRIGGER guard_property BEFORE INSERT OR UPDATE OF property_id ON %s FOR EACH ROW EXECUTE FUNCTION guard_property()', tbl);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = tbl AND attname = 'room_id' AND NOT attisdropped) THEN
    EXECUTE format('DROP TRIGGER IF EXISTS guard_room ON %s', tbl);
    EXECUTE format('CREATE TRIGGER guard_room BEFORE INSERT OR UPDATE OF room_id ON %s FOR EACH ROW EXECUTE FUNCTION guard_room()', tbl);
  END IF;
END
$$;
--> statement-breakpoint
SELECT apply_tenancy(c.oid)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
WHERE n.nspname = 'public' AND c.relkind = 'r';
