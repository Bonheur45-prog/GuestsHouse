import {
  newId,
  ROOM_STATUS_LABEL,
  type HousekeepingRoomView,
  type HousekeepingView,
  type LostItemView,
  type PropertyView,
  type RoomStatus,
} from '../../contracts';
import { CheckCircle, DeviceMobile, Plus, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { Picture, PictureUpload } from '../../components/Picture';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  Segmented,
  SelectField,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api, query, write } from '../../lib/api';
import { ago } from '../../lib/format';
import { Link } from 'react-router-dom';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { ReasonDialog } from '../frontdesk/StayPanel';
import s from './Housekeeping.module.css';

type Tab = 'rooms' | 'lost' | 'checklists';

const GROUPS: { title: string; statuses: RoomStatus[]; empty: string }[] = [
  { title: 'To clean', statuses: ['dirty'], empty: 'Nothing waiting. Rooms appear here when guests leave.' },
  { title: 'Being cleaned', statuses: ['cleaning'], empty: 'Nobody is cleaning a room right now.' },
  { title: 'Ready', statuses: ['clean', 'inspected'], empty: 'No rooms are ready yet.' },
  { title: 'Out of order', statuses: ['out_of_order'], empty: '' },
];
const TONE: Record<RoomStatus, 'ochre' | 'danger' | 'brand' | 'leaf'> = {
  dirty: 'ochre',
  out_of_order: 'danger',
  cleaning: 'brand',
  clean: 'leaf',
  inspected: 'leaf',
};

/** HOUSEKEEPING: rooms to clean, who cleans them, checklists, inspection, lost and found. */
export default function HousekeepingScreen() {
  const me = useMe();
  const list = useResource<HousekeepingView>(
    me.propertyId ? `/api/housekeeping${query({ propertyId: me.propertyId })}` : null,
    {
      cacheKey: `hk2:${me.propertyId}`,
    },
  );
  const [tab, setTab] = useState<Tab>('rooms');
  const tabs = [
    { value: 'rooms' as const, label: 'Rooms' },
    ...(me.can('housekeeping:lost_found') ? [{ value: 'lost' as const, label: 'Lost and found' }] : []),
    ...(me.can('housekeeping:assign') ? [{ value: 'checklists' as const, label: 'Checklists' }] : []),
  ];
  return (
    <div className={s.page}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <h1 style={{ marginRight: 'auto' }}>Housekeeping</h1>
        <Link to="/screen/my-rooms" className={s.phoneLink}>
          <DeviceMobile size={18} aria-hidden />
          Phone view
        </Link>
      </div>
      {tabs.length > 1 ? <Segmented<Tab> label="Show" value={tab} onChange={setTab} options={tabs} /> : null}
      {list.staleSince ? (
        <Banner tone="warn">No connection: showing rooms as they were {ago(list.staleSince)}.</Banner>
      ) : null}
      {list.error ? <Banner tone="error">{list.error}</Banner> : null}
      {tab === 'rooms' ? (
        !list.data ? (
          <Spinner />
        ) : (
          <Rooms v={list.data} onChange={list.setData} reload={() => void list.reload()} />
        )
      ) : null}
      {tab === 'lost' ? <LostFound /> : null}
      {tab === 'checklists' && list.data ? <Checklists v={list.data} onChange={list.setData} /> : null}
    </div>
  );
}

