import {
  newId,
  ORDER_LINE_STATUS_LABEL,
  ORDER_SERVICE_LABEL,
  ORDER_STATUS_LABEL,
  effectiveSettings,
  type BoardView,
  type MenuView,
  type OrderService,
  type OrderView,
} from '../../contracts';
import { ArrowsOut, ChefHat, Minus, Plus } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { Panel } from '../../components/Panel';
import { PaymentForm } from '../../components/PaymentForm';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Empty, Segmented, SelectField, Spinner, TextField } from '../../components/ui';
import { api, query, write } from '../../lib/api';
import { money, timeLabel } from '../../lib/format';
import { Link } from 'react-router-dom';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { ReasonDialog } from '../frontdesk/StayPanel';
import { MenuEditor } from './MenuEditor';
import s from './Restaurant.module.css';

type Tab = 'order' | 'open' | 'kitchen' | 'menu';
interface Draft {
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
  note: string;
}

/** RESTAURANT: take an order, follow it through the kitchen, then get it paid or put on a room bill. */
export default function RestaurantScreen() {
  const me = useMe();
  const tabs: { value: Tab; label: string }[] = [
    ...(me.can('restaurant:order')
      ? [
          { value: 'order' as Tab, label: 'Take an order' },
          { value: 'open' as Tab, label: 'Open orders' },
        ]
      : []),
    ...(me.can('restaurant:kitchen') ? [{ value: 'kitchen' as Tab, label: 'Kitchen' }] : []),
    ...(me.can('restaurant:menu', false) ? [{ value: 'menu' as Tab, label: 'Menu' }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.value ?? 'order');
  const menu = useResource<MenuView>('/api/restaurant/menu', { cacheKey: 'menu' });

  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1>Restaurant</h1>
        {tabs.length > 1 ? <Segmented<Tab> label="Restaurant" value={tab} onChange={setTab} options={tabs} /> : null}
        <span className={s.full}>
          {me.can('restaurant:order') ? (
            <Link to="/screen/till" className={s.fullLink}>
              <ArrowsOut size={18} aria-hidden />
              Till, full screen
            </Link>
          ) : null}
          {me.can('restaurant:kitchen') ? (
            <Link to="/screen/kitchen" className={s.fullLink}>
              <ArrowsOut size={18} aria-hidden />
              Kitchen display
            </Link>
          ) : null}
        </span>
      </header>
      {menu.error && !menu.data ? <Banner tone="error">{menu.error}</Banner> : null}
      {tab === 'order' ? <TakeOrder menu={menu.data} onSent={() => setTab('open')} /> : null}
      {tab === 'open' ? <OpenOrders /> : null}
      {tab === 'kitchen' ? <Kitchen /> : null}
      {tab === 'menu' ? <MenuEditor menu={menu.data} onChange={(m) => menu.setData(m)} /> : null}
    </div>
  );
}

export function TakeOrder({ menu, onSent, addTo }: { menu: MenuView | null; onSent: () => void; addTo?: OrderView }) {
  const me = useMe();
  const toast = useToast();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  const board = useResource<BoardView>(
    me.propertyId ? `/api/frontdesk/board${query({ propertyId: me.propertyId })}` : null,
    { cacheKey: `board:${me.propertyId}` },
  );
  const [lines, setLines] = useState<Draft[]>([]);
  const [service, setService] = useState<OrderService>('dine_in');
  const [table, setTable] = useState('');
  const [stayId, setStayId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const inHouse = (board.data?.rooms ?? []).filter((r) => r.stay).map((r) => r.stay!);
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const fee =
    service === 'room'
      ? settings.roomServiceFeeKind === 'fixed'
        ? settings.roomServiceFee
        : settings.roomServiceFeeKind === 'percent'
          ? Math.round((subtotal * settings.roomServiceFee) / 100)
          : 0
      : 0;
  const services = (['dine_in', 'room', 'takeaway'] as OrderService[]).filter(
    (x) => x !== 'room' || settings.mealsInRooms,
  );

  const add = (id: string, name: string, price: number) =>
    setLines((ls) => {
      const found = ls.find((l) => l.menuItemId === id && !l.note);
      return found
        ? ls.map((l) => (l === found ? { ...l, quantity: l.quantity + 1 } : l))
        : [...ls, { menuItemId: id, name, price, quantity: 1, note: '' }];
    });
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) m.set(l.menuItemId, (m.get(l.menuItemId) ?? 0) + l.quantity);
    return m;
  }, [lines]);

  async function send() {
    setError(null);
    if (!lines.length) return setError('Add something to the order first.');
    if (service === 'room' && !stayId) return setError('Choose the room.');
    setBusy(true);
    const payloadLines = lines.map((l) => ({
      id: newId(),
      menuItemId: l.menuItemId,
      quantity: l.quantity,
      ...(l.note.trim() ? { note: l.note.trim() } : {}),
    }));
    const res = addTo
      ? await write<OrderView>(
          'order.update',
          `Order ${addTo.number}: more items`,
          'POST',
          `/api/restaurant/orders/${addTo.id}/lines`,
          { lines: payloadLines, sendToKitchen: true },
        )
      : await write<OrderView>(
          'order.create',
          `New order (${lines.length} item${lines.length === 1 ? '' : 's'})`,
          'POST',
          '/api/restaurant/orders',
          {
            id: newId(),
            propertyId: me.propertyId,
            service,
            ...(service === 'room' ? { stayId } : {}),
            ...(service === 'dine_in' && table.trim() ? { tableLabel: table.trim() } : {}),
            lines: payloadLines,
            sendToKitchen: true,
          },
        );
    setBusy(false);
    if (!res.ok) return setError(res.error);
    toast(
      res.queued
        ? 'Saved on this device. It will be sent when the connection returns.'
        : `Order ${res.data.number} sent to the kitchen`,
      res.queued ? 'queued' : 'ok',
    );
    setLines([]);
    setTable('');
    setStayId('');
    setSheet(false);
    onSent();
  }

  if (!menu) return <Spinner />;
  if (!menu.items.length)
    return (
      <Empty title="The menu is empty">Add dishes and drinks in the Menu tab, and they appear here to order.</Empty>
    );

  const ticket = (
    <aside className={`${s.ticket} ${sheet ? s.ticketOpen : ''}`} aria-label="Order">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>{addTo ? `Add to order ${addTo.number}` : 'New order'}</h2>
        {sheet ? (
          <Button size="small" variant="ghost" onClick={() => setSheet(false)}>
            Hide
          </Button>
        ) : null}
      </div>
      {!addTo ? (
        <>
          <Segmented<OrderService>
            label="Where"
            value={service}
            onChange={setService}
            options={services.map((x) => ({ value: x, label: ORDER_SERVICE_LABEL[x] }))}
          />
          {service === 'dine_in' ? (
            <TextField
              label="Table (optional)"
              value={table}
              onChange={(e) => setTable(e.target.value)}
              placeholder="Terrace 2"
            />
          ) : null}
          {service === 'room' ? (
            <SelectField
              label="Room"
              value={stayId}
              onChange={(e) => setStayId(e.target.value)}
              options={[
                { value: '', label: inHouse.length ? 'Choose the room' : 'No guests in house' },
                ...inHouse.map((st) => ({ value: st.id, label: `${st.roomNumber}, ${st.guestName}` })),
              ]}
            />
          ) : null}
        </>
      ) : null}
      {lines.length ? (
        <div>
          {lines.map((l, i) => (
            <div key={`${l.menuItemId}-${i}`} className={s.line}>
              <div className={s.qty}>
                <Button
                  size="small"
                  variant="ghost"
                  iconOnly
                  icon={<Minus size={16} />}
                  onClick={() =>
                    setLines((ls) =>
                      ls.flatMap((x, j) =>
                        j === i ? (x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []) : [x],
                      ),
                    )
                  }
                >
                  One less
                </Button>
                <span className="num">{l.quantity}</span>
                <Button
                  size="small"
                  variant="ghost"
                  iconOnly
                  icon={<Plus size={16} />}
                  onClick={() => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, quantity: x.quantity + 1 } : x)))}
                >
                  One more
                </Button>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 'var(--weight-bold)' }}>{l.name}</div>
                <input
                  aria-label={`Note for ${l.name}`}
                  placeholder="Note for the kitchen"
                  value={l.note}
                  onChange={(e) =>
                    setLines((ls) => ls.map((x, j) => (j === i ? { ...x, note: e.target.value.slice(0, 120) } : x)))
                  }
                  style={{
                    width: '100%',
                    border: 0,
                    borderBottom: '1px dashed var(--line-strong)',
                    fontSize: 'var(--text-xs)',
                    padding: '4px 0',
                    background: 'transparent',
                  }}
                />
              </div>
              <span className="num">{money(l.price * l.quantity, me.currency)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p style={{ color: 'var(--text-muted)' }}>Tap dishes on the menu to add them.</p>
      )}
      {fee ? (
        <div className={s.total} style={{ fontWeight: 400 }}>
          <span>Room service fee</span>
          <span className="num">{money(fee, me.currency)}</span>
        </div>
      ) : null}
      <div className={s.total}>
        <span>Total</span>
        <strong className="num">{money(subtotal + fee, me.currency)}</strong>
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Button
        variant="primary"
        icon={<ChefHat size={20} />}
        busy={busy}
        disabled={!lines.length}
        onClick={() => void send()}
      >
        Send to kitchen
      </Button>
    </aside>
  );

  return (
    <div className={s.pos}>
      <div className={s.menu}>
        {menu.categories.map((c) => {
          const items = menu.items.filter((i) => i.categoryId === c.id);
          if (!items.length) return null;
          return (
            <section key={c.id} className={s.cat}>
              <h2>{c.name}</h2>
              <div className={s.items}>
                {items.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    className={s.item}
                    disabled={!i.available}
                    onClick={() => add(i.id, i.name, i.price)}
                  >
                    {counts.get(i.id) ? <span className={s.count}>{counts.get(i.id)}</span> : null}
                    <span className={s.itemName}>{i.name}</span>
                    <span className={s.itemPrice}>{i.available ? money(i.price, me.currency) : 'Sold out'}</span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {ticket}
      {!sheet && lines.length ? (
        <div className={s.mobileBar}>
          <Button variant="primary" block onClick={() => setSheet(true)}>
            Order: {lines.reduce((n, l) => n + l.quantity, 0)} items, {money(subtotal + fee, me.currency)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function OpenOrders() {
  const me = useMe();
  const toast = useToast();
  const orders = useResource<OrderView[]>(
    me.propertyId ? `/api/restaurant/orders${query({ propertyId: me.propertyId, scope: 'open' })}` : null,
    { cacheKey: `orders:${me.propertyId}` },
  );
  const [paying, setPaying] = useState<OrderView | null>(null);
  const [cancelling, setCancelling] = useState<OrderView | null>(null);
  const [adding, setAdding] = useState<OrderView | null>(null);
  const menu = useResource<MenuView>('/api/restaurant/menu', { cacheKey: 'menu' });
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);

  if (!orders.data) return orders.error ? <Banner tone="error">{orders.error}</Banner> : <Spinner />;
  if (!orders.data.length)
    return <Empty title="No open orders">Orders stay here until they are paid or put on a room bill.</Empty>;
  return (
    <div className={s.orders}>
      {orders.data.map((o) => (
        <article key={o.id} className={s.order}>
          <div className={s.orderHead}>
            <h3>Order {o.number}</h3>
            <Badge tone={o.service === 'room' ? 'brand' : 'neutral'}>
              {o.service === 'room'
                ? `Room ${o.roomNumber}`
                : o.tableLabel
                  ? `Table ${o.tableLabel}`
                  : ORDER_SERVICE_LABEL[o.service]}
            </Badge>
          </div>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
            {timeLabel(o.createdAt)}
            {o.createdByName ? `, by ${o.createdByName}` : ''}
            {o.guestName ? `, for ${o.guestName}` : ''}
          </div>
          <div>
            {o.lines.map((l) => (
              <div
                key={l.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '4px 0',
                  textDecoration: l.status === 'void' ? 'line-through' : undefined,
                  color: l.status === 'void' ? 'var(--text-faint)' : undefined,
                }}
              >
                <span>
                  {l.quantity} × {l.name}{' '}
                  {l.status !== 'void' ? (
                    <Badge tone={l.status === 'ready' ? 'leaf' : 'neutral'}>{ORDER_LINE_STATUS_LABEL[l.status]}</Badge>
                  ) : null}
                </span>
                <span className="num">{money(l.amount, me.currency)}</span>
              </div>
            ))}
            {o.serviceFee ? (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Room service fee</span>
                <span className="num">{money(o.serviceFee, me.currency)}</span>
              </div>
            ) : null}
          </div>
          <div className={s.total}>
            <span>{o.paid ? `Paid ${money(o.paid, me.currency)} of` : 'Total'}</span>
            <strong className="num">{money(o.total, me.currency)}</strong>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)' }}>
            {me.can('money:take_payment') ? (
              <Button variant="primary" onClick={() => setPaying(o)}>
                Take payment
              </Button>
            ) : null}
            {o.stayId && settings.chargeMealsToRoom && me.can('frontdesk:charge') && !o.paid ? (
              <Button
                onClick={async () => {
                  const res = await api.post<OrderView>(`/api/restaurant/orders/${o.id}/charge`, { stayId: o.stayId });
                  if (!res.ok) return toast(res.error, 'error');
                  toast(`Order ${o.number} put on room ${o.roomNumber}'s bill`);
                  void orders.reload();
                }}
              >
                Put on room bill
              </Button>
            ) : null}
            <Button variant="ghost" onClick={() => setAdding(o)}>
              Add items
            </Button>
            <Button variant="ghost" onClick={() => setCancelling(o)}>
              Cancel order
            </Button>
          </div>
        </article>
      ))}
      {paying ? (
        <Panel
          title={`Pay order ${paying.number}`}
          subtitle={`Total ${money(paying.total, me.currency)}`}
          onClose={() => setPaying(null)}
        >
          <PaymentForm
            due={paying.total - paying.paid}
            onPay={async (p) => {
              const res = await write<OrderView>(
                'payment.create',
                `Payment for order ${paying.number}`,
                'POST',
                '/api/payments',
                { ...p, orderId: paying.id },
              );
              if (!res.ok) return res.error;
              toast(
                res.queued
                  ? 'Saved on this device. It will be sent when the connection returns.'
                  : res.data.status === 'paid'
                    ? `Order ${paying.number} paid`
                    : `${money(p.amount, me.currency)} received`,
                res.queued ? 'queued' : 'ok',
              );
              setPaying(null);
              void orders.reload();
              return null;
            }}
          />
        </Panel>
      ) : null}
      {adding ? (
        <Panel title={`Add to order ${adding.number}`} onClose={() => setAdding(null)} wide>
          <TakeOrder
            menu={menu.data}
            addTo={adding}
            onSent={() => {
              setAdding(null);
              void orders.reload();
            }}
          />
        </Panel>
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title={`Cancel order ${cancelling.number}?`}
          confirm="Cancel order"
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            const res = await api.post<OrderView>(`/api/restaurant/orders/${cancelling.id}/cancel`, { reason });
            if (!res.ok) return res.error;
            toast(`Order ${cancelling.number} cancelled`);
            void orders.reload();
            return null;
          }}
        />
      ) : null}
    </div>
  );
}

/** Minutes since a ticket was sent: what the kitchen display shows first. */
function waited(iso: string, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
}

/**
 * The kitchen's tickets. On the full-screen kitchen display (`display`) it reads more often,
 * shows how long each ticket has waited, and marks a ticket waiting more than 15 minutes.
 */
export function Kitchen({ display = false }: { display?: boolean }) {
  const me = useMe();
  const [now, setNow] = useState(() => Date.now());
  const toast = useToast();
  const orders = useResource<OrderView[]>(
    me.propertyId ? `/api/restaurant/orders${query({ propertyId: me.propertyId, scope: 'kitchen' })}` : null,
  );
  // The kitchen screen stays open on a tablet: new tickets appear on their own.
  const reload = orders.reload;
  useEffect(() => {
    const t = setInterval(
      () => {
        void reload();
        setNow(Date.now());
      },
      display ? 5_000 : 15_000,
    );
    return () => clearInterval(t);
  }, [reload, display]);
  if (!orders.data) return orders.error ? <Banner tone="error">{orders.error}</Banner> : <Spinner />;
  return (
    <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <div>
        <Button size="small" onClick={() => void orders.reload()}>
          Refresh
        </Button>
      </div>
      {!orders.data.length ? (
        <Empty title="Nothing to cook">New orders appear here as soon as they are sent.</Empty>
      ) : null}
      <div className={`${s.orders} ${display ? s.ordersBig : ''}`}>
        {orders.data.map((o) => (
          <article key={o.id} className={`${s.order} ${display && waited(o.createdAt, now) >= 15 ? s.late : ''}`}>
            <div className={s.orderHead}>
              <h3>Order {o.number}</h3>
              <Badge tone="brand">
                {o.service === 'room'
                  ? `Room ${o.roomNumber}`
                  : o.tableLabel
                    ? `Table ${o.tableLabel}`
                    : ORDER_SERVICE_LABEL[o.service]}
              </Badge>
            </div>
            <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
              {timeLabel(o.createdAt)}, {ORDER_STATUS_LABEL[o.status].toLowerCase()}
              {display ? `, waiting ${waited(o.createdAt, now)} min` : ''}
            </span>
            {o.lines.map((l) => (
              <div key={l.id} className={s.kitchenLine}>
                <span className={s.kitchenQty}>{l.quantity}</span>
                <span style={{ flex: 1 }}>
                  <strong>{l.name}</strong>
                  {l.note ? (
                    <span style={{ display: 'block', color: 'var(--ochre-strong)', fontWeight: 'var(--weight-bold)' }}>
                      {l.note}
                    </span>
                  ) : null}
                </span>
                {l.status === 'sent' ? (
                  <Button
                    size="small"
                    variant="primary"
                    onClick={async () => {
                      const res = await api.post(`/api/restaurant/order-lines/${l.id}/status`, { status: 'ready' });
                      if (!res.ok) return toast(res.error, 'error');
                      void orders.reload();
                    }}
                  >
                    Ready
                  </Button>
                ) : (
                  <Button
                    size="small"
                    onClick={async () => {
                      const res = await api.post(`/api/restaurant/order-lines/${l.id}/status`, { status: 'served' });
                      if (!res.ok) return toast(res.error, 'error');
                      void orders.reload();
                    }}
                  >
                    Served
                  </Button>
                )}
              </div>
            ))}
          </article>
        ))}
      </div>
    </div>
  );
}
