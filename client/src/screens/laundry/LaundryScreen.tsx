import {
  LAUNDRY_NEXT,
  LAUNDRY_STATUS_LABEL,
  LINEN_MOVE_LABEL,
  LINEN_MOVES,
  newId,
  type LaundryTicketView,
  type LaundryView,
  type LinenItemView,
  type LinenMove,
} from '../../contracts';
import { Minus, Plus, TShirt } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  MoneyField,
  Row,
  Rows,
  Section,
  Segmented,
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api, query } from '../../lib/api';
import { ago, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { ReasonDialog } from '../frontdesk/StayPanel';
import s from './Laundry.module.css';

type Tab = 'tickets' | 'linen' | 'prices';
const NEXT_LABEL = { washing: 'Start washing', ready: 'Mark ready', returned: 'Mark returned' } as const;

/** Guest laundry, hotel linen and the price list: one screen. */
export default function LaundryScreen() {
  const me = useMe();
  const pid = me.propertyId;
  const res = useResource<LaundryView>(pid ? `/api/laundry${query({ propertyId: pid })}` : null);
  const [tab, setTab] = useState<Tab>(me.can('laundry:take') || me.can('laundry:work') ? 'tickets' : 'linen');
  const [taking, setTaking] = useState(false);
  const v = res.data;
  const tabs = [
    ...(me.can('laundry:take') || me.can('laundry:work')
      ? [{ value: 'tickets' as const, label: 'Guest laundry' }]
      : []),
    ...(me.can('laundry:linen') ? [{ value: 'linen' as const, label: 'Linen' }] : []),
    ...(me.can('laundry:prices') ? [{ value: 'prices' as const, label: 'Price list' }] : []),
  ];
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1>Laundry</h1>
        {tab === 'tickets' && me.can('laundry:take') ? (
          <Button
            variant="primary"
            icon={<Plus size={18} />}
            disabled={me.offline || !v?.prices.some((p) => !p.archived)}
            onClick={() => setTaking(true)}
          >
            Take laundry
          </Button>
        ) : null}
      </header>
      {tabs.length > 1 ? <Segmented<Tab> label="Show" value={tab} onChange={setTab} options={tabs} /> : null}
      {me.offline ? <Banner tone="warn">Laundry needs a connection. It will be here when it returns.</Banner> : null}
      {res.error ? <Banner tone="error">{res.error}</Banner> : null}
      {!v && !res.error ? <Spinner /> : null}
      {v && tab === 'tickets' ? <Tickets v={v} onChange={res.setData} /> : null}
      {v && tab === 'linen' && v.linen ? <Linen v={v} onChange={res.setData} /> : null}
      {v && tab === 'prices' ? <Prices v={v} onChange={res.setData} /> : null}
      {taking && v ? (
        <TakePanel
          v={v}
          onClose={() => setTaking(false)}
          onDone={(x) => {
            res.setData(x);
            setTaking(false);
          }}
        />
      ) : null}
    </div>
  );
}

