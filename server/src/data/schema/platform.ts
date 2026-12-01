import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, currency, day, idColumn, money, updatedAt } from './common';
import { companies, companyColumn, users } from './core';

/*
 * The platform's own business: what companies pay GuestsHouse, the platform's activity log,
 * announcements and support access. None of this is in a company's books.
 */

/** What a company can buy. Everyone may read plans; only the platform changes them. */
export const plans = pgTable('plans', {
  id: idColumn(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  monthlyPrice: money('monthly_price').notNull(),
  yearlyPrice: money('yearly_price').notNull(),
  setupFee: money('setup_fee').notNull().default(0),
  currency: currency(),
  modules: text('modules').array().notNull(),
  maxRooms: integer('max_rooms'),
  maxProperties: integer('max_properties'),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** An invoice from GuestsHouse to a company. The company may read its own. */
export const platformInvoices = pgTable(
  'platform_invoices',
  {
    id: idColumn(),
    companyId: companyColumn(),
    /** Counted across the platform, per year: GH-2026-0001. */
    year: integer('year').notNull(),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    description: text('description').notNull(),
    periodFrom: day('period_from'),
    periodTo: day('period_to'),
    amount: money('amount').notNull(),
    currency: currency(),
    /** open | paid | void */
    status: text('status').notNull().default('open'),
    issuedOn: day('issued_on').notNull(),
    dueOn: day('due_on').notNull(),
    paidOn: day('paid_on'),
    voidReason: text('void_reason'),
    byUserId: uuid('by_user_id').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('platform_invoices_number').on(t.year, t.seq),
    index('platform_invoices_company').on(t.companyId, t.issuedOn),
  ],
);

/** Money received against an invoice. Never changed or removed. */
export const platformPayments = pgTable(
  'platform_payments',
  {
    id: idColumn(),
    companyId: companyColumn(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => platformInvoices.id),
    amount: money('amount').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    day: day('day').notNull(),
    byUserId: uuid('by_user_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('platform_payments_invoice').on(t.invoiceId)],
);

/** One row of platform settings (how to pay, invoice footer, support address). */
export const platformSettings = pgTable('platform_settings', {
  id: integer('id').primaryKey().default(1),
  values: jsonb('values').notNull().default({}),
  updatedAt: updatedAt(),
});

/** What the platform's admins did. Append-only, platform only. */
export const platformAudit = pgTable(
  'platform_audit',
  {
    id: idColumn(),
    at: at('at').notNull().defaultNow(),
    byUserId: uuid('by_user_id').references(() => users.id),
    byName: text('by_name').notNull(),
    action: text('action').notNull(),
    companyId: uuid('company_id').references(() => companies.id),
    summary: text('summary').notNull(),
    details: jsonb('details'),
  },
  (t) => [index('platform_audit_at').on(t.at)],
);

/** A message from GuestsHouse shown at the top of every company's app. Everyone may read. */
export const announcements = pgTable('announcements', {
  id: idColumn(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  /** info | warning */
  tone: text('tone').notNull().default('info'),
  startsAt: at('starts_at').notNull().defaultNow(),
  endsAt: at('ends_at'),
  byUserId: uuid('by_user_id').references(() => users.id),
  createdAt: createdAt(),
});

/**
 * The owner lets GuestsHouse support look at the company, read-only, until `endsAt`.
 * Ended early by the owner (`endedAt`). Each look the platform takes is in both audit logs.
 */
export const supportGrants = pgTable(
  'support_grants',
  {
    id: idColumn(),
    companyId: companyColumn(),
    grantedBy: uuid('granted_by')
      .notNull()
      .references(() => users.id),
    reason: text('reason'),
    endsAt: at('ends_at').notNull(),
    endedAt: at('ended_at'),
    createdAt: createdAt(),
  },
  (t) => [index('support_grants_company').on(t.companyId, t.endsAt)],
);
