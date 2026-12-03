import { assertPlanRoom } from './billingService';
import { can, newId, ROOM_HOLDING_STAY_STATUSES, type PropertyView, type z } from '../contracts';
import type {
  buildingBody,
  buildingPatchBody,
  propertyBody,
  propertyPatchBody,
  roomPatchBody,
  roomsBody,
  roomTypeBody,
  roomTypePatchBody,
  wingBody,
  wingPatchBody,
} from '../contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { buildingView, propertyView, roomTypeView, roomView, wingView } from './views';

/**
 * Properties and everything inside them: buildings, wings, room types and rooms.
 * Nothing here is ever deleted: archiving hides it and keeps the history that points at it.
 */

/** The properties this person may see at all (any permission held there). */
export async function visiblePropertyIds(tx: Tx, actor: Actor): Promise<string[]> {
  const rows = await tx.select({ id: t.properties.id }).from(t.properties).where(isNull(t.properties.archivedAt));
  if (actor.access.isOwner || actor.access.everywhere.length) return rows.map((r) => r.id);
  return rows.map((r) => r.id).filter((id) => (actor.access.byProperty[id]?.length ?? 0) > 0);
}

export async function getProperty(tx: Tx, propertyId: string): Promise<typeof t.properties.$inferSelect> {
  const [p] = await tx.select().from(t.properties).where(eq(t.properties.id, propertyId));
  if (!p) fail('not_found');
  return p;
}

export async function listProperties(tx: Tx, actor: Actor, includeArchived = false): Promise<PropertyView[]> {
  const visible = new Set(await visiblePropertyIds(tx, actor));
  const props = (await tx.select().from(t.properties).orderBy(asc(t.properties.createdAt))).filter(
    (p) => (includeArchived && can(actor.access, 'admin:properties')) || visible.has(p.id),
  );
  if (!props.length) return [];
  const ids = props.map((p) => p.id);
  // One query at a time: a transaction runs on one connection.
  const buildings = await tx
    .select()
    .from(t.buildings)
    .where(inArray(t.buildings.propertyId, ids))
    .orderBy(asc(t.buildings.sortOrder), asc(t.buildings.createdAt));
  const roomTypes = await tx
    .select()
    .from(t.roomTypes)
    .where(inArray(t.roomTypes.propertyId, ids))
    .orderBy(asc(t.roomTypes.nightlyRate));
  const rooms = await tx.select().from(t.rooms).where(inArray(t.rooms.propertyId, ids));
  const buildingIds = buildings.map((b) => b.id);
  const wings = buildingIds.length
    ? await tx.select().from(t.wings).where(inArray(t.wings.buildingId, buildingIds)).orderBy(asc(t.wings.createdAt))
    : [];
  const byNumber = (a: { number: string }, b: { number: string }) =>
    a.number.localeCompare(b.number, undefined, { numeric: true });
  return props.map((p) => {
    const pb = buildings.filter((b) => b.propertyId === p.id);
    const pbIds = new Set(pb.map((b) => b.id));
    return propertyView(p, {
      buildings: pb.map(buildingView),
      wings: wings.filter((w) => pbIds.has(w.buildingId)).map(wingView),
      roomTypes: roomTypes.filter((r) => r.propertyId === p.id).map(roomTypeView),
      rooms: rooms
        .filter((r) => r.propertyId === p.id)
        .sort(byNumber)
        .map(roomView),
    });
  });
}

async function one(tx: Tx, actor: Actor, propertyId: string): Promise<PropertyView> {
  const all = await listProperties(tx, actor, true);
  const found = all.find((p) => p.id === propertyId);
  if (!found) fail('not_found');
  return found;
}

export async function createProperty(tx: Tx, actor: Actor, body: z.infer<typeof propertyBody>): Promise<PropertyView> {
  // A new property is a company-wide decision.
  assertCan(actor, 'admin:properties');
  await assertPlanRoom(tx, actor, 'properties', 1);
  const id = body.id ?? newId();
  await tx.insert(t.properties).values({
    id,
    companyId: actor.companyId,
    name: body.name,
    address: body.address ?? null,
    phone: body.phone ?? null,
    settings: body.settings ?? {},
  });
  await tx
    .insert(t.buildings)
    .values({ id: newId(), companyId: actor.companyId, propertyId: id, name: 'Main building' });
  await tx.insert(t.ratePlans).values({
    id: newId(),
    companyId: actor.companyId,
    propertyId: id,
    name: 'Standard rate',
    breakfastIncluded: true,
    isDefault: true,
  });
  await audit(tx, actor, {
    action: 'property.created',
    entity: 'property',
    entityId: id,
    summary: `Property "${body.name}" added`,
  });
  return one(tx, actor, id);
}

