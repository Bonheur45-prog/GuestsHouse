import {
  ROOM_STATUS_LABEL,
  type BoardRoom,
  type BoardView,
  type PropertyView,
  type StaySummary,
} from '../../contracts';
import {
  Buildings,
  CalendarDots,
  CalendarPlus,
  CloudSlash,
  IdentificationCard,
  Key,
  MagnifyingGlass,
  UserPlus,
  UsersThree,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Badge, Banner, Button, Empty, Row, Rows, Segmented, Spinner } from '../../components/ui';
import { query } from '../../lib/api';
import { ago, dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { AccountsView } from './AccountsView';
import { GroupsView } from './GroupsView';
import { GuestsView } from './GuestsView';
import { NewStayPanel } from './NewStayPanel';
import { RoomPanel } from './RoomPanel';
import { StayPanel } from './StayPanel';
import s from './FrontDesk.module.css';
import { RoomCard, type RoomState } from './RoomCard';
import c from './RoomCard.module.css';

type View = 'rooms' | 'calendar' | 'guests' | 'groups' | 'accounts';
type Filter = 'all' | 'free' | 'in' | 'arriving' | 'leaving' | 'clean';
type Open =
  | { kind: 'stay'; id: string }
  | { kind: 'room'; room: BoardRoom }
  | { kind: 'new'; checkInNow: boolean; roomId?: string; arrival?: string }
  | null;

type BoardLayout = 'cards' | 'compact';
const LAYOUT_KEY = 'gh:board-layout';
const savedLayout = (): BoardLayout => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'compact' ? 'compact' : 'cards';
  } catch {
    return 'cards';
  }
};

function stateOf(r: BoardRoom, day: string): RoomState {
  if (r.stay) return r.stay.departure <= day ? 'leaving' : 'in';
  if (r.room.status === 'out_of_order') return 'ooo';
  if (r.arriving) return 'arriving';
  if (r.room.status === 'dirty' || r.room.status === 'cleaning') return 'dirty';
  return 'free';
}

/**
 * FRONT DESK: the whole guest journey on one screen. The board shows every room as a key
 * tag; tapping one opens the stay or the room in a side panel. Check-in, bills, payments,
 * moves and check-out all happen in that panel.
 */
