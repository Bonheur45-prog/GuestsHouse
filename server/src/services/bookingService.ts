import { newId, type BookingView } from '../contracts';
import type { bookingBody, bookingCheckoutBody, bookingPaymentBody } from '../contracts';
import type { z } from 'zod';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, companyToday, settingsAt } from './context';
import { balancesOf, nextCounter, recordPayment, remainingRoomTotal } from './folioService';
import { guestForStay } from './guestService';
import { getProperty } from './propertyService';
import { checkIn, checkOut, createStay, getStayRow, summaries } from './stayService';

/**
 * GROUPS: several rooms booked together under one name (a wedding, a tour, a company).
 * Every room is still its own stay with its own bill; the group adds one contact, one
 * reference, optional one payer, and actions on all rooms at once.
 */

type BookingRow = typeof t.bookings.$inferSelect;

async function row(tx: Tx, id: string): Promise<BookingRow> {
  const [b] = await tx.select().from(t.bookings).where(eq(t.bookings.id, id));
  if (!b) fail('not_found');
  return b;
}

export async function bookingView(tx: Tx, actor: Actor, id: string): Promise<BookingView> {
  const b = await row(tx, id);
  assertCan(actor, 'frontdesk:view', b.propertyId);
  const stays = await tx.select().from(t.stays).where(eq(t.stays.bookingId, id));
  const sums = (await summaries(tx, stays)).sort((x, y) =>
    x.roomNumber.localeCompare(y.roomNumber, undefined, { numeric: true }),
  );
  let balance = 0;
  for (const s of stays) {
    if (s.status === 'cancelled' || s.status === 'no_show') continue;
    const sb = sums.find((x) => x.id === s.id)!.balance;
    const rest = await remainingRoomTotal(tx, s);
    balance += sb + rest;
  }
  const paidRows = stays.length
    ? await tx
        .select({ amount: t.payments.amount, voidedAt: t.payments.voidedAt })
        .from(t.payments)
        .where(
          inArray(
            t.payments.stayId,
            stays.map((s) => s.id),
          ),
        )
    : [];
  const paid = paidRows.filter((p) => !p.voidedAt).reduce((s, p) => s + p.amount, 0);
  const total = balance + paid;
  const [account] = b.accountId
    ? await tx.select({ name: t.accounts.name }).from(t.accounts).where(eq(t.accounts.id, b.accountId))
    : [];
  return {
    id: b.id,
    propertyId: b.propertyId,
    reference: b.reference,
    name: b.name,
    contactName: b.contactName,
    contactPhone: b.contactPhone,
    contactEmail: b.contactEmail,
    payer: b.payer as BookingView['payer'],
    accountId: b.accountId,
    accountName: account?.name ?? null,
    notes: b.notes,
    stays: sums,
    total,
    paid,
    balance,
    createdAt: b.createdAt.toISOString(),
  };
}

