import {
  can,
  type HousekeepingRoomView,
  type HousekeepingView,
  type lostItemBody,
  type LostItemView,
  type LostStatus,
  type RoomStatus,
} from '@gh/contracts';
import { and, asc, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { companyToday } from './context';
import { notify, notifyPeople, peopleWith } from './notifyService';
import { getRoom } from './propertyService';
import { setRoomStatus } from './stayService';
import { photoToken } from './views';

async function names(tx: Tx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const real = [...new Set(ids.filter((x): x is string => !!x))];
  if (!real.length) return new Map();
  const rows = await tx.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, real));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The rooms of a property for housekeeping: status, who cleans them today, the last cleaning. */
export async function housekeepingList(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  today: string,
): Promise<HousekeepingView> {
  assertCan(actor, 'housekeeping:view', propertyId);
  const rooms = await tx
    .select()
    .from(t.rooms)
    .where(and(eq(t.rooms.propertyId, propertyId), isNull(t.rooms.archivedAt)));
  const types = await tx
    .select({
      id: t.roomTypes.id,
      name: t.roomTypes.name,
      checklist: t.roomTypes.checklist,
      archivedAt: t.roomTypes.archivedAt,
    })
    .from(t.roomTypes)
    .where(eq(t.roomTypes.propertyId, propertyId));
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
  const assignments = ids.length
    ? await tx
        .select()
        .from(t.hkAssignments)
        .where(and(inArray(t.hkAssignments.roomId, ids), eq(t.hkAssignments.day, today)))
    : [];
  const cleanings = ids.length
    ? await tx
        .select()
        .from(t.roomCleanings)
        .where(eq(t.roomCleanings.propertyId, propertyId))
        .orderBy(desc(t.roomCleanings.createdAt))
        .limit(300)
    : [];
  const who = await names(tx, [
    ...logs.map((l) => l.byUserId),
    ...assignments.map((a) => a.userId),
    ...cleanings.flatMap((c) => [c.userId, c.inspectedBy]),
  ]);
  const mayAssign = can(actor.access, 'housekeeping:assign', propertyId);
  const keepers = mayAssign ? await peopleWith(tx, 'housekeeping:update', propertyId) : null;
  const keeperNames = keepers ? await names(tx, keepers) : new Map<string, string>();
  const list: HousekeepingRoomView[] = rooms
    .map((r) => {
      const stay = stays.find((s) => s.roomId === r.id);
      const last = logs.find((l) => l.roomId === r.id);
      const a = assignments.find((x) => x.roomId === r.id);
      const c = cleanings.find((x) => x.roomId === r.id);
      return {
        roomId: r.id,
        number: r.number,
        buildingName: buildings.find((b) => b.id === r.buildingId)?.name ?? '',
        roomTypeId: r.roomTypeId,
        status: r.status as RoomStatus,
        occupied: Boolean(stay),
        departingToday: stay ? stay.departure <= today : false,
        assigneeId: a?.userId ?? null,
        assigneeName: a ? (who.get(a.userId) ?? null) : null,
        checklist: types.find((x) => x.id === r.roomTypeId)?.checklist ?? [],
        lastCleaning: c
          ? {
              id: c.id,
              byName: who.get(c.userId) ?? 'Someone',
              at: c.createdAt.toISOString(),
              checked: c.checked,
              linenChanged: c.linenChanged,
              passed: c.passed,
              inspectedByName: c.inspectedBy ? (who.get(c.inspectedBy) ?? null) : null,
              inspectionNote: c.inspectionNote,
            }
          : null,
        lastChange: last
          ? {
              at: last.at.toISOString(),
              byName: last.byUserId ? (who.get(last.byUserId) ?? null) : null,
              note: last.note,
            }
          : null,
      };
    })
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  return {
    day: today,
    rooms: list,
    housekeepers: keepers
      ? keepers.map((id) => ({ id, name: keeperNames.get(id) ?? '' })).sort((a, b) => a.name.localeCompare(b.name))
      : null,
    roomTypes: types.filter((x) => !x.archivedAt).map((x) => ({ id: x.id, name: x.name, checklist: x.checklist })),
  };
}

