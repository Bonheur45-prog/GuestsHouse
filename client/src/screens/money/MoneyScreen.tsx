import {
  addDays,
  CHARGE_KIND_LABEL,
  effectiveSettings,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABEL,
  newId,
  PAYMENT_METHOD_LABEL,
  zonedNow,
  type AccountsView,
  type DayReport,
  type ExpenseCategory,
  type ExpenseView,
  type PaymentMethod,
  type PeriodReport,
  type ShiftView,
} from '../../contracts';
import { useState } from 'react';
import { Dialog } from '../../components/Panel';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Empty,
  Grid2,
  MoneyField,
  Row,
  Rows,
  Segmented,
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api, query } from '../../lib/api';
import { dateTimeLabel, dayLabel, money, timeLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { ReasonDialog } from '../frontdesk/StayPanel';
import s from './Money.module.css';

type Tab = 'shift' | 'expenses' | 'day' | 'reports' | 'accounts';

/**
 * MONEY: the cashier's shift, expenses, the day's summary and close, and the reports an
 * owner reads from far away. Each part shows only to people allowed to use it.
 */
export default function MoneyScreen() {
  const me = useMe();
  const tabs: { value: Tab; label: string }[] = [
    ...(me.can('money:shift') || me.can('money:shifts_all') ? [{ value: 'shift' as Tab, label: 'Cash shift' }] : []),
    ...(me.can('money:expenses') ? [{ value: 'expenses' as Tab, label: 'Expenses' }] : []),
    ...(me.can('money:reports')
      ? [
          { value: 'day' as Tab, label: 'Today' },
          { value: 'reports' as Tab, label: 'Reports' },
          { value: 'accounts' as Tab, label: 'Accounts' },
        ]
      : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs.find((t) => t.value === 'day') ? 'day' : (tabs[0]?.value ?? 'shift'));
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1>Money</h1>
        {tabs.length > 1 ? <Segmented<Tab> label="Money" value={tab} onChange={setTab} options={tabs} /> : null}
      </header>
      {tab === 'shift' ? <Shift /> : null}
      {tab === 'expenses' ? <Expenses /> : null}
      {tab === 'day' ? <Day /> : null}
      {tab === 'reports' ? <Reports /> : null}
      {tab === 'accounts' ? <Accounts /> : null}
    </div>
  );
}

function today(tz: string | undefined) {
  return zonedNow(tz ?? 'Africa/Kigali').day;
}

// ---------------------------------------------------------------- cash shift

function Shift() {
  const me = useMe();
  const toast = useToast();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const mine = useResource<{ shift: ShiftView | null }>(
    me.propertyId ? `/api/shifts/mine${query({ propertyId: me.propertyId })}` : null,
  );
  const day = today(me.view.company?.timezone);
  const all = useResource<ShiftView[]>(
    me.can('money:shifts_all') && me.propertyId
      ? `/api/shifts${query({ propertyId: me.propertyId, from: addDays(day, -2), to: day })}`
      : null,
  );
  const [float, setFloat] = useState<number | ''>(0);
  const [counted, setCounted] = useState<number | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shift = mine.data?.shift ?? null;

  if (me.offline)
    return (
      <Banner tone="warn">
        Opening and closing a cash shift needs a connection. Cash payments made offline are added to your open shift
        when they are sent.
      </Banner>
    );
  if (!settings.cashShifts)
    return <Banner>Cash shifts are switched off in Settings. Cash is counted for the whole day instead.</Banner>;

  return (
    <div className={s.cols}>
      {me.can('money:shift') ? (
        <section className={s.card}>
          <h2>My cash drawer</h2>
          {!mine.data ? <Spinner /> : null}
          {mine.data && !shift ? (
            <form
              style={{ display: 'grid', gap: 'var(--space-4)' }}
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const res = await api.post<ShiftView>('/api/shifts/open', {
                  id: newId(),
                  propertyId: me.propertyId,
                  openingFloat: float === '' ? 0 : float,
                });
                setBusy(false);
                if (!res.ok) return setError(res.error);
                toast('Cash shift opened');
                mine.setData({ shift: res.data });
              }}
            >
              <p style={{ color: 'var(--text-muted)' }}>
                Count the cash in the drawer before you start. Every cash payment you take is added to this shift.
              </p>
              <MoneyField label="Cash in the drawer now" currency={me.currency} value={float} onChange={setFloat} />
              {error ? <Banner tone="error">{error}</Banner> : null}
              <Button type="submit" variant="primary" busy={busy}>
                Open my shift
              </Button>
            </form>
          ) : null}
          {shift ? (
            <>
              <p style={{ color: 'var(--text-muted)' }}>Open since {timeLabel(shift.openedAt)}</p>
              <div>
                <div className={s.line}>
                  <span>Cash at the start</span>
                  <span>{money(shift.openingFloat, me.currency)}</span>
                </div>
                <div className={s.line}>
                  <span>Cash taken</span>
                  <span>+{money(shift.cashIn, me.currency)}</span>
                </div>
                <div className={s.line}>
                  <span>Cash paid out</span>
                  <span>−{money(shift.cashOut, me.currency)}</span>
                </div>
                <div className={`${s.line} ${s.lineTotal}`}>
                  <span>Should be in the drawer</span>
                  <span>{money(shift.expectedCash, me.currency)}</span>
                </div>
                {Object.entries(shift.byMethod)
                  .filter(([m]) => m !== 'cash')
                  .map(([m, v]) => (
                    <div key={m} className={s.line} style={{ color: 'var(--text-muted)' }}>
                      <span>{PAYMENT_METHOD_LABEL[m as PaymentMethod]} (not in the drawer)</span>
                      <span>{money(v, me.currency)}</span>
                    </div>
                  ))}
              </div>
              <form
                style={{ display: 'grid', gap: 'var(--space-4)' }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (counted === '') return setError('Count the cash and enter it.');
                  setBusy(true);
                  const res = await api.post<ShiftView>(`/api/shifts/${shift.id}/close`, {
                    countedCash: counted,
                    ...(note.trim() ? { note: note.trim() } : {}),
                  });
                  setBusy(false);
                  if (!res.ok) return setError(res.error);
                  const d = res.data.difference ?? 0;
                  toast(
                    d === 0
                      ? 'Shift closed. The cash matches.'
                      : `Shift closed. Cash is ${d > 0 ? 'over' : 'short'} by ${money(Math.abs(d), me.currency)}.`,
                    d === 0 ? 'ok' : 'error',
                  );
                  mine.setData({ shift: null });
                  setCounted('');
                  setNote('');
                  void all.reload();
                }}
              >
                <MoneyField
                  label="Cash counted now"
                  currency={me.currency}
                  value={counted}
                  onChange={setCounted}
                  hint="Count it before you look at the expected amount if you can."
                />
                {counted !== '' && counted !== shift.expectedCash ? (
                  <Banner tone="warn">
                    {counted > shift.expectedCash ? 'Over' : 'Short'} by{' '}
                    {money(Math.abs(counted - shift.expectedCash), me.currency)}. Count again, or say why below.
                  </Banner>
                ) : null}
                <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
                {error ? <Banner tone="error">{error}</Banner> : null}
                <Button type="submit" variant="primary" busy={busy}>
                  Close my shift
                </Button>
              </form>
            </>
          ) : null}
        </section>
      ) : null}
      {me.can('money:shifts_all') ? (
        <section className={s.card}>
          <h2>Shifts in the last 3 days</h2>
          {!all.data ? <Spinner /> : null}
          {all.data && !all.data.length ? <p style={{ color: 'var(--text-muted)' }}>No shifts yet.</p> : null}
          <Rows>
            {all.data?.map((sh) => (
              <Row
                key={sh.id}
                title={sh.userName}
                sub={`${dateTimeLabel(sh.openedAt)}${sh.closedAt ? ` to ${timeLabel(sh.closedAt)}` : ', still open'}${sh.note ? `: ${sh.note}` : ''}`}
                end={
                  <span style={{ display: 'grid', justifyItems: 'end', gap: 4 }}>
                    {sh.status === 'open' ? (
                      <Badge tone="brand">Open, {money(sh.expectedCash, me.currency)}</Badge>
                    ) : null}
                    {sh.difference !== null ? (
                      <Badge
                        tone={
                          sh.difference === 0
                            ? 'leaf'
                            : Math.abs(sh.difference) > settings.cashDifferenceAlert
                              ? 'danger'
                              : 'ochre'
                        }
                      >
                        {sh.difference === 0
                          ? 'Matches'
                          : `${sh.difference > 0 ? 'Over' : 'Short'} ${money(Math.abs(sh.difference), me.currency)}`}
                      </Badge>
                    ) : null}
                    {sh.status === 'closed' ? (
                      <Button
                        size="small"
                        onClick={async () => {
                          const res = await api.post(`/api/shifts/${sh.id}/confirm`);
                          if (!res.ok) return toast(res.error, 'error');
                          toast('Handover confirmed');
                          void all.reload();
                        }}
                      >
                        Confirm cash received
                      </Button>
                    ) : null}
                    {sh.status === 'confirmed' ? (
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        Received by {sh.confirmedByName}
                      </span>
                    ) : null}
                  </span>
                }
              />
            ))}
          </Rows>
        </section>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- expenses

function Expenses() {
  const me = useMe();
  const toast = useToast();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const day = today(me.view.company?.timezone);
  const list = useResource<ExpenseView[]>(
    me.propertyId ? `/api/expenses${query({ propertyId: me.propertyId, from: addDays(day, -30), to: day })}` : null,
  );
  const [form, setForm] = useState({
    category: 'food_supplies' as ExpenseCategory,
    description: '',
    amount: '' as number | '',
    method: (settings.paymentMethods[0] ?? 'cash') as PaymentMethod,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseView | null>(null);
  return (
    <div className={s.cols}>
      <form
        className={s.card}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!form.description.trim()) return setError('Say what it was for.');
          if (form.amount === '' || form.amount <= 0) return setError('Enter the amount paid.');
          setBusy(true);
          const res = await api.post<ExpenseView>('/api/expenses', {
            id: newId(),
            propertyId: me.propertyId,
            category: form.category,
            description: form.description.trim(),
            amount: form.amount,
            method: form.method,
          });
          setBusy(false);
          if (!res.ok) return setError(res.error);
          setError(null);
          toast('Expense recorded');
          setForm({ ...form, description: '', amount: '' });
          void list.reload();
        }}
      >
        <h2>Record an expense</h2>
        <SelectField
          label="Kind"
          value={form.category}
          onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })}
          options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: EXPENSE_CATEGORY_LABEL[c] }))}
        />
        <TextField
          label="What for"
          placeholder="Vegetables from the market"
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
        <Grid2>
          <MoneyField
            label="Amount"
            currency={me.currency}
            value={form.amount}
            onChange={(v) => setForm({ ...form, amount: v })}
          />
          <SelectField
            label="Paid with"
            value={form.method}
            onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMethod })}
            options={settings.paymentMethods.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))}
          />
        </Grid2>
        {form.method === 'cash' && settings.cashShifts ? (
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Cash comes out of your open shift.</p>
        ) : null}
        {error ? <Banner tone="error">{error}</Banner> : null}
        <Button type="submit" variant="primary" busy={busy} disabled={me.offline}>
          Record expense
        </Button>
      </form>
      <section className={s.card}>
        <h2>Last 30 days</h2>
        {!list.data ? <Spinner /> : null}
        {list.data && !list.data.length ? <p style={{ color: 'var(--text-muted)' }}>No expenses yet.</p> : null}
        <Rows>
          {list.data?.map((x) => (
            <Row
              key={x.id}
              title={<span style={{ textDecoration: x.voidedAt ? 'line-through' : undefined }}>{x.description}</span>}
              sub={
                x.voidedAt
                  ? `Cancelled: ${x.voidReason}`
                  : `${EXPENSE_CATEGORY_LABEL[x.category]}, ${dayLabel(x.day)}, ${PAYMENT_METHOD_LABEL[x.method]}${x.createdByName ? `, by ${x.createdByName}` : ''}`
              }
              end={
                <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  {money(x.amount, me.currency)}
                  {!x.voidedAt && me.can('money:shifts_all') ? (
                    <Button size="small" variant="ghost" onClick={() => setVoiding(x)}>
                      Cancel
                    </Button>
                  ) : null}
                </span>
              }
            />
          ))}
        </Rows>
      </section>
      {voiding ? (
        <ReasonDialog
          title="Cancel this expense?"
          confirm="Cancel expense"
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            const res = await api.post(`/api/expenses/${voiding.id}/void`, { reason });
            if (!res.ok) return res.error;
            toast('Expense cancelled');
            void list.reload();
            return null;
          }}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- the day