function Tickets({ v, onChange }: { v: LaundryView; onChange: (v: LaundryView) => void }) {
  const me = useMe();
  const toast = useToast();
  const [cancelling, setCancelling] = useState<LaundryTicketView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = v.tickets.filter((x) => x.status !== 'returned' && x.status !== 'cancelled');
  const ended = v.tickets.filter((x) => x.status === 'returned' || x.status === 'cancelled');
  const step = async (x: LaundryTicketView, status: string, reason?: string) => {
    const r = await api.post<LaundryView>(`/api/laundry/tickets/${x.id}/status`, {
      status,
      ...(reason ? { reason } : {}),
    });
    if (!r.ok) {
      setError(r.error);
      return r.error;
    }
    onChange(r.data);
    toast(`${x.number}: ${LAUNDRY_STATUS_LABEL[status as keyof typeof LAUNDRY_STATUS_LABEL].toLowerCase()}`);
    return null;
  };
  if (!v.tickets.length)
    return <Empty title="No laundry yet">Take a guest&apos;s laundry and it is charged to their room.</Empty>;
  return (
    <>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className={s.board}>
        {(['received', 'washing', 'ready'] as const).map((col) => (
          <section key={col} className={s.column} aria-label={LAUNDRY_STATUS_LABEL[col]}>
            <h2>
              {LAUNDRY_STATUS_LABEL[col]} <span className={s.count}>{live.filter((x) => x.status === col).length}</span>
            </h2>
            {live
              .filter((x) => x.status === col)
              .map((x) => {
                const next = LAUNDRY_NEXT[x.status];
                const mayNext =
                  next &&
                  (next === 'returned' ? me.can('laundry:work') || me.can('laundry:take') : me.can('laundry:work'));
                return (
                  <article key={x.id} className={`${s.ticket} ${x.express ? s.express : ''}`}>
                    <div className={s.ticketHead}>
                      <span className={s.room}>{x.roomNumber}</span>
                      <span className={s.guest}>
                        <strong>{x.guestName}</strong>
                        <span>
                          {x.number}, {ago(x.createdAt)}
                        </span>
                      </span>
                      {x.express ? <Badge tone="ochre">Same day</Badge> : null}
                    </div>
                    <ul className={s.lines}>
                      {x.lines.map((l, i) => (
                        <li key={i}>
                          {l.quantity} × {l.name}
                        </li>
                      ))}
                    </ul>
                    {x.notes ? <p className={s.muted}>{x.notes}</p> : null}
                    <div className={s.ticketFoot}>
                      <strong className="num">{money(x.total, x.currency)}</strong>
                      <span className={s.btns}>
                        {me.can('frontdesk:void_charge') ? (
                          <Button size="small" variant="ghost" onClick={() => setCancelling(x)}>
                            Cancel
                          </Button>
                        ) : null}
                        {mayNext ? (
                          <Button size="small" variant="primary" onClick={() => void step(x, next)}>
                            {NEXT_LABEL[next as keyof typeof NEXT_LABEL]}
                          </Button>
                        ) : null}
                      </span>
                    </div>
                  </article>
                );
              })}
          </section>
        ))}
      </div>
      {ended.length ? (
        <Section title="Returned and cancelled">
          <Rows>
            {ended.map((x) => (
              <Row
                key={x.id}
                title={`${x.number}, room ${x.roomNumber}, ${x.guestName}`}
                sub={`${LAUNDRY_STATUS_LABEL[x.status]} ${ago(x.returnedAt ?? x.createdAt)}`}
                end={<span className="num">{money(x.total, x.currency)}</span>}
              />
            ))}
          </Rows>
        </Section>
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title={`Cancel ${cancelling.number}?`}
          confirm="Cancel laundry"
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            const e = await step(cancelling, 'cancelled', reason);
            if (!e) setCancelling(null);
            return e;
          }}
        />
      ) : null}
    </>
  );
}

