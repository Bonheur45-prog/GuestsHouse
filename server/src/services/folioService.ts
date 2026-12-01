import { formatMoney } from '@gh/contracts';
import {
  newId,
  shortDay,
  type ChargeKind,
  type ChargeView,
  type FolioView,
  type PaymentMethod,
  type PaymentView,
  type Settings,
} from '@gh/contracts';
import { notify } from './notifyService';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, grossFor, isDayClosed, settingsAt } from './context';
import { incomeAccount, moneyAccount, post, reverse } from './ledger';
import { nightPrices } from './rateService';
import { iso } from './views';

/**
 * Guest bills (folios): charges and payments. Lines are never edited; a mistake is voided
 * with a reason and the accounts get the reverse entry.
 */

type StayRow = typeof t.stays.$inferSelect;

export async function nextCounter(tx: Tx, companyId: string, name: string): Promise<number> {
  const [row] = await tx
    .insert(t.counters)
    .values({ companyId, name, value: 1 })
    .onConflictDoUpdate({
      target: [t.counters.companyId, t.counters.name],
      set: { value: sql`${t.counters.value} + 1` },
    })
    .returning({ value: t.counters.value });
  return row!.value;
}

/** Balances (charges minus payments) of several stays at once. */
export async function balancesOf(tx: Tx, stayIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>(stayIds.map((id) => [id, 0]));
  if (!stayIds.length) return out;
  const charged = await tx
    .select({ stayId: t.charges.stayId, total: sql<number>`coalesce(sum(${t.charges.amount}), 0)::float8` })
    .from(t.charges)
    .where(and(inArray(t.charges.stayId, stayIds), isNull(t.charges.voidedAt)))
    .groupBy(t.charges.stayId);
  const paid = await tx
    .select({ stayId: t.payments.stayId, total: sql<number>`coalesce(sum(${t.payments.amount}), 0)::float8` })
    .from(t.payments)
    .where(and(inArray(t.payments.stayId, stayIds), isNull(t.payments.voidedAt)))
    .groupBy(t.payments.stayId);
  for (const c of charged) out.set(c.stayId, (out.get(c.stayId) ?? 0) + Number(c.total));
  for (const p of paid) if (p.stayId) out.set(p.stayId, (out.get(p.stayId) ?? 0) - Number(p.total));
  return out;
}

async function names(tx: Tx, ids: (string | null)[]): Promise<Map<string, string>> {
  const real = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!real.length) return new Map();
  const rows = await tx.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, real));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export function chargeView(c: typeof t.charges.$inferSelect, byName: Map<string, string>): ChargeView {
  return {
    id: c.id,
    kind: c.kind as ChargeKind,
    description: c.description,
    quantity: c.quantity,
    unitAmount: c.unitAmount,
    amount: c.amount,
    vatAmount: c.vatAmount,
    night: c.night,
    day: c.day,
    createdAt: c.createdAt.toISOString(),
    createdByName: c.createdBy ? (byName.get(c.createdBy) ?? null) : null,
    voidedAt: iso(c.voidedAt),
    voidReason: c.voidReason,
  };
}

export function paymentView(p: typeof t.payments.$inferSelect, byName: Map<string, string>): PaymentView {
  return {
    id: p.id,
    method: p.method as PaymentMethod | 'account',
    amount: p.amount,
    reference: p.reference,
    day: p.day,
    createdAt: p.createdAt.toISOString(),
    createdByName: p.createdBy ? (byName.get(p.createdBy) ?? null) : null,
    voidedAt: iso(p.voidedAt),
    voidReason: p.voidReason,
    stayId: p.stayId,
    orderId: p.orderId,
  };
}

