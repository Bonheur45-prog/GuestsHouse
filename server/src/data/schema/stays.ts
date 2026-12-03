import { boolean, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { at, createdAt, currency, day, idColumn, money, updatedAt } from './common';
import { companyColumn, users } from './core';
import { properties, rooms } from './places';

export const guests = pgTable(
  'guests',
  {
    id: idColumn(),
    companyId: companyColumn(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    email: text('email'),
    idType: text('id_type'),
    /** Private: shown only to people with the frontdesk:guest_id permission. */
    idNumber: text('id_number'),
    nationality: text('nationality'),
    notes: text('notes'),
    /** Portrait and ID document pictures. The ID picture is as private as the ID number. */
    photoKey: text('photo_key'),
    idPhotoKey: text('id_photo_key'),
    dateOfBirth: text('date_of_birth'),
    address: text('address'),
    vip: boolean('vip').notNull().default(false),
    blocked: boolean('blocked').notNull().default(false),
    blockedReason: text('blocked_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('guests_company').on(t.companyId),
    index('guests_name').on(t.companyId, sql`lower(${t.fullName})`),
    index('guests_phone').on(t.companyId, t.phone),
  ],
);

/**
 * A guest's stay in one room. `departure` is the planned day of leaving; at check-out it
 * becomes the real one. The database itself refuses two stays holding the same room on
 * overlapping nights (an exclusion constraint, see the tenancy migration).
 */
export const stays = pgTable(
  'stays',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id),
    guestId: uuid('guest_id')
      .notNull()
      .references(() => guests.id),
    status: text('status').notNull(),
    arrival: day('arrival').notNull(),
    departure: day('departure').notNull(),
    adults: integer('adults').notNull().default(1),
    children: integer('children').notNull().default(0),
    nightlyRate: money('nightly_rate').notNull(),
    breakfastIncluded: boolean('breakfast_included').notNull().default(true),
    source: text('source').notNull().default('walk_in'),
    ratePlanId: uuid('rate_plan_id'),
    bookingId: uuid('booking_id'),
    accountId: uuid('account_id'),
    /** True when someone set the price by hand (a discount): prices are not worked out again. */
    manualRate: boolean('manual_rate').notNull().default(false),
    notes: text('notes'),
    currency: currency(),
    checkedInAt: at('checked_in_at'),
    checkedInBy: uuid('checked_in_by').references(() => users.id),
    checkedOutAt: at('checked_out_at'),
    checkedOutBy: uuid('checked_out_by').references(() => users.id),
    /** How the guest accepted the house rules (RULES_METHODS), by what name, and when. */
    rulesMethod: text('rules_method'),
    rulesSignedName: text('rules_signed_name'),
    rulesAcceptedAt: at('rules_accepted_at'),
    /** A drawn signature, kept in the company's files. */
    signatureKey: text('signature_key'),
    cancelledAt: at('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('stays_company').on(t.companyId),
    index('stays_property_dates').on(t.propertyId, t.arrival, t.departure),
    index('stays_room').on(t.roomId),
    index('stays_guest').on(t.guestId),
  ],
);

export const stayMoves = pgTable(
  'stay_moves',
  {
    id: idColumn(),
    companyId: companyColumn(),
    stayId: uuid('stay_id')
      .notNull()
      .references(() => stays.id),
    fromRoomId: uuid('from_room_id')
      .notNull()
      .references(() => rooms.id),
    toRoomId: uuid('to_room_id')
      .notNull()
      .references(() => rooms.id),
    reason: text('reason').notNull(),
    byUserId: uuid('by_user_id'),
    at: createdAt(),
  },
  (t) => [index('stay_moves_stay').on(t.stayId), index('stay_moves_company').on(t.companyId)],
);

/**
 * A line on a guest's bill. Never edited after it is made: a mistake is cancelled
 * (voided, with a reason) and a new line added. A room night carries its `night`, and
 * one stay can have only one live charge per night.
 */
export const charges = pgTable(
  'charges',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    stayId: uuid('stay_id')
      .notNull()
      .references(() => stays.id),
    orderId: uuid('order_id'),
    kind: text('kind').notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitAmount: money('unit_amount').notNull(),
    amount: money('amount').notNull(),
    vatAmount: money('vat_amount').notNull().default(0),
    night: day('night'),
    /** The business day the charge counts on. */
    day: day('day').notNull(),
    currency: currency(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    voidedAt: at('voided_at'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
  },
  (t) => [
    index('charges_stay').on(t.stayId),
    index('charges_company_day').on(t.companyId, t.day),
    uniqueIndex('charges_one_per_night')
      .on(t.stayId, t.night)
      .where(sql`${t.night} is not null and ${t.voidedAt} is null`),
  ],
);

/** Money received, on a stay's bill or on a restaurant order. Voided, never edited. */
export const payments = pgTable(
  'payments',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    stayId: uuid('stay_id').references(() => stays.id),
    orderId: uuid('order_id'),
    shiftId: uuid('shift_id'),
    /** For method "account": the company account the bill was moved to. */
    accountId: uuid('account_id'),
    bookingId: uuid('booking_id'),
    method: text('method').notNull(),
    amount: money('amount').notNull(),
    reference: text('reference'),
    receiptNumber: integer('receipt_number'),
    day: day('day').notNull(),
    currency: currency(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    voidedAt: at('voided_at'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
  },
  (t) => [
    index('payments_stay').on(t.stayId),
    index('payments_order').on(t.orderId),
    index('payments_shift').on(t.shiftId),
    index('payments_company_day').on(t.companyId, t.day),
  ],
);
