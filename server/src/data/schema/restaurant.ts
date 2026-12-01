import { boolean, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, day, idColumn, money, updatedAt } from './common';
import { companyColumn, users } from './core';
import { properties } from './places';
import { stays } from './stays';

export const menuCategories = pgTable(
  'menu_categories',
  {
    id: idColumn(),
    companyId: companyColumn(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('menu_categories_company').on(t.companyId)],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: idColumn(),
    companyId: companyColumn(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => menuCategories.id),
    name: text('name').notNull(),
    description: text('description'),
    price: money('price').notNull(),
    station: text('station').notNull().default('kitchen'),
    kind: text('kind').notNull().default('food'),
    available: boolean('available').notNull().default(true),
    photoKey: text('photo_key'),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('menu_items_company').on(t.companyId)],
);

export const orders = pgTable(
  'orders',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    number: integer('number').notNull(),
    service: text('service').notNull(),
    stayId: uuid('stay_id').references(() => stays.id),
    tableLabel: text('table_label'),
    status: text('status').notNull().default('open'),
    serviceFee: money('service_fee').notNull().default(0),
    day: day('day').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    closedAt: at('closed_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('orders_company_day').on(t.companyId, t.day), uniqueIndex('orders_number').on(t.companyId, t.number)],
);

export const orderLines = pgTable(
  'order_lines',
  {
    id: idColumn(),
    companyId: companyColumn(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    menuItemId: uuid('menu_item_id')
      .notNull()
      .references(() => menuItems.id),
    /** Copied from the menu when ordered, so later price changes never change an order. */
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    station: text('station').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: money('unit_price').notNull(),
    note: text('note'),
    status: text('status').notNull().default('new'),
    sentAt: at('sent_at'),
    readyAt: at('ready_at'),
    servedAt: at('served_at'),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
  },
  (t) => [index('order_lines_order').on(t.orderId), index('order_lines_company_status').on(t.companyId, t.status)],
);