function TakePanel({ v, onClose, onDone }: { v: LaundryView; onClose: () => void; onDone: (v: LaundryView) => void }) {
  const me = useMe();
  const toast = useToast();
  const guests = useResource<{ stayId: string; guestName: string; roomNumber: string }[]>(
    `/api/laundry/guests${query({ propertyId: me.propertyId ?? undefined })}`,
  );
  const [stayId, setStayId] = useState('');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [express, setExpress] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(newId);
  const prices = v.prices.filter((p) => !p.archived);
  const unit = (p: number) => (express ? Math.round((p * (100 + v.expressPercent)) / 100) : p);
  const total = prices.reduce((n, p) => n + unit(p.price) * (qty[p.id] ?? 0), 0);
  const pieces = Object.values(qty).reduce((n, q) => n + q, 0);
  const set = (pid: string, d: number) =>
    setQty((q) => ({ ...q, [pid]: Math.max(0, Math.min(200, (q[pid] ?? 0) + d)) }));
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await api.post<LaundryView>('/api/laundry/tickets', {
      id,
      stayId,
      express,
      notes: notes.trim() || undefined,
      lines: Object.entries(qty)
        .filter(([, q]) => q > 0)
        .map(([priceId, quantity]) => ({ priceId, quantity })),
    });
    setBusy(false);
    if (!r.ok) return setError(r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error);
    toast('Laundry taken and charged to the room');
    onDone(r.data);
  };
  return (
    <Panel
      title="Take laundry"
      onClose={onClose}
      footer={
        <Button variant="primary" busy={busy} disabled={!stayId || !pieces} onClick={() => void save()}>
          {pieces ? `Charge ${money(total, me.currency)} to the room` : 'Add items'}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      {guests.error ? <Banner tone="error">{guests.error}</Banner> : null}
      <SelectField
        label="Guest"
        value={stayId}
        onChange={(e) => setStayId(e.target.value)}
        options={[
          { value: '', label: guests.data?.length ? 'Choose the room' : 'No guests in the house' },
          ...(guests.data ?? []).map((g) => ({ value: g.stayId, label: `Room ${g.roomNumber}, ${g.guestName}` })),
        ]}
      />
      <ul className={s.picker}>
        {prices.map((p) => (
          <li key={p.id}>
            <span className={s.pickName}>
              <strong>{p.name}</strong>
              <span className="num">{money(unit(p.price), me.currency)}</span>
            </span>
            <span className={s.stepper}>
              <button
                type="button"
                aria-label={`One less ${p.name}`}
                onClick={() => set(p.id, -1)}
                disabled={!qty[p.id]}
              >
                <Minus size={18} />
              </button>
              <span className="num" aria-live="polite">
                {qty[p.id] ?? 0}
              </span>
              <button type="button" aria-label={`One more ${p.name}`} onClick={() => set(p.id, 1)}>
                <Plus size={18} />
              </button>
            </span>
          </li>
        ))}
      </ul>
      <Check label={`Same day (${v.expressPercent}% more)`} checked={express} onChange={setExpress} />
      <TextField
        label="Notes (optional)"
        placeholder="Stain on the white shirt"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <p className={s.muted}>The price list decides the price. The total shown is checked again by the server.</p>
    </Panel>
  );
}

function Linen({ v, onChange }: { v: LaundryView; onChange: (v: LaundryView) => void }) {
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<LinenItemView | null>(null);
  const items = v.linen ?? [];
  return (
    <>
      <div>
        <Button icon={<Plus size={18} />} onClick={() => setAdding(true)} disabled={me.offline}>
          Add a kind of linen
        </Button>
      </div>
      {!items.length ? (
        <Empty title="No linen yet">Add sheets, towels and pillow cases to keep count of them.</Empty>
      ) : null}
      <div className={s.linen}>
        {items.map((i) => {
          const short = i.par > 0 && i.owned < i.par;
          return (
            <button key={i.id} type="button" className={s.linenCard} onClick={() => setMoving(i)}>
              <span className={s.linenHead}>
                <TShirt size={22} weight="duotone" aria-hidden />
                <strong>{i.name}</strong>
                {short ? <Badge tone="ochre">{i.par - i.owned} short</Badge> : null}
              </span>
              <span className={s.linenNums}>
                <span>
                  <strong className="num">{i.onShelf}</strong> on the shelf
                </span>
                <span>
                  <strong className="num">{i.atLaundry}</strong> at the laundry
                </span>
                <span>
                  <strong className="num">{i.owned}</strong> of {i.par}
                </span>
              </span>
              <span className={s.muted}>{i.lastCountAt ? `Counted ${ago(i.lastCountAt)}` : 'Never counted'}</span>
            </button>
          );
        })}
      </div>
      {adding ? (
        <AddLinenPanel
          onClose={() => setAdding(false)}
          onDone={(x) => {
            onChange(x);
            setAdding(false);
          }}
        />
      ) : null}
      {moving ? (
        <MovePanel
          item={moving}
          onClose={() => setMoving(null)}
          onDone={(x) => {
            onChange(x);
            setMoving(null);
          }}
        />
      ) : null}
    </>
  );
}

