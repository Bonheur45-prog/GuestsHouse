import { can, canSomewhere, type RoomStatus, type SearchView } from '../contracts';
import { and, asc, desc, eq, ilike, isNull, or } from 'drizzle-orm';
import { t, type Tx } from '../data';
import type { Actor } from './actor';
import { likeTerm, phoneMatches, phoneTerm } from '../lib/searchTerms';
import { listStays } from './stayService';

const EMPTY: SearchView = { guests: [], stays: [], rooms: [] };

/**
 * One search across guests, stays and rooms for the search box. Each part is filled only
 * when the caller may see it: guests with front desk access anywhere, stays and rooms with
 * front desk access at the current property. Read-only, at most 8 of each.
 */
export async function search(tx: Tx, actor: Actor, propertyId: string | null, q: string): Promise<SearchView> {
  const term = likeTerm(q);
  if (term.length < 2) return EMPTY;
  const phone = phoneTerm(term);
  const out: SearchView = { guests: [], stays: [], rooms: [] };

  if (canSomewhere(actor.access, 'frontdesk:view')) {
    const rows = await tx
      .select({ id: t.guests.id, name: t.guests.fullName, phone: t.guests.phone, vip: t.guests.vip })
      .from(t.guests)
      .where(
        phone
          ? or(ilike(t.guests.fullName, `%${term}%`), phoneMatches(t.guests.phone, phone))
          : ilike(t.guests.fullName, `%${term}%`),
      )
      .orderBy(desc(t.guests.updatedAt))
      .limit(8);
    out.guests = rows.map((g) => ({ id: g.id, name: g.name, phone: g.phone || null, vip: g.vip ?? false }));
  }

  if (propertyId && can(actor.access, 'frontdesk:view', propertyId)) {
    // Live and coming stays first, then the most recent past ones.
    const stays = await listStays(tx, actor, propertyId, 'all', term);
    const rank = (s: (typeof stays)[number]) => (s.status === 'in_house' ? 0 : s.status === 'reserved' ? 1 : 2);
    out.stays = [...stays].sort((a, b) => rank(a) - rank(b)).slice(0, 8);

    const rooms = await tx
      .select({ id: t.rooms.id, number: t.rooms.number, typeName: t.roomTypes.name, status: t.rooms.status })
      .from(t.rooms)
      .innerJoin(t.roomTypes, eq(t.roomTypes.id, t.rooms.roomTypeId))
      .where(and(eq(t.rooms.propertyId, propertyId), isNull(t.rooms.archivedAt), ilike(t.rooms.number, `${term}%`)))
      .orderBy(asc(t.rooms.number))
      .limit(8);
    out.rooms = rooms.map((r) => ({ ...r, status: r.status as RoomStatus }));
  }
  return out;
}
