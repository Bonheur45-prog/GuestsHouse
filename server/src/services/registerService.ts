import { can, type GuestRegisterView, type IdType } from '../contracts';
import { and, asc, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';

/**
 * The guest register: every guest who stayed at a property in a period, in the order they
 * arrived, as the authorities ask a guesthouse to keep it. ID numbers are shown only to people
 * allowed to see them (frontdesk:guest_id at this property); others see that one was given.
 */
export async function guestRegister(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  from: string,
  to: string,
): Promise<GuestRegisterView> {
  assertCan(actor, 'frontdesk:view', propertyId);
  if (to < from) fail('bad_request', { to: 'The last day must be on or after the first' });
  const mayId = can(actor.access, 'frontdesk:guest_id', propertyId);
  const [property] = await tx
    .select({ name: t.properties.name, address: t.properties.address })
    .from(t.properties)
    .where(eq(t.properties.id, propertyId));
  const rows = await tx
    .select({
      stayId: t.stays.id,
      room: t.rooms.number,
      arrival: t.stays.arrival,
      departure: t.stays.departure,
      adults: t.stays.adults,
      children: t.stays.children,
      checkedInAt: t.stays.checkedInAt,
      checkedOutAt: t.stays.checkedOutAt,
      fullName: t.guests.fullName,
      nationality: t.guests.nationality,
      idType: t.guests.idType,
      idNumber: t.guests.idNumber,
      phone: t.guests.phone,
      address: t.guests.address,
    })
    .from(t.stays)
    .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
    .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
    .where(
      and(
        eq(t.stays.propertyId, propertyId),
        isNotNull(t.stays.checkedInAt),
        lte(t.stays.arrival, to),
        gte(t.stays.departure, from),
      ),
    )
    .orderBy(asc(t.stays.checkedInAt))
    .limit(2000);
  return {
    propertyName: property?.name ?? '',
    propertyAddress: property?.address ?? null,
    from,
    to,
    showsIdNumbers: mayId,
    rows: rows.map((r) => ({
      stayId: r.stayId,
      room: r.room,
      arrival: r.arrival,
      departure: r.departure,
      guests: r.adults + r.children,
      checkedInAt: r.checkedInAt!.toISOString(),
      checkedOutAt: r.checkedOutAt?.toISOString() ?? null,
      fullName: r.fullName,
      nationality: r.nationality || null,
      idType: (r.idType as IdType | null) ?? null,
      idNumber: mayId ? r.idNumber || null : null,
      idGiven: Boolean(r.idNumber),
      phone: r.phone || null,
      address: r.address || null,
    })),
  };
}
