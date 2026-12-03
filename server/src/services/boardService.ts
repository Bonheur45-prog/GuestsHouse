import { addDays, isAmenity, type BoardRoom, type BoardView } from '../contracts';
import { and, asc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { assertCan, type Actor } from './actor';
import { companyToday } from './context';
import { getProperty } from './propertyService';
import { summaries } from './stayService';
import { photoToken, roomView } from './views';

/**
 * The Front desk board for one property and one day: every room, who is in it, who is
 * arriving and leaving, and what needs cleaning. One request fills the whole screen.
 */
export async function board(tx: Tx, actor: Actor, propertyId: string, day?: string): Promise<BoardView> {
  assertCan(actor, 'frontdesk:view', propertyId);
  await getProperty(tx, propertyId);
  const today = day ?? companyToday(actor);

  // One query at a time: a transaction runs on one connection.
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
  const wings = await tx.select().from(t.wings);

  // Stays that matter today: in the house, or reserved and touching today.
  const stayRows = await tx
    .select()
    .from(t.stays)
    .where(
      and(
        eq(t.stays.propertyId, propertyId),
        or(
          eq(t.stays.status, 'in_house'),
          and(eq(t.stays.status, 'reserved'), lte(t.stays.arrival, addDays(today, 14)), gt(t.stays.departure, today)),
        ),
      ),
    );
  const all = await summaries(tx, stayRows);
  const inHouse = all.filter((s) => s.status === 'in_house');
  const reserved = all.filter((s) => s.status === 'reserved');
  const arrivals = reserved
    .filter((s) => s.arrival <= today)
    .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));
  const departures = inHouse.filter((s) => s.departure <= today);
  const upcoming = reserved.filter((s) => s.arrival > today).sort((a, b) => a.arrival.localeCompare(b.arrival));

  const typeBy = new Map(types.map((x) => [x.id, x]));
  const buildingBy = new Map(buildings.map((b) => [b.id, b]));
  const wingBy = new Map(wings.map((w) => [w.id, w.name]));
  const buildingOrder = new Map(buildings.map((b, i) => [b.id, i]));

  const boardRooms: BoardRoom[] = rooms
    .sort(
      (a, b) =>
        (buildingOrder.get(a.buildingId) ?? 0) - (buildingOrder.get(b.buildingId) ?? 0) ||
        a.number.localeCompare(b.number, undefined, { numeric: true }),
    )
    .map((room) => ({
      room: roomView(room),
      typeName: typeBy.get(room.roomTypeId)?.name ?? '',
      typeRate: typeBy.get(room.roomTypeId)?.nightlyRate ?? 0,
      typePhoto: photoToken(typeBy.get(room.roomTypeId)?.photoKey ?? null),
      amenities: [...new Set([...(typeBy.get(room.roomTypeId)?.amenities ?? []), ...room.amenities])].filter(isAmenity),
      maxGuests: typeBy.get(room.roomTypeId)?.maxGuests ?? 0,
      buildingName: buildingBy.get(room.buildingId)?.name ?? '',
      wingName: room.wingId ? (wingBy.get(room.wingId) ?? null) : null,
      stay: inHouse.find((s) => s.roomId === room.id) ?? null,
      arriving: arrivals.find((s) => s.roomId === room.id) ?? null,
    }));

  const sellable = rooms.filter((r) => r.status !== 'out_of_order').length;
  return {
    day: today,
    propertyId,
    rooms: boardRooms,
    arrivals,
    departures,
    inHouse: inHouse.length,
    occupancyPercent: sellable ? Math.round((inHouse.length / sellable) * 100) : 0,
    toClean: rooms.filter((r) => r.status === 'dirty' || r.status === 'cleaning').length,
    outOfOrder: rooms.filter((r) => r.status === 'out_of_order').length,
    upcoming,
  };
}

/** Free rooms of a property for a range of nights (for a reservation or a move). */
export async function freeRooms(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  arrival: string,
  departure: string,
): Promise<string[]> {
  assertCan(actor, 'frontdesk:view', propertyId);
  const rooms = await tx
    .select({ id: t.rooms.id, status: t.rooms.status })
    .from(t.rooms)
    .where(and(eq(t.rooms.propertyId, propertyId), isNull(t.rooms.archivedAt)));
  const holding = await tx
    .select({ roomId: t.stays.roomId })
    .from(t.stays)
    .where(
      and(
        eq(t.stays.propertyId, propertyId),
        inArray(t.stays.status, ['reserved', 'in_house']),
        lte(t.stays.arrival, addDays(departure, -1)),
        gt(t.stays.departure, arrival),
      ),
    );
  const busy = new Set(holding.map((h) => h.roomId));
  return rooms.filter((r) => !busy.has(r.id) && r.status !== 'out_of_order').map((r) => r.id);
}
