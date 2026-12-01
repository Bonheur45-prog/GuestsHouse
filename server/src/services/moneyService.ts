import { formatMoney } from '@gh/contracts';
import {
  ACCOUNTS,
  addDays,
  can,
  daysBetween,
  propertiesWith,
  type AccountsView,
  type ChargeKind,
  type DayReport,
  type ExpenseCategory,
  type ExpenseView,
  type PaymentMethod,
  type PeriodReport,
  type ShiftView,
} from '@gh/contracts';
import { notify } from './notifyService';
import type { closeShiftBody, expenseBody, openShiftBody } from '@gh/contracts';
import type { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, companyToday, isDayClosed, settingsAt } from './context';
import { balancesOf, openShiftOf, postDueNights } from './folioService';
import { moneyAccount, post, reverse } from './ledger';
import { visiblePropertyIds } from './propertyService';
import { iso } from './views';

const num = (v: unknown) => Number(v ?? 0);

// ---------------------------------------------------------------- cash shifts

async function userNames(tx: Tx, ids: (string | null)[]): Promise<Map<string, string>> {
  const real = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!real.length) return new Map();
  const rows = await tx.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, real));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function shiftViews(tx: Tx, rows: (typeof t.shifts.$inferSelect)[]): Promise<ShiftView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const pay = await tx
    .select({
      shiftId: t.payments.shiftId,
      method: t.payments.method,
      total: sql<number>`sum(${t.payments.amount})::float8`,
    })
    .from(t.payments)
    .where(and(inArray(t.payments.shiftId, ids), isNull(t.payments.voidedAt)))
    .groupBy(t.payments.shiftId, t.payments.method);
  const out = await tx
    .select({ shiftId: t.expenses.shiftId, total: sql<number>`sum(${t.expenses.amount})::float8` })
    .from(t.expenses)
    .where(and(inArray(t.expenses.shiftId, ids), isNull(t.expenses.voidedAt), eq(t.expenses.method, 'cash')))
    .groupBy(t.expenses.shiftId);
  // Suppliers paid in cash come out of the drawer too.
  const suppliersPaid = await tx
    .select({ shiftId: t.supplierPayments.shiftId, total: sql<number>`sum(${t.supplierPayments.amount})::float8` })
    .from(t.supplierPayments)
    .where(
      and(
        inArray(t.supplierPayments.shiftId, ids),
        isNull(t.supplierPayments.voidedAt),
        eq(t.supplierPayments.method, 'cash'),
      ),
    )
    .groupBy(t.supplierPayments.shiftId);
  const names = await userNames(tx, [...rows.map((r) => r.userId), ...rows.map((r) => r.confirmedBy)]);
  return rows.map((s) => {
    const byMethod: Record<string, number> = {};
    for (const p of pay.filter((x) => x.shiftId === s.id)) byMethod[p.method] = num(p.total);
    const cashIn = byMethod.cash ?? 0;
    const cashOut =
      num(out.find((x) => x.shiftId === s.id)?.total) + num(suppliersPaid.find((x) => x.shiftId === s.id)?.total);
    const expected = s.expectedCash ?? s.openingFloat + cashIn - cashOut;
    return {
      id: s.id,
      propertyId: s.propertyId,
      userId: s.userId,
      userName: names.get(s.userId) ?? '',
      status: s.status as ShiftView['status'],
      openedAt: s.openedAt.toISOString(),
      closedAt: iso(s.closedAt),
      openingFloat: s.openingFloat,
      cashIn,
      cashOut,
      expectedCash: expected,
      countedCash: s.countedCash,
      difference: s.countedCash === null ? null : s.countedCash - expected,
      note: s.note,
      confirmedByName: s.confirmedBy ? (names.get(s.confirmedBy) ?? null) : null,
      byMethod,
    };
  });
}

export async function myShift(tx: Tx, actor: Actor, propertyId: string): Promise<ShiftView | null> {
  const shift = await openShiftOf(tx, actor, propertyId);
  return shift ? ((await shiftViews(tx, [shift]))[0] ?? null) : null;
}