function Day() {
  const me = useMe();
  const toast = useToast();
  const [day, setDay] = useState(today(me.view.company?.timezone));
  const report = useResource<DayReport>(
    me.propertyId ? `/api/reports/day${query({ propertyId: me.propertyId, day })}` : null,
  );
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const r = report.data;
  return (
    <div className="stack">
      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'end', flexWrap: 'wrap' }}>
        <div style={{ width: 200 }}>
          <TextField label="Day" type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </div>
        {r ? (
          r.closed ? (
            <Badge tone="leaf">Closed{r.closedByName ? ` by ${r.closedByName}` : ''}</Badge>
          ) : me.can('money:close_day') ? (
            <Button onClick={() => setClosing(true)}>Close this day</Button>
          ) : null
        ) : null}
      </div>
      {report.error ? <Banner tone="error">{report.error}</Banner> : null}
      {!r ? <Spinner /> : null}
      {r ? (
        <>
          <div className={s.figures}>
            <Figure value={money(r.incomeTotal, me.currency)} label="earned" />
            <Figure value={money(r.paymentsTotal, me.currency)} label="received" />
            <Figure value={money(r.expensesTotal, me.currency)} label="spent" />
            <Figure value={`${r.occupancyPercent}%`} label={`rooms sold (${r.roomsSold} of ${r.roomsTotal})`} />
            <Figure value={money(r.averageRate, me.currency)} label="average room price" />
          </div>
          {r.unpaidInHouse > 0 ? (
            <Banner tone="warn">Guests in house owe {money(r.unpaidInHouse, me.currency)} in total.</Banner>
          ) : null}
          <div className={s.cols}>
            <Breakdown
              title="Earned"
              rows={r.income.map((i) => [CHARGE_KIND_LABEL[i.kind], i.amount])}
              total={r.incomeTotal}
            />
            <Breakdown
              title="Received"
              rows={r.payments.map((p) => [PAYMENT_METHOD_LABEL[p.method], p.amount])}
              total={r.paymentsTotal}
            />
            <Breakdown
              title="Spent"
              rows={r.expenses.map((x) => [EXPENSE_CATEGORY_LABEL[x.category], x.amount])}
              total={r.expensesTotal}
            />
          </div>
          {r.shifts.length ? (
            <section className={s.card}>
              <h2>Cash shifts</h2>
              <Rows>
                {r.shifts.map((sh) => (
                  <Row
                    key={sh.id}
                    title={sh.userName}
                    sub={sh.status === 'open' ? 'Still open' : `Closed ${sh.closedAt ? timeLabel(sh.closedAt) : ''}`}
                    end={
                      sh.difference === null
                        ? money(sh.expectedCash, me.currency)
                        : sh.difference === 0
                          ? 'Matches'
                          : `${sh.difference > 0 ? 'Over' : 'Short'} ${money(Math.abs(sh.difference), me.currency)}`
                    }
                  />
                ))}
              </Rows>
            </section>
          ) : null}
          {r.voids.length ? (
            <section className={s.card}>
              <h2>Cancelled today</h2>
              <Rows>
                {r.voids.map((v, i) => (
                  <Row
                    key={i}
                    title={v.description}
                    sub={`${v.reason}${v.byName ? `, by ${v.byName}` : ''}`}
                    end={money(v.amount, me.currency)}
                  />
                ))}
              </Rows>
            </section>
          ) : null}
        </>
      ) : null}
      {closing ? (
        <Dialog
          title={`Close ${dayLabel(day)}?`}
          onClose={() => setClosing(false)}
          actions={
            <>
              <Button onClick={() => setClosing(false)}>Back</Button>
              <Button
                variant="primary"
                busy={busy}
                onClick={async () => {
                  setBusy(true);
                  const res = await api.post<DayReport>('/api/reports/close-day', { propertyId: me.propertyId, day });
                  setBusy(false);
                  if (!res.ok) return toast(res.error, 'error');
                  toast(`${dayLabel(day)} closed`);
                  report.setData(res.data);
                  setClosing(false);
                }}
              >
                Close the day
              </Button>
            </>
          }
        >
          <p>
            Every guest's night is put on their bill, and nothing more can be added to this day. Work done after this
            counts on the next day. All cash shifts must be closed first.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className={s.figure}>
      <span className={s.figureValue}>{value}</span>
      <span className={s.figureLabel}>{label}</span>
    </div>
  );
}

