import { addDays, type CalendarView, type RoomStatus } from '@gh/contracts';
import { and, asc, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { companyToday } from './context';
import { getProperty } from './propertyService';
import { summaries } from './stayService';
import { photoToken } from './views';

/**
 * The reservation calendar (tape chart): every room down the side, the days across the
 * top, and every stay touching those days as a bar. One request draws the whole chart.
 */
export async function calendar(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  from: string,
  days: number,
): Promise<CalendarView> {
  assertCan(actor, 'frontdesk:view', propertyId);
  await getProperty(tx, propertyId);
  if (days < 1 || days > 62) fail('bad_request', { days: 'Show between 1 and 62 days' });
  const to = addDays(from, days);
  const rooms = await tx
    .select()
    .from(t.rooms)
    .where(and(eq(t.rooms.propertyId, propertyId), isNull(t.rooms.archivedAt)));
  const types = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.propertyId, propertyId));
  const buildings = await tx
    .select()
    .from(t.buildings)
    .where(eq(t.buildings.propertyId, propertyId))
    .orderBy(asc(t.buildings.sortOrder));
  const wings = buildings.length
    ? await tx
        .select()
        .from(t.wings)
        .where(
          inArray(
            t.wings.buildingId,
            buildings.map((b) => b.id),
          ),
        )
    : [];
  const stays = await tx
    .select()
    .from(t.stays)
    .where(
      and(
        eq(t.stays.propertyId, propertyId),
        inArray(t.stays.status, ['reserved', 'in_house', 'checked_out']),
        lt(t.stays.arrival, to),
        gt(t.stays.departure, from),
      ),
    );
  const sums = await summaries(tx, stays);
  const order = new Map(buildings.map((b, i) => [b.id, i]));
  return {
    propertyId,
    from,
    to: addDays(to, -1),
    today: companyToday(actor),
    rooms: rooms
      .sort(
        (a, b) =>
          (order.get(a.buildingId) ?? 0) - (order.get(b.buildingId) ?? 0) ||
          a.number.localeCompare(b.number, undefined, { numeric: true }),
      )
      .map((r) => {
        const type = types.find((x) => x.id === r.roomTypeId);
        return {
          id: r.id,
          number: r.number,
          typeName: type?.name ?? '',
          buildingName: buildings.find((b) => b.id === r.buildingId)?.name ?? '',
          wingName: wings.find((w) => w.id === r.wingId)?.name ?? null,
          status: r.status as RoomStatus,
          photo: photoToken(r.photoKey ?? type?.photoKey),
        };
      }),
    stays: sums.map((s) => ({
      id: s.id,
      roomId: s.roomId,
      guestName: s.guestName,
      status: s.status,
      arrival: s.arrival,
      departure: s.departure,
      balance: s.balance,
      bookingId: s.bookingId,
      bookingName: s.bookingName,
      vip: s.vip,
    })),
  };
}
