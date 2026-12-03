import {
  CANCELLATION_CHARGE_LABEL,
  formatMoney,
  type CancellationCharge,
  type CancellationTerms,
  type RulesMethod,
} from '../contracts';
import {
  addDays,
  can,
  daysBetween,
  nightsOf,
  type ChargeKind,
  type PaymentMethod,
  type StayDetail,
  type StaySource,
  type StayStatus,
  type StaySummary,
} from '../contracts';
import { notify } from './notifyService';
import type {
  cancelStayBody,
  checkoutBody,
  rescheduleBody,
  rulesAcceptance,
  Settings,
  stayBody,
  stayGuestBody,
} from '../contracts';
import type { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, companyTime, companyToday, settingsAt } from './context';
import {
  addChargeLine,
  balancesOf,
  folioOf,
  moveToAccount,
  postDueNights,
  recordPayment,
  remainingRoomTotal,
} from './folioService';
import { guestForStay, guestView } from './guestService';
import { getRoom } from './propertyService';
import { defaultPlan, nightPrices, priceNights, ratePlanOf, writeStayNights } from './rateService';
import { photoToken } from './views';

/**
 * STAYS: a guest in one room for some nights. Walk-ins, reservations, check-in, moves,
 * date changes, prices, check-out and cancellation. Every price comes from rateService.
 */

type StayRow = typeof t.stays.$inferSelect;

export async function getStayRow(tx: Tx, id: string, lock = false): Promise<StayRow> {
  const query = tx.select().from(t.stays).where(eq(t.stays.id, id));
  const [stay] = lock ? await query.for('update') : await query;
  if (!stay) fail('not_found');
  return stay;
}

/** Short views of several stays, with room, guest, group, account, rate and balance. */
export async function summaries(tx: Tx, rows: StayRow[]): Promise<StaySummary[]> {
  if (!rows.length) return [];
  const uniq = <T>(xs: (T | null)[]) => [...new Set(xs.filter((x): x is T => x !== null))];
  const roomRows = await tx
    .select({ id: t.rooms.id, number: t.rooms.number })
    .from(t.rooms)
    .where(inArray(t.rooms.id, uniq(rows.map((r) => r.roomId))));
  const guestRows = await tx
    .select({
      id: t.guests.id,
      fullName: t.guests.fullName,
      phone: t.guests.phone,
      photoKey: t.guests.photoKey,
      vip: t.guests.vip,
    })
    .from(t.guests)
    .where(inArray(t.guests.id, uniq(rows.map((r) => r.guestId))));
  const bookingIds = uniq(rows.map((r) => r.bookingId));
  const bookingRows = bookingIds.length
    ? await tx
        .select({ id: t.bookings.id, name: t.bookings.name })
        .from(t.bookings)
        .where(inArray(t.bookings.id, bookingIds))
    : [];
  const accountIds = uniq(rows.map((r) => r.accountId));
  const accountRows = accountIds.length
    ? await tx
        .select({ id: t.accounts.id, name: t.accounts.name })
        .from(t.accounts)
        .where(inArray(t.accounts.id, accountIds))
    : [];
  const planIds = uniq(rows.map((r) => r.ratePlanId));
  const planRows = planIds.length
    ? await tx
        .select({ id: t.ratePlans.id, name: t.ratePlans.name })
        .from(t.ratePlans)
        .where(inArray(t.ratePlans.id, planIds))
    : [];
  const balances = await balancesOf(
    tx,
    rows.map((r) => r.id),
  );
  const roomBy = new Map(roomRows.map((r) => [r.id, r.number]));
  const guestBy = new Map(guestRows.map((g) => [g.id, g]));
  const name = (list: { id: string; name: string }[], id: string | null) =>
    id ? (list.find((x) => x.id === id)?.name ?? null) : null;
  return rows.map((s) => {
    const g = guestBy.get(s.guestId);
    return {
      id: s.id,
      propertyId: s.propertyId,
      roomId: s.roomId,
      roomNumber: roomBy.get(s.roomId) ?? '',
      guestId: s.guestId,
      guestName: g?.fullName ?? '',
      guestPhone: g?.phone ?? null,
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
      bookingId: s.bookingId,
      bookingName: name(bookingRows, s.bookingId),
      accountId: s.accountId,
      accountName: name(accountRows, s.accountId),
      ratePlanId: s.ratePlanId,
      ratePlanName: name(planRows, s.ratePlanId),
      manualRate: s.manualRate,
      guestPhoto: photoToken(g?.photoKey),
      vip: g?.vip ?? false,
    };
  });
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
  const room = await getRoom(tx, stay.roomId);
  const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, room.roomTypeId));
  const prices = await nightPrices(tx, stay.id);
  const folio = await folioOf(tx, stay);
  const posted = new Map(folio.charges.filter((c) => c.night && !c.voidedAt).map((c) => [c.night!, c.amount]));
  return {
    ...summary!,
    guest: guestView(actor, guest!),
    notes: stay.notes,
    folio,
    movedFrom: moves.map((m) => ({ roomNumber: m.from, at: m.at.toISOString(), reason: m.reason })),
    currency: stay.currency,
    nightPrices: nightsOf(stay.arrival, stay.departure).map((night) => ({
      night,
      amount: posted.get(night) ?? prices.get(night) ?? stay.nightlyRate,
    })),
    roomTypeName: rt?.name ?? '',
    roomPhoto: photoToken(room.photoKey ?? rt?.photoKey),
    rules: stay.rulesAcceptedAt
      ? {
          method: stay.rulesMethod as RulesMethod,
          signedName: stay.rulesSignedName,
          acceptedAt: stay.rulesAcceptedAt.toISOString(),
          signature: photoToken(stay.signatureKey),
        }
      : null,
  };
}