function Breakdown({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) {
  const me = useMe();
  return (
    <section className={s.card}>
      <h2>{title}</h2>
      <div>
        {rows.map(([k, v]) => (
          <div key={k} className={s.line}>
            <span>{k}</span>
            <span>{money(v, me.currency)}</span>
          </div>
        ))}
        {!rows.length ? <p style={{ color: 'var(--text-muted)' }}>Nothing.</p> : null}
        {rows.length ? (
          <div className={`${s.line} ${s.lineTotal}`}>
            <span>Total</span>
            <span>{money(total, me.currency)}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- reports

type Range = 'week' | 'month' | 'last_month' | '90';

function rangeOf(range: Range, day: string): [string, string] {
  if (range === 'week') return [addDays(day, -6), day];
  if (range === '90') return [addDays(day, -89), day];
  const first = `${day.slice(0, 8)}01`;
  if (range === 'month') return [first, day];
  const lastEnd = addDays(first, -1);
  return [`${lastEnd.slice(0, 8)}01`, lastEnd];
}

function Reports() {
  const me = useMe();
  const day = today(me.view.company?.timezone);
  const [range, setRange] = useState<Range>('month');
  const [everywhere, setEverywhere] = useState(false);
  const [from, to] = rangeOf(range, day);
  const report = useResource<PeriodReport>(
    `/api/reports/period${query({ from, to, propertyId: everywhere ? null : me.propertyId })}`,
  );
  const r = report.data;
  return (
    <div className="stack">
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
        <Segmented<Range>
          label="Period"
          value={range}
          onChange={setRange}
          options={[
            { value: 'week', label: 'Last 7 days' },
            { value: 'month', label: 'This month' },
            { value: 'last_month', label: 'Last month' },
            { value: '90', label: 'Last 90 days' },
          ]}
        />
        {me.view.properties.length > 1 ? (
          <Segmented<'one' | 'all'>
            label="Properties"
            value={everywhere ? 'all' : 'one'}
            onChange={(v) => setEverywhere(v === 'all')}
            options={[
              { value: 'one', label: me.property?.name ?? 'This property' },
              { value: 'all', label: 'All properties' },
            ]}
          />
        ) : null}
      </div>
      {report.error ? <Banner tone="error">{report.error}</Banner> : null}
      {!r ? <Spinner /> : null}
      {r ? (
        <>
          <p style={{ color: 'var(--text-muted)' }}>
            {dayLabel(r.from, true)} to {dayLabel(r.to, true)}
          </p>
          <div className={s.figures}>
            <Figure value={money(r.incomeTotal, me.currency)} label="earned" />
            <Figure value={money(r.expensesTotal, me.currency)} label="spent" />
            <Figure
              value={money(r.profit, me.currency)}
              label={r.vatTotal ? 'left after VAT and expenses' : 'left after expenses'}
            />
            <Figure
              value={`${r.occupancyPercent}%`}
              label={`occupancy (${r.roomNightsSold} of ${r.roomNightsAvailable} room nights)`}
            />
            <Figure value={money(r.averageRate, me.currency)} label="average room price" />
            <Figure value={money(r.revPar, me.currency)} label="room income per available room" />
          </div>
          <section className={s.card}>
            <h2>Earned each day</h2>
            <DayBars days={r.days} />
          </section>
          <div className={s.cols}>
            <Breakdown
              title="Earned"
              rows={r.incomeByKind.map((i) => [CHARGE_KIND_LABEL[i.kind], i.amount])}
              total={r.incomeTotal}
            />
            <Breakdown
              title="Received"
              rows={r.paymentsByMethod.map((p) => [PAYMENT_METHOD_LABEL[p.method], p.amount])}
              total={r.paymentsByMethod.reduce((x, p) => x + p.amount, 0)}
            />
            <Breakdown
              title="Spent"
              rows={r.expensesByCategory.map((x) => [EXPENSE_CATEGORY_LABEL[x.category], x.amount])}
              total={r.expensesTotal}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

/** One series (income per day): one colour, no legend; the title names it. Hover or focus a bar for its value. */
function DayBars({ days }: { days: PeriodReport['days'] }) {
  const me = useMe();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.income));
  if (!days.some((d) => d.income > 0))
    return <Empty title="Nothing earned in this period">Income appears here day by day.</Empty>;
  return (
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      <div className={s.chart} role="img" aria-label={`Income per day, highest ${money(max, me.currency)}`}>
        {days.map((d, i) => (
          <div
            key={d.day}
            className={s.barSlot}
            tabIndex={0}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          >
            {d.income > 0 ? (
              <div className={s.bar} style={{ height: `${Math.max(2, (d.income / max) * 100)}%` }} />
            ) : null}
            {hover === i ? (
              <span className={s.tip}>
                {dayLabel(d.day)}: {money(d.income, me.currency)}, {d.occupancyPercent}% full
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <div className={s.axis}>
        <span>{dayLabel(days[0]!.day)}</span>
        <span>Highest {money(max, me.currency)}</span>
        <span>{dayLabel(days.at(-1)!.day)}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- accounts

function Accounts() {
  const me = useMe();
  const day = today(me.view.company?.timezone);
  const [range, setRange] = useState<Range>('month');
  const [from, to] = rangeOf(range, day);
  const acc = useResource<AccountsView>(`/api/reports/accounts${query({ from, to, propertyId: me.propertyId })}`);
  const a = acc.data;
  return (
    <div className="stack">
      <Segmented<Range>
        label="Period"
        value={range}
        onChange={setRange}
        options={[
          { value: 'month', label: 'This month' },
          { value: 'last_month', label: 'Last month' },
          { value: '90', label: 'Last 90 days' },
        ]}
      />
      {acc.error ? <Banner tone="error">{acc.error}</Banner> : null}
      {!a ? <Spinner /> : null}
      {a ? (
        <section className={s.card} style={{ overflowX: 'auto' }}>
          <h2>Trial balance</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
            Every payment, charge and expense, posted as it happened. Debits and credits always match.
          </p>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Account</th>
                <th className="num">Debit</th>
                <th className="num">Credit</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {a.lines.map((l) => (
                <tr key={l.code}>
                  <td>
                    {l.code} {l.name}
                  </td>
                  <td className="num">{money(l.debit, me.currency)}</td>
                  <td className="num">{money(l.credit, me.currency)}</td>
                  <td className="num">{money(l.balance, me.currency)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: 'var(--weight-bold)' }}>
                <td>Total</td>
                <td className="num">{money(a.totalDebit, me.currency)}</td>
                <td className="num">{money(a.totalCredit, me.currency)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          {!a.lines.length ? <Empty title="No entries in this period" /> : null}
        </section>
      ) : null}
    </div>
  );
}