export default function FrontDeskScreen() {
  const me = useMe();
  // Cards show each room in full; compact fits a big property on one screen. Kept per device.
  const [layout, setLayout] = useState<BoardLayout>(savedLayout);
  const chooseLayout = (v: BoardLayout) => {
    setLayout(v);
    try {
      localStorage.setItem(LAYOUT_KEY, v);
    } catch {
      // Remembered until the page is closed.
    }
  };
  const propertyId = me.propertyId;
  const board = useResource<BoardView>(propertyId ? `/api/frontdesk/board${query({ propertyId })}` : null, {
    cacheKey: `board:${propertyId}`,
  });
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  // Links such as /frontdesk?stay=<id>, ?room=<id>, ?guest=<id> or ?new=walkin|booking (from
  // Today, the search box and the "+ New" menu) open that thing. Read on every change of the
  // address, because the search box can send one while this screen is already open.
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState<Open>(null);
  const [view, setView] = useState<View>('rooms');
  const [guestId, setGuestId] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const v = params.get('view');
    // The calendar has its own page now; old links still land there.
    if (v === 'calendar') {
      navigate('/calendar', { replace: true });
      return;
    }
    setView(v === 'guests' || v === 'groups' || v === 'accounts' ? v : 'rooms');
    const stay = params.get('stay');
    const made = params.get('new');
    const guest = params.get('guest');
    const room = params.get('room');
    if (stay) setOpen({ kind: 'stay', id: stay });
    else if (made === 'walkin' || made === 'booking')
      setOpen({
        kind: 'new',
        checkInNow: made === 'walkin',
        roomId: params.get('roomId') ?? undefined,
        arrival: /^\d{4}-\d{2}-\d{2}$/.test(params.get('arrival') ?? '') ? params.get('arrival')! : undefined,
      });
    if (guest) {
      setView('guests');
      setGuestId(guest);
    }
    if (room) setRoomId(room);
    if (stay || made || guest || room) {
      // The link has done its work: keep only the view in the address.
      params.delete('stay');
      params.delete('new');
      params.delete('guest');
      params.delete('room');
      params.delete('roomId');
      params.delete('arrival');
      if (guest) params.set('view', 'guests');
      const rest = params.toString();
      navigate({ search: rest ? `?${rest}` : '' }, { replace: true });
    }
  }, [location.search, navigate]);
  const choose = (v: View) => {
    if (v === 'calendar') return navigate('/calendar');
    setView(v);
    navigate({ search: v === 'rooms' ? '' : `?view=${v}` }, { replace: true });
  };
  const views: { value: View; label: string; icon: ReactNode; show: boolean }[] = [
    { value: 'rooms', label: 'Rooms', icon: <Key size={18} />, show: true },
    { value: 'calendar', label: 'Calendar', icon: <CalendarDots size={18} />, show: true },
    {
      value: 'guests',
      label: 'Guests',
      icon: <IdentificationCard size={18} />,
      show: me.can('frontdesk:guests') || me.can('frontdesk:view'),
    },
    { value: 'groups', label: 'Groups', icon: <UsersThree size={18} />, show: me.can('frontdesk:reserve') },
    { value: 'accounts', label: 'Company accounts', icon: <Buildings size={18} />, show: me.can('frontdesk:view') },
  ];
  const b = board.data;
  useEffect(() => {
    if (!roomId || !b) return;
    const r = b.rooms.find((x) => x.room.id === roomId);
    setRoomId(null);
    if (!r) return;
    if (r.stay) setOpen({ kind: 'stay', id: r.stay.id });
    else if (r.arriving) setOpen({ kind: 'stay', id: r.arriving.id });
    else setOpen({ kind: 'room', room: r });
  }, [roomId, b]);
  const property = properties.data?.find((p) => p.id === propertyId) ?? null;

  const pendingRooms = useMemo(() => {
    const set = new Set<string>();
    for (const i of me.outbox) {
      const body = i.body as { roomId?: string } | null;
      if (body?.roomId) set.add(body.roomId);
    }
    return set;
  }, [me.outbox]);

  const owed = b ? b.rooms.reduce((sum, r) => sum + Math.max(0, r.stay?.balance ?? 0), 0) : 0;
  const term = search.trim().toLowerCase();
  const rooms = (b?.rooms ?? []).filter((r) => {
    const st = stateOf(r, b!.day);
    if (term) {
      const who =
        `${r.room.number} ${r.stay?.guestName ?? ''} ${r.arriving?.guestName ?? ''} ${r.stay?.guestPhone ?? ''}`.toLowerCase();
      if (!who.includes(term)) return false;
    }
    if (filter === 'free') return st === 'free' || st === 'dirty';
    if (filter === 'in') return st === 'in' || st === 'leaving';
    if (filter === 'arriving') return st === 'arriving';
    if (filter === 'leaving') return st === 'leaving';
    if (filter === 'clean') return r.room.status === 'dirty' || r.room.status === 'cleaning';
    return true;
  });
  const groups = groupRooms(rooms);
  const [bump, setBump] = useState(0);
  const done = () => {
    void board.reload();
    setBump((n) => n + 1);
  };

  if (!propertyId)
    return (
      <div className={s.page}>
        <Empty title="No guesthouse yet">Add a property under Rooms and prices to start.</Empty>
      </div>
    );

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <span className={s.date}>{b ? dayLabel(b.day, true) : ' '}</span>
          <h1>Front desk</h1>
        </div>
        <div className={s.actions}>
          {me.can('frontdesk:reserve') ? (
            <Button icon={<CalendarPlus size={20} />} onClick={() => setOpen({ kind: 'new', checkInNow: false })}>
              New reservation
            </Button>
          ) : null}
          {me.can('frontdesk:checkin') ? (
            <Button
              variant="primary"
              icon={<UserPlus size={20} />}
              onClick={() => setOpen({ kind: 'new', checkInNow: true })}
            >
              Check in a guest
            </Button>
          ) : null}
        </div>
      </header>

      <nav className={s.views} aria-label="Front desk views">
        {views
          .filter((v) => v.show)
          .map((v) => (
            <button
              key={v.value}
              type="button"
              className={s.view}
              aria-current={view === v.value ? 'page' : undefined}
              onClick={() => choose(v.value)}
            >
              {v.icon}
              {v.label}
            </button>
          ))}
      </nav>

      {view === 'guests' ? (
        <GuestsView
          onOpenStay={(id) => setOpen({ kind: 'stay', id })}
          openGuest={guestId}
          onGuestClosed={() => setGuestId(null)}
        />
      ) : null}
      {view === 'groups' ? (
        <GroupsView property={property} refresh={bump} onOpenStay={(id) => setOpen({ kind: 'stay', id })} />
      ) : null}
      {view === 'accounts' ? <AccountsView /> : null}

      {view === 'rooms' && board.staleSince ? (
        <Banner tone="warn">
          <CloudSlash size={16} style={{ verticalAlign: '-3px' }} /> Showing the board as it was {ago(board.staleSince)}
          . It updates when the connection returns.
        </Banner>
      ) : null}
      {view === 'rooms' && board.error && !b ? <Banner tone="error">{board.error}</Banner> : null}
      {view === 'rooms' && !b && board.loading ? <Spinner /> : null}

      {b && view === 'rooms' ? (
        <>
          <div className={s.today} aria-label="Today">
            <button type="button" className={s.fact} onClick={() => setFilter('in')}>
              <span className={s.factValue}>{b.inHouse}</span>
              <span className={s.factLabel}>in house ({b.occupancyPercent}% full)</span>
            </button>
            <button type="button" className={s.fact} onClick={() => setFilter('arriving')}>
              <span className={s.factValue}>{b.arrivals.length}</span>
              <span className={s.factLabel}>arriving</span>
            </button>
            <button type="button" className={s.fact} onClick={() => setFilter('leaving')}>
              <span className={s.factValue}>{b.departures.length}</span>
              <span className={s.factLabel}>leaving</span>
            </button>
            <button type="button" className={s.fact} onClick={() => setFilter('clean')}>
              <span className={s.factValue}>{b.toClean}</span>
              <span className={s.factLabel}>to clean</span>
            </button>
            {owed > 0 ? (
              <span className={`${s.fact} ${s.factOwed}`}>
                <span className={s.factValue}>{money(owed, me.currency)}</span>
                <span className={s.factLabel}>owed by guests in house</span>
              </span>
            ) : null}
          </div>

          <div className={s.layout}>
            <div className="stack">
              <div className={s.toolbar}>
                <label className={s.search}>
                  <MagnifyingGlass size={18} aria-hidden />
                  <span className="visually-hidden">Find a room or guest</span>
                  <input
                    placeholder="Room, guest or phone"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <Segmented<BoardLayout>
                  label="Layout"
                  value={layout}
                  onChange={chooseLayout}
                  options={[
                    { value: 'cards', label: 'Cards' },
                    { value: 'compact', label: 'Compact' },
                  ]}
                />
                <Segmented<Filter>
                  label="Show"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'free', label: 'Free' },
                    { value: 'in', label: 'In house' },
                    { value: 'arriving', label: 'Arriving' },
                    { value: 'leaving', label: 'Leaving' },
                  ]}
                />
              </div>

              {!b.rooms.length ? (
                <Empty
                  title="No rooms yet"
                  action={
                    me.can('admin:properties') ? (
                      <Button variant="primary" onClick={() => navigate('/rooms?tab=rooms')}>
                        Add rooms
                      </Button>
                    ) : undefined
                  }
                >
                  Add buildings, room types and rooms under Rooms and prices, and they appear here.
                </Empty>
              ) : null}
              {b.rooms.length && !rooms.length ? (
                <Empty title="No rooms match">Try another filter or search.</Empty>
              ) : null}

              {groups.map((g) => (
                <section key={g.key} className={s.building}>
                  <h2 className={s.buildingName}>
                    {g.building}
                    {g.wing ? <span style={{ fontWeight: 400 }}>{g.wing}</span> : null}
                  </h2>
                  {layout === 'cards' ? (
                    <div className={c.grid}>
                      {g.rooms.map((r) => (
                        <RoomCard
                          key={r.room.id}
                          r={r}
                          state={stateOf(r, b.day)}
                          pending={pendingRooms.has(r.room.id)}
                          onOpen={() => {
                            if (r.stay) setOpen({ kind: 'stay', id: r.stay.id });
                            else if (r.arriving) setOpen({ kind: 'stay', id: r.arriving.id });
                            else setOpen({ kind: 'room', room: r });
                          }}
                          onCheckIn={() => setOpen({ kind: 'new', checkInNow: true, roomId: r.room.id })}
                          onReserve={() => setOpen({ kind: 'new', checkInNow: false, roomId: r.room.id })}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className={s.board}>
                      {g.rooms.map((r) => (
                        <KeyTag
                          key={r.room.id}
                          r={r}
                          day={b.day}
                          pending={pendingRooms.has(r.room.id)}
                          onOpen={() => {
                            if (r.stay) setOpen({ kind: 'stay', id: r.stay.id });
                            else if (r.arriving) setOpen({ kind: 'stay', id: r.arriving.id });
                            else setOpen({ kind: 'room', room: r });
                          }}
                        />
                      ))}
                    </div>
                  )}
                </section>
              ))}

              {layout === 'compact' ? (
                <div className={s.legend} aria-label="Key">
                  <span>
                    <i className={`${s.swatch} ${s.sw_in}`} /> Guest in the room
                  </span>
                  <span>
                    <i className={`${s.swatch} ${s.sw_arriving}`} /> Arriving or leaving today
                  </span>
                  <span>
                    <i className={s.swatch} /> Free and clean
                  </span>
                  <span>
                    <i className={`${s.swatch} ${s.sw_dirty}`} /> Needs cleaning
                  </span>
                  <span>
                    <i className={s.owes} style={{ position: 'static' }} /> Owes money
                  </span>
                </div>
              ) : null}
            </div>

            <aside className={s.aside}>
              <StayList
                title="Arriving today"
                empty="No more arrivals today."
                stays={b.arrivals}
                onOpen={(id) => setOpen({ kind: 'stay', id })}
                kind="arriving"
              />
              <StayList
                title="Leaving today"
                empty="Nobody else is due to leave."
                stays={b.departures}
                onOpen={(id) => setOpen({ kind: 'stay', id })}
                kind="leaving"
              />
              <StayList
                title="Coming up"
                empty="No reservations in the next two weeks."
                stays={b.upcoming.slice(0, 8)}
                onOpen={(id) => setOpen({ kind: 'stay', id })}
                kind="upcoming"
              />
            </aside>
          </div>
        </>
      ) : null}

      {open?.kind === 'stay' ? (
        <StayPanel
          stayId={open.id}
          property={property}
          fallback={
            b
              ? ([...b.rooms.flatMap((r) => [r.stay, r.arriving]), ...b.upcoming].find((x) => x?.id === open.id) ??
                null)
              : null
          }
          onClose={() => setOpen(null)}
          onChanged={done}
        />
      ) : null}
      {open?.kind === 'room' ? (
        <RoomPanel
          r={open.room}
          property={property}
          onClose={() => setOpen(null)}
          onChanged={done}
          onCheckIn={() => setOpen({ kind: 'new', checkInNow: true, roomId: open.room.room.id })}
          onReserve={() => setOpen({ kind: 'new', checkInNow: false, roomId: open.room.room.id })}
        />
      ) : null}
      {open?.kind === 'new' && b ? (
        <NewStayPanel
          checkInNow={open.checkInNow}
          roomId={open.roomId}
          arrival={open.arrival}
          property={property}
          board={b}
          onClose={() => setOpen(null)}
          onDone={(stayId) => {
            done();
            setOpen(stayId ? { kind: 'stay', id: stayId } : null);
          }}
        />
      ) : null}
    </div>
  );
}