async function checkAccount(tx: Tx, accountId: string | undefined | null): Promise<string | null> {
  if (!accountId) return null;
  const [account] = await tx.select().from(t.accounts).where(eq(t.accounts.id, accountId));
  if (!account || account.archivedAt) fail('bad_request', { accountId: 'Choose a company account' });
  return account.id;
}

export interface NewStayOptions {
  bookingId?: string;
  /** Skip the guest ID rule (a group's rooms get their guests' IDs at check-in). */
  skipIdRule?: boolean;
}

type RulesAcceptance = z.infer<typeof rulesAcceptance>;

/**
 * The house rules at check-in. Accepting by email needs the guest's address (the email itself
 * is sent after the answer, by the screen, so it can say truthfully whether it went). When the
 * property requires the rules and has some, check-in waits for an acceptance.
 */
export function checkRules(
  settings: Settings,
  guest: { email: string | null },
  rules: RulesAcceptance | undefined,
  alreadyAccepted: boolean,
): void {
  if (rules?.method === 'email' && !guest.email) fail('rules_email_needs_address');
  if (!rules && !alreadyAccepted && settings.houseRulesRequired && settings.houseRules.trim())
    fail('rules_not_accepted');
}

function rulesColumns(rules: RulesAcceptance | undefined, at: Date) {
  if (!rules) return {};
  return {
    rulesMethod: rules.method,
    rulesSignedName: rules.method === 'email' ? null : (rules.signedName ?? null),
    rulesAcceptedAt: at,
  };
}

