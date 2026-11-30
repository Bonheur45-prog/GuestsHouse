import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { at, createdAt, currency, day, idColumn, money } from './common';
import { companyColumn, users } from './core';
import { properties } from './places';

/** A cashier's shift: cash at the start, cash taken, cash counted at the end. */
export const shifts = pgTable(
  'shifts',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    status: text('status').notNull().default('open'),
    openingFloat: money('opening_float').notNull().default(0),
    openedAt: createdAt(),
    closedAt: at('closed_at'),
    /** Worked out when the shift closes, so it never changes afterwards. */
    expectedCash: money('expected_cash'),
    countedCash: money('counted_cash'),
    note: text('note'),
    confirmedAt: at('confirmed_at'),
    confirmedBy: uuid('confirmed_by').references(() => users.id),
    currency: currency(),
  },
  (t) => [
    index('shifts_company').on(t.companyId),
    // One open shift per person per property.
    uniqueIndex('shifts_one_open')
      .on(t.userId, t.propertyId)
      .where(sql`${t.status} = 'open'`),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    shiftId: uuid('shift_id').references(() => shifts.id),
    category: text('category').notNull(),
    description: text('description').notNull(),
    amount: money('amount').notNull(),
    method: text('method').notNull(),
    day: day('day').notNull(),
    currency: currency(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    voidedAt: at('voided_at'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
  },
  (t) => [index('expenses_company_day').on(t.companyId, t.day)],
);

/** A business day closed at one property. Nothing can be added to a closed day. */
export const dayCloses = pgTable(
  'day_closes',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    day: day('day').notNull(),
    note: text('note'),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: createdAt(),
  },
  (t) => [uniqueIndex('day_closes_unique').on(t.propertyId, t.day), index('day_closes_company').on(t.companyId)],
);

/**
 * The accounts. Every money event writes one entry with balanced lines, in the same
 * transaction as the event. Posted entries are never changed: a cancelled charge or
 * payment writes a reversing entry. A database trigger refuses any entry whose debits
 * and credits differ.
 */
export const journalEntries = pgTable(
  'journal_entries',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    day: day('day').notNull(),
    source: text('source').notNull(),
    sourceId: uuid('source_id').notNull(),
    memo: text('memo').notNull(),
    reversesId: uuid('reverses_id'),
    createdAt: createdAt(),
  },
  (t) => [index('journal_entries_company_day').on(t.companyId, t.day), index('journal_entries_source').on(t.sourceId)],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    id: idColumn(),
    companyId: companyColumn(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => journalEntries.id),
    account: text('account').notNull(),
    debit: money('debit').notNull().default(0),
    credit: money('credit').notNull().default(0),
    currency: currency(),
  },
  (t) => [index('journal_lines_entry').on(t.entryId), index('journal_lines_company').on(t.companyId, t.account)],
);
