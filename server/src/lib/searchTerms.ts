/** Shared rules for turning what someone typed into a safe search. */

import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/** Takes out the characters that mean "anything" in a LIKE pattern. */
export function likeTerm(q: string): string {
  return q
    .trim()
    .slice(0, 60)
    .replace(/[%_\\]/g, '');
}

/** The digits and + of a search, or null when it has too few digits to be a phone number. */
export function phoneTerm(q: string): string | null {
  const digits = q.replace(/[^0-9+]/g, '');
  return digits.replace(/\+/g, '').length >= 3 ? digits : null;
}

/** Matches a phone number however it was spaced when saved ("+250 788 1" finds "+250788111222"). */
export function phoneMatches(column: AnyColumn, digits: string): SQL {
  return sql`regexp_replace(coalesce(${column}, ''), '[^0-9+]', '', 'g') like ${`%${digits}%`}`;
}
