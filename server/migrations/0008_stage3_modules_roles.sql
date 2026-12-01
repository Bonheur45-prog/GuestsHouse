-- Stage 3 brings three new optional modules. Companies that exist already get them in their
-- plan (the owner can switch each one off), their starting roles gain the new permissions,
-- and the four new starting roles are added. Roles a company made itself are not touched.
-- Row-level security applies to the table owner too, so this runs in the platform scope,
-- for this transaction only.
SELECT set_config('app.scope', 'platform', true);
--> statement-breakpoint
UPDATE companies SET plan_modules = ARRAY(
  SELECT DISTINCT unnest(plan_modules || ARRAY['maintenance', 'laundry', 'stock'])
);
--> statement-breakpoint
UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY[
  'housekeeping:assign', 'housekeeping:inspect', 'housekeeping:lost_found',
  'maintenance:report', 'maintenance:work', 'maintenance:manage',
  'laundry:take', 'laundry:work', 'laundry:prices', 'laundry:linen',
  'stock:view', 'stock:receive', 'stock:use', 'stock:count', 'stock:manage'
])), updated_at = now() WHERE key IN ('owner', 'manager');
--> statement-breakpoint
UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY[
  'housekeeping:lost_found', 'maintenance:report', 'laundry:take'
])), updated_at = now() WHERE key = 'receptionist';
--> statement-breakpoint
UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY['stock:view'])), updated_at = now()
WHERE key = 'accountant';
--> statement-breakpoint
UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY[
  'housekeeping:lost_found', 'maintenance:report', 'laundry:linen'
])), updated_at = now() WHERE key = 'housekeeper';
--> statement-breakpoint
UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY[
  'stock:view', 'stock:use', 'maintenance:report'
])), updated_at = now() WHERE key = 'kitchen';
--> statement-breakpoint
INSERT INTO roles (id, company_id, key, name, description, permissions)
SELECT gen_random_uuid(), c.id, r.key, r.name, r.description, r.permissions
FROM companies c
CROSS JOIN (VALUES
  ('supervisor', 'Housekeeping supervisor', 'Gives rooms to housekeepers, inspects them, looks after linen.',
    ARRAY['housekeeping:view', 'housekeeping:update', 'housekeeping:assign', 'housekeeping:inspect',
          'housekeeping:lost_found', 'maintenance:report', 'laundry:linen']),
  ('laundry', 'Laundry', 'Washes guest laundry and hotel linen.',
    ARRAY['laundry:take', 'laundry:work', 'laundry:linen', 'maintenance:report']),
  ('maintenance', 'Maintenance', 'Fixes what is broken.',
    ARRAY['maintenance:report', 'maintenance:work', 'housekeeping:view']),
  ('storekeeper', 'Storekeeper', 'Receives deliveries, gives out stock and counts it.',
    ARRAY['stock:view', 'stock:receive', 'stock:use', 'stock:count', 'maintenance:report'])
) AS r(key, name, description, permissions)
ON CONFLICT (company_id, key) DO NOTHING;
--> statement-breakpoint
SELECT set_config('app.scope', '', true);