/** A walk-in check-in, or a reservation for later. */
export async function createStay(
  tx: Tx,
  actor: Actor,
  body: z.infer<typeof stayBody>,
  options: NewStayOptions = {},
): Promise<StayDetail> {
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
  if (body.adults + body.children > roomType!.maxGuests + 2)
    fail('bad_request', { adults: `This room takes ${roomType!.maxGuests} guests` });

  const plan = body.ratePlanId
    ? await ratePlanOf(tx, body.ratePlanId, room.propertyId)
    : await defaultPlan(tx, room.propertyId);
  const priced = await priceNights(tx, room.roomTypeId, plan, nightsOf(body.arrival, body.departure));
  const mayDiscount = can(actor.access, 'frontdesk:discount', room.propertyId);
  if (priced.nights.length < priced.minNights && !mayDiscount)
    fail('min_stay', { departure: `At least ${priced.minNights} nights` });
  const firstPrice = priced.nights[0]?.amount ?? roomType!.nightlyRate;
  const manual = body.nightlyRate !== undefined && priced.nights.some((n) => n.amount !== body.nightlyRate);
  if (manual) assertCan(actor, 'frontdesk:discount', room.propertyId);
  const nightlyRate = manual ? body.nightlyRate! : firstPrice;

  const accountId = await checkAccount(tx, body.accountId);
  const guest = await guestForStay(tx, actor, { guestId: body.guestId, guest: body.guest });
  if (guest.blocked) fail('guest_blocked');
  if (body.checkInNow && settings.requireGuestId && !guest.idNumber && !options.skipIdRule) {
    fail('guest_id_required', { 'guest.idNumber': "Enter the guest's ID number" });
  }
  if (body.checkInNow && !options.skipIdRule) checkRules(settings, guest, body.rules, false);
  if (body.checkInNow && settings.depositRequired) {
    // The deposit rule from Settings: part of the first night paid with the check-in.
    const deposit = Math.ceil(((manual ? nightlyRate : firstPrice) * settings.depositPercent) / 100);
    if ((body.payment?.amount ?? 0) < deposit && !accountId)
      fail('deposit_required', { payment: `At least ${deposit}` });
  }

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
    manualRate: manual,
    ratePlanId: plan?.id ?? null,
    bookingId: options.bookingId ?? null,
    accountId,
    breakfastIncluded: body.breakfastIncluded ?? plan?.breakfastIncluded ?? settings.breakfastIncluded,
    source: body.source,
    notes: body.notes ?? null,
    currency: actor.company.currency,
    checkedInAt: body.checkInNow ? now : null,
    checkedInBy: body.checkInNow ? actor.userId : null,
    ...rulesColumns(body.rules, now),
    createdBy: actor.userId,
  });
  const stay = await getStayRow(tx, body.id);
  await writeStayNights(tx, actor, stay);
  if (body.checkInNow) await postDueNights(tx, actor, stay, today);
  if (manual) {
    await audit(tx, actor, {
      action: 'stay.rate',
      entity: 'stay',
      entityId: stay.id,
      summary: `Room ${room.number} given at ${nightlyRate} a night instead of ${firstPrice}`,
      details: { from: firstPrice, to: nightlyRate },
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
export async function checkIn(
  tx: Tx,
  actor: Actor,
  id: string,
  idNumber?: string,
  rules?: RulesAcceptance,
): Promise<StayDetail> {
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
  if (guest!.blocked) fail('guest_blocked');
  if (idNumber && !guest!.idNumber) {
    await tx
      .update(t.guests)
      .set({ idNumber, idType: guest!.idType ?? 'national_id', updatedAt: new Date() })
      .where(eq(t.guests.id, guest!.id));
  } else if (settings.requireGuestId && !guest!.idNumber) {
    fail('guest_id_required', { idNumber: "Enter the guest's ID number" });
  }
  checkRules(settings, guest!, rules, Boolean(stay.rulesAcceptedAt));
  const now = new Date();
  await tx
    .update(t.stays)
    .set({
      status: 'in_house',
      checkedInAt: now,
      checkedInBy: actor.userId,
      ...(rules ? rulesColumns(rules, now) : {}),
      updatedAt: now,
    })
    .where(eq(t.stays.id, id));
  await postDueNights(tx, actor, { ...stay, status: 'in_house' }, today);
  return stayDetail(tx, actor, id);
}

export async function extendStay(tx: Tx, actor: Actor, id: string, departure: string): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, stay.status === 'reserved' ? 'frontdesk:reserve' : 'frontdesk:checkin', stay.propertyId);
  if (stay.status !== 'in_house' && stay.status !== 'reserved') fail('stay_wrong_status');
  if (departure <= stay.arrival) fail('bad_request', { departure: 'Leaving must be after arriving' });
  if (daysBetween(stay.arrival, departure) > 365) fail('bad_request', { departure: 'A stay can be at most a year' });
  const today = companyToday(actor);
  if (stay.status === 'in_house' && departure < today)
    fail('bad_request', { departure: 'Use check-out for a guest leaving today' });
  // Nights already on the bill stay on it; shortening never removes a posted night.
  await tx.update(t.stays).set({ departure, updatedAt: new Date() }).where(eq(t.stays.id, id));
  await writeStayNights(tx, actor, { ...stay, departure }, departure < stay.departure ? departure : stay.departure);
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
  await tx.update(t.stays).set({ roomId, updatedAt: new Date() }).where(eq(t.stays.id, id));
  if (!keepRate && !stay.manualRate) {
    // Nights not yet on the bill take the new room's price.
    const from = stay.status === 'in_house' ? await businessDay(tx, actor, stay.propertyId) : stay.arrival;
    await writeStayNights(tx, actor, { ...stay, roomId }, from);
  }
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
  await tx.update(t.stays).set({ nightlyRate, manualRate: true, updatedAt: new Date() }).where(eq(t.stays.id, id));
  const from = stay.status === 'in_house' ? await businessDay(tx, actor, stay.propertyId) : stay.arrival;
  await writeStayNights(tx, actor, { ...stay, nightlyRate, manualRate: true }, from);
  await audit(tx, actor, {
    action: 'stay.rate',
    entity: 'stay',
    entityId: id,
    summary: `Nightly rate changed from ${stay.nightlyRate} to ${nightlyRate}: ${reason}`,
    details: { from: stay.nightlyRate, to: nightlyRate, reason },
  });
  return stayDetail(tx, actor, id);
}

/**
 * A drag on the calendar: a reservation to another room and/or other dates, or a guest in
 * the house to another room and/or a new leaving day (their arrival can not change).
 */
export async function reschedule(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof rescheduleBody>,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  if (stay.status === 'in_house') {
    if (body.arrival !== stay.arrival)
      fail('bad_request', { arrival: 'A guest already in the house keeps their arrival day' });
    if (body.roomId !== stay.roomId)
      await moveStay(tx, actor, id, body.roomId, body.reason || 'Moved on the calendar', true);
    if (body.departure !== stay.departure) await extendStay(tx, actor, id, body.departure);
    return stayDetail(tx, actor, id);
  }
  if (stay.status !== 'reserved') fail('stay_wrong_status');
  assertCan(actor, 'frontdesk:reserve', stay.propertyId);
  if (body.departure <= body.arrival) fail('bad_request', { departure: 'Leaving must be after arriving' });
  if (body.arrival < companyToday(actor)) fail('bad_request', { arrival: 'A reservation can not start in the past' });
  const room = await getRoom(tx, body.roomId);
  if (room.propertyId !== stay.propertyId || room.archivedAt)
    fail('bad_request', { roomId: 'Choose a room in the same property' });
  if (room.status === 'out_of_order' && body.arrival <= companyToday(actor)) fail('room_out_of_order');
  const plan = stay.ratePlanId ? await ratePlanOf(tx, stay.ratePlanId, stay.propertyId) : null;
  const priced = await priceNights(tx, room.roomTypeId, plan, nightsOf(body.arrival, body.departure));
  if (priced.nights.length < priced.minNights && !can(actor.access, 'frontdesk:discount', stay.propertyId)) {
    fail('min_stay', { departure: `At least ${priced.minNights} nights` });
  }
  await tx
    .update(t.stays)
    .set({ roomId: body.roomId, arrival: body.arrival, departure: body.departure, updatedAt: new Date() })
    .where(eq(t.stays.id, id));
  const next = { ...stay, roomId: body.roomId, arrival: body.arrival, departure: body.departure };
  if (!stay.manualRate) {
    const first = priced.nights[0]?.amount ?? stay.nightlyRate;
    await tx.update(t.stays).set({ nightlyRate: first }).where(eq(t.stays.id, id));
  }
  await writeStayNights(tx, actor, next, body.arrival);
  if (body.roomId !== stay.roomId) {
    await tx.insert(t.stayMoves).values({
      id: crypto.randomUUID(),
      companyId: actor.companyId,
      stayId: id,
      fromRoomId: stay.roomId,
      toRoomId: body.roomId,
      reason: body.reason || 'Moved on the calendar',
      byUserId: actor.userId,
    });
  }
  await audit(tx, actor, {
    action: 'stay.rescheduled',
    entity: 'stay',
    entityId: id,
    summary: `Reservation moved to room ${room.number}, ${body.arrival} to ${body.departure}`,
  });
  return stayDetail(tx, actor, id);
}

/** Gives a stay another guest (for example a group room booked under the organiser's name). */
export async function setStayGuest(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof stayGuestBody>,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:checkin', stay.propertyId);
  if (stay.status !== 'reserved' && stay.status !== 'in_house') fail('stay_wrong_status');
  const guest = await guestForStay(tx, actor, { guestId: body.guestId, guest: body.guest });
  if (guest.blocked) fail('guest_blocked');
  await tx.update(t.stays).set({ guestId: guest.id, updatedAt: new Date() }).where(eq(t.stays.id, id));
  return stayDetail(tx, actor, id);
}

/** What a company account owes now. */
export async function accountOwes(tx: Tx, accountId: string): Promise<number> {
  const [billed] = await tx
    .select({ s: sql<number>`coalesce(sum(${t.payments.amount}), 0)::float8` })
    .from(t.payments)
    .where(and(eq(t.payments.accountId, accountId), isNull(t.payments.voidedAt)));
  const [paid] = await tx
    .select({ s: sql<number>`coalesce(sum(${t.accountPayments.amount}), 0)::float8` })
    .from(t.accountPayments)
    .where(and(eq(t.accountPayments.accountId, accountId), isNull(t.accountPayments.voidedAt)));
  return Number(billed?.s ?? 0) - Number(paid?.s ?? 0);
}

/** Sends a stay's remaining bill to its company account, keeping to the credit limit. */
export async function billToAccount(tx: Tx, actor: Actor, stay: StayRow, amount: number): Promise<void> {
  if (!stay.accountId) fail('no_account');
  const [account] = await tx.select().from(t.accounts).where(eq(t.accounts.id, stay.accountId));
  if (account!.creditLimit > 0 && (await accountOwes(tx, account!.id)) + amount > account!.creditLimit) {
    assertCan(actor, 'frontdesk:discount', stay.propertyId);
  }
  const [guest] = await tx.select({ name: t.guests.fullName }).from(t.guests).where(eq(t.guests.id, stay.guestId));
  const room = await getRoom(tx, stay.roomId);
  await moveToAccount(
    tx,
    actor,
    stay,
    stay.accountId,
    amount,
    `${guest?.name ?? 'Guest'}, room ${room.number}, ${stay.arrival} to ${stay.departure}`,
  );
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
  if (departure !== stay.departure) {
    await tx.update(t.stays).set({ departure }).where(eq(t.stays.id, id));
    await writeStayNights(tx, actor, ending, departure);
  }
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

  let balance = (await balancesOf(tx, [id])).get(id) ?? 0;
  if (balance > 0 && body.toAccount) {
    await billToAccount(tx, actor, ending, balance);
    balance = 0;
  }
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
    await notify(tx, actor, {
      permission: 'money:reports',
      propertyId: stay.propertyId,
      kind: 'left_owing',
      title: `A guest left owing ${formatMoney(balance, actor.company.currency)}`,
      body: `Checked out by ${actor.userName}: ${body.reason}`,
      link: `/frontdesk?stay=${id}`,
    });
  }
  await tx
    .update(t.stays)
    .set({ status: 'checked_out', checkedOutAt: new Date(), checkedOutBy: actor.userId, updatedAt: new Date() })
    .where(eq(t.stays.id, id));
  await setRoomStatus(tx, actor, stay.roomId, 'dirty', 'Guest checked out');
  return stayDetail(tx, actor, id);
}

