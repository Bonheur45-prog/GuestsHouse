import { sql } from 'drizzle-orm';
import { boolean, index, integer, numeric, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, currency, day, idColumn, money, updatedAt } from './common';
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

/* ---------- Stock for kitchen and bar ---------- */

const qty = (name: string) => numeric(name, { precision: 14, scale: 3, mode: 'number' });

export const suppliers = pgTable('suppliers', {
  id: idColumn(),
  companyId: companyColumn(),
  name: text('name').notNull(),
  phone: text('phone'),
  notes: text('notes'),
  archivedAt: at('archived_at'),
  createdAt: createdAt(),
});

/**
 * A thing kept in stock at a property. Its quantity is the sum of its movements; its value
 * uses the average cost of what was received (weighted), kept on the item.
 */
export const stockItems = pgTable(
  'stock_items',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    name: text('name').notNull(),
    /** kg, litre, bottle, piece... */
    unit: text('unit').notNull(),
    /** food | drink | cleaning | other */
    category: text('category').notNull().default('food'),
    lowLevel: qty('low_level').notNull().default(0),
    averageCost: money('average_cost').notNull().default(0),
    /** The code printed on the pack, so a scan finds the item. */
    barcode: text('barcode'),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('stock_items_property').on(t.propertyId)],
);

/**
 * An order to a supplier (StockPro's flow): ordered, then received in one or more deliveries,
 * then the supplier's invoice is noted. Money moves only with deliveries and payments.
 */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    /** PO-0001, counted per company. */
    number: integer('number').notNull(),
    /** ordered | partly_received | received | cancelled */
    status: text('status').notNull().default('ordered'),
    expectedDay: day('expected_day'),
    notes: text('notes'),
    currency: currency(),
    invoiceNumber: text('invoice_number'),
    invoiceDay: day('invoice_day'),
    dueDay: day('due_day'),
    byUserId: uuid('by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    cancelledAt: at('cancelled_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('purchase_orders_property').on(t.companyId, t.propertyId, t.createdAt)],
);

/** What an order asks for, at the price agreed. Never changed after the order is placed. */
export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: idColumn(),
    companyId: companyColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrders.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => stockItems.id),
    quantity: qty('quantity').notNull(),
    /** The agreed price of one unit. */
    unitCost: money('unit_cost').notNull(),
  },
  (t) => [index('purchase_order_lines_order').on(t.orderId)],
);

/** A delivery from a supplier: what it cost in all, owed to the supplier until paid. */
export const stockDeliveries = pgTable('stock_deliveries', {
  id: idColumn(),
  companyId: companyColumn(),
  propertyId: uuid('property_id')
    .notNull()
    .references(() => properties.id),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id),
  reference: text('reference'),
  /** The order this delivery fills, if any. */
  orderId: uuid('order_id').references(() => purchaseOrders.id),
  total: money('total').notNull(),
  currency: currency(),
  day: day('day').notNull(),
  byUserId: uuid('by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

/**
 * Every movement of stock, never changed: received (+), used or thrown away (-), or a count
 * (the difference). `value` is what the movement is worth at average cost, in money.
 */
export const stockMoves = pgTable(
  'stock_moves',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => stockItems.id),
    kind: text('kind').notNull(),
    quantity: qty('quantity').notNull(),
    value: money('value').notNull(),
    deliveryId: uuid('delivery_id').references(() => stockDeliveries.id),
    note: text('note'),
    day: day('day').notNull(),
    byUserId: uuid('by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('stock_moves_item').on(t.itemId), index('stock_moves_day').on(t.companyId, t.propertyId, t.day)],
);

/** Paying a supplier. Cash comes out of the cashier's shift, like an expense. */
export const supplierPayments = pgTable('supplier_payments', {
  id: idColumn(),
  companyId: companyColumn(),
  propertyId: uuid('property_id')
    .notNull()
    .references(() => properties.id),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id),
  amount: money('amount').notNull(),
  method: text('method').notNull(),
  /** The order this payment is for, if any. */
  orderId: uuid('order_id').references(() => purchaseOrders.id),
  shiftId: uuid('shift_id'),
  note: text('note'),
  day: day('day').notNull(),
  currency: currency(),
  byUserId: uuid('by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
  voidedAt: at('voided_at'),
  voidedBy: uuid('voided_by'),
  voidReason: text('void_reason'),
});

/* ---------- Housekeeping ---------- */

/** Who cleans which room on a day. */
export const hkAssignments = pgTable(
  'hk_assignments',
  {
    companyId: companyColumn(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id),
    day: day('day').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.day] }), index('hk_assignments_user').on(t.companyId, t.userId, t.day)],
);

/** A room cleaned: what was ticked, whether the linen was changed, and its inspection. */
export const roomCleanings = pgTable(
  'room_cleanings',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id),
    day: day('day').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    checked: text('checked')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    linenChanged: boolean('linen_changed').notNull().default(false),
    createdAt: createdAt(),
    inspectedBy: uuid('inspected_by').references(() => users.id),
    inspectedAt: at('inspected_at'),
    passed: boolean('passed'),
    inspectionNote: text('inspection_note'),
  },
  (t) => [index('room_cleanings_room').on(t.roomId, t.createdAt)],
);

/** Lost and found: what was found, where, and who it went back to. */
export const lostItems = pgTable(
  'lost_items',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    roomId: uuid('room_id').references(() => rooms.id),
    place: text('place'),
    description: text('description').notNull(),
    /** kept | returned | disposed */
    status: text('status').notNull().default('kept'),
    stayId: uuid('stay_id').references(() => stays.id),
    foundBy: uuid('found_by')
      .notNull()
      .references(() => users.id),
    foundAt: createdAt(),
    photoKey: text('photo_key'),
    handedTo: text('handed_to'),
    handledBy: uuid('handled_by').references(() => users.id),
    handledAt: at('handled_at'),
    note: text('note'),
  },
  (t) => [index('lost_items_property').on(t.companyId, t.propertyId, t.status)],
);
