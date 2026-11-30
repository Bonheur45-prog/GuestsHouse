import { sql } from 'drizzle-orm';
import { date, integer, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Column helpers used by every table.
 */

export const idColumn = () => uuid('id').primaryKey();
export const createdAt = () => timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
export const updatedAt = () => timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
export const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
export const day = (name: string) => date(name, { mode: 'string' });
/** Money: a whole number in the currency's smallest unit. Never a float. */
export const money = (name: string) => integer(name);
export const currency = () => text('currency').notNull().default('RWF');
export const now = sql`now()`;