/**
 * Changes a room's cleaning status. Marking it clean records the cleaning (the ticked
 * checklist and the linen); marking it inspected needs an inspector. Works from the offline
 * outbox, so the cleaning's id comes from the device and a repeat is harmless.
 */
export async function updateRoomStatus(
  tx: Tx,
  actor: Actor,
  roomId: string,
  status: RoomStatus,
  note: string | null,
  cleaning?: { id?: string | undefined; checked?: string[] | undefined; linenChanged?: boolean | undefined },
): Promise<void> {
  const room = await getRoom(tx, roomId);
  if (room.archivedAt) fail('not_found');
  if (status === 'out_of_order' || room.status === 'out_of_order') {
    // Taking a room out of use (or back) changes what can be sold, so a manager decides.
    if (!can(actor.access, 'admin:properties', room.propertyId))
      assertCan(actor, 'frontdesk:discount', room.propertyId);
  } else if (status === 'inspected') {
    assertCan(actor, 'housekeeping:inspect', room.propertyId);
  } else {
    assertCan(actor, 'housekeeping:update', room.propertyId);
  }
  if (status === 'clean' && cleaning?.id) {
    const [again] = await tx
      .select({ id: t.roomCleanings.id })
      .from(t.roomCleanings)
      .where(eq(t.roomCleanings.id, cleaning.id));
    if (!again) {
      const [type] = await tx
        .select({ checklist: t.roomTypes.checklist })
        .from(t.roomTypes)
        .where(eq(t.roomTypes.id, room.roomTypeId));
      const list = type?.checklist ?? [];
      const ticked = (cleaning.checked ?? []).filter((x) => list.includes(x));
      const missed = list.filter((x) => !ticked.includes(x));
      if (missed.length && !note)
        fail('bad_request', { checked: `Tick every item, or say why not: ${missed.join(', ')}` });
      await tx.insert(t.roomCleanings).values({
        id: cleaning.id,
        companyId: actor.companyId,
        propertyId: room.propertyId,
        roomId,
        day: companyToday(actor),
        userId: actor.userId,
        checked: ticked,
        linenChanged: cleaning.linenChanged ?? false,
      });
    }
  }
  if (status === 'inspected') {
    const [last] = await tx
      .select()
      .from(t.roomCleanings)
      .where(and(eq(t.roomCleanings.roomId, roomId), isNull(t.roomCleanings.inspectedAt)))
      .orderBy(desc(t.roomCleanings.createdAt))
      .limit(1);
    if (last)
      await tx
        .update(t.roomCleanings)
        .set({ inspectedBy: actor.userId, inspectedAt: new Date(), passed: true, inspectionNote: note })
        .where(eq(t.roomCleanings.id, last.id));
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

/** An inspector sends a cleaned room back: it is dirty again and the cleaner is told why. */
export async function failInspection(tx: Tx, actor: Actor, roomId: string, note: string): Promise<void> {
  const room = await getRoom(tx, roomId);
  assertCan(actor, 'housekeeping:inspect', room.propertyId);
  if (room.status !== 'clean') fail('bad_request', { status: 'Only a room marked clean can be inspected' });
  const [last] = await tx
    .select()
    .from(t.roomCleanings)
    .where(and(eq(t.roomCleanings.roomId, roomId), isNull(t.roomCleanings.inspectedAt)))
    .orderBy(desc(t.roomCleanings.createdAt))
    .limit(1);
  if (last) {
    await tx
      .update(t.roomCleanings)
      .set({ inspectedBy: actor.userId, inspectedAt: new Date(), passed: false, inspectionNote: note })
      .where(eq(t.roomCleanings.id, last.id));
    await notifyPeople(tx, actor, [last.userId], {
      propertyId: room.propertyId,
      kind: 'inspection',
      title: `Room ${room.number} needs another clean`,
      body: `${actor.userName}: ${note}`,
      link: '/housekeeping',
    });
  }
  await setRoomStatus(tx, actor, roomId, 'dirty', `Inspection: ${note}`);
}

/** Gives rooms to housekeepers for today (or takes them back). */
export async function assignRooms(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  assignments: { roomId: string; userId: string | null }[],
): Promise<HousekeepingView> {
  assertCan(actor, 'housekeeping:assign', propertyId);
  const today = companyToday(actor);
  const keepers = await peopleWith(tx, 'housekeeping:update', propertyId);
  const rooms = await tx
    .select({ id: t.rooms.id, propertyId: t.rooms.propertyId })
    .from(t.rooms)
    .where(
      inArray(
        t.rooms.id,
        assignments.map((a) => a.roomId),
      ),
    );
  if (rooms.length !== new Set(assignments.map((a) => a.roomId)).size || rooms.some((r) => r.propertyId !== propertyId))
    fail('not_found');
  const told = new Map<string, number>();
  for (const a of assignments) {
    if (a.userId && !keepers.includes(a.userId))
      fail('bad_request', { userId: 'This person does not clean rooms here' });
    await tx.delete(t.hkAssignments).where(and(eq(t.hkAssignments.roomId, a.roomId), eq(t.hkAssignments.day, today)));
    if (a.userId) {
      await tx.insert(t.hkAssignments).values({
        companyId: actor.companyId,
        roomId: a.roomId,
        day: today,
        userId: a.userId,
        assignedBy: actor.userId,
      });
      told.set(a.userId, (told.get(a.userId) ?? 0) + 1);
    }
  }
  for (const [userId, n] of told)
    await notifyPeople(tx, actor, [userId], {
      propertyId,
      kind: 'inspection',
      title: `${n} ${n === 1 ? 'room' : 'rooms'} for you today`,
      body: `${actor.userName} gave you rooms to clean.`,
      link: '/housekeeping',
    });
  return housekeepingList(tx, actor, propertyId, today);
}

/** The checklist of a room type; it changes what housekeepers tick from now on. */
export async function setChecklist(
  tx: Tx,
  actor: Actor,
  roomTypeId: string,
  items: string[],
): Promise<HousekeepingView> {
  const [type] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, roomTypeId));
  if (!type) fail('not_found');
  assertCan(actor, 'housekeeping:assign', type.propertyId);
  const clean = [...new Set(items.map((x) => x.trim()).filter(Boolean))];
  await tx.update(t.roomTypes).set({ checklist: clean }).where(eq(t.roomTypes.id, roomTypeId));
  await audit(tx, actor, {
    action: 'housekeeping.checklist',
    entity: 'room_type',
    entityId: roomTypeId,
    summary: `Cleaning checklist for ${type.name}: ${clean.length} items`,
  });
  return housekeepingList(tx, actor, type.propertyId, companyToday(actor));
}