export function Rooms({
  v,
  onChange,
  reload,
  focus = false,
}: {
  v: HousekeepingView;
  onChange: (v: HousekeepingView) => void;
  reload: () => void;
  /** The housekeeper's phone view: only their rooms (when some are given), no giving out. */
  focus?: boolean;
}) {
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState<HousekeepingRoomView | null>(null);
  const [sendBack, setSendBack] = useState<HousekeepingRoomView | null>(null);
  const [giving, setGiving] = useState(false);
  const [given, setGiven] = useState<Record<string, string>>({});
  const mine = v.rooms.some((r) => r.assigneeId === me.view.user.id);
  const [onlyMine, setOnlyMine] = useState(mine && (focus || !me.can('housekeeping:assign')));
  const may = me.can('housekeeping:update');
  const rooms = onlyMine ? v.rooms.filter((r) => r.assigneeId === me.view.user.id) : v.rooms;
  const patch = (roomId: string, p: Partial<HousekeepingRoomView>) =>
    onChange({ ...v, rooms: v.rooms.map((r) => (r.roomId === roomId ? { ...r, ...p } : r)) });

  async function set(room: HousekeepingRoomView, status: RoomStatus, extra: object = {}) {
    setBusy(room.roomId);
    const res = await write(
      'room.housekeeping',
      `Room ${room.number}: ${ROOM_STATUS_LABEL[status]}`,
      'POST',
      `/api/housekeeping/rooms/${room.roomId}`,
      {
        status,
        ...extra,
      },
    );
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return res.error;
    }
    toast(
      res.queued
        ? 'Saved on this device. It will be sent when the connection returns.'
        : `Room ${room.number}: ${ROOM_STATUS_LABEL[status]}`,
      res.queued ? 'queued' : 'ok',
    );
    patch(room.roomId, { status });
    return null;
  }

  async function saveGiving() {
    const assignments = Object.entries(given).map(([roomId, userId]) => ({ roomId, userId: userId || null }));
    if (!assignments.length) return setGiving(false);
    const r = await api.post<HousekeepingView>('/api/housekeeping/assign', { propertyId: me.propertyId, assignments });
    if (!r.ok) return toast(r.error, 'error');
    onChange(r.data);
    setGiven({});
    setGiving(false);
    toast('Rooms given out');
  }

  if (!v.rooms.length) return <Empty title="No rooms yet">Rooms added under Rooms and prices appear here.</Empty>;
  return (
    <>
      <div className={s.tools}>
        {mine && !focus ? <Check label="Only rooms given to me" checked={onlyMine} onChange={setOnlyMine} /> : null}
        {v.housekeepers && !me.offline && !focus ? (
          giving ? (
            <>
              <Button variant="primary" onClick={() => void saveGiving()}>
                Save
              </Button>
              <Button variant="ghost" onClick={() => setGiving(false)}>
                Back
              </Button>
            </>
          ) : (
            <Button onClick={() => setGiving(true)}>Give out rooms</Button>
          )
        ) : null}
      </div>
      {GROUPS.map((g) => {
        const here = rooms.filter((r) => g.statuses.includes(r.status));
        if (!here.length && !g.empty) return null;
        return (
          <section key={g.title} className={s.group}>
            <h2>
              {g.title} <span className={s.count}>{here.length}</span>
            </h2>
            {!here.length ? <p className={s.muted}>{g.empty}</p> : null}
            {here.map((r) => (
              <div key={r.roomId} className={s.room}>
                <span className={s.number}>{r.number}</span>
                <span className={s.info}>
                  <span className={s.badges}>
                    <Badge tone={TONE[r.status]}>{ROOM_STATUS_LABEL[r.status]}</Badge>
                    <Badge>{r.occupied ? (r.departingToday ? 'Guest leaving today' : 'Guest staying') : 'Empty'}</Badge>
                    {r.lastCleaning?.passed === false && r.status !== 'inspected' ? (
                      <Badge tone="danger">Sent back</Badge>
                    ) : null}
                    {r.lastCleaning?.linenChanged && (r.status === 'clean' || r.status === 'inspected') ? (
                      <Badge>Linen changed</Badge>
                    ) : null}
                  </span>
                  <span className={s.muted}>
                    {r.assigneeName ? `${r.assigneeName}. ` : ''}
                    {r.buildingName}
                    {r.lastChange
                      ? `, changed ${ago(r.lastChange.at)}${r.lastChange.byName ? ` by ${r.lastChange.byName}` : ''}`
                      : ''}
                    {r.lastCleaning?.passed === false && r.lastCleaning.inspectionNote
                      ? `. ${r.lastCleaning.inspectionNote}`
                      : ''}
                  </span>
                </span>
                {giving && v.housekeepers ? (
                  <SelectField
                    label={`Room ${r.number} given to`}
                    value={given[r.roomId] ?? r.assigneeId ?? ''}
                    onChange={(e) => setGiven((x) => ({ ...x, [r.roomId]: e.target.value }))}
                    options={[
                      { value: '', label: 'Nobody' },
                      ...v.housekeepers.map((h) => ({ value: h.id, label: h.name })),
                    ]}
                  />
                ) : (
                  <span className={s.btns}>
                    {may && r.status === 'dirty' ? (
                      <Button busy={busy === r.roomId} onClick={() => void set(r, 'cleaning')}>
                        Start cleaning
                      </Button>
                    ) : null}
                    {may && (r.status === 'dirty' || r.status === 'cleaning') ? (
                      <Button variant="primary" busy={busy === r.roomId} onClick={() => setCleaning(r)}>
                        Clean
                      </Button>
                    ) : null}
                    {r.status === 'clean' && me.can('housekeeping:inspect') ? (
                      <>
                        <Button variant="ghost" disabled={me.offline} onClick={() => setSendBack(r)}>
                          Send back
                        </Button>
                        <Button
                          busy={busy === r.roomId}
                          icon={<CheckCircle size={18} />}
                          onClick={() => void set(r, 'inspected')}
                        >
                          Passed
                        </Button>
                      </>
                    ) : null}
                  </span>
                )}
              </div>
            ))}
          </section>
        );
      })}
      {cleaning ? (
        <CleanPanel
          room={cleaning}
          onClose={() => setCleaning(null)}
          onSave={async (extra) => {
            const e = await set(cleaning, 'clean', extra);
            if (!e) setCleaning(null);
            return e;
          }}
        />
      ) : null}
      {sendBack ? (
        <ReasonDialog
          title={`Send room ${sendBack.number} back?`}
          confirm="Send back"
          onClose={() => setSendBack(null)}
          onConfirm={async (reason) => {
            const r = await api.post(`/api/housekeeping/rooms/${sendBack.roomId}/send-back`, { reason });
            if (!r.ok) return r.error;
            setSendBack(null);
            toast(`Room ${sendBack.number} sent back`);
            reload();
            return null;
          }}
        />
      ) : null}
    </>
  );
}

