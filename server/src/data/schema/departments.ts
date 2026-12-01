import { boolean, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, idColumn, updatedAt } from './common';
import { companyColumn, users } from './core';
import { properties, rooms } from './places';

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