/** Rooms given to this person today and not yet clean, for Today. */
export async function myRoomsToClean(tx: Tx, actor: Actor): Promise<number> {
  const rows = await tx
    .select({ status: t.rooms.status })
    .from(t.hkAssignments)
    .innerJoin(t.rooms, eq(t.rooms.id, t.hkAssignments.roomId))
    .where(and(eq(t.hkAssignments.userId, actor.userId), eq(t.hkAssignments.day, companyToday(actor))));
  return rows.filter((r) => r.status === 'dirty' || r.status === 'cleaning').length;
}

/* ---------- Lost and found ---------- */

async function lostViews(tx: Tx, rows: (typeof t.lostItems.$inferSelect)[]): Promise<LostItemView[]> {
  if (!rows.length) return [];
  const roomIds = [...new Set(rows.map((r) => r.roomId).filter((x): x is string => !!x))];
  const rooms = roomIds.length
    ? await tx.select({ id: t.rooms.id, number: t.rooms.number }).from(t.rooms).where(inArray(t.rooms.id, roomIds))
    : [];
  const who = await names(
    tx,
    rows.flatMap((r) => [r.foundBy, r.handledBy]),
  );
  const out: LostItemView[] = [];
  for (const r of rows) {
    let lastGuest: string | null = null;
    if (r.roomId) {
      // The last guest who checked in to the room before the item was found.
      const [s] = await tx
        .select({ name: t.guests.fullName })
        .from(t.stays)
        .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
        .where(
          and(
            eq(t.stays.roomId, r.roomId),
            lte(t.stays.arrival, r.foundAt.toISOString().slice(0, 10)),
            inArray(t.stays.status, ['in_house', 'checked_out']),
          ),
        )
        .orderBy(desc(t.stays.arrival))
        .limit(1);
      lastGuest = s?.name ?? null;
    }
    out.push({
      id: r.id,
      description: r.description,
      roomNumber: rooms.find((x) => x.id === r.roomId)?.number ?? null,
      place: r.place,
      status: r.status as LostStatus,
      foundByName: who.get(r.foundBy) ?? 'Someone',
      foundAt: r.foundAt.toISOString(),
      photo: photoToken(r.photoKey),
      handedTo: r.handedTo,
      handledByName: r.handledBy ? (who.get(r.handledBy) ?? null) : null,
      handledAt: r.handledAt?.toISOString() ?? null,
      note: r.note,
      lastGuest,
    });
  }
  return out;
}