/** Room nights not yet on the bill, up to departure, at the stay's current rate. */
export async function remainingRoomTotal(tx: Tx, stay: StayRow): Promise<number> {
  if (stay.status !== 'in_house' && stay.status !== 'reserved') return 0;
  const posted = await tx
    .select({ night: t.charges.night })
    .from(t.charges)
    .where(and(eq(t.charges.stayId, stay.id), isNull(t.charges.voidedAt), sql`${t.charges.night} is not null`));
  const done = new Set(posted.map((p) => p.night));
  const prices = await nightPrices(tx, stay.id);
  let total = 0;
  for (let d = stay.arrival; d < stay.departure; d = nextDay(d))
    if (!done.has(d)) total += prices.get(d) ?? stay.nightlyRate;
  return total;
}

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function folioOf(tx: Tx, stay: StayRow): Promise<FolioView> {
  const charges = await tx
    .select()
    .from(t.charges)
    .where(eq(t.charges.stayId, stay.id))
    .orderBy(asc(t.charges.createdAt));
  const payments = await tx
    .select()
    .from(t.payments)
    .where(eq(t.payments.stayId, stay.id))
    .orderBy(asc(t.payments.createdAt));
  const byName = await names(tx, [...charges.map((c) => c.createdBy), ...payments.map((p) => p.createdBy)]);
  const totalCharges = charges.filter((c) => !c.voidedAt).reduce((s, c) => s + c.amount, 0);
  const totalPaid = payments.filter((p) => !p.voidedAt).reduce((s, p) => s + p.amount, 0);
  const remaining = await remainingRoomTotal(tx, stay);
  return {
    charges: charges.map((c) => chargeView(c, byName)),
    payments: payments.map((p) => paymentView(p, byName)),
    totalCharges,
    totalPaid,
    balance: totalCharges - totalPaid,
    expectedRoomTotal: remaining,
  };
}

/** Adds one line to a stay's bill and posts it to the accounts. */
export async function addChargeLine(
  tx: Tx,
  actor: Actor,
  stay: StayRow,
  line: {
    id?: string;
    kind: ChargeKind;
    description: string;
    quantity: number;
    unitPrice: number;
    night?: string | null;
    day?: string;
    orderId?: string | null;
    settings?: Settings;
  },
): Promise<string> {
  const settings = line.settings ?? (await settingsAt(tx, actor, stay.propertyId));
  const unit = grossFor(actor, settings, line.unitPrice);
  const amount = unit.amount * line.quantity;
  const vat = unit.vat * line.quantity;
  const day = line.day ?? (await businessDay(tx, actor, stay.propertyId));
  const id = line.id ?? newId();
  await tx.insert(t.charges).values({
    id,
    companyId: actor.companyId,
    propertyId: stay.propertyId,
    stayId: stay.id,
    orderId: line.orderId ?? null,
    kind: line.kind,
    description: line.description,
    quantity: line.quantity,
    unitAmount: unit.amount,
    amount,
    vatAmount: vat,
    night: line.night ?? null,
    day,
    currency: stay.currency,
    createdBy: actor.userId,
  });
  await post(tx, {
    companyId: actor.companyId,
    propertyId: stay.propertyId,
    day,
    source: 'charge',
    sourceId: id,
    memo: line.description,
    currency: stay.currency,
    lines: [
      { account: 'guests', debit: amount },
      { account: incomeAccount(line.kind), credit: amount - vat },
      { account: 'vat', credit: vat },
    ],
  });
  return id;
}

/**
 * Posts every room night that is due and not yet on the bill: from arrival up to and
 * including `upTo` (never past the night before departure). Safe to call again.
 */
