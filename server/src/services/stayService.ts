import {
  addDays,
  daysBetween,
  type ChargeKind,
  type PaymentMethod,
  type StayDetail,
  type StaySource,
  type StayStatus,
  type StaySummary,
} from '@gh/contracts';
import type { cancelStayBody, checkoutBody, stayBody } from '@gh/contracts';
import type { z } from 'zod';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, companyTime, companyToday, settingsAt } from './context';
import { addChargeLine, balancesOf, folioOf, postDueNights, recordPayment, remainingRoomTotal } from './folioService';
import { guestForStay, guestView } from './guestService';
import { getRoom } from './propertyService';

type StayRow = typeof t.stays.$inferSelect;

export async function getStayRow(tx: Tx, id: string, lock = false): Promise<StayRow> {
  const query = tx.select().from(t.stays).where(eq(t.stays.id, id));
  const [stay] = lock ? await query.for('update') : await query;
  if (!stay) fail('not_found');
  return stay;
}

/** Short views of several stays, with room, guest and balance. */
export async function summaries(tx: Tx, rows: StayRow[]): Promise<StaySummary[]> {
  if (!rows.length) return [];
  const roomRows = await tx
    .select({ id: t.rooms.id, number: t.rooms.number })
    .from(t.rooms)
    .where(inArray(t.rooms.id, [...new Set(rows.map((r) => r.roomId))]));
  const guestRows = await tx
    .select({ id: t.guests.id, fullName: t.guests.fullName, phone: t.guests.phone })
    .from(t.guests)
    .where(inArray(t.guests.id, [...new Set(rows.map((r) => r.guestId))]));
  const balances = await balancesOf(
    tx,
    rows.map((r) => r.id),
  );
  const roomBy = new Map(roomRows.map((r) => [r.id, r.number]));
  const guestBy = new Map(guestRows.map((g) => [g.id, g]));
  return rows.map((s) => ({
    id: s.id,
    propertyId: s.propertyId,
    roomId: s.roomId,
    roomNumber: roomBy.get(s.roomId) ?? '',
    guestId: s.guestId,
    guestName: guestBy.get(s.guestId)?.fullName ?? '',
    guestPhone: guestBy.get(s.guestId)?.phone ?? null,
    status: s.status as StayStatus,
    arrival: s.arrival,
    departure: s.departure,
    adults: s.adults,
    children: s.children,
    nightlyRate: s.nightlyRate,
    breakfastIncluded: s.breakfastIncluded,
    source: s.source as StaySource,
    balance: balances.get(s.id) ?? 0,
    checkedInAt: s.checkedInAt?.toISOString() ?? null,
    checkedOutAt: s.checkedOutAt?.toISOString() ?? null,
  }));
}

export async function stayDetail(tx: Tx, actor: Actor, id: string): Promise<StayDetail> {
  const stay = await getStayRow(tx, id);
  assertCan(actor, 'frontdesk:view', stay.propertyId);
  const [summary] = await summaries(tx, [stay]);
  const [guest] = await tx.select().from(t.guests).where(eq(t.guests.id, stay.guestId));
  const moves = await tx
    .select({ from: t.rooms.number, at: t.stayMoves.at, reason: t.stayMoves.reason })
    .from(t.stayMoves)
    .innerJoin(t.rooms, eq(t.rooms.id, t.stayMoves.fromRoomId))
    .where(eq(t.stayMoves.stayId, id))
    .orderBy(asc(t.stayMoves.at));
  return {
    ...summary!,
    guest: guestView(actor, guest!),
    notes: stay.notes,
    folio: await folioOf(tx, stay),
    movedFrom: moves.map((m) => ({ roomNumber: m.from, at: m.at.toISOString(), reason: m.reason })),
    currency: stay.currency,
  };
}