function KeyTag({ r, day, pending, onOpen }: { r: BoardRoom; day: string; pending: boolean; onOpen: () => void }) {
  const st = stateOf(r, day);
  const who = r.stay?.guestName ?? r.arriving?.guestName ?? null;
  const note =
    st === 'in'
      ? `Until ${dayLabel(r.stay!.departure)}`
      : st === 'leaving'
        ? 'Leaving today'
        : st === 'arriving'
          ? 'Arriving today'
          : ROOM_STATUS_LABEL[r.room.status];
  const label = `Room ${r.room.number}, ${r.typeName}. ${who ? `${who}. ` : ''}${note}.${(r.stay?.balance ?? 0) > 0 ? ' Owes money.' : ''}`;
  return (
    <button type="button" className={`${s.tag} ${s[`tag_${st}`] ?? ''}`} onClick={onOpen} aria-label={label}>
      {(r.stay?.balance ?? 0) > 0 ? <span className={s.owes} aria-hidden /> : null}
      {pending ? (
        <span className={s.pending}>
          <Badge tone="ochre">Waiting</Badge>
        </span>
      ) : null}
      <span className={s.number}>{r.room.number}</span>
      <span className={s.tagType}>{r.typeName}</span>
      <span style={{ display: 'grid', alignSelf: 'end', minWidth: 0 }}>
        {who ? <span className={s.tagWho}>{who}</span> : null}
        <span className={s.tagNote}>{note}</span>
      </span>
    </button>
  );
}