/**
 * What cancelling this reservation costs now. A non-refundable rate costs the whole stay; a
 * guest who never came pays the no-show charge; otherwise the cancellation is free until the
 * owner's number of hours before check-in time on the arrival day, then the late charge.
 */
export async function cancellationTerms(tx: Tx, actor: Actor, id: string, noShow: boolean): Promise<CancellationTerms> {
  const stay = await getStayRow(tx, id);
  assertCan(actor, 'frontdesk:reserve', stay.propertyId);
  if (stay.status !== 'reserved') fail('stay_wrong_status');
  return termsOf(tx, actor, stay, noShow);
}

async function termsOf(tx: Tx, actor: Actor, stay: StayRow, noShow: boolean): Promise<CancellationTerms> {
  const settings = await settingsAt(tx, actor, stay.propertyId);
  const prices = await nightPrices(tx, stay.id);
  const nights = nightsOf(stay.arrival, stay.departure).map((n) => prices.get(n) ?? stay.nightlyRate);
  const amountFor = (charge: CancellationCharge) =>
    charge === 'whole_stay' ? nights.reduce((a, b) => a + b, 0) : charge === 'first_night' ? (nights[0] ?? 0) : 0;
  const [plan] = stay.ratePlanId ? await tx.select().from(t.ratePlans).where(eq(t.ratePlans.id, stay.ratePlanId)) : [];
  const folio = await folioOf(tx, stay);
  const base = { paid: folio.totalPaid, currency: stay.currency };
  if (plan?.nonRefundable) return { ...base, fee: amountFor('whole_stay'), why: `Non-refundable rate (${plan.name})` };
  if (noShow) {
    const fee = amountFor(settings.noShowCharge);
    return {
      ...base,
      fee,
      why: fee
        ? `No-show: ${CANCELLATION_CHARGE_LABEL[settings.noShowCharge].toLowerCase()}`
        : 'No charge for a no-show',
    };
  }
  // Minutes from now until check-in time on the arrival day, in the company's own time.
  const [h, m] = settings.checkInTime.split(':').map(Number) as [number, number];
  const [nh, nm] = companyTime(actor).split(':').map(Number) as [number, number];
  const minutesLeft = daysBetween(companyToday(actor), stay.arrival) * 1440 + (h * 60 + m) - (nh * 60 + nm);
  if (settings.cancellationCharge === 'none' || minutesLeft >= settings.freeCancellationHours * 60)
    return { ...base, fee: 0, why: 'Free cancellation' };
  const fee = amountFor(settings.cancellationCharge);
  return {
    ...base,
    fee,
    why: `Less than ${settings.freeCancellationHours} hours before check-in: ${CANCELLATION_CHARGE_LABEL[settings.cancellationCharge].toLowerCase()}`,
  };
}