export async function listLost(tx: Tx, actor: Actor, propertyId: string): Promise<LostItemView[]> {
  assertCan(actor, 'housekeeping:lost_found', propertyId);
  const kept = await tx
    .select()
    .from(t.lostItems)
    .where(and(eq(t.lostItems.propertyId, propertyId), eq(t.lostItems.status, 'kept')))
    .orderBy(asc(t.lostItems.foundAt));
  const done = await tx
    .select()
    .from(t.lostItems)
    .where(and(eq(t.lostItems.propertyId, propertyId), inArray(t.lostItems.status, ['returned', 'disposed'])))
    .orderBy(desc(t.lostItems.handledAt))
    .limit(30);
  return lostViews(tx, [...kept, ...done]);
}

export async function recordLost(tx: Tx, actor: Actor, body: z.infer<typeof lostItemBody>): Promise<LostItemView[]> {
  assertCan(actor, 'housekeeping:lost_found', body.propertyId);
  const [again] = await tx.select({ id: t.lostItems.id }).from(t.lostItems).where(eq(t.lostItems.id, body.id));
  if (!again) {
    if (body.roomId) {
      const room = await getRoom(tx, body.roomId);
      if (room.propertyId !== body.propertyId) fail('not_found');
    }
    await tx.insert(t.lostItems).values({
      id: body.id,
      companyId: actor.companyId,
      propertyId: body.propertyId,
      roomId: body.roomId ?? null,
      place: body.place ?? null,
      description: body.description,
      foundBy: actor.userId,
    });
  }
  return listLost(tx, actor, body.propertyId);
}

export async function handleLost(
  tx: Tx,
  actor: Actor,
  id: string,
  status: 'returned' | 'disposed',
  handedTo: string | undefined,
  note: string | undefined,
): Promise<LostItemView[]> {
  const [item] = await tx.select().from(t.lostItems).where(eq(t.lostItems.id, id)).for('update');
  if (!item) fail('not_found');
  assertCan(actor, 'housekeeping:lost_found', item.propertyId);
  if (item.status !== 'kept') fail('bad_request', { status: 'This item was already handed back or thrown away' });
  if (status === 'returned' && !handedTo) fail('bad_request', { handedTo: 'Write who took it' });
  await tx
    .update(t.lostItems)
    .set({ status, handedTo: handedTo ?? null, note: note ?? null, handledBy: actor.userId, handledAt: new Date() })
    .where(eq(t.lostItems.id, id));
  await audit(tx, actor, {
    action: `lost_found.${status}`,
    entity: 'lost_item',
    entityId: id,
    summary: `${item.description}: ${status === 'returned' ? `given to ${handedTo}` : 'thrown away'}`,
  });
  return listLost(tx, actor, item.propertyId);
}
