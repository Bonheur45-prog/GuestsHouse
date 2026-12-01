import { brandPalette, canSomewhere, readPreferences, type InboxView, type Permission } from '@gh/contracts';
import {
  Bed,
  Bell,
  Broom,
  SunHorizon,
  CaretRight,
  ChartBar,
  DotsThreeCircle,
  ChartLineUp,
  ForkKnife,
  GearSix,
  List,
  Package,
  TShirt,
  Wrench,
  type Icon,
} from '@phosphor-icons/react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { initials } from '../lib/format';
import { useMe } from '../lib/session';
import { api } from '../lib/api';
import { InboxPanel } from './InboxPanel';
import { MyAccountPanel } from './MyAccountPanel';
import { OutboxPanel } from './OutboxPanel';
import { Picture } from './Picture';
import { TopNotices } from './TopNotices';
import { Dialog } from './Panel';
import { Button } from './ui';
import s from './AppShell.module.css';

export interface NavItem {
  to: string;
  label: string;
  icon: Icon;
  any: Permission[];
  /** Shown to everyone. */
  always?: boolean;
}

export const NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: SunHorizon, any: [], always: true },
  { to: '/frontdesk', label: 'Front desk', icon: Bed, any: ['frontdesk:view'] },
  {
    to: '/restaurant',
    label: 'Restaurant',
    icon: ForkKnife,
    any: ['restaurant:order', 'restaurant:kitchen', 'restaurant:menu'],
  },
  { to: '/housekeeping', label: 'Housekeeping', icon: Broom, any: ['housekeeping:view'] },
  {
    to: '/maintenance',
    label: 'Maintenance',
    icon: Wrench,
    any: ['maintenance:report', 'maintenance:work', 'maintenance:manage'],
  },
  { to: '/stock', label: 'Stock', icon: Package, any: ['stock:view'] },
  {
    to: '/laundry',
    label: 'Laundry',
    icon: TShirt,
    any: ['laundry:take', 'laundry:work', 'laundry:prices', 'laundry:linen'],
  },
  {
    to: '/money',
    label: 'Money',
    icon: ChartLineUp,
    any: ['money:take_payment', 'money:shift', 'money:shifts_all', 'money:expenses', 'money:reports'],
  },
  { to: '/reports', label: 'Reports', icon: ChartBar, any: ['money:reports', 'money:shifts_all', 'tax:reports'] },
  {
    to: '/settings',
    label: 'Settings',
    icon: GearSix,
    any: ['admin:settings', 'admin:properties', 'admin:people', 'admin:roles', 'admin:audit', 'restaurant:menu'],
  },
];

export function Mark({ className }: { className?: string }) {
  return <img className={className} src="/brand/mark.svg" alt="" width={36} height={36} />;
}

/** The company's own logo when it has one, else the GuestsHouse mark. */
function CompanyMark({ className }: { className?: string }) {
  const me = useMe();
  const company = me.view.company;
  if (!company?.logo) return <Mark className={className} />;
  return (
    <Picture
      kind="logo"
      id={company.id}
      token={company.logo}
      alt=""
      className={className}
      style={{ objectFit: 'contain', background: 'var(--surface)' }}
      fallback={<Mark className={className} />}
    />
  );
}

const BRAND_VARS = ['--brand', '--brand-strong', '--brand-soft', '--brand-contrast'] as const;

/** Puts the company's own colour on every brand token while it is logged in. */
function useBrandColor(hex: string | null | undefined) {
  useEffect(() => {
    if (!hex) return;
    const p = brandPalette(hex);
    const root = document.documentElement.style;
    [p.brand, p.strong, p.soft, p.contrast].forEach((v, i) => root.setProperty(BRAND_VARS[i]!, v));
    return () => BRAND_VARS.forEach((v) => root.removeProperty(v));
  }, [hex]);
}