/** Cancels a reservation (or marks a no-show), charging the fee the rules ask for unless waived. */
export async function cancelStay(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof cancelStayBody>,
): Promise<StayDetail> {
  const stay = await getStayRow(tx, id, true);
  assertCan(actor, 'frontdesk:reserve', stay.propertyId);
  if (stay.status !== 'reserved') fail('stay_wrong_status');
  const terms = await termsOf(tx, actor, stay, body.noShow);
  if (terms.fee > 0 && body.waiveFee) assertCan(actor, 'frontdesk:discount', stay.propertyId);
  if (terms.fee > 0 && !body.waiveFee) {
    // The fee goes on the stay's bill (and into the books) before the stay closes; a deposit
    // already paid then covers it, and anything paid beyond it shows as paid ahead.
    await addChargeLine(tx, actor, stay, {
      kind: 'cancellation',
      description: `${body.noShow ? 'No-show' : 'Cancellation'} fee: ${terms.why}`,
      quantity: 1,
      unitPrice: terms.fee,
    });
  }
  await tx
    .update(t.stays)
    .set({
      status: body.noShow ? 'no_show' : 'cancelled',
      cancelledAt: new Date(),
      cancelReason: body.reason,
      updatedAt: new Date(),
    })
    .where(eq(t.stays.id, id));
  const fee =
    terms.fee > 0
      ? body.waiveFee
        ? ` Fee of ${formatMoney(terms.fee, stay.currency)} waived (${terms.why}).`
        : ` Fee ${formatMoney(terms.fee, stay.currency)} (${terms.why}).`
      : '';
  await audit(tx, actor, {
    action: body.noShow ? 'stay.no_show' : 'stay.cancelled',
    entity: 'stay',
    entityId: id,
    summary: `${body.noShow ? 'No show' : 'Reservation cancelled'}: ${body.reason}.${fee}`,
    details: { fee: terms.fee, waived: terms.fee > 0 && body.waiveFee, why: terms.why },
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
  roomId: string | null = null,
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
        ...(roomId ? [eq(t.stays.roomId, roomId)] : []),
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