function CleanPanel({
  room,
  onClose,
  onSave,
}: {
  room: HousekeepingRoomView;
  onClose: () => void;
  onSave: (extra: object) => Promise<string | null>;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [linen, setLinen] = useState(!room.occupied || room.departingToday);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [id] = useState(newId);
  const missing = room.checklist.filter((x) => !ticked.includes(x));
  return (
    <Panel
      title={`Room ${room.number} is clean`}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={missing.length > 0 && note.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            setError(
              await onSave({
                cleaningId: id,
                checked: ticked,
                linenChanged: linen,
                ...(note.trim() ? { note: note.trim() } : {}),
              }),
            );
            setBusy(false);
          }}
        >
          {missing.length ? `Save, ${missing.length} not done` : 'Mark clean'}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      {room.checklist.length ? (
        <div className={s.checklist}>
          {room.checklist.map((item) => (
            <Check
              key={item}
              label={item}
              checked={ticked.includes(item)}
              onChange={(v) => setTicked((t) => (v ? [...t, item] : t.filter((x) => x !== item)))}
            />
          ))}
          <Button size="small" variant="ghost" onClick={() => setTicked(room.checklist)}>
            Tick all
          </Button>
        </div>
      ) : (
        <p className={s.muted}>This room type has no checklist yet.</p>
      )}
      <Check label="Sheets and towels changed" checked={linen} onChange={setLinen} />
      {missing.length ? (
        <TextArea label="What was not done, and why" value={note} onChange={(e) => setNote(e.target.value)} />
      ) : null}
    </Panel>
  );
}