/** A walk-in check-in, or a reservation for later. */
export async function createStay(tx: Tx, actor: Actor, body: z.infer<typeof stayBody>): Promise<StayDetail> {
  // A repeated offline request: the stay already exists, so answer with it.
  const [already] = await tx.select({ id: t.stays.id }).from(t.stays).where(eq(t.stays.id, body.id));
  if (already) return stayDetail(tx, actor, body.id);

  const room = await getRoom(tx, body.roomId);
  if (room.archivedAt) fail('not_found');
  assertCan(actor, body.checkInNow ? 'frontdesk:checkin' : 'frontdesk:reserve', room.propertyId);
  const settings = await settingsAt(tx, actor, room.propertyId);
  const today = await businessDay(tx, actor, room.propertyId);

  if (body.departure <= body.arrival) fail('bad_request', { departure: 'Leaving must be after arriving' });
  if (daysBetween(body.arrival, body.departure) > 365)
    fail('bad_request', { departure: 'A stay can be at most a year' });
  if (body.checkInNow) {
    // A guest checking in now arrives today; a stay that began last night (after midnight) may start yesterday.
    if (body.arrival > today || body.arrival < addDays(today, -1))
      fail('bad_request', { arrival: 'A guest checking in now arrives today' });
    if (room.status === 'out_of_order') fail('room_out_of_order');
  } else if (body.arrival < companyToday(actor)) {
    fail('bad_request', { arrival: 'A reservation can not start in the past' });
  }

  const [roomType] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, room.roomTypeId));
  let nightlyRate = roomType!.nightlyRate;
  if (body.nightlyRate !== undefined && body.nightlyRate !== nightlyRate) {
    assertCan(actor, 'frontdesk:discount', room.propertyId);
    nightlyRate = body.nightlyRate;
  }
  if (body.adults + body.children > roomType!.maxGuests + 2) {
    fail('bad_request', { adults: `This room takes ${roomType!.maxGuests} guests` });
  }

  if (body.checkInNow && settings.depositRequired) {
    // The deposit rule from Settings: part of the first night paid with the check-in.
    const deposit = Math.ceil((nightlyRate * settings.depositPercent) / 100);
    if ((body.payment?.amount ?? 0) < deposit) fail('deposit_required', { payment: `At least ${deposit}` });
  }
  const guest = await guestForStay(tx, actor, { guestId: body.guestId, guest: body.guest });
  if (body.checkInNow && settings.requireGuestId && !guest.idNumber)
    fail('guest_id_required', { 'guest.idNumber': "Enter the guest's ID number" });

  const now = new Date();
  await tx.insert(t.stays).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: room.propertyId,
    roomId: room.id,
    guestId: guest.id,
    status: body.checkInNow ? 'in_house' : 'reserved',
    arrival: body.arrival,
    departure: body.departure,
    adults: body.adults,
    children: body.children,
    nightlyRate,
    breakfastIncluded: body.breakfastIncluded ?? settings.breakfastIncluded,
    source: body.source,
    notes: body.notes ?? null,
    currency: actor.company.currency,
    checkedInAt: body.checkInNow ? now : null,
    checkedInBy: body.checkInNow ? actor.userId : null,
    createdBy: actor.userId,
  });
  const stay = await getStayRow(tx, body.id);
  if (body.checkInNow) await postDueNights(tx, actor, stay, today);
  if (nightlyRate !== roomType!.nightlyRate) {
    await audit(tx, actor, {
      action: 'stay.rate',
      entity: 'stay',
      entityId: stay.id,
      summary: `Room ${room.number} given at ${nightlyRate} a night instead of ${roomType!.nightlyRate}`,
      details: { from: roomType!.nightlyRate, to: nightlyRate },
    });
  }
  if (body.payment) {
    await recordPayment(tx, actor, {
      ...body.payment,
      propertyId: room.propertyId,
      stayId: stay.id,
      currency: stay.currency,
      memo: `Payment from ${guest.fullName}, room ${room.number}`,
    });
  }
  return stayDetail(tx, actor, stay.id);
}

