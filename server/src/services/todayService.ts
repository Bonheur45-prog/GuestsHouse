import {
  addDays,
  can,
  formatMoney,
  propertiesWith,
  type TodayAlert,
  type TodayProperty,
  type TodayView,
} from '../contracts';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { inCompany, t, type Tx } from '../data';
import type { Actor } from './actor';
import { listAccounts } from './accountService';
import { myRoomsToClean } from './housekeepingService';
import { myOpenJobs } from './maintenanceService';
import { lowStockAt } from './stockService';
import { board } from './boardService';
import { companyToday } from './context';
import { dayReport, listShifts, myShift, periodReport } from './moneyService';
import { visiblePropertyIds } from './propertyService';

/**
 * The first screen for everyone: what each property looks like today, the money (for people
 * who see reports), what needs attention, and the person's own work. Each block is built only
 * when the person holds the permission for it on that property.
 *
 * The blocks do not depend on each other, so each is read in its own transaction and they run
 * side by side (never two queries on one transaction: build rule 14). With the database far
 * away, the screen then waits for the slowest block instead of for every query in a row.
 */
export async function today(actor: Actor, currentPropertyId: string | null): Promise<TodayView> {
  const read = <T>(work: (tx: Tx) => Promise<T>) => inCompany(actor.companyId, work);
  const day = companyToday(actor);
  const monthStart = `${day.slice(0, 8)}01`;
  const weekStart = addDays(day, -6);

  const { visible, props, currency } = await read(async (tx) => {
    const visible = await visiblePropertyIds(tx, actor);
    const props = visible.length
      ? await tx
          .select({ id: t.properties.id, name: t.properties.name })
          .from(t.properties)
          .where(and(inArray(t.properties.id, visible), isNull(t.properties.archivedAt)))
      : [];
    const company = await tx.select({ currency: t.companies.currency }).from(t.companies).limit(1);
    return { visible, props, currency: company[0]?.currency ?? 'RWF' };
  });

  // ---------------------------------------------------------------- one property's blocks

  type Part = { item: TodayProperty; alerts: TodayAlert[] };

  const deskPart = async (p: { id: string; name: string }, item: TodayProperty): Promise<TodayAlert[]> => {
    const alerts: TodayAlert[] = [];
    if (can(actor.access, 'frontdesk:view', p.id)) {
      const b = await read((tx) => board(tx, actor, p.id, day));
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
      const [row] = await read((tx) =>
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(t.rooms)
          .where(and(eq(t.rooms.propertyId, p.id), isNull(t.rooms.archivedAt), eq(t.rooms.status, 'dirty'))),
      );
      item.toClean = row?.n ?? 0;
    }
    return alerts;
  };

  const moneyPart = async (p: { id: string; name: string }, item: TodayProperty): Promise<TodayAlert[]> => {
    if (!can(actor.access, 'money:reports', p.id)) return [];
    const alerts: TodayAlert[] = [];
    const mayClose = can(actor.access, 'money:close_day', p.id);
    const [d, week, month, y] = await Promise.all([
      read((tx) => dayReport(tx, actor, p.id, day)),
      read((tx) => periodReport(tx, actor, p.id, weekStart, day)),
      read((tx) => periodReport(tx, actor, p.id, monthStart, day)),
      mayClose ? read((tx) => dayReport(tx, actor, p.id, addDays(day, -1))) : Promise.resolve(null),
    ]);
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
    if (y && !y.closed && (y.incomeTotal || y.paymentsTotal || y.expensesTotal))
      alerts.push({
        id: `close-${p.id}`,
        kind: 'day_not_closed',
        tone: 'warn',
        title: 'Yesterday is not closed',
        detail: `${p.name}: check the cash and close the day so its numbers are fixed.`,
        propertyId: p.id,
        link: '/money',
      });
    return alerts;
  };

  const cashPart = async (p: { id: string; name: string }): Promise<TodayAlert[]> => {
    if (!can(actor.access, 'money:shifts_all', p.id)) return [];
    const shifts = await read((tx) => listShifts(tx, actor, p.id, addDays(day, -6), day));
    return shifts
      .filter((x) => x.difference !== null && x.difference !== 0 && !x.confirmedByName)
      .map((s) => ({
        id: `cash-${s.id}`,
        kind: 'cash_difference' as const,
        tone: 'danger' as const,
        title: `Cash ${s.difference! < 0 ? 'short' : 'over'} on ${s.userName}'s shift`,
        detail: `${p.name}: counted ${formatMoney(s.countedCash ?? 0, currency)}, expected ${formatMoney(s.expectedCash, currency)}. Confirm the handover once you have looked into it.`,
        propertyId: p.id,
        link: '/money',
      }));
  };

  const propertyPart = async (p: { id: string; name: string }): Promise<Part> => {
    const item: TodayProperty = { propertyId: p.id, name: p.name, day, rooms: null, money: null, toClean: null };
    const [desk, money, cash] = await Promise.all([deskPart(p, item), moneyPart(p, item), cashPart(p)]);
    return { item, alerts: [...desk, ...money, ...cash] };
  };

  // ---------------------------------------------------------------- the company's blocks

  const moneyIds = propertiesWith(actor.access, 'money:reports', visible);
  const accountsPart = async (): Promise<TodayAlert[]> => {
    // Company accounts paid late (they belong to the company, not to one property).
    if (!props.some((p) => moneyIds.includes(p.id))) return [];
    const accounts = await read((tx) => listAccounts(tx, actor));
    return accounts
      .filter((x) => !x.archivedAt && x.owes > 0 && x.oldestUnpaidDay)
      .filter((a) => addDays(a.oldestUnpaidDay!, a.paymentTermsDays) < day)
      .map((a) => ({
        id: `acct-${a.id}`,
        kind: 'account_overdue' as const,
        tone: 'warn' as const,
        title: `${a.name} is late paying`,
        detail: `It owes ${formatMoney(a.owes, currency)} and pays within ${a.paymentTermsDays} days.`,
        propertyId: null,
        link: '/frontdesk?view=accounts',
      }));
  };

  // The trend: every property the person sees reports for, together.
  const trendPart = async () =>
    moneyIds.length
      ? (await read((tx) => periodReport(tx, actor, null, addDays(day, -29), day))).days.map((d) => ({
          day: d.day,
          income: d.income,
          expenses: d.expenses,
        }))
      : null;

  const here = currentPropertyId && visible.includes(currentPropertyId) ? currentPropertyId : (visible[0] ?? null);
  const mayShift = here ? can(actor.access, 'money:shift', here) : false;
  const shiftPart = async () => (here && mayShift ? read((tx) => myShift(tx, actor, here)) : null);

  const countsPart = async () => {
    const kitchenIds = propertiesWith(actor.access, 'restaurant:kitchen', visible);
    const orderIds = propertiesWith(actor.access, 'restaurant:order', visible);
    if (!kitchenIds.length && !orderIds.length) return { kitchenWaiting: null, openOrders: null };
    return read(async (tx) => {
      let kitchenWaiting: number | null = null;
      if (kitchenIds.length) {
        const [row] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(t.orderLines)
          .innerJoin(t.orders, eq(t.orders.id, t.orderLines.orderId))
          .where(and(inArray(t.orders.propertyId, kitchenIds), eq(t.orderLines.status, 'sent')));
        kitchenWaiting = row?.n ?? 0;
      }
      let openOrders: number | null = null;
      if (orderIds.length) {
        const [row] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(t.orders)
          .where(and(inArray(t.orders.propertyId, orderIds), eq(t.orders.status, 'open')));
        openOrders = row?.n ?? 0;
      }
      return { kitchenWaiting, openOrders };
    });
  };

  const myRoomsPart = async () =>
    propertiesWith(actor.access, 'housekeeping:update', visible).length
      ? read((tx) => myRoomsToClean(tx, actor))
      : null;
  const myJobsPart = async () =>
    propertiesWith(actor.access, 'maintenance:work', visible).length ? read((tx) => myOpenJobs(tx, actor)) : null;

  const urgentPart = async (): Promise<TodayAlert[]> => {
    const ids = propertiesWith(actor.access, 'maintenance:manage', visible);
    if (!ids.length) return [];
    const rows = await read((tx) =>
      tx
        .select({ pid: t.maintenanceJobs.propertyId, n: sql<number>`count(*)::int` })
        .from(t.maintenanceJobs)
        .where(
          and(
            inArray(t.maintenanceJobs.propertyId, ids),
            eq(t.maintenanceJobs.priority, 'urgent'),
            inArray(t.maintenanceJobs.status, ['open', 'in_progress', 'waiting']),
          ),
        )
        .groupBy(t.maintenanceJobs.propertyId),
    );
    return ids.flatMap((pid) => {
      const n = Number(rows.find((r) => r.pid === pid)?.n ?? 0);
      return n
        ? [
            {
              id: `urgent-${pid}`,
              kind: 'urgent_repairs' as const,
              tone: 'danger' as const,
              title: `${n} urgent ${n === 1 ? 'repair' : 'repairs'} not fixed yet`,
              detail: `${props.find((p) => p.id === pid)?.name ?? 'A property'}: give each one to someone and follow it up.`,
              propertyId: pid,
              link: '/maintenance',
            },
          ]
        : [];
    });
  };

  const stockPart = async (pid: string): Promise<TodayAlert[]> => {
    if (!can(actor.access, 'stock:manage', pid) && !can(actor.access, 'stock:receive', pid)) return [];
    const low = await read((tx) => lowStockAt(tx, actor, pid));
    return low.length
      ? [
          {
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
          },
        ]
      : [];
  };

  const [parts, accountAlerts, trend, shift, counts, myRooms, myJobs, urgentAlerts, stockAlerts] = await Promise.all([
    Promise.all(props.map(propertyPart)),
    accountsPart(),
    trendPart(),
    shiftPart(),
    countsPart(),
    myRoomsPart(),
    myJobsPart(),
    urgentPart(),
    Promise.all(propertiesWith(actor.access, 'stock:view', visible).map(stockPart)),
  ]);

  // Alerts keep the order the screen has always shown, then the most serious first.
  const alerts: TodayAlert[] = [...parts.flatMap((p) => p.alerts), ...accountAlerts];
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
  alerts.push(...urgentAlerts, ...stockAlerts.flat());
  const order = { danger: 0, warn: 1, info: 2 } as const;
  alerts.sort((a, b) => order[a.tone] - order[b.tone]);
  return {
    day,
    currency,
    properties: parts.map((p) => p.item),
    trend,
    alerts,
    me: {
      shift,
      mayOpenShift: mayShift,
      kitchenWaiting: counts.kitchenWaiting,
      openOrders: counts.openOrders,
      myJobs,
      myRooms,
    },
  };
}
