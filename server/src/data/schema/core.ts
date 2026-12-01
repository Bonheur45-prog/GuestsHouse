import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { at, createdAt, idColumn, updatedAt } from './common';

export const companies = pgTable('companies', {
  id: idColumn(),
  name: text('name').notNull(),
  status: text('status').notNull().default('trial'),
  plan: text('plan').notNull().default('trial'),
  /** Modules the plan makes available (set by the platform). */
  planModules: text('plan_modules')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** Optional modules the owner switched off. */
  disabledModules: text('disabled_modules')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  currency: text('currency').notNull().default('RWF'),
  timezone: text('timezone').notNull().default('Africa/Kigali'),
  country: text('country').notNull().default('RW'),
  settings: jsonb('settings').notNull().default({}),
  trialEndsAt: at('trial_ends_at'),
  /** The plan bought (null: none chosen yet, the trial covers everything). */
  planId: uuid('plan_id'),
  /** monthly | yearly */
  billingCycle: text('billing_cycle').notNull().default('monthly'),
  /** The last day paid for. */
  paidUntil: date('paid_until', { mode: 'string' }),
  /** The company's logo in its own storage folder. */
  logoKey: text('logo_key'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Every company table gets `companyId` through this column. Row-level security in the
 * database refuses any row of another company (see the tenancy migration).
 */
export const companyColumn = () =>
  uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'restrict' });

/** One table for every person: company staff, and platform admins (no company). */
export const users = pgTable(
  'users',
  {
    id: idColumn(),
    companyId: uuid('company_id').references(() => companies.id),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    passwordHash: text('password_hash').notNull(),
    status: text('status').notNull().default('active'),
    isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    /** The person's own choices for the app (menu layout...), see userPreferencesSchema. */
    preferences: jsonb('preferences').notNull().default({}),
    /** Storage key of the person's photo, if any. */
    photoKey: text('photo_key'),
    /** A short PIN for switching person on a shared device; argon2id like the password. */
    pinHash: text('pin_hash'),
    pinFailures: integer('pin_failures').notNull().default(0),
    pinLockedUntil: at('pin_locked_until'),
    lastLoginAt: at('last_login_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_email_unique').on(sql`lower(${t.email})`), index('users_company').on(t.companyId)],
);

/** A login on one device. Only the hash of the refresh token is kept. */
export const sessions = pgTable(
  'sessions',
  {
    id: idColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    companyId: uuid('company_id').references(() => companies.id),
    tokenHash: text('token_hash').notNull(),
    /** The token before the last refresh, still accepted for a few seconds (two tabs refreshing at once). */
    previousTokenHash: text('previous_token_hash'),
    rotatedAt: at('rotated_at'),
    expiresAt: at('expires_at').notNull(),
    revokedAt: at('revoked_at'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastUsedAt: at('last_used_at'),
  },
  (t) => [
    uniqueIndex('sessions_token').on(t.tokenHash),
    index('sessions_previous_token').on(t.previousTokenHash),
    index('sessions_user').on(t.userId),
  ],
);

export const roles = pgTable(
  'roles',
  {
    id: idColumn(),
    companyId: companyColumn(),
    /** Set for the starting roles (owner, manager...); null for roles the company made. */
    key: text('key'),
    name: text('name').notNull(),
    description: text('description'),
    permissions: text('permissions')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('roles_company_key').on(t.companyId, t.key), index('roles_company').on(t.companyId)],
);

/** A person holds a role everywhere (propertyId null) or at one property. */
export const roleAssignments = pgTable(
  'role_assignments',
  {
    id: idColumn(),
    companyId: companyColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    propertyId: uuid('property_id'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('role_assignments_unique').on(
      t.userId,
      t.roleId,
      sql`coalesce(${t.propertyId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    index('role_assignments_company').on(t.companyId),
  ],
);

/** Append-only. A trigger refuses updates and deletes. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: idColumn(),
    companyId: uuid('company_id').references(() => companies.id),
    actorId: uuid('actor_id'),
    actorName: text('actor_name'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id'),
    summary: text('summary').notNull(),
    details: jsonb('details').notNull().default({}),
    at: createdAt(),
  },
  (t) => [index('audit_company_at').on(t.companyId, t.at)],
);

/** The first answer to each write that carried an Idempotency-Key, replayed on a retry. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    companyId: companyColumn(),
    key: text('key').notNull(),
    userId: uuid('user_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
    statusCode: integer('status_code'),
    response: jsonb('response'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.key] })],
);

/** Numbers that count up per company (order numbers, receipt numbers). */
export const counters = pgTable(
  'counters',
  {
    companyId: companyColumn(),
    name: text('name').notNull(),
    value: integer('value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.name] })],
);