/** A reservation's guest arrives. */
export async function checkIn(tx: Tx, actor: Actor, id: string, idNumber?: string): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:checkin', stay.propertyId);
  if (stay.status === 'in_house') return stayDetail(tx, actor, id);
  if (stay.status !== 'reserved') fail('stay_wrong_status');
  const today = await businessDay(tx, actor, stay.propertyId);
  if (stay.arrival > today)
    fail('bad_request', { arrival: 'This reservation starts on a later day. Change its dates first.' });
  const room = await getRoom(tx, stay.roomId);
  if (room.status === 'out_of_order') fail('room_out_of_order');
  const settings = await settingsAt(tx, actor, stay.propertyId);
  const [guest] = await tx.select().from(t.guests).where(eq(t.guests.id, stay.guestId));
  if (idNumber && !guest!.idNumber) {
    await tx
      .update(t.guests)
      .set({ idNumber, idType: guest!.idType ?? 'national_id', updatedAt: new Date() })
      .where(eq(t.guests.id, guest!.id));
  } else if (settings.requireGuestId && !guest!.idNumber) {
    fail('guest_id_required', { idNumber: "Enter the guest's ID number" });
  }
  await tx
    .update(t.stays)
    .set({ status: 'in_house', checkedInAt: new Date(), checkedInBy: actor.userId, updatedAt: new Date() })
    .where(eq(t.stays.id, id));
  await postDueNights(tx, actor, { ...stay, status: 'in_house' }, today);
  return stayDetail(tx, actor, id);
}

export async function extendStay(tx: Tx, actor: Actor, id: string, departure: string): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, stay.status === 'reserved' ? 'frontdesk:reserve' : 'frontdesk:checkin', stay.propertyId);
  if (stay.status !== 'in_house' && stay.status !== 'reserved') fail('stay_wrong_status');
  if (departure <= stay.arrival) fail('bad_request', { departure: 'Leaving must be after arriving' });
  const today = companyToday(actor);
  if (stay.status === 'in_house' && departure < today)
    fail('bad_request', { departure: 'Use check-out for a guest leaving today' });
  // Nights already on the bill stay on it; shortening never removes a posted night.
  await tx.update(t.stays).set({ departure, updatedAt: new Date() }).where(eq(t.stays.id, id));
  await audit(tx, actor, {
    action: 'stay.dates',
    entity: 'stay',
    entityId: id,
    summary: `Departure changed from ${stay.departure} to ${departure}`,
  });
  return stayDetail(tx, actor, id);
}

export async function moveStay(
  tx: Tx,
  actor: Actor,
  id: string,
  roomId: string,
  reason: string,
  keepRate: boolean,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:checkin', stay.propertyId);
  if (stay.status !== 'in_house' && stay.status !== 'reserved') fail('stay_wrong_status');
  if (roomId === stay.roomId) return stayDetail(tx, actor, id);
  const to = await getRoom(tx, roomId);
  if (to.propertyId !== stay.propertyId || to.archivedAt)
    fail('bad_request', { roomId: 'Choose a room in the same property' });
  if (to.status === 'out_of_order') fail('room_out_of_order');
  let nightlyRate = stay.nightlyRate;
  if (!keepRate) {
    const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, to.roomTypeId));
    nightlyRate = rt!.nightlyRate;
  }
  await tx.update(t.stays).set({ roomId, nightlyRate, updatedAt: new Date() }).where(eq(t.stays.id, id));
  await tx.insert(t.stayMoves).values({
    id: crypto.randomUUID(),
    companyId: actor.companyId,
    stayId: id,
    fromRoomId: stay.roomId,
    toRoomId: roomId,
    reason,
    byUserId: actor.userId,
  });
  if (stay.status === 'in_house') await setRoomStatus(tx, actor, stay.roomId, 'dirty', 'Guest moved to another room');
  return stayDetail(tx, actor, id);
}