function SyncButton({ onOpen, dark }: { onOpen: () => void; dark?: boolean }) {
  const me = useMe();
  const attention = me.outbox.filter((i) => i.status === 'attention').length;
  const waiting = me.outbox.length - attention;
  const tone = attention ? 'attention' : me.offline ? 'offline' : waiting ? 'waiting' : 'ok';
  const text = attention
    ? `${attention} need${attention === 1 ? 's' : ''} attention`
    : waiting
      ? `${waiting} waiting to send`
      : me.offline
        ? 'Offline'
        : 'All saved';
  return (
    <button
      type="button"
      className={`${s.sync} ${s[`sync_${tone}`] ?? ''}`}
      onClick={onOpen}
      style={dark ? undefined : undefined}
    >
      <span className={s.syncDot} aria-hidden />
      {text}
    </button>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const me = useMe();
  useBrandColor(me.view.company?.settings.brandColor);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inbox, setInbox] = useState<InboxView | null>(null);
  // The inbox count is read on start and every minute while the app is in view and online.
  useEffect(() => {
    if (me.offline || !me.view.company) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void api.get<InboxView>('/api/inbox').then((r) => live && r.ok && setInbox(r.data));
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [me.offline, me.view.company]);
  const unread = (inbox?.unread ?? 0) + (inbox?.unreadMessages ?? 0);
  const bell = (
    <button
      type="button"
      className={s.bell}
      onClick={() => setInboxOpen(true)}
      aria-label={unread ? `Inbox, ${unread} unread` : 'Inbox'}
    >
      <Bell size={22} weight={unread ? 'fill' : 'regular'} aria-hidden />
      {unread ? <span className={s.bellCount}>{unread > 99 ? '99+' : unread}</span> : null}
    </button>
  );
  const [drawer, setDrawer] = useState(false);
  const items = NAV.filter((n) => n.always || n.any.some((p) => canSomewhere(me.view.access, p)));
  // On phones: a bottom bar, or a side menu opened from the top bar (the person's choice).
  const pref = readPreferences(me.view.user.preferences).navLayout;
  const side = pref === 'side' || (pref === 'auto' && items.length > 5);

  const logout = async (force = false) => {
    const res = await me.logout(force);
    if (!res.ok) setLeaving(res.waiting);
  };

  const propertyPicker =
    me.view.properties.length > 1 ? (
      <select
        className={s.propertySelect}
        value={me.propertyId ?? ''}
        onChange={(e) => me.setPropertyId(e.target.value)}
        aria-label="Property"
      >
        {me.view.properties.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    ) : null;

  return (
    <div className={`${s.shell} ${side ? s.sideMode : ''}`}>
      {drawer ? (
        <button type="button" className={s.scrim} aria-label="Close the menu" onClick={() => setDrawer(false)} />
      ) : null}
      <aside className={`${s.rail} ${drawer ? s.railOpen : ''}`} aria-label="Menu">
        <div className={s.brand}>
          <CompanyMark className={s.brandMark} />
          <div className={s.brandText}>
            <span className={s.brandName}>{me.view.company?.name ?? 'GuestsHouse'}</span>
            <span className={s.brandSub}>
              {me.view.properties.length > 1 ? `${me.view.properties.length} properties` : (me.property?.name ?? '')}
            </span>
          </div>
        </div>
        {propertyPicker}
        <nav className={s.nav} aria-label="Main">
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className={s.navLink} onClick={() => setDrawer(false)}>
              <Icon size={22} weight="duotone" aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className={s.railFoot}>
          <div className={s.railTools}>
            <SyncButton onOpen={() => setOutboxOpen(true)} dark />
            {bell}
          </div>
          <button
            type="button"
            className={s.user}
            onClick={() => {
              setDrawer(false);
              setAccountOpen(true);
            }}
          >
            <Avatar />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 700 }}>{me.view.user.name}</span>
              <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--rail-muted)' }}>
                My account
              </span>
            </span>
            <CaretRight size={18} aria-hidden />
          </button>
        </div>
      </aside>
      <div className={s.main}>
        <header className={s.topbar}>
          {side ? (
            <Button variant="ghost" iconOnly icon={<List size={22} />} onClick={() => setDrawer(true)}>
              Open the menu
            </Button>
          ) : (
            <CompanyMark className={s.brandMark} />
          )}
          {propertyPicker ?? (
            <span className={s.brandName} style={{ flex: 1 }}>
              {me.property?.name ?? me.view.company?.name}
            </span>
          )}
          <SyncButton onOpen={() => setOutboxOpen(true)} />
          {bell}
          <button type="button" className={s.meButton} onClick={() => setAccountOpen(true)} aria-label="My account">
            <Avatar />
          </button>
        </header>
        <TopNotices />
        {me.offline ? (
          <div className={s.offlineBar} role="status">
            No connection. Check-ins, bills, payments and orders are saved on this device and sent when the connection
            returns.
          </div>
        ) : null}
        {children}
      </div>
      <nav className={s.tabs} aria-label="Main">
        {/* A bottom bar holds five places; with more screens the fifth opens the full menu. */}
        {(items.length > 5 ? items.slice(0, 4) : items).map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={s.tab}>
            <Icon size={24} weight="duotone" aria-hidden />
            {label}
          </NavLink>
        ))}
        {items.length > 5 ? (
          <button type="button" className={s.tab} onClick={() => setDrawer(true)}>
            <DotsThreeCircle size={24} weight="duotone" aria-hidden />
            More
          </button>
        ) : null}
      </nav>
      {accountOpen ? (
        <MyAccountPanel
          onClose={() => setAccountOpen(false)}
          onLogout={() => {
            setAccountOpen(false);
            void logout();
          }}
        />
      ) : null}
      {inboxOpen ? <InboxPanel inbox={inbox} onInbox={setInbox} onClose={() => setInboxOpen(false)} /> : null}
      {outboxOpen ? <OutboxPanel onClose={() => setOutboxOpen(false)} /> : null}
      {leaving !== null ? (
        <Dialog
          title="Some work has not been sent yet"
          onClose={() => setLeaving(null)}
          actions={
            <>
              <Button onClick={() => setLeaving(null)}>Stay logged in</Button>
              <Button variant="danger" onClick={() => void logout(true)}>
                Log out and lose it
              </Button>
            </>
          }
        >
          <p>
            {leaving} action{leaving === 1 ? ' is' : 's are'} saved only on this device. Stay logged in until the
            connection returns and they are sent, or they will be lost.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

function Avatar() {
  const me = useMe();
  const u = me.view.user;
  return u.hasPhoto ? (
    <Picture kind="person" id={u.id} token="saved" alt="" className={s.avatar} fallback={initials(u.name)} />
  ) : (
    <span className={s.avatar}>{initials(u.name)}</span>
  );
}