function Checklists({ v, onChange }: { v: HousekeepingView; onChange: (v: HousekeepingView) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  const [items, setItems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={s.group}>
      <p className={s.muted}>What a housekeeper ticks when cleaning a room of each type.</p>
      {v.roomTypes.map((t) =>
        editing === t.id ? (
          <div key={t.id} className={s.editor}>
            <strong>{t.name}</strong>
            {error ? <Banner tone="error">{error}</Banner> : null}
            {items.map((x, i) => (
              <div key={i} className={s.itemRow}>
                <TextField
                  label={`Item ${i + 1}`}
                  value={x}
                  onChange={(e) => setItems((l) => l.map((y, j) => (j === i ? e.target.value : y)))}
                />
                <Button
                  variant="ghost"
                  iconOnly
                  icon={<Trash size={18} />}
                  onClick={() => setItems((l) => l.filter((_, j) => j !== i))}
                >
                  Remove item
                </Button>
              </div>
            ))}
            <div className={s.btns}>
              <Button
                icon={<Plus size={18} />}
                onClick={() => setItems((l) => [...l, ''])}
                disabled={items.length >= 30}
              >
                Add an item
              </Button>
              <Button
                variant="primary"
                onClick={async () => {
                  const r = await api.put<HousekeepingView>(`/api/housekeeping/checklists/${t.id}`, {
                    items: items.filter((x) => x.trim()),
                  });
                  if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
                  onChange(r.data);
                  setEditing(null);
                  toast('Checklist saved');
                }}
              >
                Save
              </Button>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Back
              </Button>
            </div>
          </div>
        ) : (
          <button
            key={t.id}
            type="button"
            className={s.typeCard}
            onClick={() => {
              setEditing(t.id);
              setItems(
                t.checklist.length
                  ? t.checklist
                  : [
                      'Bed made with fresh sheets',
                      'Bathroom cleaned',
                      'Floor swept and mopped',
                      'Towels replaced',
                      'Bin emptied',
                    ],
              );
              setError(null);
            }}
          >
            <strong>{t.name}</strong>
            <span className={s.muted}>
              {t.checklist.length ? t.checklist.join(', ') : 'No checklist yet. Tap to write one.'}
            </span>
          </button>
        ),
      )}
    </div>
  );
}

function LostFound() {
  const me = useMe();
  const toast = useToast();
  const res = useResource<LostItemView[]>(
    me.propertyId ? `/api/lost-found${query({ propertyId: me.propertyId })}` : null,
  );
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const rooms = properties.data?.find((p) => p.id === me.propertyId)?.rooms.filter((r) => !r.archivedAt) ?? [];
  const [adding, setAdding] = useState(false);
  const [handling, setHandling] = useState<LostItemView | null>(null);
  if (me.offline) return <Banner tone="warn">Lost and found needs a connection.</Banner>;
  if (res.error) return <Banner tone="error">{res.error}</Banner>;
  if (!res.data) return <Spinner />;
  const kept = res.data.filter((x) => x.status === 'kept');
  const done = res.data.filter((x) => x.status !== 'kept');
  return (
    <div className={s.group}>
      <div>
        <Button variant="primary" icon={<Plus size={18} />} onClick={() => setAdding(true)}>
          Record a found item
        </Button>
      </div>
      {!res.data.length ? (
        <Empty title="Nothing found yet">Anything left behind by guests is kept here until it goes back.</Empty>
      ) : null}
      <div className={s.lost}>
        {[...kept, ...done].map((x) => (
          <button
            key={x.id}
            type="button"
            className={`${s.lostCard} ${x.status !== 'kept' ? s.done : ''}`}
            onClick={() => setHandling(x)}
          >
            {x.photo ? <Picture kind="lost" id={x.id} token={x.photo} alt="" className={s.lostPhoto} /> : null}
            <strong>{x.description}</strong>
            <span className={s.muted}>
              {x.roomNumber ? `Room ${x.roomNumber}` : x.place}, found by {x.foundByName} {ago(x.foundAt)}
            </span>
            {x.lastGuest && x.status === 'kept' ? (
              <span className={s.muted}>Last guest in the room: {x.lastGuest}</span>
            ) : null}
            {x.status === 'returned' ? (
              <Badge tone="leaf">Given to {x.handedTo}</Badge>
            ) : x.status === 'disposed' ? (
              <Badge>Thrown away</Badge>
            ) : (
              <Badge tone="ochre">Kept</Badge>
            )}
          </button>
        ))}
      </div>
      {adding ? (
        <LostPanel
          rooms={rooms}
          onClose={() => setAdding(false)}
          onDone={(l) => {
            res.setData(l);
            setAdding(false);
            toast('Item recorded');
          }}
        />
      ) : null}
      {handling ? (
        <HandlePanel
          item={handling}
          onClose={() => setHandling(null)}
          onDone={(l) => {
            res.setData(l);
            setHandling(null);
          }}
          onPhoto={() => void res.reload()}
        />
      ) : null}
    </div>
  );
}

function LostPanel({
  rooms,
  onClose,
  onDone,
}: {
  rooms: { id: string; number: string }[];
  onClose: () => void;
  onDone: (l: LostItemView[]) => void;
}) {
  const me = useMe();
  const [roomId, setRoomId] = useState('');
  const [place, setPlace] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [id] = useState(newId);
  return (
    <Panel
      title="Record a found item"
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          disabled={description.trim().length < 3}
          onClick={async () => {
            const r = await api.post<LostItemView[]>('/api/lost-found', {
              id,
              propertyId: me.propertyId,
              ...(roomId ? { roomId } : { place: place.trim() || undefined }),
              description: description.trim(),
            });
            if (!r.ok) return setError(r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error);
            onDone(r.data);
          }}
        >
          Save
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="What was found"
        placeholder="Black phone charger"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <SelectField
        label="Where"
        value={roomId}
        onChange={(e) => setRoomId(e.target.value)}
        options={[
          { value: '', label: 'Another place' },
          ...rooms.map((r) => ({ value: r.id, label: `Room ${r.number}` })),
        ]}
      />
      {!roomId ? (
        <TextField
          label="Place"
          placeholder="Restaurant, lobby, garden…"
          value={place}
          onChange={(e) => setPlace(e.target.value)}
        />
      ) : null}
      <p className={s.muted}>You can add a photo once it is saved.</p>
    </Panel>
  );
}

function HandlePanel({
  item,
  onClose,
  onDone,
  onPhoto,
}: {
  item: LostItemView;
  onClose: () => void;
  onDone: (l: LostItemView[]) => void;
  onPhoto: () => void;
}) {
  const [to, setTo] = useState(item.lastGuest ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const handle = async (status: 'returned' | 'disposed') => {
    const r = await api.post<LostItemView[]>(`/api/lost-found/${item.id}/handle`, {
      status,
      ...(status === 'returned' ? { handedTo: to.trim() } : {}),
      note: note.trim() || undefined,
    });
    if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
    onDone(r.data);
  };
  return (
    <Panel
      title={item.description}
      subtitle={item.roomNumber ? `Room ${item.roomNumber}` : (item.place ?? '')}
      onClose={onClose}
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      {item.photo ? <Picture kind="lost" id={item.id} token={item.photo} alt="" className={s.bigPhoto} /> : null}
      {item.status === 'kept' ? (
        <>
          <PictureUpload
            kind="lost"
            id={item.id}
            token={item.photo}
            label="photo of the item"
            capture="environment"
            onChanged={onPhoto}
          />
          <TextField
            label="Given to"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            hint="The guest, or who collected it for them."
          />
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className={s.btns}>
            <Button variant="primary" disabled={to.trim().length < 2} onClick={() => void handle('returned')}>
              Given back
            </Button>
            <Button variant="danger" onClick={() => void handle('disposed')}>
              Thrown away
            </Button>
          </div>
        </>
      ) : (
        <p>
          {item.status === 'returned' ? `Given to ${item.handedTo}` : 'Thrown away'} by {item.handledByName}
          {item.handledAt ? ` ${ago(item.handledAt)}` : ''}.{item.note ? ` ${item.note}` : ''}
        </p>
      )}
    </Panel>
  );
}