export async function postDueNights(tx: Tx, actor: Actor, stay: StayRow, upTo: string): Promise<number> {
  const posted = await tx
    .select({ night: t.charges.night })
    .from(t.charges)
    .where(and(eq(t.charges.stayId, stay.id), isNull(t.charges.voidedAt), sql`${t.charges.night} is not null`));
  const done = new Set(posted.map((p) => p.night));
  const voided = await tx
    .select({ night: t.charges.night })
    .from(t.charges)
    .where(
      and(eq(t.charges.stayId, stay.id), sql`${t.charges.voidedAt} is not null`, sql`${t.charges.night} is not null`),
    );
  // A night someone deliberately cancelled (for example given free) is not added back.
  for (const v of voided) done.add(v.night);
  const settings = await settingsAt(tx, actor, stay.propertyId);
  const [room] = await tx.select({ number: t.rooms.number }).from(t.rooms).where(eq(t.rooms.id, stay.roomId));
  const fallbackDay = await businessDay(tx, actor, stay.propertyId);
  const prices = await nightPrices(tx, stay.id);
  let count = 0;
  for (let night = stay.arrival; night < stay.departure && night <= upTo; night = nextDay(night)) {
    if (done.has(night)) continue;
    const day = (await isDayClosed(tx, stay.propertyId, night)) ? fallbackDay : night;
    await addChargeLine(tx, actor, stay, {
      kind: 'room',
      description: `Room ${room?.number ?? ''}, night of ${shortDay(night)}${stay.breakfastIncluded ? ', with breakfast' : ''}`,
      quantity: 1,
      unitPrice: prices.get(night) ?? stay.nightlyRate,
      night,
      day,
      settings,
    });
    count += 1;
  }
  return count;
}

export async function voidCharge(tx: Tx, actor: Actor, chargeId: string, reason: string): Promise<StayRow> {
  const [charge] = await tx.select().from(t.charges).where(eq(t.charges.id, chargeId)).for('update');
  if (!charge) fail('not_found');
  assertCan(actor, 'frontdesk:void_charge', charge.propertyId);
  if (charge.voidedAt) fail('already_voided');
  const day = await businessDay(tx, actor, charge.propertyId);
  await tx
    .update(t.charges)
    .set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason })
    .where(eq(t.charges.id, chargeId));
  await reverse(tx, chargeId, day, `Cancelled: ${charge.description} (${reason})`);
  await audit(tx, actor, {
    action: 'charge.voided',
    entity: 'charge',
    entityId: chargeId,
    summary: `Cancelled "${charge.description}" of ${charge.amount}: ${reason}`,
    details: { amount: charge.amount, stayId: charge.stayId },
  });
  await notify(tx, actor, {
    permission: 'money:reports',
    propertyId: charge.propertyId,
    kind: 'void',
    title: `${actor.userName} cancelled a charge`,
    body: `${charge.description}, ${formatMoney(charge.amount, actor.company.currency)}: ${reason}`,
    link: `/frontdesk?stay=${charge.stayId}`,
  });
  const [stay] = await tx.select().from(t.stays).where(eq(t.stays.id, charge.stayId));
  return stay!;
}

/** The person's open cash shift at a property, if any. */
export async function openShiftOf(tx: Tx, actor: Actor, propertyId: string) {
  const [shift] = await tx
    .select()
    .from(t.shifts)
    .where(and(eq(t.shifts.userId, actor.userId), eq(t.shifts.propertyId, propertyId), eq(t.shifts.status, 'open')));
  return shift ?? null;
}

/**
 * Records money received on a stay's bill or a restaurant order, posts it to the accounts,
 * and puts cash into the cashier's open shift.
 */
export async function recordPayment(
  tx: Tx,
  actor: Actor,
  input: {
    id: string;
    propertyId: string;
    stayId?: string | null;
    orderId?: string | null;
    method: PaymentMethod;
    amount: number;
    reference?: string | null | undefined;
    currency: string;
    memo: string;
    bookingId?: string | null;
  },
): Promise<string> {
  assertCan(actor, 'money:take_payment', input.propertyId);
  const settings = await settingsAt(tx, actor, input.propertyId);
  if (!settings.paymentMethods.includes(input.method)) fail('payment_method_off');
  const shift = await openShiftOf(tx, actor, input.propertyId);
  if (input.method === 'cash' && settings.cashShifts && !shift) fail('shift_required');
  const shiftId = shift?.id ?? null;
  const day = await businessDay(tx, actor, input.propertyId);
  const receiptNumber = await nextCounter(tx, actor.companyId, 'receipt');
  await tx.insert(t.payments).values({
    id: input.id,
    companyId: actor.companyId,
    propertyId: input.propertyId,
    stayId: input.stayId ?? null,
    orderId: input.orderId ?? null,
    bookingId: input.bookingId ?? null,
    shiftId,
    method: input.method,
    amount: input.amount,
    reference: input.reference ?? null,
    receiptNumber,
    day,
    currency: input.currency,
    createdBy: actor.userId,
  });
  await post(tx, {
    companyId: actor.companyId,
    propertyId: input.propertyId,
    day,
    source: 'payment',
    sourceId: input.id,
    memo: input.memo,
    currency: input.currency,
    lines: [
      { account: moneyAccount(input.method), debit: input.amount },
      { account: 'guests', credit: input.amount },
    ],
  });
  return input.id;
}

