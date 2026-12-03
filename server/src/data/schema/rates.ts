import { boolean, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, currency, day, idColumn, money, updatedAt } from './common';
import { companyColumn, users } from './core';
import { properties, roomTypes } from './places';

/**
 * Prices. A night's price is worked out in this order:
 *   1. the room type's price for that night: a rate period covering the night (the
 *      shortest one wins), its weekend price on Friday and Saturday nights; otherwise
 *      the room type's own price;
 *   2. the stay's rate plan adjusts it (for example "Room only: 5,000 less");
 *   3. the result is fixed on the stay, night by night (stay_nights), so a later price
 *      change never changes a booking already made.
 */
export const ratePlans = pgTable(
  'rate_plans',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    name: text('name').notNull(),
    description: text('description'),
    breakfastIncluded: boolean('breakfast_included').notNull().default(true),
    /** none | percent | fixed. Percent and fixed may be negative (a discount). */
    adjustmentKind: text('adjustment_kind').notNull().default('none'),
    adjustment: integer('adjustment').notNull().default(0),
    minNights: integer('min_nights').notNull().default(1),
    isDefault: boolean('is_default').notNull().default(false),
    /** A cheaper price paid in full: a cancellation gives nothing back (see the cancellation rules). */
    nonRefundable: boolean('non_refundable').notNull().default(false),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('rate_plans_property').on(t.propertyId), index('rate_plans_company').on(t.companyId)],
);

export const ratePeriods = pgTable(
  'rate_periods',
  {
    id: idColumn(),
    companyId: companyColumn(),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id),
    name: text('name').notNull(),
    startDay: day('start_day').notNull(),
    /** Inclusive: the last night the price applies to. */
    endDay: day('end_day').notNull(),
    nightlyRate: money('nightly_rate').notNull(),
    /** Friday and Saturday nights; null means the same as other nights. */
    weekendRate: money('weekend_rate'),
    minNights: integer('min_nights'),
    createdAt: createdAt(),
  },
  (t) => [index('rate_periods_type').on(t.roomTypeId, t.startDay), index('rate_periods_company').on(t.companyId)],
);

/** The price of each night of a stay, fixed when the stay was made or changed. */
export const stayNights = pgTable(
  'stay_nights',
  {
    id: idColumn(),
    companyId: companyColumn(),
    stayId: uuid('stay_id').notNull(),
    night: day('night').notNull(),
    amount: money('amount').notNull(),
  },
  (t) => [uniqueIndex('stay_nights_unique').on(t.stayId, t.night), index('stay_nights_company').on(t.companyId)],
);

/** A group: several rooms booked together under one name, one contact and maybe one payer. */
export const bookings = pgTable(
  'bookings',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    reference: text('reference').notNull(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    contactEmail: text('contact_email'),
    /** group: one bill for everyone; each: every room pays its own. */
    payer: text('payer').notNull().default('each'),
    accountId: uuid('account_id'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('bookings_reference').on(t.companyId, t.reference), index('bookings_company').on(t.companyId)],
);

/** A company (corporate client) whose guests' bills are sent to it and paid later. */
export const accounts = pgTable(
  'accounts',
  {
    id: idColumn(),
    companyId: companyColumn(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    taxNumber: text('tax_number'),
    address: text('address'),
    creditLimit: money('credit_limit').notNull().default(0),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    notes: text('notes'),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('accounts_company').on(t.companyId)],
);

/** Money a company account paid us. What it owes = bills moved to it minus these. */
export const accountPayments = pgTable(
  'account_payments',
  {
    id: idColumn(),
    companyId: companyColumn(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    method: text('method').notNull(),
    amount: money('amount').notNull(),
    reference: text('reference'),
    day: day('day').notNull(),
    currency: currency(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    voidedAt: at('voided_at'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
  },
  (t) => [index('account_payments_account').on(t.accountId), index('account_payments_company').on(t.companyId)],
);