export async function openShift(tx: Tx, actor: Actor, body: z.infer<typeof openShiftBody>): Promise<ShiftView> {
  assertCan(actor, 'money:shift', body.propertyId);
  const [again] = await tx.select().from(t.shifts).where(eq(t.shifts.id, body.id));
  if (again) return (await shiftViews(tx, [again]))[0]!;
  if (await openShiftOf(tx, actor, body.propertyId)) fail('shift_already_open');
  await tx.insert(t.shifts).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    userId: actor.userId,
    openingFloat: body.openingFloat,
    currency: actor.company.currency,
  });
  const [row] = await tx.select().from(t.shifts).where(eq(t.shifts.id, body.id));
  return (await shiftViews(tx, [row!]))[0]!;
}

export async function closeShift(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof closeShiftBody>,
): Promise<ShiftView> {
  const [shift] = await tx.select().from(t.shifts).where(eq(t.shifts.id, id)).for('update');
  if (!shift) fail('not_found');
  if (shift.userId !== actor.userId) assertCan(actor, 'money:shifts_all', shift.propertyId);
  else assertCan(actor, 'money:shift', shift.propertyId);
  if (shift.status !== 'open') fail('shift_closed');
  const [view] = await shiftViews(tx, [shift]);
  const expected = view!.expectedCash;
  const difference = body.countedCash - expected;
  await tx
    .update(t.shifts)
    .set({
      status: 'closed',
      closedAt: new Date(),
      expectedCash: expected,
      countedCash: body.countedCash,
      note: body.note ?? null,
    })
    .where(eq(t.shifts.id, id));
  if (difference !== 0) {
    const day = await businessDay(tx, actor, shift.propertyId);
    await post(tx, {
      companyId: actor.companyId,
      propertyId: shift.propertyId,
      day,
      source: 'shift',
      sourceId: id,
      memo: difference < 0 ? `Cash short at shift close` : `Cash over at shift close`,
      currency: shift.currency,
      lines:
        difference < 0
          ? [
              { account: 'cashOverShort', debit: -difference },
              { account: 'cash', credit: -difference },
            ]
          : [
              { account: 'cash', debit: difference },
              { account: 'cashOverShort', credit: difference },
            ],
    });
  }
  await audit(tx, actor, {
    action: 'shift.closed',
    entity: 'shift',
    entityId: id,
    summary: `Cash shift closed: expected ${expected}, counted ${body.countedCash}${difference ? `, ${difference > 0 ? 'over' : 'short'} by ${Math.abs(difference)}` : ''}`,
    details: { expected, counted: body.countedCash, difference },
  });
  if (difference !== 0)
    await notify(tx, actor, {
      permission: 'money:shifts_all',
      propertyId: shift.propertyId,
      kind: 'cash_difference',
      title: `Cash ${difference < 0 ? 'short' : 'over'} by ${formatMoney(Math.abs(difference), actor.company.currency)}`,
      body: `${view?.userName ?? 'A'}'s cash shift closed by ${actor.userName}: expected ${formatMoney(expected, actor.company.currency)}, counted ${formatMoney(body.countedCash, actor.company.currency)}.`,
      link: '/money',
    });
  const [row] = await tx.select().from(t.shifts).where(eq(t.shifts.id, id));
  return (await shiftViews(tx, [row!]))[0]!;
}

export async function confirmShift(tx: Tx, actor: Actor, id: string): Promise<ShiftView> {
  const [shift] = await tx.select().from(t.shifts).where(eq(t.shifts.id, id)).for('update');
  if (!shift) fail('not_found');
  assertCan(actor, 'money:shifts_all', shift.propertyId);
  if (shift.status !== 'closed') fail('stay_wrong_status', undefined, 'Only a closed shift can be confirmed.');
  await tx
    .update(t.shifts)
    .set({ status: 'confirmed', confirmedAt: new Date(), confirmedBy: actor.userId })
    .where(eq(t.shifts.id, id));
  await audit(tx, actor, {
    action: 'shift.confirmed',
    entity: 'shift',
    entityId: id,
    summary: 'Cash handover confirmed',
  });
  const [row] = await tx.select().from(t.shifts).where(eq(t.shifts.id, id));
  return (await shiftViews(tx, [row!]))[0]!;
}