function StayList({
  title,
  stays,
  empty,
  onOpen,
  kind,
}: {
  title: string;
  stays: StaySummary[];
  empty: string;
  onOpen: (id: string) => void;
  kind: 'arriving' | 'leaving' | 'upcoming';
}) {
  const me = useMe();
  return (
    <section className={s.card}>
      <h2>{title}</h2>
      {stays.length ? (
        <Rows>
          {stays.map((st) => (
            <Row
              key={st.id}
              onClick={() => onOpen(st.id)}
              title={st.guestName}
              sub={kind === 'upcoming' ? `${dayLabel(st.arrival)}, room ${st.roomNumber}` : `Room ${st.roomNumber}`}
              end={
                kind === 'leaving' && st.balance > 0 ? (
                  <Badge tone="ochre">Owes {money(st.balance, me.currency)}</Badge>
                ) : null
              }
            />
          ))}
        </Rows>
      ) : (
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>{empty}</p>
      )}
    </section>
  );
}

function groupRooms(rooms: BoardRoom[]) {
  const groups: { key: string; building: string; wing: string | null; rooms: BoardRoom[] }[] = [];
  for (const r of rooms) {
    const key = `${r.room.buildingId}:${r.room.wingId ?? ''}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, building: r.buildingName, wing: r.wingName, rooms: [] };
      groups.push(g);
    }
    g.rooms.push(r);
  }
  return groups;
}
