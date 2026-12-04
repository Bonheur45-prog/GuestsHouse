import { brandPalette, canSomewhere, readPreferences, type InboxView } from '../contracts';
import { Bell, CaretDown, CaretUp, DotsThreeCircle, List, MagnifyingGlass, Plus } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { CommandPalette, paletteShortcut, usePaletteKeys } from './CommandPalette';
import { NAV, NAV_GROUPS, NEW_ACTIONS } from './nav';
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

const FOLDED_KEY = 'gh:menu-folded';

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

function SyncButton({ onOpen, dark, compact }: { onOpen: () => void; dark?: boolean; compact?: boolean }) {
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
      className={`${s.sync} ${s[`sync_${tone}`] ?? ''} ${compact ? s.syncCompact : ''}`}
      onClick={onOpen}
      title={compact ? text : undefined}
      aria-label={compact ? text : undefined}
      style={dark ? undefined : undefined}
    >
      <span className={s.syncDot} aria-hidden />
      {compact ? (
        // In the side menu's footer: the dot, and a number when something waits; the words on hover.
        attention || waiting ? (
          <span>{attention || waiting}</span>
        ) : null
      ) : (
        <span className={s.syncText}>{text}</span>
      )}
    </button>
  );
}

/** "+ New": starts the everyday forms from anywhere. Shows only what this person may start. */
function NewMenu({ onPick }: { onPick: () => void }) {
  const me = useMe();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const actions = NEW_ACTIONS.filter((a) => me.can(a.permission));
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (!actions.length) return null;
  return (
    <div className={s.newWrap} ref={box}>
      <button
        type="button"
        className={s.newButton}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((o) => !o)}
      >
        <Plus size={18} weight="bold" aria-hidden />
        New
      </button>
      {open ? (
        <div className={s.newMenu} role="menu">
          {actions.map(({ to, label, hint, icon: Ic }) => (
            <button
              key={to}
              type="button"
              role="menuitem"
              className={s.newItem}
              onClick={() => {
                setOpen(false);
                onPick();
                navigate(to);
              }}
            >
              <Ic size={20} weight="duotone" aria-hidden />
              <span>
                <span className={s.newLabel}>{label}</span>
                <span className={s.newHint}>{hint}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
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
  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => {
    setDrawer(false);
    setSearchOpen(true);
  }, []);
  usePaletteKeys(openSearch);
  const location = useLocation();
  // Menu groups the person folded away, remembered on this device.
  const [folded, setFolded] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '["Services","Business","Admin"]') as string[];
    } catch {
      return ['Services', 'Business', 'Admin'];
    }
  });
  const toggleGroup = (label: string) =>
    setFolded((f) => {
      const next = f.includes(label) ? f.filter((x) => x !== label) : [...f, label];
      try {
        localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
      } catch {
        // Remembered until the page is closed.
      }
      return next;
    });
  const shows = (n: (typeof NAV)[number]) => n.always || n.any.some((p) => canSomewhere(me.view.access, p));
  const items = NAV.filter(shows);
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(shows) })).filter((g) => g.items.length);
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
        <div className={s.railActions}>
          <button
            type="button"
            className={s.searchButton}
            onClick={openSearch}
            title={`Search guests, rooms and pages (${paletteShortcut()})`}
          >
            <MagnifyingGlass size={18} aria-hidden />
            <span className={s.searchText}>Search</span>
          </button>
          <NewMenu onPick={() => setDrawer(false)} />
        </div>
        <nav className={s.nav} aria-label="Main">
          {groups.map((g, i) => {
            // The first group is always open; the others fold away, and the one holding the
            // page in view always shows it.
            const here = g.items.some((n) =>
              n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to),
            );
            const open = i === 0 || groups.length === 1 || here || !folded.includes(g.label);
            return (
              <div key={g.label} className={s.navGroup}>
                {groups.length > 1 ? (
                  i === 0 ? (
                    <span className={s.navGroupLabel}>{g.label}</span>
                  ) : (
                    <button
                      type="button"
                      className={`${s.navGroupLabel} ${s.navGroupToggle}`}
                      aria-expanded={open}
                      disabled={here}
                      onClick={() => toggleGroup(g.label)}
                    >
                      {g.label}
                      {here ? null : open ? <CaretUp size={12} aria-hidden /> : <CaretDown size={12} aria-hidden />}
                    </button>
                  )
                ) : null}
                {open
                  ? g.items.map(({ to, label, icon: Icon }) => (
                      <NavLink key={to} to={to} end={to === '/'} className={s.navLink} onClick={() => setDrawer(false)}>
                        <Icon size={22} weight="duotone" aria-hidden />
                        {label}
                      </NavLink>
                    ))
                  : null}
              </div>
            );
          })}
        </nav>
        <div className={s.railFoot}>
          <button
            type="button"
            className={s.user}
            onClick={() => {
              setDrawer(false);
              setAccountOpen(true);
            }}
            title="My account"
          >
            <Avatar />
            <span className={s.userName}>{me.view.user.name}</span>
          </button>
          <SyncButton onOpen={() => setOutboxOpen(true)} dark compact />
          {bell}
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
          <Button variant="ghost" iconOnly icon={<MagnifyingGlass size={22} />} onClick={openSearch}>
            Search
          </Button>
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
      {searchOpen ? <CommandPalette onClose={() => setSearchOpen(false)} /> : null}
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
