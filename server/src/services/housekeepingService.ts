import type { RoomStatus } from '@gh/contracts';
import { notify } from './notifyService';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { assertCan, type Actor } from './actor';
import { getRoom } from './propertyService';
import { setRoomStatus } from './stayService';
import { fail } from '../lib/errors';

export interface HousekeepingRoom {
  roomId: string;
  number: string;
  buildingName: string;
  status: RoomStatus;
  occupied: boolean;
  departingToday: boolean;
  lastChange: { at: string; byName: string | null; note: string | null } | null;
}

export async function housekeepingList(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  today: string,
): Promise<HousekeepingRoom[]> {
  assertCan(actor, 'housekeeping:view', propertyId);
  const rooms = await tx
    .select()
    .from(t.rooms)
    .where(and(eq(t.rooms.propertyId, propertyId), isNull(t.rooms.archivedAt)));
  const buildings = await tx.select().from(t.buildings).where(eq(t.buildings.propertyId, propertyId));
  const stays = await tx
    .select({ roomId: t.stays.roomId, departure: t.stays.departure })
    .from(t.stays)
    .where(and(eq(t.stays.propertyId, propertyId), eq(t.stays.status, 'in_house')));
  const ids = rooms.map((r) => r.id);
  const logs = ids.length
    ? await tx
        .select()
        .from(t.roomStatusLog)
        .where(inArray(t.roomStatusLog.roomId, ids))
        .orderBy(desc(t.roomStatusLog.at))
        .limit(500)
    : [];
  const userIds = [...new Set(logs.map((l) => l.byUserId).filter((x): x is string => Boolean(x)))];
  const users = userIds.length
    ? await tx.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, userIds))
    : [];
  return rooms
    .map((r) => {
      const stay = stays.find((s) => s.roomId === r.id);
      const last = logs.find((l) => l.roomId === r.id);
      return {
        roomId: r.id,
        number: r.number,
        buildingName: buildings.find((b) => b.id === r.buildingId)?.name ?? '',
        status: r.status as RoomStatus,
        occupied: Boolean(stay),
        departingToday: stay ? stay.departure <= today : false,
        lastChange: last
          ? {
              at: last.at.toISOString(),
              byName: users.find((u) => u.id === last.byUserId)?.name ?? null,
              note: last.note,
            }
          : null,
      };
    })
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
}

export async function updateRoomStatus(
  tx: Tx,
  actor: Actor,
  roomId: string,
  status: RoomStatus,
  note: string | null,
): Promise<void> {
  const room = await getRoom(tx, roomId);
  if (room.archivedAt) fail('not_found');
  if (status === 'out_of_order' || room.status === 'out_of_order') {
    // Taking a room out of use (or back) changes what can be sold, so a manager decides.
    if (
      !actor.access.everywhere.includes('admin:properties') &&
      !(actor.access.byProperty[room.propertyId] ?? []).includes('admin:properties')
    ) {
      assertCan(actor, 'frontdesk:discount', room.propertyId);
    }
  } else {
    assertCan(actor, 'housekeeping:update', room.propertyId);
  }
  await setRoomStatus(tx, actor, roomId, status, note);
  if (status === 'out_of_order' && room.status !== 'out_of_order')
    await notify(tx, actor, {
      permission: 'admin:properties',
      propertyId: room.propertyId,
      kind: 'out_of_order',
      title: `Room ${room.number} is out of order`,
      body: `${actor.userName}${note ? `: ${note}` : ' took it out of use.'}`,
      link: '/housekeeping',
    });
}
