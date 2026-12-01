import { boolean, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, currency, idColumn, money, updatedAt } from './common';
import { companyColumn, users } from './core';
import { properties, rooms } from './places';
import { stays } from './stays';

/**
 * Repair jobs. A job is about a room or a place ("Kitchen", "Generator"). A manager may take
 * the room out of order for the job; it comes back (to be cleaned) when the last such job ends.
 */
export const maintenanceJobs = pgTable(
  'maintenance_jobs',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    roomId: uuid('room_id').references(() => rooms.id),
    place: text('place'),
    title: text('title').notNull(),
    details: text('details'),
    /** low | normal | urgent */
    priority: text('priority').notNull().default('normal'),
    /** open | in_progress | waiting | done | cancelled */
    status: text('status').notNull().default('open'),
    holdsRoom: boolean('holds_room').notNull().default(false),
    assigneeId: uuid('assignee_id').references(() => users.id),
    reportedBy: uuid('reported_by')
      .notNull()
      .references(() => users.id),
    photoKey: text('photo_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    endedAt: at('ended_at'),
  },
  (t) => [
    index('maintenance_jobs_open').on(t.companyId, t.propertyId, t.status),
    index('maintenance_jobs_room').on(t.roomId),
  ],
);

/** What happened to a job, in order: notes and every change of status or person. */
export const maintenanceEvents = pgTable(
  'maintenance_events',
  {
    id: idColumn(),
    companyId: companyColumn(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => maintenanceJobs.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    text: text('text').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('maintenance_events_job').on(t.jobId)],
);

/** The laundry price list of a property. */
export const laundryPrices = pgTable(
  'laundry_prices',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    name: text('name').notNull(),
    price: money('price').notNull(),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('laundry_prices_property').on(t.propertyId)],
);

/**
 * A guest's laundry. Its price comes from the price list and is charged to the room bill
 * when the laundry is taken; cancelling the ticket cancels the charge.
 */
export const laundryTickets = pgTable(
  'laundry_tickets',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    number: text('number').notNull(),
    stayId: uuid('stay_id')
      .notNull()
      .references(() => stays.id),
    status: text('status').notNull().default('received'),
    express: boolean('express').notNull().default(false),
    notes: text('notes'),
    total: money('total').notNull(),
    currency: currency(),
    chargeId: uuid('charge_id'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    returnedAt: at('returned_at'),
  },
  (t) => [index('laundry_tickets_open').on(t.companyId, t.propertyId, t.status)],
);

export const laundryLines = pgTable(
  'laundry_lines',
  {
    id: idColumn(),
    companyId: companyColumn(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => laundryTickets.id),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: money('unit_price').notNull(),
    amount: money('amount').notNull(),
  },
  (t) => [index('laundry_lines_ticket').on(t.ticketId)],
);

/** Hotel linen: sheets, towels... and how many the property should own. */
export const linenItems = pgTable('linen_items', {
  id: idColumn(),
  companyId: companyColumn(),
  propertyId: uuid('property_id')
    .notNull()
    .references(() => properties.id),
  name: text('name').notNull(),
  par: integer('par').notNull().default(0),
  createdAt: createdAt(),
});

/**
 * Every movement of linen, never changed. "shelf" and "laundry" are how many each movement
 * adds (or takes away) there; the current numbers are their sums.
 */
export const linenMoves = pgTable(
  'linen_moves',
  {
    id: idColumn(),
    companyId: companyColumn(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => linenItems.id),
    kind: text('kind').notNull(),
    shelf: integer('shelf').notNull().default(0),
    laundry: integer('laundry').notNull().default(0),
    note: text('note'),
    byUserId: uuid('by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('linen_moves_item').on(t.itemId)],
);