function AddLinenPanel({ onClose, onDone }: { onClose: () => void; onDone: (v: LaundryView) => void }) {
  const me = useMe();
  const [name, setName] = useState('');
  const [par, setPar] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Panel
      title="Add a kind of linen"
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          disabled={name.trim().length < 2}
          onClick={async () => {
            const r = await api.post<LaundryView>('/api/laundry/linen', {
              propertyId: me.propertyId,
              name: name.trim(),
              par: Number(par) || 0,
            });
            if (!r.ok) return setError(r.error);
            onDone(r.data);
          }}
        >
          Add
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Name" placeholder="Bath towel" value={name} onChange={(e) => setName(e.target.value)} />
      <TextField
        label="How many the guesthouse should own"
        inputMode="numeric"
        value={par}
        onChange={(e) => setPar(e.target.value.replace(/\D/g, ''))}
        hint="Three sets per bed is usual: one in use, one at the laundry, one on the shelf."
      />
    </Panel>
  );
}

function MovePanel({
  item,
  onClose,
  onDone,
}: {
  item: LinenItemView;
  onClose: () => void;
  onDone: (v: LaundryView) => void;
}) {
  const [kind, setKind] = useState<LinenMove>('to_laundry');
  const [quantity, setQuantity] = useState('');
  const [from, setFrom] = useState<'shelf' | 'laundry'>('shelf');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState(newId);
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await api.post<LaundryView>('/api/laundry/linen/moves', {
      id,
      itemId: item.id,
      kind,
      quantity: Number(quantity) || 0,
      ...(kind === 'discarded' ? { from } : {}),
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) {
      setId(newId());
      return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
    }
    onDone(r.data);
  };
  return (
    <Panel
      title={item.name}
      subtitle={`${item.onShelf} on the shelf, ${item.atLaundry} at the laundry`}
      onClose={onClose}
      footer={
        <Button variant="primary" busy={busy} disabled={quantity === ''} onClick={() => void save()}>
          Save
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <SelectField
        label="What happened"
        value={kind}
        onChange={(e) => setKind(e.target.value as LinenMove)}
        options={LINEN_MOVES.map((k) => ({ value: k, label: LINEN_MOVE_LABEL[k] }))}
      />
      {kind === 'discarded' ? (
        <Segmented
          label="From"
          value={from}
          onChange={setFrom}
          options={[
            { value: 'shelf', label: 'The shelf' },
            { value: 'laundry', label: 'The laundry' },
          ]}
        />
      ) : null}
      <TextField
        label={kind === 'count' ? 'How many are on the shelf now' : 'How many'}
        inputMode="numeric"
        value={quantity}
        onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))}
      />
      <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
    </Panel>
  );
}

function Prices({ v, onChange }: { v: LaundryView; onChange: (v: LaundryView) => void }) {
  const me = useMe();
  const [name, setName] = useState('');
  const [price, setPrice] = useState<number | ''>('');
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    const r = await api.post<LaundryView>('/api/laundry/prices', {
      propertyId: me.propertyId,
      name: name.trim(),
      price: price || 0,
    });
    if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
    onChange(r.data);
    setName('');
    setPrice('');
  };
  return (
    <>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className={s.addPrice}>
        <TextField label="Item" placeholder="Shirt" value={name} onChange={(e) => setName(e.target.value)} />
        <MoneyField label="Price" currency={me.currency} value={price} onChange={setPrice} />
        <Button onClick={() => void add()} disabled={name.trim().length < 2 || price === ''}>
          Add
        </Button>
      </div>
      <Rows>
        {v.prices.map((p) => (
          <Row
            key={p.id}
            title={<span style={{ textDecoration: p.archived ? 'line-through' : undefined }}>{p.name}</span>}
            sub={
              p.archived
                ? 'Removed'
                : `Same day ${money(Math.round((p.price * (100 + v.expressPercent)) / 100), me.currency)}`
            }
            end={
              <span style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                <span className="num">{money(p.price, me.currency)}</span>
                <Button
                  size="small"
                  variant="ghost"
                  onClick={async () => {
                    const r = await api.patch<LaundryView>(`/api/laundry/prices/${p.id}`, { archived: !p.archived });
                    if (r.ok) onChange(r.data);
                    else setError(r.error);
                  }}
                >
                  {p.archived ? 'Bring back' : 'Remove'}
                </Button>
              </span>
            }
          />
        ))}
      </Rows>
      <p className={s.muted}>
        Changing a price never changes laundry already taken. Every change is recorded with your name.
      </p>
    </>
  );
}
