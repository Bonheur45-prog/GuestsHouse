import { index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { at, createdAt, idColumn, money, updatedAt } from './common';
import { companyColumn } from './core';

/** A guesthouse. One company may run several, in different places. */
export const properties = pgTable(
  'properties',
  {
    id: idColumn(),
    companyId: companyColumn(),
    name: text('name').notNull(),
    address: text('address'),
    phone: text('phone'),
    /** Only the settings a property may override (see PROPERTY_OVERRIDABLE). */
    settings: jsonb('settings').notNull().default({}),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('properties_company').on(t.companyId)],
);

export const buildings = pgTable(
  'buildings',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('buildings_property').on(t.propertyId), index('buildings_company').on(t.companyId)],
);

export const wings = pgTable(
  'wings',
  {
    id: idColumn(),
    companyId: companyColumn(),
    buildingId: uuid('building_id')
      .notNull()
      .references(() => buildings.id),
    name: text('name').notNull(),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('wings_building').on(t.buildingId), index('wings_company').on(t.companyId)],
);

export const roomTypes = pgTable(
  'room_types',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    name: text('name').notNull(),
    nightlyRate: money('nightly_rate').notNull(),
    maxGuests: integer('max_guests').notNull().default(2),
    description: text('description'),
    /** What a housekeeper ticks when cleaning a room of this type. */
    checklist: text('checklist')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    photoKey: text('photo_key'),
    /** What every room of this type offers (AMENITIES). */
    amenities: text('amenities')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('room_types_property').on(t.propertyId), index('room_types_company').on(t.companyId)],
);

export const rooms = pgTable(
  'rooms',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    buildingId: uuid('building_id')
      .notNull()
      .references(() => buildings.id),
    wingId: uuid('wing_id').references(() => wings.id),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id),
    number: text('number').notNull(),
    floor: integer('floor'),
    /** Housekeeping state, see ROOM_STATUSES. */
    status: text('status').notNull().default('clean'),
    notes: text('notes'),
    photoKey: text('photo_key'),
    /** What this room offers beyond its type (AMENITIES). */
    amenities: text('amenities')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Room numbers are unique per property, across all its buildings (room 304 is one room).
    uniqueIndex('rooms_property_number')
      .on(t.propertyId, sql`lower(${t.number})`)
      .where(sql`${t.archivedAt} is null`),
    index('rooms_company').on(t.companyId),
  ],
);

/** Every change of a room's cleaning state: who, when, from what to what. */
export const roomStatusLog = pgTable(
  'room_status_log',
  {
    id: idColumn(),
    companyId: companyColumn(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id),
    fromStatus: text('from_status').notNull(),
    toStatus: text('to_status').notNull(),
    note: text('note'),
    byUserId: uuid('by_user_id'),
    at: createdAt(),
  },
  (t) => [index('room_status_log_room').on(t.roomId, t.at), index('room_status_log_company').on(t.companyId)],
);