export async function changeRate(
  tx: Tx,
  actor: Actor,
  id: string,
  nightlyRate: number,
  reason: string,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:discount', stay.propertyId);
  if (stay.status !== 'in_house' && stay.status !== 'reserved') fail('stay_wrong_status');
  await tx.update(t.stays).set({ nightlyRate, updatedAt: new Date() }).where(eq(t.stays.id, id));
  await audit(tx, actor, {
    action: 'stay.rate',
    entity: 'stay',
    entityId: id,
    summary: `Nightly rate changed from ${stay.nightlyRate} to ${nightlyRate}: ${reason}`,
    details: { from: stay.nightlyRate, to: nightlyRate, reason },
  });
  return stayDetail(tx, actor, id);
}

export async function checkOut(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof checkoutBody>,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:checkout', stay.propertyId);
  if (stay.status === 'checked_out') return stayDetail(tx, actor, id);
  if (stay.status !== 'in_house') fail('stay_wrong_status');
  const today = await businessDay(tx, actor, stay.propertyId);
  const settings = await settingsAt(tx, actor, stay.propertyId);

  // Leaving early: the stay ends today (a same-day stay still counts one night).
  const departure = stay.departure > today ? (today > stay.arrival ? today : addDays(stay.arrival, 1)) : stay.departure;
  const ending = { ...stay, departure };
  if (departure !== stay.departure) await tx.update(t.stays).set({ departure }).where(eq(t.stays.id, id));
  await postDueNights(tx, actor, ending, addDays(departure, -1));

  if (body.lateFee && settings.lateCheckoutFee > 0) {
    await addChargeLine(tx, actor, ending, {
      kind: 'late_checkout',
      description: `Late check-out (after ${settings.checkOutTime})`,
      quantity: 1,
      unitPrice: settings.lateCheckoutFee,
      settings,
    });
  }

  const balance = (await balancesOf(tx, [id])).get(id) ?? 0;
  if (balance > 0) {
    if (!body.allowBalance) fail('balance_due', { balance: String(balance) });
    assertCan(actor, 'frontdesk:discount', stay.propertyId);
    if (!body.reason) fail('bad_request', { reason: 'Say why the guest may leave owing money' });
    await audit(tx, actor, {
      action: 'stay.left_owing',
      entity: 'stay',
      entityId: id,
      summary: `Guest left owing ${balance}: ${body.reason}`,
      details: { balance },
    });
  }
  await tx
    .update(t.stays)
    .set({ status: 'checked_out', checkedOutAt: new Date(), checkedOutBy: actor.userId, updatedAt: new Date() })
    .where(eq(t.stays.id, id));
  await setRoomStatus(tx, actor, stay.roomId, 'dirty', 'Guest checked out');
  return stayDetail(tx, actor, id);
}

export async function cancelStay(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof cancelStayBody>,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:reserve', stay.propertyId);
  if (stay.status !== 'reserved') fail('stay_wrong_status');
  await tx
    .update(t.stays)
    .set({
      status: body.noShow ? 'no_show' : 'cancelled',
      cancelledAt: new Date(),
      cancelReason: body.reason,
      updatedAt: new Date(),
    })
    .where(eq(t.stays.id, id));
  await audit(tx, actor, {
    action: body.noShow ? 'stay.no_show' : 'stay.cancelled',
    entity: 'stay',
    entityId: id,
    summary: `${body.noShow ? 'No show' : 'Reservation cancelled'}: ${body.reason}`,
  });
  return stayDetail(tx, actor, id);
}

/** Changes a room's cleaning state and keeps a record of who did it. */
export async function setRoomStatus(
  tx: Tx,
  actor: Actor,
  roomId: string,
  status: string,
  note: string | null,
): Promise<void> {
  // Without the Housekeeping module nobody marks rooms clean, so rooms are not marked dirty.
  if (status === 'dirty' && !actor.access.modules.includes('housekeeping')) return;
  const room = await getRoom(tx, roomId);
  if (room.status === status) return;
  await tx.update(t.rooms).set({ status, updatedAt: new Date() }).where(eq(t.rooms.id, roomId));
  await tx.insert(t.roomStatusLog).values({
    id: crypto.randomUUID(),
    companyId: actor.companyId,
    roomId,
    fromStatus: room.status,
    toStatus: status,
    note,
    byUserId: actor.userId,
  });
}

