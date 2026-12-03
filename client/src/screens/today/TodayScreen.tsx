import type { AlertTone, StaySummary, TodayProperty, TodayView } from '../../contracts';
import {
  ArrowRight,
  Broom,
  CashRegister,
  ChefHat,
  ForkKnife,
  SignIn,
  SignOut,
  WarningCircle,
  Wrench,
  Info,
  Warning,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Banner, Empty, Spinner } from '../../components/ui';
import { query } from '../../lib/api';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './Today.module.css';
import { DeviceSetupCard } from '../../components/DeviceSetupCard';
import { SetupChecklist } from '../../components/SetupChecklist';

const TONE_ICON: Record<AlertTone, typeof Warning> = { danger: WarningCircle, warn: Warning, info: Info };

/** The first screen for everyone. The server sends only the blocks the person may see. */
export default function TodayScreen() {
  const me = useMe();
  const res = useResource<TodayView>(`/api/today${query({ propertyId: me.propertyId ?? undefined })}`, {
    cacheKey: `today:${me.propertyId}`,
  });
  const v = res.data;
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const withMoney = v?.properties.filter((p) => p.money) ?? [];
  const cur = v?.currency ?? me.currency;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1>
            {hello}, {me.view.user.name.split(' ')[0]}
          </h1>
          <p className={s.date}>{v ? dayLabel(v.day, true) : ' '}</p>
        </div>
      </header>
      <SetupChecklist />
      <DeviceSetupCard />
      {res.staleSince ? (
        <Banner tone="warn">No connection: these numbers are from the last time the app was online.</Banner>
      ) : null}
      {res.error && !v ? <Banner tone="error">{res.error}</Banner> : null}
      {!v ? <Spinner /> : null}

      {v && withMoney.length ? (
        <section className={s.totals} aria-label="Money at a glance">
          <Total
            label="Income today"
            value={money(
              sum(withMoney, (p) => p.money!.today.income),
              cur,
            )}
          />
          <Total
            label="Received today"
            value={money(
              sum(withMoney, (p) => p.money!.today.payments),
              cur,
            )}
          />
          <Total
            label="Income this month"
            value={money(
              sum(withMoney, (p) => p.money!.month.income),
              cur,
            )}
          />
          <Total
            label="Profit this month"
            value={money(
              sum(withMoney, (p) => p.money!.month.profit),
              cur,
            )}
            tone={sum(withMoney, (p) => p.money!.month.profit) < 0 ? 'bad' : undefined}
          />
        </section>
      ) : null}

      {v?.alerts.length ? (
        <section className={s.alerts} aria-label="Needs attention">
          {v.alerts.map((a) => {
            const Icon = TONE_ICON[a.tone];
            return (
              <div key={a.id} className={`${s.alert} ${s[a.tone]}`}>
                <Icon size={22} weight="fill" aria-hidden />
                <div className={s.alertText}>
                  <strong>{a.title}</strong>
                  <span>{a.detail}</span>
                </div>
                {a.link ? (
                  <Link to={a.link} className={s.alertLink} aria-label={`Open: ${a.title}`}>
                    <ArrowRight size={18} />
                  </Link>
                ) : null}
              </div>
            );
          })}
        </section>
      ) : null}

      {v ? <MyWork v={v} /> : null}
      {v &&
      !v.alerts.length &&
      !v.trend &&
      v.properties.every((p) => !p.rooms && !p.money && p.toClean === null) &&
      v.me.kitchenWaiting === null &&
      v.me.openOrders === null &&
      !v.me.mayOpenShift ? (
        <Empty title="Nothing to show yet">
          Your account has no role with work in it. Ask your manager to give you one.
        </Empty>
      ) : null}

      {v?.trend && v.trend.some((d) => d.income || d.expenses) ? <Trend days={v.trend} currency={cur} /> : null}

      {v?.properties.map((p) => (
        <PropertyCard key={p.propertyId} p={p} currency={cur} many={v.properties.length > 1} />
      ))}
    </div>
  );
}

function sum<T>(list: T[], f: (x: T) => number) {
  return list.reduce((n, x) => n + f(x), 0);
}

function Total({ label, value, tone }: { label: string; value: string; tone?: 'bad' | undefined }) {
  return (
    <div className={s.total}>
      <span>{label}</span>
      <strong className={`num ${tone === 'bad' ? s.bad : ''}`}>{value}</strong>
    </div>
  );
}

function MyWork({ v }: { v: TodayView }) {
  const items: { to: string; icon: typeof Broom; label: string; value: string }[] = [];
  if (v.me.shift)
    items.push({
      to: '/money',
      icon: CashRegister,
      label: 'My cash shift',
      value: `Open, ${money(v.me.shift.expectedCash, v.currency)} expected`,
    });
  else if (v.me.mayOpenShift)
    items.push({ to: '/money', icon: CashRegister, label: 'My cash shift', value: 'Not open' });
  if (v.me.kitchenWaiting !== null)
    items.push({ to: '/restaurant', icon: ChefHat, label: 'Kitchen', value: `${v.me.kitchenWaiting} waiting to cook` });
  if (v.me.openOrders !== null)
    items.push({
      to: '/restaurant',
      icon: ForkKnife,
      label: 'Restaurant',
      value: `${v.me.openOrders} open ${v.me.openOrders === 1 ? 'order' : 'orders'}`,
    });
  if (v.me.myJobs !== null)
    items.push({
      to: '/maintenance',
      icon: Wrench,
      label: 'My repairs',
      value: v.me.myJobs ? `${v.me.myJobs} to fix` : 'Nothing given to you',
    });
  if (v.me.myRooms)
    items.push({ to: '/housekeeping', icon: Broom, label: 'My rooms', value: `${v.me.myRooms} to clean` });
  const clean = v.properties.reduce((n, p) => n + (p.toClean ?? p.rooms?.toClean ?? 0), 0);
  if (v.properties.some((p) => p.toClean !== null || p.rooms))
    items.push({
      to: '/housekeeping',
      icon: Broom,
      label: 'Housekeeping',
      value: clean ? `${clean} ${clean === 1 ? 'room' : 'rooms'} to clean` : 'Every room is clean',
    });
  if (!items.length) return null;
  return (
    <section className={s.work} aria-label="My work">
      {items.map((i) => (
        <Link key={i.label} to={i.to} className={s.workItem}>
          <i.icon size={26} weight="duotone" aria-hidden />
          <span>
            <span className={s.workLabel}>{i.label}</span>
            <strong>{i.value}</strong>
          </span>
        </Link>
      ))}
    </section>
  );
}