export async function updateProperty(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof propertyPatchBody>,
): Promise<PropertyView> {
  assertCan(actor, 'admin:properties', id);
  await getProperty(tx, id);
  await tx
    .update(t.properties)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.address !== undefined ? { address: body.address } : {}),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      ...(body.settings !== undefined ? { settings: body.settings } : {}),
      updatedAt: new Date(),
    })
    .where(eq(t.properties.id, id));
  await audit(tx, actor, {
    action: 'property.changed',
    entity: 'property',
    entityId: id,
    summary: `Property changed: ${Object.keys(body).join(', ')}`,
    details: body.settings ? { settings: body.settings } : {},
  });
  return one(tx, actor, id);
}

export async function archiveProperty(tx: Tx, actor: Actor, id: string, archived: boolean): Promise<PropertyView> {
  assertCan(actor, 'admin:properties');
  await getProperty(tx, id);
  if (archived) {
    const [busy] = await tx
      .select({ id: t.stays.id })
      .from(t.stays)
      .where(and(eq(t.stays.propertyId, id), inArray(t.stays.status, [...ROOM_HOLDING_STAY_STATUSES])))
      .limit(1);
    if (busy) fail('property_has_stays');
  }
  await tx
    .update(t.properties)
    .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(eq(t.properties.id, id));
  await audit(tx, actor, {
    action: archived ? 'property.archived' : 'property.restored',
    entity: 'property',
    entityId: id,
    summary: archived ? 'Property archived' : 'Property restored',
  });
  return one(tx, actor, id);
}

// ---------------------------------------------------------------- buildings and wings

async function buildingOf(tx: Tx, id: string) {
  const [b] = await tx.select().from(t.buildings).where(eq(t.buildings.id, id));
  if (!b) fail('not_found');
  return b;
}

export async function createBuilding(tx: Tx, actor: Actor, body: z.infer<typeof buildingBody>): Promise<PropertyView> {
  assertCan(actor, 'admin:properties', body.propertyId);
  await getProperty(tx, body.propertyId);
  const existing = await tx
    .select({ id: t.buildings.id })
    .from(t.buildings)
    .where(eq(t.buildings.propertyId, body.propertyId));
  await tx.insert(t.buildings).values({
    id: body.id ?? newId(),
    companyId: actor.companyId,
    propertyId: body.propertyId,
    name: body.name,
    sortOrder: existing.length,
  });
  return one(tx, actor, body.propertyId);
}

export async function updateBuilding(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof buildingPatchBody>,
  archived?: boolean,
): Promise<PropertyView> {
  const b = await buildingOf(tx, id);
  assertCan(actor, 'admin:properties', b.propertyId);
  if (archived) {
    const [room] = await tx
      .select({ id: t.rooms.id })
      .from(t.rooms)
      .where(and(eq(t.rooms.buildingId, id), isNull(t.rooms.archivedAt)))
      .limit(1);
    if (room) fail('bad_request', { building: 'Move or archive its rooms first' });
  }
  await tx
    .update(t.buildings)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
      ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
    })
    .where(eq(t.buildings.id, id));
  return one(tx, actor, b.propertyId);
}

export async function createWing(tx: Tx, actor: Actor, body: z.infer<typeof wingBody>): Promise<PropertyView> {
  const b = await buildingOf(tx, body.buildingId);
  assertCan(actor, 'admin:properties', b.propertyId);
  await tx
    .insert(t.wings)
    .values({ id: body.id ?? newId(), companyId: actor.companyId, buildingId: b.id, name: body.name });
  return one(tx, actor, b.propertyId);
}

export async function updateWing(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof wingPatchBody>,
  archived?: boolean,
): Promise<PropertyView> {
  const [w] = await tx.select().from(t.wings).where(eq(t.wings.id, id));
  if (!w) fail('not_found');
  const b = await buildingOf(tx, w.buildingId);
  assertCan(actor, 'admin:properties', b.propertyId);
  if (archived) await tx.update(t.rooms).set({ wingId: null }).where(eq(t.rooms.wingId, id));
  await tx
    .update(t.wings)
    .set({ name: body.name, ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}) })
    .where(eq(t.wings.id, id));
  return one(tx, actor, b.propertyId);
}

// ---------------------------------------------------------------- room types

export async function createRoomType(tx: Tx, actor: Actor, body: z.infer<typeof roomTypeBody>): Promise<PropertyView> {
  assertCan(actor, 'admin:properties', body.propertyId);
  await getProperty(tx, body.propertyId);
  const id = body.id ?? newId();
  await tx.insert(t.roomTypes).values({
    id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    name: body.name,
    nightlyRate: body.nightlyRate,
    maxGuests: body.maxGuests,
    description: body.description ?? null,
    amenities: body.amenities ?? [],
  });
  await audit(tx, actor, {
    action: 'rate.created',
    entity: 'room_type',
    entityId: id,
    summary: `Room type "${body.name}" at ${body.nightlyRate} a night`,
  });
  return one(tx, actor, body.propertyId);
}