export async function listShifts(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  from: string,
  to: string,
): Promise<ShiftView[]> {
  const all = can(actor.access, 'money:shifts_all', propertyId);
  if (!all) assertCan(actor, 'money:shift', propertyId);
  const rows = await tx
    .select()
    .from(t.shifts)
    .where(
      and(
        eq(t.shifts.propertyId, propertyId),
        gte(t.shifts.openedAt, new Date(`${addDays(from, -1)}T00:00:00Z`)),
        lte(t.shifts.openedAt, new Date(`${addDays(to, 1)}T23:59:59Z`)),
        ...(all ? [] : [eq(t.shifts.userId, actor.userId)]),
      ),
    )
    .orderBy(desc(t.shifts.openedAt));
  const open = await tx
    .select()
    .from(t.shifts)
    .where(
      and(
        eq(t.shifts.propertyId, propertyId),
        eq(t.shifts.status, 'open'),
        ...(all ? [] : [eq(t.shifts.userId, actor.userId)]),
      ),
    );
  const seen = new Set(rows.map((r) => r.id));
  return shiftViews(tx, [...open.filter((o) => !seen.has(o.id)), ...rows]);
}

// ---------------------------------------------------------------- expenses

function expenseView(e: typeof t.expenses.$inferSelect, names: Map<string, string>): ExpenseView {
  return {
    id: e.id,
    propertyId: e.propertyId,
    category: e.category as ExpenseCategory,
    description: e.description,
    amount: e.amount,
    method: e.method as PaymentMethod,
    day: e.day,
    createdAt: e.createdAt.toISOString(),
    createdByName: e.createdBy ? (names.get(e.createdBy) ?? null) : null,
    voidedAt: iso(e.voidedAt),
    voidReason: e.voidReason,
  };
}

export async function recordExpense(tx: Tx, actor: Actor, body: z.infer<typeof expenseBody>): Promise<ExpenseView> {
  assertCan(actor, 'money:expenses', body.propertyId);
  const [again] = await tx.select().from(t.expenses).where(eq(t.expenses.id, body.id));
  if (again) return expenseView(again, await userNames(tx, [again.createdBy]));
  const settings = await settingsAt(tx, actor, body.propertyId);
  const today = await businessDay(tx, actor, body.propertyId);
  const day = body.day ?? today;
  if (day > companyToday(actor)) fail('bad_request', { day: 'An expense can not be in the future' });
  if (await isDayClosed(tx, body.propertyId, day)) fail('day_closed');
  const shift = await openShiftOf(tx, actor, body.propertyId);
  if (body.method === 'cash' && settings.cashShifts && !shift)
    fail('shift_required', undefined, 'Open your cash shift to pay an expense in cash.');
  await tx.insert(t.expenses).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    shiftId: body.method === 'cash' ? (shift?.id ?? null) : null,
    category: body.category,
    description: body.description,
    amount: body.amount,
    method: body.method,
    day,
    currency: actor.company.currency,
    createdBy: actor.userId,
  });
  await post(tx, {
    companyId: actor.companyId,
    propertyId: body.propertyId,
    day,
    source: 'expense',
    sourceId: body.id,
    memo: body.description,
    currency: actor.company.currency,
    lines: [
      { account: 'expenses', debit: body.amount },
      { account: moneyAccount(body.method), credit: body.amount },
    ],
  });
  const [row] = await tx.select().from(t.expenses).where(eq(t.expenses.id, body.id));
  return expenseView(row!, await userNames(tx, [row!.createdBy]));
}

export async function voidExpense(tx: Tx, actor: Actor, id: string, reason: string): Promise<ExpenseView> {
  const [e] = await tx.select().from(t.expenses).where(eq(t.expenses.id, id)).for('update');
  if (!e) fail('not_found');
  assertCan(actor, 'money:shifts_all', e.propertyId);
  if (e.voidedAt) fail('already_voided');
  const day = await businessDay(tx, actor, e.propertyId);
  await tx
    .update(t.expenses)
    .set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason })
    .where(eq(t.expenses.id, id));
  await reverse(tx, id, day, `Expense cancelled (${reason})`);
  await audit(tx, actor, {
    action: 'expense.voided',
    entity: 'expense',
    entityId: id,
    summary: `Cancelled expense "${e.description}" of ${e.amount}: ${reason}`,
  });
  const [row] = await tx.select().from(t.expenses).where(eq(t.expenses.id, id));
  return expenseView(row!, await userNames(tx, [row!.createdBy]));
}

