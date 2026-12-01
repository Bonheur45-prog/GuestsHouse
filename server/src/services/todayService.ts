import {
  addDays,
  can,
  formatMoney,
  propertiesWith,
  type TodayAlert,
  type TodayProperty,
  type TodayView,
} from '@gh/contracts';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import type { Actor } from './actor';
import { listAccounts } from './accountService';
import { myRoomsToClean } from './housekeepingService';
import { myOpenJobs } from './maintenanceService';
import { stockView } from './stockService';
import { board } from './boardService';
import { companyToday } from './context';
import { dayReport, listShifts, myShift, periodReport } from './moneyService';
import { visiblePropertyIds } from './propertyService';

/**
 * The first screen for everyone: what each property looks like today, the money (for people
 * who see reports), what needs attention, and the person's own work. Each block is built only
 * when the person holds the permission for it on that property.
 */
export async function today(tx: Tx, actor: Actor, currentPropertyId: string | null): Promise<TodayView> {
  const day = companyToday(actor);
  const monthStart = `${day.slice(0, 8)}01`;
  const weekStart = addDays(day, -6);
  const visible = await visiblePropertyIds(tx, actor);
  const props = visible.length
    ? await tx
        .select({ id: t.properties.id, name: t.properties.name })
        .from(t.properties)
        .where(and(inArray(t.properties.id, visible), isNull(t.properties.archivedAt)))
    : [];
  const company = await tx.select({ currency: t.companies.currency }).from(t.companies).limit(1);
  const currency = company[0]?.currency ?? 'RWF';
  const alerts: TodayAlert[] = [];
  const out: TodayProperty[] = [];

  for (const p of props) {
    const seesDesk = can(actor.access, 'frontdesk:view', p.id);
    const seesMoney = can(actor.access, 'money:reports', p.id);
    const item: TodayProperty = { propertyId: p.id, name: p.name, day, rooms: null, money: null, toClean: null };

    if (seesDesk) {
      const b = await board(tx, actor, p.id, day);
      const occupied = b.rooms.filter((r) => r.stay && r.stay.status === 'in_house').length;
      item.rooms = {
        total: b.rooms.length,
        occupied,
        occupancyPercent: b.occupancyPercent,
        arrivals: b.arrivals,
        departures: b.departures,
        toClean: b.toClean,
        outOfOrder: b.outOfOrder,
      };
      if (b.outOfOrder)
        alerts.push({
          id: `ooo-${p.id}`,
          kind: 'out_of_order',
          tone: 'warn',
          title: `${b.outOfOrder} ${b.outOfOrder === 1 ? 'room' : 'rooms'} out of order`,
          detail: `${p.name}: these rooms cannot be sold until they are fixed.`,
          propertyId: p.id,
          link: '/housekeeping',
        });
      const leavingOwing = b.departures.filter((s) => s.status === 'in_house' && s.balance > 0);
      if (leavingOwing.length)
        alerts.push({
          id: `owing-${p.id}`,
          kind: 'leaving_unpaid',
          tone: 'warn',
          title: `${leavingOwing.length} leaving today still ${leavingOwing.length === 1 ? 'owes' : 'owe'}`,
          detail: `${p.name}: ${leavingOwing.map((s) => `${s.guestName} (room ${s.roomNumber})`).join(', ')}.`,
          propertyId: p.id,
          link: '/frontdesk',
        });
    } else if (can(actor.access, 'housekeeping:view', p.id)) {
      const [row] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(t.rooms)
        .where(and(eq(t.rooms.propertyId, p.id), isNull(t.rooms.archivedAt), eq(t.rooms.status, 'dirty')));
      item.toClean = row?.n ?? 0;
    }

    if (seesMoney) {
      const d = await dayReport(tx, actor, p.id, day);
      const week = await periodReport(tx, actor, p.id, weekStart, day);
      const month = await periodReport(tx, actor, p.id, monthStart, day);
      item.money = {
        today: { income: d.incomeTotal, payments: d.paymentsTotal, expenses: d.expensesTotal },
        week: { income: week.incomeTotal, expenses: week.expensesTotal },
        month: {
          income: month.incomeTotal,
          expenses: month.expensesTotal,
          profit: month.profit,
          occupancyPercent: month.occupancyPercent,
          averageRate: month.averageRate,
        },
        unpaidInHouse: d.unpaidInHouse,
        dayClosed: d.closed,
      };
      if (d.voids.length)
        alerts.push({
          id: `voids-${p.id}`,
          kind: 'voids',
          tone: 'info',
          title: `${d.voids.length} ${d.voids.length === 1 ? 'cancellation' : 'cancellations'} today`,
          detail: `${p.name}: ${d.voids
            .slice(0, 3)
            .map((v) => `${v.description} by ${v.byName ?? 'someone'}: ${v.reason}`)
            .join('; ')}${d.voids.length > 3 ? '; and more' : ''}.`,
          propertyId: p.id,
          link: '/money',
        });
      if (can(actor.access, 'money:close_day', p.id)) {
        const y = await dayReport(tx, actor, p.id, addDays(day, -1));
        if (!y.closed && (y.incomeTotal || y.paymentsTotal || y.expensesTotal))
          alerts.push({
            id: `close-${p.id}`,
            kind: 'day_not_closed',
            tone: 'warn',
            title: 'Yesterday is not closed',
            detail: `${p.name}: check the cash and close the day so its numbers are fixed.`,
            propertyId: p.id,
            link: '/money',
          });
      }
    }

    if (can(actor.access, 'money:shifts_all', p.id)) {
      const shifts = await listShifts(tx, actor, p.id, addDays(day, -6), day);
      for (const s of shifts.filter((x) => x.difference !== null && x.difference !== 0 && !x.confirmedByName))
        alerts.push({
          id: `cash-${s.id}`,
          kind: 'cash_difference',
          tone: 'danger',
          title: `Cash ${s.difference! < 0 ? 'short' : 'over'} on ${s.userName}'s shift`,
          detail: `${p.name}: counted ${formatMoney(s.countedCash ?? 0, currency)}, expected ${formatMoney(s.expectedCash, currency)}. Confirm the handover once you have looked into it.`,
          propertyId: p.id,
          link: '/money',
        });
    }
    out.push(item);
  }

  // Company accounts paid late (they belong to the company, not to one property).
  if (out.some((p) => p.money)) {
    const accounts = await listAccounts(tx, actor);
    for (const a of accounts.filter((x) => !x.archivedAt && x.owes > 0 && x.oldestUnpaidDay)) {
      if (addDays(a.oldestUnpaidDay!, a.paymentTermsDays) < day)
        alerts.push({
          id: `acct-${a.id}`,
          kind: 'account_overdue',
          tone: 'warn',
          title: `${a.name} is late paying`,
          detail: `It owes ${formatMoney(a.owes, currency)} and pays within ${a.paymentTermsDays} days.`,
          propertyId: null,
          link: '/frontdesk?view=accounts',
        });
    }
  }

  // The trend: every property the person sees reports for, together.
  const moneyIds = propertiesWith(actor.access, 'money:reports', visible);
  const trend = moneyIds.length
    ? (await periodReport(tx, actor, null, addDays(day, -29), day)).days.map((d) => ({
        day: d.day,
        income: d.income,
        expenses: d.expenses,
      }))
    : null;

  const here = currentPropertyId && visible.includes(currentPropertyId) ? currentPropertyId : (visible[0] ?? null);
  const mayShift = here ? can(actor.access, 'money:shift', here) : false;
  const shift = here && mayShift ? await myShift(tx, actor, here) : null;
  if (mayShift && !shift && here && can(actor.access, 'money:take_payment', here))
    alerts.push({
      id: 'no-shift',
      kind: 'no_shift',
      tone: 'info',
      title: 'Your cash shift is not open',
      detail: 'Open it before you take cash, so your drawer can be counted at the end.',
      propertyId: here,
      link: '/money',
    });

  let kitchenWaiting: number | null = null;
  const kitchenIds = propertiesWith(actor.access, 'restaurant:kitchen', visible);
  if (kitchenIds.length) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(t.orderLines)
      .innerJoin(t.orders, eq(t.orders.id, t.orderLines.orderId))
      .where(and(inArray(t.orders.propertyId, kitchenIds), eq(t.orderLines.status, 'sent')));
    kitchenWaiting = row?.n ?? 0;
  }
  let openOrders: number | null = null;
  const orderIds = propertiesWith(actor.access, 'restaurant:order', visible);
  if (orderIds.length) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(t.orders)
      .where(and(inArray(t.orders.propertyId, orderIds), eq(t.orders.status, 'open')));
    openOrders = row?.n ?? 0;
  }

  const myRooms = propertiesWith(actor.access, 'housekeeping:update', visible).length
    ? await myRoomsToClean(tx, actor)
    : null;
  const myJobs = propertiesWith(actor.access, 'maintenance:work', visible).length ? await myOpenJobs(tx, actor) : null;
  for (const pid of propertiesWith(actor.access, 'maintenance:manage', visible)) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(t.maintenanceJobs)
      .where(
        and(
          eq(t.maintenanceJobs.propertyId, pid),
          eq(t.maintenanceJobs.priority, 'urgent'),
          inArray(t.maintenanceJobs.status, ['open', 'in_progress', 'waiting']),
        ),
      );
    const n = row?.n ?? 0;
    if (n)
      alerts.push({
        id: `urgent-${pid}`,
        kind: 'urgent_repairs',
        tone: 'danger',
        title: `${n} urgent ${n === 1 ? 'repair' : 'repairs'} not fixed yet`,
        detail: `${props.find((p) => p.id === pid)?.name ?? 'A property'}: give each one to someone and follow it up.`,
        propertyId: pid,
        link: '/maintenance',
      });
  }

  for (const pid of propertiesWith(actor.access, 'stock:view', visible)) {
    if (!can(actor.access, 'stock:manage', pid) && !can(actor.access, 'stock:receive', pid)) continue;
    const view = await stockView(tx, actor, pid);
    const low = view.items.filter((i) => i.low);
    if (low.length)
      alerts.push({
        id: `stock-${pid}`,
        kind: 'low_stock',
        tone: 'warn',
        title: `${low.length} ${low.length === 1 ? 'item is' : 'items are'} running low`,
        detail: `${low
          .slice(0, 4)
          .map((i) => `${i.name} (${i.quantity} ${i.unit})`)
          .join(', ')}${low.length > 4 ? ', and more' : ''}.`,
        propertyId: pid,
        link: '/stock',
      });
  }

  const order = { danger: 0, warn: 1, info: 2 } as const;
  alerts.sort((a, b) => order[a.tone] - order[b.tone]);
  return {
    day,
    currency,
    properties: out,
    trend,
    alerts,
    me: { shift, mayOpenShift: mayShift, kitchenWaiting, openOrders, myJobs, myRooms },
  };
}
