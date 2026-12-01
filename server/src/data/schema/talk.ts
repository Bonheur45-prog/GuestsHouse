import { index, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, idColumn } from './common';
import { companyColumn, users } from './core';
import { properties } from './places';

/**
 * The in-app inbox. One row per person per event, made in the same transaction as the event
 * (a cash difference, a cancellation, a room out of order...), for the people whose
 * permissions cover it on that property.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: idColumn(),
    companyId: companyColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    propertyId: uuid('property_id').references(() => properties.id),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    link: text('link'),
    createdAt: createdAt(),
    readAt: at('read_at'),
  },
  (t) => [index('notifications_user').on(t.companyId, t.userId, t.createdAt)],
);

/**
 * Staff messages. A message goes either to a property's group (property_id) or to one
 * person (to_user_id), never both. Messages are never edited or deleted.
 */
export const messages = pgTable(
  'messages',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id').references(() => properties.id),
    fromUserId: uuid('from_user_id')
      .notNull()
      .references(() => users.id),
    toUserId: uuid('to_user_id').references(() => users.id),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('messages_property').on(t.companyId, t.propertyId, t.createdAt),
    index('messages_direct').on(t.companyId, t.fromUserId, t.toUserId, t.createdAt),
  ],
);

/** How far each person has read each conversation ("p:<property id>" or "u:<other person's id>"). */
export const messageReads = pgTable(
  'message_reads',
  {
    companyId: companyColumn(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    thread: text('thread').notNull(),
    readAt: at('read_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.thread] })],
);

/**
 * Devices set up for quick switching (a front desk tablet). The device keeps a long random
 * token in an HTTP-only cookie; only its hash is stored. A PIN works only on such a device.
 */
export const sharedDevices = pgTable(
  'shared_devices',
  {
    id: idColumn(),
    companyId: companyColumn(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    lastUsedAt: at('last_used_at'),
    revokedAt: at('revoked_at'),
  },
  (t) => [uniqueIndex('shared_devices_token').on(t.tokenHash)],
);
