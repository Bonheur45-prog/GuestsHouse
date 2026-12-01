import {
  ACCOUNTS,
  addDays,
  CHARGE_KIND_LABEL,
  daysBetween,
  EXPENSE_CATEGORY_LABEL,
  PAYMENT_METHOD_LABEL,
  propertiesWith,
  REPORTS,
  STAY_SOURCE_LABEL,
  type ChargeKind,
  type ExpenseCategory,
  type ReportDoc,
  type ReportKind,
  type ReportTable,
  type StaySource,
} from '@gh/contracts';
import { and, asc, desc, eq, gte, inArray, isNull, like, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { listAccounts } from './accountService';
import { companyToday } from './context';
import { dayReport, listShifts, periodReport } from './moneyService';
import { visiblePropertyIds } from './propertyService';

const num = (v: unknown) => Number(v ?? 0);
const META = new Map(Object.values(ACCOUNTS).map((a) => [a.code as string, a]));
const MONEY_CODES = ['1010', '1020', '1030', '1040'];

export interface ReportParams {
  from: string;
  to: string;
  day: string;
  propertyId: string | null;
}

/** Which properties a report covers: one, or every one the person may see it for. */
async function scope(tx: Tx, actor: Actor, kind: ReportKind, propertyId: string | null) {
  const perm = REPORTS[kind].permission;
  const visible = await visiblePropertyIds(tx, actor);
  if (propertyId) {
    if (!visible.includes(propertyId)) fail('not_found');
    assertCan(actor, perm, propertyId);
    return [propertyId];
  }
  const ids = propertiesWith(actor.access, perm, visible);
  if (!ids.length) fail('forbidden');
  return ids;
}

async function names(tx: Tx, ids: string[]) {
  const props = await tx
    .select({ id: t.properties.id, name: t.properties.name })
    .from(t.properties)
    .where(inArray(t.properties.id, ids));
  const [company] = await tx
    .select({ name: t.companies.name, currency: t.companies.currency })
    .from(t.companies)
    .limit(1);
  return { props, company: company ?? { name: '', currency: 'RWF' } };
}

const longDay = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Sums of each ledger account over days (or up to a day), for some properties. */
async function ledger(tx: Tx, ids: string[], from: string | null, to: string) {
  const rows = await tx
    .select({
      account: t.journalLines.account,
      debit: sql<number>`sum(${t.journalLines.debit})::float8`,
      credit: sql<number>`sum(${t.journalLines.credit})::float8`,
    })
    .from(t.journalLines)
    .innerJoin(t.journalEntries, eq(t.journalEntries.id, t.journalLines.entryId))
    .where(
      and(
        inArray(t.journalEntries.propertyId, ids),
        ...(from ? [gte(t.journalEntries.day, from)] : []),
        lte(t.journalEntries.day, to),
      ),
    )
    .groupBy(t.journalLines.account)
    .orderBy(asc(t.journalLines.account));
  return rows.map((r) => {
    const a = META.get(r.account);
    const debit = num(r.debit);
    const credit = num(r.credit);
    const debitNormal = a?.type === 'asset' || a?.type === 'expense';
    return {
      code: r.account,
      name: a?.name ?? r.account,
      type: a?.type ?? 'other',
      balance: debitNormal ? debit - credit : credit - debit,
    };
  });
}

function base(kind: ReportKind, subtitle: string, company: { name: string; currency: string }): ReportDoc {
  return {
    kind,
    title: REPORTS[kind].title,
    subtitle,
    companyName: company.name,
    currency: company.currency,
    generatedAt: new Date().toISOString(),
    figures: [],
    tables: [],
    notes: [],
  };
}

export async function buildReport(tx: Tx, actor: Actor, kind: ReportKind, p: ReportParams): Promise<ReportDoc> {
  const info = REPORTS[kind];
  if (info.period === 'range' && (p.to < p.from || daysBetween(p.from, p.to) > 400))
    fail('bad_request', { to: 'Choose a period of at most 400 days' });
  const ids = await scope(tx, actor, kind, p.propertyId);
  const { props, company } = await names(tx, ids);
  const where = p.propertyId
    ? (props[0]?.name ?? '')
    : ids.length > 1
      ? `All ${ids.length} properties`
      : (props[0]?.name ?? '');
  const range = `${where}, ${longDay(p.from)} to ${longDay(p.to)}`;
  const asOf = `${where}, on ${longDay(p.to)}`;

  switch (kind) {
    case 'profit_loss': {
      const doc = base(kind, range, company);
      const len = daysBetween(p.from, p.to) + 1;
      const prevTo = addDays(p.from, -1);
      const now = await ledger(tx, ids, p.from, p.to);
      const before = await ledger(tx, ids, addDays(prevTo, -(len - 1)), prevTo);
      const table = (type: 'income' | 'expense', title: string): ReportTable => {
        const codes = [...new Set([...now, ...before].filter((l) => l.type === type).map((l) => l.code))].sort();
        const rows = codes.map((code) => {
          const a = now.find((l) => l.code === code)?.balance ?? 0;
          const b = before.find((l) => l.code === code)?.balance ?? 0;
          return {
            account: META.get(code)?.name ?? code,
            now: a,
            before: b,
            change: b ? Math.round(((a - b) / Math.abs(b)) * 100) : null,
          };
        });
        const sa = rows.reduce((n, r) => n + r.now, 0);
        const sb = rows.reduce((n, r) => n + r.before, 0);
        return {
          title,
          columns: [
            { key: 'account', label: 'Account', kind: 'text' },
            { key: 'now', label: 'This period', kind: 'money' },
            { key: 'before', label: 'Period before', kind: 'money' },
            { key: 'change', label: 'Change', kind: 'percent' },
          ],
          rows,
          total: {
            account: `Total ${title.toLowerCase()}`,
            now: sa,
            before: sb,
            change: sb ? Math.round(((sa - sb) / Math.abs(sb)) * 100) : null,
          },
          empty: `No ${title.toLowerCase()} in this period.`,
        };
      };
      const income = table('income', 'Income');
      const expenses = table('expense', 'Expenses');
      const inc = num(income.total!.now);
      const exp = num(expenses.total!.now);
      doc.figures = [
        { label: 'Income', value: inc, kind: 'money' },
        { label: 'Expenses', value: exp, kind: 'money' },
        { label: 'Profit', value: inc - exp, kind: 'money', tone: inc - exp < 0 ? 'bad' : 'good' },
        { label: 'Margin', value: inc ? Math.round(((inc - exp) / inc) * 100) : 0, kind: 'percent' },
      ];
      doc.tables = [income, expenses];
      doc.notes = ['Income is counted when it is charged, not when it is paid. VAT collected is not income.'];
      return doc;
    }

    case 'balance_sheet': {
      const doc = base(kind, asOf, company);
      const all = await ledger(tx, ids, null, p.to);
      const section = (type: string, title: string, extra: { account: string; amount: number }[] = []): ReportTable => {
        const rows = [
          ...all.filter((l) => l.type === type && l.balance !== 0).map((l) => ({ account: l.name, amount: l.balance })),
          ...extra,
        ];
        return {
          title,
          columns: [
            { key: 'account', label: 'Account', kind: 'text' },
            { key: 'amount', label: 'Amount', kind: 'money' },
          ],
          rows,
          total: { account: `Total ${title.toLowerCase()}`, amount: rows.reduce((n, r) => n + r.amount, 0) },
          empty: 'Nothing.',
        };
      };
      const kept =
        all.filter((l) => l.type === 'income').reduce((n, l) => n + l.balance, 0) -
        all.filter((l) => l.type === 'expense').reduce((n, l) => n + l.balance, 0);
      const assets = section('asset', 'What the business has');
      const owes = section('liability', 'What the business owes');
      const equity = section('equity', 'Owner', [{ account: 'Profit kept in the business', amount: kept }]);
      doc.figures = [
        { label: 'Has', value: num(assets.total!.amount), kind: 'money' },
        { label: 'Owes', value: num(owes.total!.amount), kind: 'money' },
        { label: "Owner's share", value: num(equity.total!.amount), kind: 'money' },
      ];
      doc.tables = [assets, owes, equity];
      doc.notes = [
        'What the business has equals what it owes plus the owner’s share.',
        'Opening cash floats and money put in by the owner are not recorded in the books yet.',
      ];
      return doc;
    }

    case 'cash_flow': {
      const doc = base(kind, range, company);
      const rows = await tx
        .select({
          source: t.journalEntries.source,
          account: t.journalLines.account,
          debit: sql<number>`sum(${t.journalLines.debit})::float8`,
          credit: sql<number>`sum(${t.journalLines.credit})::float8`,
        })
        .from(t.journalLines)
        .innerJoin(t.journalEntries, eq(t.journalEntries.id, t.journalLines.entryId))
        .where(
          and(
            inArray(t.journalEntries.propertyId, ids),
            gte(t.journalEntries.day, p.from),
            lte(t.journalEntries.day, p.to),
            inArray(t.journalLines.account, MONEY_CODES),
          ),
        )
        .groupBy(t.journalEntries.source, t.journalLines.account);
      const opening = (await ledger(tx, ids, null, addDays(p.from, -1))).filter((l) => MONEY_CODES.includes(l.code));
      const SOURCE: Record<string, string> = {
        payment: 'Guest payments',
        payment_void: 'Guest payments cancelled',
        account_payment: 'Company account payments',
        expense: 'Expenses',
        supplier_payment: 'Suppliers paid',
        stock_delivery: 'Stock deliveries',
      };
      const label = (s: string) => SOURCE[s] ?? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
      const bySource = new Map<string, Record<string, number>>();
      for (const r of rows) {
        const m = bySource.get(r.source) ?? {};
        m[r.account] = (m[r.account] ?? 0) + num(r.debit) - num(r.credit);
        bySource.set(r.source, m);
      }
      const cols = MONEY_CODES.map((c) => ({ key: c, label: META.get(c)?.name ?? c, kind: 'money' as const }));
      const lines = [...bySource.entries()].map(([s, m]) => ({
        source: label(s),
        ...Object.fromEntries(MONEY_CODES.map((c) => [c, m[c] ?? 0])),
        total: MONEY_CODES.reduce((n, c) => n + (m[c] ?? 0), 0),
      }));
      const open = Object.fromEntries(MONEY_CODES.map((c) => [c, opening.find((l) => l.code === c)?.balance ?? 0]));
      const moved = Object.fromEntries(
        MONEY_CODES.map((c) => [c, lines.reduce((n, l) => n + num((l as Record<string, unknown>)[c]), 0)]),
      );
      const sum = (o: Record<string, number>) => MONEY_CODES.reduce((n, c) => n + (o[c] ?? 0), 0);
      doc.tables = [
        {
          title: 'Money in and out',
          columns: [
            { key: 'source', label: 'From', kind: 'text' },
            ...cols,
            { key: 'total', label: 'Total', kind: 'money' },
          ],
          rows: [{ source: 'At the start', ...open, total: sum(open) }, ...lines],
          total: {
            source: 'At the end',
            ...Object.fromEntries(MONEY_CODES.map((c) => [c, open[c]! + moved[c]!])),
            total: sum(open) + sum(moved),
          },
          empty: 'No money moved in this period.',
        },
      ];
      doc.figures = [
        { label: 'Money in', value: lines.reduce((n, l) => n + Math.max(0, l.total), 0), kind: 'money' },
        { label: 'Money out', value: -lines.reduce((n, l) => n + Math.min(0, l.total), 0), kind: 'money' },
        { label: 'Change', value: sum(moved), kind: 'money', tone: sum(moved) < 0 ? 'bad' : 'good' },
      ];
      doc.notes = ['Cash counted in shifts can differ from the books; the Cash shifts report shows each difference.'];
      return doc;
    }

    case 'receivables': {
      const doc = base(kind, asOf, company);
      const owing = await tx
        .select({
          stayId: t.stays.id,
          guest: t.guests.fullName,
          phone: t.guests.phone,
          room: t.rooms.number,
          status: t.stays.status,
          departure: t.stays.departure,
          charged: sql<number>`(select coalesce(sum(c.amount), 0) from charges c where c.stay_id = ${t.stays.id} and c.voided_at is null)::float8`,
          paid: sql<number>`(select coalesce(sum(p.amount), 0) from payments p where p.stay_id = ${t.stays.id} and p.voided_at is null)::float8`,
        })
        .from(t.stays)
        .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
        .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
        .where(and(inArray(t.stays.propertyId, ids), inArray(t.stays.status, ['in_house', 'checked_out'])));
      const bucket = (since: string) => {
        const d = daysBetween(since, p.to);
        return d <= 30 ? 'd30' : d <= 60 ? 'd60' : d <= 90 ? 'd90' : 'older';
      };
      const guests = owing
        .map((s) => ({ ...s, owes: num(s.charged) - num(s.paid) }))
        .filter((s) => s.owes > 0)
        .map((s) => {
          const b = s.status === 'in_house' ? 'current' : bucket(s.departure);
          return {
            who: s.guest,
            detail: `Room ${s.room}${s.phone ? `, ${s.phone}` : ''}`,
            state: s.status === 'in_house' ? 'Staying' : `Left ${s.departure}`,
            current: b === 'current' ? s.owes : 0,
            d30: b === 'd30' ? s.owes : 0,
            d60: b === 'd60' ? s.owes : 0,
            d90: b === 'd90' ? s.owes : 0,
            older: b === 'older' ? s.owes : 0,
            total: s.owes,
          };
        })
        .sort((a, b) => b.total - a.total);
      const accounts = (await listAccounts(tx, actor))
        .filter((a) => a.owes > 0)
        .map((a) => {
          const b = a.oldestUnpaidDay ? bucket(a.oldestUnpaidDay) : 'd30';
          return {
            who: a.name,
            detail: [a.contactName, a.phone].filter(Boolean).join(', '),
            state: `Pays within ${a.paymentTermsDays} days`,
            current: 0,
            d30: b === 'd30' ? a.owes : 0,
            d60: b === 'd60' ? a.owes : 0,
            d90: b === 'd90' ? a.owes : 0,
            older: b === 'older' ? a.owes : 0,
            total: a.owes,
          };
        });
      const cols = [
        { key: 'who', label: 'Who', kind: 'text' as const },
        { key: 'detail', label: 'Details', kind: 'text' as const },
        { key: 'state', label: '', kind: 'text' as const },
        { key: 'current', label: 'Still staying', kind: 'money' as const },
        { key: 'd30', label: 'Up to 30 days', kind: 'money' as const },
        { key: 'd60', label: '31 to 60', kind: 'money' as const },
        { key: 'd90', label: '61 to 90', kind: 'money' as const },
        { key: 'older', label: 'Over 90', kind: 'money' as const },
        { key: 'total', label: 'Owes', kind: 'money' as const },
      ];
      const totalOf = (rows: Record<string, unknown>[], label: string) => ({
        who: label,
        detail: '',
        state: '',
        ...Object.fromEntries(
          ['current', 'd30', 'd60', 'd90', 'older', 'total'].map((k) => [k, rows.reduce((n, r) => n + num(r[k]), 0)]),
        ),
      });
      doc.tables = [
        {
          title: 'Guests',
          columns: cols,
          rows: guests,
          total: totalOf(guests, 'Total guests'),
          empty: 'No guest owes money.',
        },
        {
          title: 'Company accounts',
          columns: cols.filter((c) => c.key !== 'current'),
          rows: accounts,
          total: totalOf(accounts, 'Total companies'),
          empty: 'No company owes money.',
        },
      ];
      const g = guests.reduce((n, r) => n + r.total, 0);
      const c = accounts.reduce((n, r) => n + r.total, 0);
      doc.figures = [
        { label: 'Guests owe', value: g, kind: 'money' },
        { label: 'Companies owe', value: c, kind: 'money' },
        {
          label: 'Over 60 days',
          value: [...guests, ...accounts].reduce((n, r) => n + r.d90 + r.older, 0),
          kind: 'money',
          tone: 'bad',
        },
      ];
      doc.notes = ['A company account is aged from its oldest unpaid bill.'];
      return doc;
    }

    case 'vat': {
      const doc = base(kind, range, company);
      const rows = await tx
        .select({
          kind: t.charges.kind,
          amount: sql<number>`sum(${t.charges.amount})::float8`,
          vat: sql<number>`sum(${t.charges.vatAmount})::float8`,
        })
        .from(t.charges)
        .where(
          and(
            inArray(t.charges.propertyId, ids),
            gte(t.charges.day, p.from),
            lte(t.charges.day, p.to),
            isNull(t.charges.voidedAt),
          ),
        )
        .groupBy(t.charges.kind);
      const lines = rows.map((r) => ({
        kind: CHARGE_KIND_LABEL[r.kind as ChargeKind] ?? r.kind,
        gross: num(r.amount),
        net: num(r.amount) - num(r.vat),
        vat: num(r.vat),
      }));
      const vat = lines.reduce((n, l) => n + l.vat, 0);
      doc.tables = [
        {
          title: 'Sales and VAT',
          columns: [
            { key: 'kind', label: 'Sales of', kind: 'text' },
            { key: 'net', label: 'Before VAT', kind: 'money' },
            { key: 'vat', label: 'VAT', kind: 'money' },
            { key: 'gross', label: 'With VAT', kind: 'money' },
          ],
          rows: lines,
          total: {
            kind: 'Total',
            net: lines.reduce((n, l) => n + l.net, 0),
            vat,
            gross: lines.reduce((n, l) => n + l.gross, 0),
          },
          empty: 'No sales in this period.',
        },
      ];
      doc.figures = [{ label: 'VAT collected', value: vat, kind: 'money' }];
      doc.notes = [
        'This report helps you prepare your VAT return. It is not an EBM report: in Rwanda, VAT invoices for guests come from your EBM.',
        'Cancelled charges are left out.',
      ];
      return doc;
    }

    case 'sales_rooms': {
      const doc = base(kind, range, company);
      const nights = await tx
        .select({
          type: t.roomTypes.name,
          source: t.stays.source,
          nights: sql<number>`count(*)::int`,
          income: sql<number>`sum(${t.stayNights.amount})::float8`,
        })
        .from(t.stayNights)
        .innerJoin(t.stays, eq(t.stays.id, t.stayNights.stayId))
        .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
        .innerJoin(t.roomTypes, eq(t.roomTypes.id, t.rooms.roomTypeId))
        .where(
          and(
            inArray(t.stays.propertyId, ids),
            gte(t.stayNights.night, p.from),
            lte(t.stayNights.night, p.to),
            inArray(t.stays.status, ['in_house', 'checked_out']),
          ),
        )
        .groupBy(t.roomTypes.name, t.stays.source);
      const group = (key: 'type' | 'source', label: (v: string) => string) => {
        const m = new Map<string, { nights: number; income: number }>();
        for (const n of nights) {
          const k = label(n[key]);
          const x = m.get(k) ?? { nights: 0, income: 0 };
          x.nights += num(n.nights);
          x.income += num(n.income);
          m.set(k, x);
        }
        const rows = [...m.entries()]
          .map(([name, x]) => ({
            name,
            nights: x.nights,
            income: x.income,
            adr: x.nights ? Math.round(x.income / x.nights) : 0,
          }))
          .sort((a, b) => b.income - a.income);
        const tn = rows.reduce((n, r) => n + r.nights, 0);
        const ti = rows.reduce((n, r) => n + r.income, 0);
        return { rows, total: { name: 'Total', nights: tn, income: ti, adr: tn ? Math.round(ti / tn) : 0 } };
      };
      const cols = (first: string) => [
        { key: 'name', label: first, kind: 'text' as const },
        { key: 'nights', label: 'Nights', kind: 'number' as const },
        { key: 'income', label: 'Room income', kind: 'money' as const },
        { key: 'adr', label: 'Average a night', kind: 'money' as const },
      ];
      const byType = group('type', (v) => v);
      const bySource = group('source', (v) => STAY_SOURCE_LABEL[v as StaySource] ?? v);
      doc.tables = [
        { title: 'By room type', columns: cols('Room type'), ...byType, empty: 'No nights sold.' },
        { title: 'By where guests came from', columns: cols('Source'), ...bySource, empty: 'No nights sold.' },
      ];
      doc.figures = [
        { label: 'Nights sold', value: num(byType.total.nights), kind: 'number' },
        { label: 'Room income', value: num(byType.total.income), kind: 'money' },
        { label: 'Average a night', value: num(byType.total.adr), kind: 'money' },
      ];
      doc.notes = ['Nights are counted at the price agreed for each night, before cancellations of the stay itself.'];
      return doc;
    }

    case 'sales_menu': {
      const doc = base(kind, range, company);
      const rows = await tx
        .select({
          name: t.orderLines.name,
          kind: t.orderLines.kind,
          quantity: sql<number>`sum(${t.orderLines.quantity})::int`,
          income: sql<number>`sum(${t.orderLines.quantity} * ${t.orderLines.unitPrice})::float8`,
        })
        .from(t.orderLines)
        .innerJoin(t.orders, eq(t.orders.id, t.orderLines.orderId))
        .where(
          and(
            inArray(t.orders.propertyId, ids),
            gte(t.orders.day, p.from),
            lte(t.orders.day, p.to),
            inArray(t.orders.status, ['paid', 'charged']),
            ne(t.orderLines.status, 'void'),
          ),
        )
        .groupBy(t.orderLines.name, t.orderLines.kind)
        .orderBy(desc(sql`2`));
      const lines = rows
        .map((r) => ({
          name: r.name,
          kind: r.kind === 'drink' ? 'Drink' : 'Food',
          quantity: num(r.quantity),
          income: num(r.income),
        }))
        .sort((a, b) => b.income - a.income);
      const total = lines.reduce((n, l) => n + l.income, 0);
      doc.tables = [
        {
          title: 'What sold',
          columns: [
            { key: 'name', label: 'Item', kind: 'text' },
            { key: 'kind', label: 'Kind', kind: 'text' },
            { key: 'quantity', label: 'Sold', kind: 'number' },
            { key: 'income', label: 'Income', kind: 'money' },
            { key: 'share', label: 'Share', kind: 'percent' },
          ],
          rows: lines.map((l) => ({ ...l, share: total ? Math.round((l.income / total) * 100) : 0 })),
          total: {
            name: 'Total',
            kind: '',
            quantity: lines.reduce((n, l) => n + l.quantity, 0),
            income: total,
            share: 100,
          },
          empty: 'Nothing sold in this period.',
        },
      ];
      doc.figures = [
        { label: 'Food and drink income', value: total, kind: 'money' },
        { label: 'Items sold', value: lines.reduce((n, l) => n + l.quantity, 0), kind: 'number' },
      ];
      doc.notes = ['Only orders paid or charged to a room are counted.'];
      return doc;
    }

    case 'occupancy': {
      const doc = base(kind, range, company);
      const r = await periodReport(tx, actor, p.propertyId, p.from, p.to);
      doc.tables = [
        {
          title: 'Day by day',
          columns: [
            { key: 'day', label: 'Day', kind: 'day' },
            { key: 'occupancy', label: 'Rooms sold', kind: 'percent' },
            { key: 'income', label: 'Income', kind: 'money' },
            { key: 'payments', label: 'Received', kind: 'money' },
            { key: 'expenses', label: 'Expenses', kind: 'money' },
          ],
          rows: r.days.map((d) => ({
            day: d.day,
            occupancy: d.occupancyPercent,
            income: d.income,
            payments: d.payments,
            expenses: d.expenses,
          })),
          total: {
            day: 'Period',
            occupancy: r.occupancyPercent,
            income: r.incomeTotal,
            payments: r.days.reduce((n, d) => n + d.payments, 0),
            expenses: r.expensesTotal,
          },
        },
      ];
      doc.figures = [
        { label: 'Rooms sold', value: r.occupancyPercent, kind: 'percent' },
        { label: 'Average room price (ADR)', value: r.averageRate, kind: 'money' },
        { label: 'Income per room available (RevPAR)', value: r.revPar, kind: 'money' },
        { label: 'Room nights sold', value: r.roomNightsSold, kind: 'number' },
      ];
      return doc;
    }

    case 'night_audit': {
      if (ids.length !== 1) fail('bad_request', { propertyId: 'Choose one property for the night audit' });
      const doc = base(kind, `${props[0]?.name ?? ''}, ${longDay(p.day)}`, company);
      const d = await dayReport(tx, actor, ids[0]!, p.day);
      const two = (title: string, rows: { name: string; amount: number }[], empty: string): ReportTable => ({
        title,
        columns: [
          { key: 'name', label: '', kind: 'text' },
          { key: 'amount', label: 'Amount', kind: 'money' },
        ],
        rows,
        total: { name: 'Total', amount: rows.reduce((n, r) => n + r.amount, 0) },
        empty,
      });
      doc.figures = [
        { label: 'Income', value: d.incomeTotal, kind: 'money' },
        { label: 'Received', value: d.paymentsTotal, kind: 'money' },
        { label: 'Rooms sold', value: d.occupancyPercent, kind: 'percent' },
        { label: 'Guests in house owe', value: d.unpaidInHouse, kind: 'money' },
      ];
      doc.tables = [
        two(
          'Income',
          d.income.map((x) => ({ name: CHARGE_KIND_LABEL[x.kind], amount: x.amount })),
          'No income.',
        ),
        two(
          'Received',
          d.payments.map((x) => ({ name: PAYMENT_METHOD_LABEL[x.method], amount: x.amount })),
          'Nothing received.',
        ),
        two(
          'Expenses',
          d.expenses.map((x) => ({ name: EXPENSE_CATEGORY_LABEL[x.category as ExpenseCategory], amount: x.amount })),
          'No expenses.',
        ),
        {
          title: 'Cash shifts',
          columns: [
            { key: 'who', label: 'Who', kind: 'text' },
            { key: 'expected', label: 'Expected', kind: 'money' },
            { key: 'counted', label: 'Counted', kind: 'money' },
            { key: 'difference', label: 'Difference', kind: 'money' },
          ],
          rows: d.shifts.map((s) => ({
            who: s.userName,
            expected: s.expectedCash,
            counted: s.countedCash,
            difference: s.difference,
          })),
          empty: 'No shifts.',
        },
        {
          title: 'Cancellations',
          columns: [
            { key: 'description', label: 'What', kind: 'text' },
            { key: 'by', label: 'By', kind: 'text' },
            { key: 'reason', label: 'Why', kind: 'text' },
            { key: 'amount', label: 'Amount', kind: 'money' },
          ],
          rows: d.voids.map((v) => ({ description: v.description, by: v.byName, reason: v.reason, amount: v.amount })),
          empty: 'Nothing cancelled.',
        },
      ];
      doc.notes = [
        d.closed
          ? `Day closed${d.closedByName ? ` by ${d.closedByName}` : ''}.`
          : 'This day is not closed yet: its numbers can still change.',
        `${d.arrivals} arrivals, ${d.departures} departures, ${d.roomsSold} of ${d.roomsTotal} rooms sold, average ${d.averageRate} a night.`,
      ];
      return doc;
    }

    case 'shifts': {
      const doc = base(kind, range, company);
      const rows: Record<string, string | number | null>[] = [];
      for (const id of ids) {
        const name = props.find((x) => x.id === id)?.name ?? '';
        for (const s of await listShifts(tx, actor, id, p.from, p.to))
          rows.push({
            opened: s.openedAt.slice(0, 10),
            property: name,
            who: s.userName,
            opening: s.openingFloat,
            cashIn: s.cashIn,
            cashOut: s.cashOut,
            expected: s.expectedCash,
            counted: s.countedCash,
            difference: s.difference,
            confirmed: s.confirmedByName ?? (s.closedAt ? 'Not yet' : 'Open'),
          });
      }
      rows.sort((a, b) => String(b.opened).localeCompare(String(a.opened)));
      const diff = rows.reduce((n, r) => n + num(r.difference), 0);
      doc.tables = [
        {
          title: 'Shifts',
          columns: [
            { key: 'opened', label: 'Day', kind: 'day' },
            ...(ids.length > 1 ? [{ key: 'property', label: 'Property', kind: 'text' as const }] : []),
            { key: 'who', label: 'Who', kind: 'text' },
            { key: 'opening', label: 'Float', kind: 'money' },
            { key: 'cashIn', label: 'Cash in', kind: 'money' },
            { key: 'cashOut', label: 'Cash out', kind: 'money' },
            { key: 'expected', label: 'Expected', kind: 'money' },
            { key: 'counted', label: 'Counted', kind: 'money' },
            { key: 'difference', label: 'Difference', kind: 'money' },
            { key: 'confirmed', label: 'Confirmed by', kind: 'text' },
          ],
          rows,
          empty: 'No shifts in this period.',
        },
      ];
      doc.figures = [
        { label: 'Shifts', value: rows.length, kind: 'number' },
        { label: 'Total difference', value: diff, kind: 'money', tone: diff < 0 ? 'bad' : undefined },
        {
          label: 'Shifts with a difference',
          value: rows.filter((r) => num(r.difference) !== 0).length,
          kind: 'number',
        },
      ];
      return doc;
    }

    case 'voids': {
      const doc = base(kind, range, company);
      const tz = actor.company.timezone;
      const rows = await tx
        .select()
        .from(t.auditLog)
        .where(
          and(
            or(
              like(t.auditLog.action, '%voided%'),
              like(t.auditLog.action, '%cancelled%'),
              inArray(t.auditLog.action, [
                'stay.rate',
                'stay.left_owing',
                'account.limit',
                'linen.missing',
                'stock.counted',
              ]),
            ),
            sql`(${t.auditLog.at} at time zone ${tz})::date between ${p.from}::date and ${p.to}::date`,
            notInArray(t.auditLog.action, ['maintenance.cancelled']),
          ),
        )
        .orderBy(desc(t.auditLog.at))
        .limit(1000);
      const KIND: Record<string, string> = {
        'charge.voided': 'Charge cancelled',
        'payment.voided': 'Payment cancelled',
        'expense.voided': 'Expense cancelled',
        'order.cancelled': 'Order cancelled',
        'order.line_voided': 'Order item cancelled',
        'account.payment_voided': 'Company payment cancelled',
        'supplier.payment_voided': 'Supplier payment cancelled',
        'stay.rate': 'Special price',
        'stay.left_owing': 'Guest left owing',
        'account.limit': 'Over credit limit',
        'linen.missing': 'Linen missing',
        'stock.counted': 'Stock count difference',
      };
      const lines = rows.map((r) => ({
        when: r.at.toISOString().slice(0, 16).replace('T', ' '),
        what: KIND[r.action] ?? r.action,
        by: r.actorName,
        summary: r.summary,
      }));
      doc.tables = [
        {
          title: 'Every cancellation and exception',
          columns: [
            { key: 'when', label: 'When (UTC)', kind: 'text' },
            { key: 'what', label: 'What', kind: 'text' },
            { key: 'by', label: 'By', kind: 'text' },
            { key: 'summary', label: 'Details', kind: 'text' },
          ],
          rows: lines,
          empty: 'Nothing cancelled and no special prices in this period.',
        },
      ];
      const count = (k: string) => lines.filter((l) => l.what === k).length;
      doc.figures = [
        { label: 'Charges cancelled', value: count('Charge cancelled'), kind: 'number' },
        { label: 'Payments cancelled', value: count('Payment cancelled'), kind: 'number' },
        { label: 'Special prices', value: count('Special price'), kind: 'number' },
      ];
      doc.notes = ['These come from the audit log, which can never be changed.'];
      return doc;
    }
  }
}

/** The default period of a report: this month so far, or today. */
export function defaultParams(
  actor: Actor,
  q: { from?: string; to?: string; day?: string; propertyId?: string },
): ReportParams {
  const today = companyToday(actor);
  return {
    from: q.from ?? `${today.slice(0, 8)}01`,
    to: q.to ?? today,
    day: q.day ?? today,
    propertyId: q.propertyId ?? null,
  };
}