export async function createBooking(tx: Tx, actor: Actor, body: z.infer<typeof bookingBody>): Promise<BookingView> {
  assertCan(actor, 'frontdesk:reserve', body.propertyId);
  const [again] = await tx.select({ id: t.bookings.id }).from(t.bookings).where(eq(t.bookings.id, body.id));
  if (again) return bookingView(tx, actor, body.id);
  await getProperty(tx, body.propertyId);
  if (body.arrival < companyToday(actor)) fail('bad_request', { arrival: 'A booking can not start in the past' });
  if (body.accountId) {
    const [a] = await tx.select().from(t.accounts).where(eq(t.accounts.id, body.accountId));
    if (!a || a.archivedAt) fail('bad_request', { accountId: 'Choose a company account' });
  }
  const reference = `G-${String(await nextCounter(tx, actor.companyId, 'booking')).padStart(4, '0')}`;
  await tx.insert(t.bookings).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    reference,
    name: body.name,
    contactName: body.contactName ?? null,
    contactPhone: body.contactPhone ?? null,
    contactEmail: body.contactEmail ?? null,
    payer: body.payer,
    accountId: body.accountId ?? null,
    notes: body.notes ?? null,
    createdBy: actor.userId,
  });
  // Rooms with no named guest are held under the organiser until the guests arrive.
  const organiser = await guestForStay(tx, actor, {
    guest: {
      fullName: body.contactName || body.name,
      ...(body.contactPhone ? { phone: body.contactPhone } : {}),
      ...(body.contactEmail ? { email: body.contactEmail } : {}),
    },
  });
  for (const r of body.rooms) {
    const room = await tx.select({ propertyId: t.rooms.propertyId }).from(t.rooms).where(eq(t.rooms.id, r.roomId));
    if (room[0]?.propertyId !== body.propertyId) fail('bad_request', { rooms: 'Every room must be in this property' });
    await createStay(
      tx,
      actor,
      {
        id: r.stayId,
        roomId: r.roomId,
        ...(r.guest ? { guest: r.guest } : { guestId: organiser.id }),
        arrival: body.arrival,
        departure: body.departure,
        adults: r.adults,
        children: r.children,
        source: body.source,
        checkInNow: false,
        ...(body.ratePlanId ? { ratePlanId: body.ratePlanId } : {}),
        ...(body.accountId ? { accountId: body.accountId } : {}),
        ...(body.notes ? { notes: `Group ${body.name}` } : {}),
      },
      { bookingId: body.id, skipIdRule: true },
    );
  }
  await audit(tx, actor, {
    action: 'booking.created',
    entity: 'booking',
    entityId: body.id,
    summary: `Group "${body.name}" (${reference}): ${body.rooms.length} rooms`,
  });
  if (body.payment) await payBooking(tx, actor, body.id, body.payment);
  return bookingView(tx, actor, body.id);
}

/**
 * A payment for the whole group, shared out room by room: each room takes what it owes
 * (now and for nights to come) until the money is used. Never more than the group owes.
 */
export async function payBooking(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof bookingPaymentBody>,
): Promise<BookingView> {
  const b = await row(tx, id);
  assertCan(actor, 'money:take_payment', b.propertyId);
  const stays = (await tx.select().from(t.stays).where(eq(t.stays.bookingId, id))).filter(
    (s) => s.status === 'reserved' || s.status === 'in_house' || s.status === 'checked_out',
  );
  const balances = await balancesOf(
    tx,
    stays.map((s) => s.id),
  );
  const room = new Map<string, number>();
  for (const s of stays) room.set(s.id, Math.max(0, (balances.get(s.id) ?? 0) + (await remainingRoomTotal(tx, s))));
  const capacity = [...room.values()].reduce((x, y) => x + y, 0);
  if (body.amount > capacity) fail('overpayment', { amount: `The group owes ${capacity}` });
  // The same payment id sent twice: the first part's id is the payment's id.
  const [seen] = await tx.select({ id: t.payments.id }).from(t.payments).where(eq(t.payments.id, body.id));
  if (seen) return bookingView(tx, actor, id);
  let left = body.amount;
  let first = true;
  for (const s of stays) {
    if (left <= 0) break;
    const part = Math.min(left, room.get(s.id) ?? 0);
    if (part <= 0) continue;
    await recordPayment(tx, actor, {
      id: first ? body.id : newId(),
      propertyId: b.propertyId,
      stayId: s.id,
      method: body.method,
      amount: part,
      reference: body.reference ?? b.reference,
      currency: s.currency,
      memo: `Group ${b.reference} payment`,
      bookingId: id,
    });
    first = false;
    left -= part;
  }
  return bookingView(tx, actor, id);
}

export interface GroupResult {
  booking: BookingView;
  results: { stayId: string; roomNumber: string; ok: boolean; reason: string | null }[];
}