export async function voidPayment(tx: Tx, actor: Actor, paymentId: string, reason: string) {
  const [payment] = await tx.select().from(t.payments).where(eq(t.payments.id, paymentId)).for('update');
  if (!payment) fail('not_found');
  assertCan(actor, 'money:refund', payment.propertyId);
  if (payment.voidedAt) fail('already_voided');
  if (payment.shiftId) {
    const [shift] = await tx.select({ status: t.shifts.status }).from(t.shifts).where(eq(t.shifts.id, payment.shiftId));
    if (shift && shift.status !== 'open')
      fail(
        'shift_closed',
        undefined,
        'The cash shift with this payment is closed. Record a refund as an expense instead.',
      );
  }
  const day = await businessDay(tx, actor, payment.propertyId);
  await tx
    .update(t.payments)
    .set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason })
    .where(eq(t.payments.id, paymentId));
  await reverse(tx, paymentId, day, `Payment cancelled (${reason})`);
  await audit(tx, actor, {
    action: 'payment.voided',
    entity: 'payment',
    entityId: paymentId,
    summary: `Cancelled a ${payment.method} payment of ${payment.amount}: ${reason}`,
    details: { amount: payment.amount, stayId: payment.stayId, orderId: payment.orderId },
  });
  await notify(tx, actor, {
    permission: 'money:reports',
    propertyId: payment.propertyId,
    kind: 'void',
    title: `${actor.userName} cancelled a payment`,
    body: `${formatMoney(payment.amount, actor.company.currency)} by ${payment.method}: ${reason}`,
    link: payment.stayId ? `/frontdesk?stay=${payment.stayId}` : '/money',
  });
  return payment;
}

/**
 * Moves what a guest still owes to their company account: the stay's bill is settled by a
 * payment of method "account", and the account owes it instead (Dr company accounts,
 * Cr guests). Paid later through the account's own payments.
 */
export async function moveToAccount(
  tx: Tx,
  actor: Actor,
  stay: StayRow,
  accountId: string,
  amount: number,
  memo: string,
): Promise<string> {
  const [account] = await tx.select().from(t.accounts).where(eq(t.accounts.id, accountId));
  if (!account || account.archivedAt) fail('bad_request', { accountId: 'Choose a company account' });
  const day = await businessDay(tx, actor, stay.propertyId);
  const id = newId();
  await tx.insert(t.payments).values({
    id,
    companyId: actor.companyId,
    propertyId: stay.propertyId,
    stayId: stay.id,
    accountId,
    method: 'account',
    amount,
    reference: account.name,
    day,
    currency: stay.currency,
    createdBy: actor.userId,
  });
  await post(tx, {
    companyId: actor.companyId,
    propertyId: stay.propertyId,
    day,
    source: 'payment',
    sourceId: id,
    memo,
    currency: stay.currency,
    lines: [
      { account: 'accounts', debit: amount },
      { account: 'guests', credit: amount },
    ],
  });
  await audit(tx, actor, {
    action: 'account.billed',
    entity: 'account',
    entityId: accountId,
    summary: `${amount} moved to ${account.name}'s account: ${memo}`,
    details: { stayId: stay.id, amount },
  });
  return id;
}