function PropertyCard({ p, currency, many }: { p: TodayProperty; currency: string; many: boolean }) {
  if (!p.rooms && !p.money) return null;
  const r = p.rooms;
  const m = p.money;
  return (
    <section className={s.card} aria-label={p.name}>
      <header className={s.cardHead}>
        <h2>{many ? p.name : 'Today at a glance'}</h2>
        {m && !m.dayClosed ? <span className={s.muted}>Day open</span> : null}
      </header>
      {r ? (
        <div className={s.occupancy}>
          <div className={s.meterText}>
            <strong className="num">{r.occupancyPercent}%</strong>
            <span>
              {r.occupied} of {r.total} rooms with guests
              {r.outOfOrder ? `, ${r.outOfOrder} out of order` : ''}
            </span>
          </div>
          <div
            className={s.meter}
            role="meter"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={r.occupancyPercent}
            aria-label="Rooms with guests"
          >
            <span style={{ width: `${Math.min(100, r.occupancyPercent)}%` }} />
          </div>
        </div>
      ) : null}
      {m ? (
        <dl className={s.figures}>
          <Figure label="Income today" value={money(m.today.income, currency)} />
          <Figure label="Expenses today" value={money(m.today.expenses, currency)} />
          <Figure label="Last 7 days" value={money(m.week.income, currency)} />
          <Figure label="Average room price this month" value={money(m.month.averageRate, currency)} />
          <Figure label="Guests in house owe" value={money(m.unpaidInHouse, currency)} />
          <Figure label="Rooms sold this month" value={`${m.month.occupancyPercent}%`} />
        </dl>
      ) : null}
      {r ? (
        <div className={s.lists}>
          <StayList title="Arriving" icon={SignIn} stays={r.arrivals} empty="No one else is arriving today." />
          <StayList title="Leaving" icon={SignOut} stays={r.departures} empty="No one is leaving today." />
        </div>
      ) : null}
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

function StayList({
  title,
  icon: Icon,
  stays,
  empty,
}: {
  title: string;
  icon: typeof SignIn;
  stays: StaySummary[];
  empty: string;
}) {
  const me = useMe();
  return (
    <div>
      <h3 className={s.listTitle}>
        <Icon size={18} aria-hidden /> {title} <span className={s.count}>{stays.length}</span>
      </h3>
      {stays.length ? (
        <ul className={s.stays}>
          {stays.slice(0, 6).map((st) => (
            <li key={st.id}>
              <Link to={`/frontdesk?stay=${st.id}`}>
                <span className={s.room}>{st.roomNumber}</span>
                <span className={s.stayName}>
                  {st.vip ? '★ ' : ''}
                  {st.guestName}
                </span>
                {st.balance > 0 ? <span className={s.owes}>owes {money(st.balance, me.currency)}</span> : null}
              </Link>
            </li>
          ))}
          {stays.length > 6 ? (
            <li>
              <Link to="/frontdesk">and {stays.length - 6} more</Link>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className={s.muted}>{empty}</p>
      )}
    </div>
  );
}

/** Income per day for 30 days: one series, bars from the baseline, a tooltip per bar. */
function Trend({ days, currency }: { days: { day: string; income: number; expenses: number }[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.income));
  const W = 600;
  const H = 160;
  const bw = W / days.length;
  const h = hover !== null ? days[hover] : null;
  return (
    <section className={s.card} aria-label="Income, last 30 days">
      <header className={s.cardHead}>
        <h2>Income, last 30 days</h2>
        <span className={s.muted}>
          {money(
            sum(days, (d) => d.income),
            currency,
          )}{' '}
          in all
        </span>
      </header>
      <div className={s.chartWrap}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className={s.chart}
          role="img"
          aria-label="Income per day for the last 30 days"
          onMouseLeave={() => setHover(null)}
        >
          <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className={s.axis} vectorEffect="non-scaling-stroke" />
          {days.map((d, i) => {
            const bh = d.income ? Math.max(2, (d.income / max) * (H - 8)) : 0;
            return (
              <g
                key={d.day}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                tabIndex={0}
                aria-label={`${dayLabel(d.day)}: ${money(d.income, currency)}`}
              >
                <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
                {bh ? (
                  <path
                    d={barPath(i * bw + bw * 0.15, H - bh, bw * 0.7, bh)}
                    className={hover === i ? s.barOn : s.bar}
                  />
                ) : null}
              </g>
            );
          })}
        </svg>
        <div className={s.ticks}>
          <span>{dayLabel(days[0]!.day)}</span>
          <span>Today</span>
        </div>
        {h ? (
          <div
            className={s.tip}
            style={{ left: `${Math.min(85, Math.max(15, ((hover! + 0.5) / days.length) * 100))}%` }}
          >
            <strong>{dayLabel(h.day)}</strong>
            <span>Income {money(h.income, currency)}</span>
            <span>Expenses {money(h.expenses, currency)}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** A bar with 4px rounded top corners and a square base on the axis. */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