export async function listExpenses(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  from: string,
  to: string,
): Promise<ExpenseView[]> {
  assertCan(actor, 'money:expenses', propertyId);
  const rows = await tx
    .select()
    .from(t.expenses)
    .where(and(eq(t.expenses.propertyId, propertyId), gte(t.expenses.day, from), lte(t.expenses.day, to)))
    .orderBy(desc(t.expenses.createdAt))
    .limit(500);
  const names = await userNames(
    tx,
    rows.map((r) => r.createdBy),
  );
  return rows.map((r) => expenseView(r, names));
}

// ---------------------------------------------------------------- day close and reports

export async function dayReport(tx: Tx, actor: Actor, propertyId: string, day: string): Promise<DayReport> {
  assertCan(actor, 'money:reports', propertyId);
  const income = await tx
    .select({ kind: t.charges.kind, amount: sql<number>`sum(${t.charges.amount})::float8` })
    .from(t.charges)
    .where(and(eq(t.charges.propertyId, propertyId), eq(t.charges.day, day), isNull(t.charges.voidedAt)))
    .groupBy(t.charges.kind);
  // Restaurant sales paid at once (not on a room bill) count as income too.
  const orderIncome = await ordersIncome(tx, [propertyId], day, day);
  const payments = await tx
    .select({ method: t.payments.method, amount: sql<number>`sum(${t.payments.amount})::float8` })
    .from(t.payments)
    .where(and(eq(t.payments.propertyId, propertyId), eq(t.payments.day, day), isNull(t.payments.voidedAt)))
    .groupBy(t.payments.method);
  const expenses = await tx
    .select({ category: t.expenses.category, amount: sql<number>`sum(${t.expenses.amount})::float8` })
    .from(t.expenses)
    .where(and(eq(t.expenses.propertyId, propertyId), eq(t.expenses.day, day), isNull(t.expenses.voidedAt)))
    .groupBy(t.expenses.category);
  const [sold] = await tx
    .select({ n: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${t.charges.amount}), 0)::float8` })
    .from(t.charges)
    .where(and(eq(t.charges.propertyId, propertyId), eq(t.charges.night, day), isNull(t.charges.voidedAt)));
  const [roomCount] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(t.rooms)
    .where(and(eq(t.rooms.propertyId, propertyId), isNull(t.rooms.archivedAt)));
  const [moves] = await tx
    .select({
      arrivals: sql<number>`count(*) filter (where ${t.stays.arrival} = ${day} and ${t.stays.status} in ('in_house','checked_out'))::int`,
      departures: sql<number>`count(*) filter (where ${t.stays.status} = 'checked_out' and ${t.stays.departure} = ${day})::int`,
    })
    .from(t.stays)
    .where(eq(t.stays.propertyId, propertyId));
  const [close] = await tx
    .select()
    .from(t.dayCloses)
    .where(and(eq(t.dayCloses.propertyId, propertyId), eq(t.dayCloses.day, day)));
  const shifts = await listShifts(tx, actor, propertyId, day, day);
  const voidedCharges = await tx
    .select({
      description: t.charges.description,
      amount: t.charges.amount,
      reason: t.charges.voidReason,
      by: t.charges.voidedBy,
    })
    .from(t.charges)
    .where(
      and(
        eq(t.charges.propertyId, propertyId),
        sql`(${t.charges.voidedAt} at time zone ${actor.company.timezone})::date = ${day}::date`,
      ),
    );
  const voidedPayments = await tx
    .select({
      method: t.payments.method,
      amount: t.payments.amount,
      reason: t.payments.voidReason,
      by: t.payments.voidedBy,
    })
    .from(t.payments)
    .where(
      and(
        eq(t.payments.propertyId, propertyId),
        sql`(${t.payments.voidedAt} at time zone ${actor.company.timezone})::date = ${day}::date`,
      ),
    );
  const names = await userNames(tx, [
    close?.closedBy ?? null,
    ...voidedCharges.map((v) => v.by),
    ...voidedPayments.map((v) => v.by),
  ]);
  const inHouse = await tx
    .select({ id: t.stays.id })
    .from(t.stays)
    .where(and(eq(t.stays.propertyId, propertyId), eq(t.stays.status, 'in_house')));
  const balances = await balancesOf(
    tx,
    inHouse.map((s) => s.id),
  );
  const incomeRows = mergeIncome(
    income.map((i) => ({ kind: i.kind as ChargeKind, amount: num(i.amount) })),
    orderIncome,
  );
  const roomsSold = num(sold?.n);
  const roomsTotal = num(roomCount?.n);
  return {
    propertyId,
    day,
    closed: Boolean(close),
    closedAt: iso(close?.closedAt ?? null),
    closedByName: close?.closedBy ? (names.get(close.closedBy) ?? null) : null,
    income: incomeRows,
    incomeTotal: incomeRows.reduce((s, i) => s + i.amount, 0),
    payments: payments.map((p) => ({ method: p.method as PaymentMethod, amount: num(p.amount) })),
    paymentsTotal: payments.reduce((s, p) => s + num(p.amount), 0),
    expenses: expenses.map((e) => ({ category: e.category as ExpenseCategory, amount: num(e.amount) })),
    expensesTotal: expenses.reduce((s, e) => s + num(e.amount), 0),
    roomsSold,
    roomsTotal,
    occupancyPercent: roomsTotal ? Math.round((roomsSold / roomsTotal) * 100) : 0,
    averageRate: roomsSold ? Math.round(num(sold?.total) / roomsSold) : 0,
    arrivals: num(moves?.arrivals),
    departures: num(moves?.departures),
    unpaidInHouse: [...balances.values()].filter((b) => b > 0).reduce((s, b) => s + b, 0),
    shifts,
    voids: [
      ...voidedCharges.map((v) => ({
        what: 'charge' as const,
        description: v.description,
        amount: v.amount,
        reason: v.reason ?? '',
        byName: v.by ? (names.get(v.by) ?? null) : null,
      })),
      ...voidedPayments.map((v) => ({
        what: 'payment' as const,
        description: `${v.method} payment`,
        amount: v.amount,
        reason: v.reason ?? '',
        byName: v.by ? (names.get(v.by) ?? null) : null,
      })),
    ],
  };
}

/** Income from restaurant orders that were paid at once (charged orders are on room bills). */
async function ordersIncome(
  tx: Tx,
  propertyIds: string[],
  from: string,
  to: string,
): Promise<{ kind: ChargeKind; amount: number }[]> {
  if (!propertyIds.length) return [];
  const rows = await tx
    .select({
      kind: t.orderLines.kind,
      amount: sql<number>`sum(${t.orderLines.quantity} * ${t.orderLines.unitPrice})::float8`,
    })
    .from(t.orderLines)
    .innerJoin(t.orders, eq(t.orders.id, t.orderLines.orderId))
    .where(
      and(
        inArray(t.orders.propertyId, propertyIds),
        eq(t.orders.status, 'paid'),
        gte(t.orders.day, from),
        lte(t.orders.day, to),
        sql`${t.orderLines.status} <> 'void'`,
      ),
    )
    .groupBy(t.orderLines.kind);
  const fees = await tx
    .select({ amount: sql<number>`coalesce(sum(${t.orders.serviceFee}), 0)::float8` })
    .from(t.orders)
    .where(
      and(
        inArray(t.orders.propertyId, propertyIds),
        eq(t.orders.status, 'paid'),
        gte(t.orders.day, from),
        lte(t.orders.day, to),
      ),
    );
  const out = rows.map((r) => ({ kind: r.kind as ChargeKind, amount: num(r.amount) }));
  if (num(fees[0]?.amount)) out.push({ kind: 'room_service', amount: num(fees[0]?.amount) });
  return out;
}

function mergeIncome(a: { kind: ChargeKind; amount: number }[], b: { kind: ChargeKind; amount: number }[]) {
  const map = new Map<ChargeKind, number>();
  for (const x of [...a, ...b]) map.set(x.kind, (map.get(x.kind) ?? 0) + x.amount);
  return [...map.entries()].map(([kind, amount]) => ({ kind, amount })).sort((x, y) => y.amount - x.amount);
}

export async function closeDay(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  day: string,
  note?: string,
): Promise<DayReport> {
  assertCan(actor, 'money:close_day', propertyId);
  if (day > companyToday(actor)) fail('bad_request', { day: 'A day can not be closed before it starts' });
  if (await isDayClosed(tx, propertyId, day)) fail('day_closed', undefined, 'This day is already closed.');
  const open = await tx
    .select({ id: t.shifts.id })
    .from(t.shifts)
    .where(
      and(
        eq(t.shifts.propertyId, propertyId),
        eq(t.shifts.status, 'open'),
        lte(t.shifts.openedAt, new Date(`${addDays(day, 1)}T00:00:00Z`)),
      ),
    );
  if (open.length) fail('bad_request', { shifts: `${open.length} cash shift(s) are still open. Close them first.` });
  // Every in-house guest's night up to this day goes on their bill before the day closes.
  const inHouse = await tx
    .select()
    .from(t.stays)
    .where(and(eq(t.stays.propertyId, propertyId), eq(t.stays.status, 'in_house')));
  for (const stay of inHouse) await postDueNights(tx, actor, stay, day);
  await tx.insert(t.dayCloses).values({
    id: crypto.randomUUID(),
    companyId: actor.companyId,
    propertyId,
    day,
    note: note ?? null,
    closedBy: actor.userId,
  });
  await audit(tx, actor, {
    action: 'day.closed',
    entity: 'property',
    entityId: propertyId,
    summary: `Business day ${day} closed`,
  });
  return dayReport(tx, actor, propertyId, day);
}

export async function periodReport(
  tx: Tx,
  actor: Actor,
  propertyId: string | null,
  from: string,
  to: string,
): Promise<PeriodReport> {
  if (to < from || daysBetween(from, to) > 400) fail('bad_request', { to: 'Choose a period of at most 400 days' });
  const visible = await visiblePropertyIds(tx, actor);
  const ids = propertyId ? [propertyId] : propertiesWith(actor.access, 'money:reports', visible);
  if (propertyId) assertCan(actor, 'money:reports', propertyId);
  if (!ids.length) fail('forbidden');

  const charges = await tx
    .select({
      day: t.charges.day,
      kind: t.charges.kind,
      amount: sql<number>`sum(${t.charges.amount})::float8`,
      vat: sql<number>`sum(${t.charges.vatAmount})::float8`,
    })
    .from(t.charges)
    .where(
      and(
        inArray(t.charges.propertyId, ids),
        gte(t.charges.day, from),
        lte(t.charges.day, to),
        isNull(t.charges.voidedAt),
      ),
    )
    .groupBy(t.charges.day, t.charges.kind);
  const orderInc = await ordersIncome(tx, ids, from, to);
  const pays = await tx
    .select({ day: t.payments.day, method: t.payments.method, amount: sql<number>`sum(${t.payments.amount})::float8` })
    .from(t.payments)
    .where(
      and(
        inArray(t.payments.propertyId, ids),
        gte(t.payments.day, from),
        lte(t.payments.day, to),
        isNull(t.payments.voidedAt),
      ),
    )
    .groupBy(t.payments.day, t.payments.method);
  const exps = await tx
    .select({
      day: t.expenses.day,
      category: t.expenses.category,
      amount: sql<number>`sum(${t.expenses.amount})::float8`,
    })
    .from(t.expenses)
    .where(
      and(
        inArray(t.expenses.propertyId, ids),
        gte(t.expenses.day, from),
        lte(t.expenses.day, to),
        isNull(t.expenses.voidedAt),
      ),
    )
    .groupBy(t.expenses.day, t.expenses.category);
  const nights = await tx
    .select({
      night: t.charges.night,
      n: sql<number>`count(*)::int`,
      total: sql<number>`sum(${t.charges.amount})::float8`,
    })
    .from(t.charges)
    .where(
      and(
        inArray(t.charges.propertyId, ids),
        gte(t.charges.night, from),
        lte(t.charges.night, to),
        isNull(t.charges.voidedAt),
      ),
    )
    .groupBy(t.charges.night);
  const [roomCount] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(t.rooms)
    .where(and(inArray(t.rooms.propertyId, ids), isNull(t.rooms.archivedAt)));
  const vatTotal = charges.reduce((s, c) => s + num(c.vat), 0);

  const days: PeriodReport['days'] = [];
  const rooms = num(roomCount?.n);
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const sold = num(nights.find((n) => n.night === d)?.n);
    days.push({
      day: d,
      income: charges.filter((c) => c.day === d).reduce((s, c) => s + num(c.amount), 0),
      payments: pays.filter((p) => p.day === d).reduce((s, p) => s + num(p.amount), 0),
      expenses: exps.filter((e) => e.day === d).reduce((s, e) => s + num(e.amount), 0),
      occupancyPercent: rooms ? Math.round((sold / rooms) * 100) : 0,
    });
  }
  const group = <K extends string>(rows: { key: K; amount: number }[]) => {
    const m = new Map<K, number>();
    for (const r of rows) m.set(r.key, (m.get(r.key) ?? 0) + r.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const incomeByKind = mergeIncome(
    charges.map((c) => ({ kind: c.kind as ChargeKind, amount: num(c.amount) })),
    orderInc,
  );
  const incomeTotal = incomeByKind.reduce((s, i) => s + i.amount, 0);
  const expensesTotal = exps.reduce((s, e) => s + num(e.amount), 0);
  const roomNightsSold = nights.reduce((s, n) => s + num(n.n), 0);
  const roomIncome = nights.reduce((s, n) => s + num(n.total), 0);
  const roomNightsAvailable = rooms * (daysBetween(from, to) + 1);
  return {
    from,
    to,
    propertyId,
    days,
    incomeByKind,
    paymentsByMethod: group(pays.map((p) => ({ key: p.method as PaymentMethod, amount: num(p.amount) }))).map(
      ([method, amount]) => ({ method, amount }),
    ),
    expensesByCategory: group(exps.map((e) => ({ key: e.category as ExpenseCategory, amount: num(e.amount) }))).map(
      ([category, amount]) => ({ category, amount }),
    ),
    incomeTotal,
    vatTotal,
    expensesTotal,
    profit: incomeTotal - vatTotal - expensesTotal,
    roomNightsSold,
    roomNightsAvailable,
    occupancyPercent: roomNightsAvailable ? Math.round((roomNightsSold / roomNightsAvailable) * 100) : 0,
    averageRate: roomNightsSold ? Math.round(roomIncome / roomNightsSold) : 0,
    revPar: roomNightsAvailable ? Math.round(roomIncome / roomNightsAvailable) : 0,
  };
}

/** The trial balance: every account's debits, credits and balance over a period. */
export async function accounts(
  tx: Tx,
  actor: Actor,
  propertyId: string | null,
  from: string,
  to: string,
): Promise<AccountsView> {
  const visible = await visiblePropertyIds(tx, actor);
  const ids = propertyId ? [propertyId] : propertiesWith(actor.access, 'money:reports', visible);
  if (propertyId) assertCan(actor, 'money:reports', propertyId);
  if (!ids.length) fail('forbidden');
  const rows = await tx
    .select({
      account: t.journalLines.account,
      debit: sql<number>`sum(${t.journalLines.debit})::float8`,
      credit: sql<number>`sum(${t.journalLines.credit})::float8`,
    })
    .from(t.journalLines)
    .innerJoin(t.journalEntries, eq(t.journalEntries.id, t.journalLines.entryId))
    .where(
      and(inArray(t.journalEntries.propertyId, ids), gte(t.journalEntries.day, from), lte(t.journalEntries.day, to)),
    )
    .groupBy(t.journalLines.account)
    .orderBy(asc(t.journalLines.account));
  const meta = new Map(Object.values(ACCOUNTS).map((a) => [a.code as string, a]));
  const lines = rows.map((r) => {
    const a = meta.get(r.account);
    const debit = num(r.debit);
    const credit = num(r.credit);
    const debitNormal = a?.type === 'asset' || a?.type === 'expense';
    return {
      code: r.account,
      name: a?.name ?? r.account,
      type: a?.type ?? 'other',
      debit,
      credit,
      balance: debitNormal ? debit - credit : credit - debit,
    };
  });
  return {
    from,
    to,
    lines,
    totalDebit: lines.reduce((s, l) => s + l.debit, 0),
    totalCredit: lines.reduce((s, l) => s + l.credit, 0),
  };
}