/** Whether a late check-out fee would apply right now, for the check-out panel. */
export async function lateCheckoutDue(tx: Tx, actor: Actor, stay: StayRow): Promise<boolean> {
  const settings = await settingsAt(tx, actor, stay.propertyId);
  if (settings.lateCheckoutFee <= 0 || stay.departure !== companyToday(actor)) return false;
  const [h, m] = settings.checkOutTime.split(':').map(Number) as [number, number];
  const [nh, nm] = companyTime(actor).split(':').map(Number) as [number, number];
  return nh * 60 + nm > h * 60 + m + settings.lateCheckoutGraceMinutes;
}

/** A charge added by hand at the desk (food, drinks, laundry...). */
export async function addManualCharge(
  tx: Tx,
  actor: Actor,
  stayId: string,
  body: { id: string; kind: ChargeKind; description: string; quantity: number; unitAmount: number },
): Promise<StayDetail> {
  const stay = await getStayRow(tx, stayId, true);
  assertCan(actor, 'frontdesk:charge', stay.propertyId);
  if (stay.status !== 'in_house') fail('stay_wrong_status');
  const [again] = await tx.select({ id: t.charges.id }).from(t.charges).where(eq(t.charges.id, body.id));
  if (!again) {
    await addChargeLine(tx, actor, stay, {
      id: body.id,
      kind: body.kind,
      description: body.description,
      quantity: body.quantity,
      unitPrice: body.unitAmount,
    });
  }
  return stayDetail(tx, actor, stay.id);
}

/**
 * A payment on a stay's bill. The guest may pay ahead for nights still to come, but never
 * more than the whole stay will cost.
 */
export async function payStay(
  tx: Tx,
  actor: Actor,
  body: {
    id: string;
    stayId?: string | undefined;
    method: PaymentMethod;
    amount: number;
    reference?: string | undefined;
  },
): Promise<StayDetail> {
  const [again] = await tx.select({ id: t.payments.id }).from(t.payments).where(eq(t.payments.id, body.id));
  if (again) return stayDetail(tx, actor, body.stayId!);
  const stay = await getStayRow(tx, body.stayId!, true);
  if (stay.status === 'cancelled' || stay.status === 'no_show') fail('stay_wrong_status');
  const balance = (await balancesOf(tx, [stay.id])).get(stay.id) ?? 0;
  const still = balance + (await remainingRoomTotal(tx, stay));
  if (body.amount > still) fail('overpayment', { amount: `At most ${still}` });
  const [guest] = await tx.select({ name: t.guests.fullName }).from(t.guests).where(eq(t.guests.id, stay.guestId));
  const room = await getRoom(tx, stay.roomId);
  await recordPayment(tx, actor, {
    id: body.id,
    propertyId: stay.propertyId,
    stayId: stay.id,
    method: body.method,
    amount: body.amount,
    reference: body.reference,
    currency: stay.currency,
    memo: `Payment from ${guest?.name ?? 'guest'}, room ${room.number}`,
  });
  return stayDetail(tx, actor, stay.id);
}

/** Stays of a property: in the house, reservations, or past ones, with a name search. */
export async function listStays(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  status: 'reserved' | 'in_house' | 'checked_out' | 'all',
  q: string,
): Promise<StaySummary[]> {
  assertCan(actor, 'frontdesk:view', propertyId);
  const term = q.trim().replace(/[%_]/g, '');
  const rows = await tx
    .select({ stay: t.stays })
    .from(t.stays)
    .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
    .where(
      and(
        eq(t.stays.propertyId, propertyId),
        ...(status === 'all' ? [] : [eq(t.stays.status, status)]),
        ...(term ? [sql`(${t.guests.fullName} ilike ${`%${term}%`} or ${t.guests.phone} ilike ${`%${term}%`})`] : []),
      ),
    )
    .orderBy(status === 'reserved' ? asc(t.stays.arrival) : desc(t.stays.arrival))
    .limit(200);
  return summaries(
    tx,
    rows.map((r) => r.stay),
  );
}