/** Checks in every room of the group arriving today; says which could not be, and why. */
export async function checkInBooking(tx: Tx, actor: Actor, id: string): Promise<GroupResult> {
  const b = await row(tx, id);
  assertCan(actor, 'frontdesk:checkin', b.propertyId);
  const today = await businessDay(tx, actor, b.propertyId);
  const settings = await settingsAt(tx, actor, b.propertyId);
  const stays = await tx
    .select()
    .from(t.stays)
    .where(and(eq(t.stays.bookingId, id), eq(t.stays.status, 'reserved')));
  const sums = await summaries(tx, stays);
  const results: GroupResult['results'] = [];
  for (const s of stays) {
    const number = sums.find((x) => x.id === s.id)!.roomNumber;
    const [guest] = await tx.select().from(t.guests).where(eq(t.guests.id, s.guestId));
    const [room] = await tx.select().from(t.rooms).where(eq(t.rooms.id, s.roomId));
    if (s.arrival > today)
      results.push({ stayId: s.id, roomNumber: number, ok: false, reason: 'Arrives on a later day' });
    else if (room!.status === 'out_of_order')
      results.push({ stayId: s.id, roomNumber: number, ok: false, reason: 'Room is out of order' });
    else if (guest!.blocked) results.push({ stayId: s.id, roomNumber: number, ok: false, reason: 'Guest is blocked' });
    else if (settings.requireGuestId && !guest!.idNumber)
      results.push({ stayId: s.id, roomNumber: number, ok: false, reason: "Needs the guest's ID number" });
    else if (settings.houseRulesRequired && settings.houseRules.trim() && !s.rulesAcceptedAt)
      results.push({ stayId: s.id, roomNumber: number, ok: false, reason: 'Needs the house rules accepted' });
    else {
      await checkIn(tx, actor, s.id);
      results.push({ stayId: s.id, roomNumber: number, ok: true, reason: null });
    }
  }
  return { booking: await bookingView(tx, actor, id), results };
}

/** Checks out every room of the group in the house; a room that still owes stays in. */
export async function checkOutBooking(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof bookingCheckoutBody>,
): Promise<GroupResult> {
  const b = await row(tx, id);
  assertCan(actor, 'frontdesk:checkout', b.propertyId);
  const stays = await tx
    .select()
    .from(t.stays)
    .where(and(eq(t.stays.bookingId, id), eq(t.stays.status, 'in_house')));
  const sums = await summaries(tx, stays);
  const results: GroupResult['results'] = [];
  for (const s of stays) {
    const number = sums.find((x) => x.id === s.id)!.roomNumber;
    const fresh = await getStayRow(tx, s.id);
    // What the room will owe once its nights up to today are on the bill.
    const owes = (await balancesOf(tx, [s.id])).get(s.id)! + (await remainingDue(tx, actor, fresh));
    if (owes > 0 && !(body.toAccount && fresh.accountId)) {
      results.push({ stayId: s.id, roomNumber: number, ok: false, reason: `Still owes ${owes}` });
      continue;
    }
    await checkOut(tx, actor, s.id, {
      lateFee: false,
      allowBalance: false,
      toAccount: body.toAccount && Boolean(fresh.accountId),
    });
    results.push({ stayId: s.id, roomNumber: number, ok: true, reason: null });
  }
  return { booking: await bookingView(tx, actor, id), results };
}

/** Nights up to today that are not on the bill yet (they will be at check-out). */
async function remainingDue(tx: Tx, actor: Actor, stay: typeof t.stays.$inferSelect): Promise<number> {
  const today = await businessDay(tx, actor, stay.propertyId);
  const until = stay.departure > today ? today : stay.departure;
  const trimmed = { ...stay, departure: until > stay.arrival ? until : stay.arrival };
  return remainingRoomTotal(tx, trimmed);
}

export async function listBookings(tx: Tx, actor: Actor, propertyId: string): Promise<BookingView[]> {
  assertCan(actor, 'frontdesk:view', propertyId);
  const from = companyToday(actor);
  const live = await tx
    .selectDistinct({ id: t.stays.bookingId })
    .from(t.stays)
    .where(
      and(
        eq(t.stays.propertyId, propertyId),
        inArray(t.stays.status, ['reserved', 'in_house']),
        gte(t.stays.departure, from),
      ),
    );
  const ids = live.map((l) => l.id).filter((x): x is string => Boolean(x));
  if (!ids.length) return [];
  const rows = await tx
    .select({ id: t.bookings.id })
    .from(t.bookings)
    .where(inArray(t.bookings.id, ids))
    .orderBy(desc(t.bookings.createdAt));
  const out: BookingView[] = [];
  for (const r of rows) out.push(await bookingView(tx, actor, r.id));
  return out;
}