export async function updateRoomType(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof roomTypePatchBody>,
  archived?: boolean,
): Promise<PropertyView> {
  const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, id));
  if (!rt) fail('not_found');
  assertCan(actor, 'admin:properties', rt.propertyId);
  if (archived) {
    const [room] = await tx
      .select({ id: t.rooms.id })
      .from(t.rooms)
      .where(and(eq(t.rooms.roomTypeId, id), isNull(t.rooms.archivedAt)))
      .limit(1);
    if (room) fail('bad_request', { roomType: 'Rooms still use this type. Change them first.' });
  }
  await tx
    .update(t.roomTypes)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.nightlyRate !== undefined ? { nightlyRate: body.nightlyRate } : {}),
      ...(body.maxGuests !== undefined ? { maxGuests: body.maxGuests } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.amenities !== undefined ? { amenities: body.amenities } : {}),
      ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
    })
    .where(eq(t.roomTypes.id, id));
  if (body.nightlyRate !== undefined && body.nightlyRate !== rt.nightlyRate) {
    await audit(tx, actor, {
      action: 'rate.changed',
      entity: 'room_type',
      entityId: id,
      summary: `"${rt.name}" rate changed from ${rt.nightlyRate} to ${body.nightlyRate}`,
      details: { from: rt.nightlyRate, to: body.nightlyRate },
    });
  }
  return one(tx, actor, rt.propertyId);
}

// ---------------------------------------------------------------- rooms

export async function createRooms(tx: Tx, actor: Actor, body: z.infer<typeof roomsBody>): Promise<PropertyView> {
  const b = await buildingOf(tx, body.buildingId);
  assertCan(actor, 'admin:properties', b.propertyId);
  const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, body.roomTypeId));
  if (!rt || rt.propertyId !== b.propertyId) fail('bad_request', { roomTypeId: 'Choose a room type of this property' });
  await assertPlanRoom(tx, actor, 'rooms', body.number ? 1 : (body.to ?? 0) - (body.from ?? 0) + 1);
  if (body.wingId) {
    const [w] = await tx.select().from(t.wings).where(eq(t.wings.id, body.wingId));
    if (!w || w.buildingId !== b.id) fail('bad_request', { wingId: 'Choose a wing of this building' });
  }
  const numbers =
    body.number !== undefined
      ? [body.number]
      : Array.from({ length: body.to! - body.from! + 1 }, (_, i) => String(body.from! + i));
  for (const number of numbers) {
    await tx.insert(t.rooms).values({
      id: newId(),
      companyId: actor.companyId,
      propertyId: b.propertyId,
      buildingId: b.id,
      wingId: body.wingId ?? null,
      roomTypeId: rt.id,
      number,
      floor: body.floor ?? null,
    });
  }
  await audit(tx, actor, {
    action: 'rooms.created',
    entity: 'property',
    entityId: b.propertyId,
    summary: numbers.length === 1 ? `Room ${numbers[0]} added` : `Rooms ${numbers[0]} to ${numbers.at(-1)} added`,
  });
  return one(tx, actor, b.propertyId);
}

export async function getRoom(tx: Tx, id: string) {
  const [room] = await tx.select().from(t.rooms).where(eq(t.rooms.id, id));
  if (!room) fail('not_found');
  return room;
}

export async function updateRoom(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof roomPatchBody>,
  archived?: boolean,
): Promise<PropertyView> {
  const room = await getRoom(tx, id);
  assertCan(actor, 'admin:properties', room.propertyId);
  if (body.buildingId) {
    const b = await buildingOf(tx, body.buildingId);
    if (b.propertyId !== room.propertyId) fail('bad_request', { buildingId: 'Choose a building of this property' });
  }
  if (body.roomTypeId) {
    const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, body.roomTypeId));
    if (!rt || rt.propertyId !== room.propertyId)
      fail('bad_request', { roomTypeId: 'Choose a room type of this property' });
  }
  if (archived) {
    const [busy] = await tx
      .select({ id: t.stays.id })
      .from(t.stays)
      .where(and(eq(t.stays.roomId, id), inArray(t.stays.status, [...ROOM_HOLDING_STAY_STATUSES])))
      .limit(1);
    if (busy) fail('property_has_stays');
  }
  await tx
    .update(t.rooms)
    .set({
      ...(body.number !== undefined ? { number: body.number } : {}),
      ...(body.roomTypeId !== undefined ? { roomTypeId: body.roomTypeId } : {}),
      ...(body.wingId !== undefined ? { wingId: body.wingId } : {}),
      ...(body.buildingId !== undefined ? { buildingId: body.buildingId } : {}),
      ...(body.floor !== undefined ? { floor: body.floor } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
      ...(body.amenities !== undefined ? { amenities: body.amenities } : {}),
      ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(t.rooms.id, id));
  return one(tx, actor, room.propertyId);
}
