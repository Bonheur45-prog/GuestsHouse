import {
  newId,
  PURCHASE_ORDER_STATUS_LABEL,
  type PurchaseOrderStatus,
  type PurchaseOrderView,
  type StockItemView,
  type StockView,
  zonedNow,
} from '../../contracts';
import { Plus, Trash, WarningCircle } from '@phosphor-icons/react';
import { useState } from 'react';
import { Dialog, Panel } from '../../components/Panel';
import { Badge, Banner, Button, Empty, MoneyField, SelectField, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import s from './Stock.module.css';
import { useSubmit, toNumber, type Save } from './StockForms';
import { qty } from './StockGauge';

const TONE: Record<PurchaseOrderStatus, 'brand' | 'ochre' | 'leaf' | 'neutral'> = {
  ordered: 'brand',
  partly_received: 'ochre',
  received: 'leaf',
  cancelled: 'neutral',
};
const isOpen = (o: PurchaseOrderView) => o.status === 'ordered' || o.status === 'partly_received';

/** What to order so the item is back at three times its order level. */
export function suggested(i: StockItemView): number {
  return Math.max(1, Math.ceil(i.lowLevel * 3 - i.quantity - i.onOrder));
}

/** Paid and owed for one order, the way StockPro shows it. */
function PaidOwed({ o }: { o: PurchaseOrderView }) {
  const me = useMe();
  if (o.status === 'cancelled' && !o.receivedValue) return <span className={s.muted}>None</span>;
  if (o.owed > 0) return <span className={s.bad}>Owes {money(o.owed, me.currency)}</span>;
  if (o.prepaid > 0) return <span>Paid ahead {money(o.prepaid, me.currency)}</span>;
  if (o.receivedValue > 0) return <Badge tone="leaf">Paid</Badge>;
  return <span className={s.muted}>Nothing yet</span>;
}

export type OrderAction =
  | { new: StockItemView[] }
  | { show: PurchaseOrderView }
  | { receive: PurchaseOrderView }
  | { payOrder: PurchaseOrderView };

export function OrdersTab({ v, onOpen }: { v: StockView; onOpen: (a: OrderAction) => void }) {
  const me = useMe();
  const manage = me.can('stock:manage');
  const low = v.items.filter((i) => !i.archived && i.low && i.quantity + i.onOrder <= i.lowLevel);
  return (
    <>
      {low.length && manage ? (
        <section className={`${s.card} ${s.attention}`} aria-label="Likely to run out soon">
          <div className={s.cardHead}>
            <h2>
              <WarningCircle size={20} weight="duotone" aria-hidden /> Likely to run out soon
            </h2>
            <Button variant="primary" disabled={me.offline || !v.suppliers.length} onClick={() => onOpen({ new: low })}>
              Order these
            </Button>
          </div>
          <div className={s.scroll}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Item</th>
                  <th data-align="right">Left</th>
                  <th data-align="right">Order at</th>
                  <th data-align="right">Suggested order</th>
                </tr>
              </thead>
              <tbody>
                {low.map((i) => (
                  <tr key={i.id}>
                    <td className={s.strong}>{i.name}</td>
                    <td data-align="right" className={s.bad}>
                      {qty(i.quantity)} {i.unit}
                    </td>
                    <td data-align="right">{qty(i.lowLevel)}</td>
                    <td data-align="right">
                      {qty(suggested(i))} {i.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className={s.card}>
        <div className={s.cardHead}>
          <h2>Purchase orders</h2>
          {manage ? (
            <Button
              icon={<Plus size={18} />}
              disabled={me.offline || !v.suppliers.length || !v.items.some((i) => !i.archived)}
              onClick={() => onOpen({ new: [] })}
            >
              New order
            </Button>
          ) : null}
        </div>
        {!v.orders.length ? (
          <Empty title="No orders yet">
            {v.suppliers.length ? 'Order from a supplier, then receive what comes.' : 'Add a supplier first.'}
          </Empty>
        ) : (
          <div className={s.scroll}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Supplier</th>
                  <th>Status</th>
                  <th data-align="right">Items</th>
                  <th data-align="right">Value</th>
                  <th data-align="right">Paid or owed</th>
                  <th data-align="right">Placed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {v.orders.map((o) => (
                  <tr key={o.id} data-click onClick={() => onOpen({ show: o })}>
                    <td className={s.strong}>{o.reference}</td>
                    <td>{o.supplierName}</td>
                    <td>
                      <Badge tone={TONE[o.status]}>{PURCHASE_ORDER_STATUS_LABEL[o.status]}</Badge>
                    </td>
                    <td data-align="right">{o.lines.length}</td>
                    <td data-align="right">{money(o.receivedValue || o.orderedValue, me.currency)}</td>
                    <td data-align="right">
                      <PaidOwed o={o} />
                    </td>
                    <td data-align="right">{dayLabel(o.createdAt.slice(0, 10))}</td>
                    <td data-align="right" onClick={(e) => e.stopPropagation()}>
                      <span className={s.rowActions}>
                        {isOpen(o) && me.can('stock:receive') ? (
                          <Button size="small" disabled={me.offline} onClick={() => onOpen({ receive: o })}>
                            Receive
                          </Button>
                        ) : null}
                        {o.owed > 0 && me.can('money:expenses') ? (
                          <Button size="small" disabled={me.offline} onClick={() => onOpen({ payOrder: o })}>
                            Pay
                          </Button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/** A new purchase order: a supplier, items and agreed prices. */
export function NewOrderPanel({
  v,
  start,
  onClose,
  onSave,
}: {
  v: StockView;
  start: StockItemView[];
  onClose: () => void;
  onSave: Save;
}) {
  const me = useMe();
  const items = v.items.filter((i) => !i.archived);
  const [supplierId, setSupplierId] = useState(v.suppliers[0]?.id ?? '');
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const blank = () => ({ key: newId(), itemId: items[0]?.id ?? '', quantity: '', unitCost: '' as number | '' });
  const [lines, setLines] = useState(() =>
    start.length
      ? start.map((i) => ({
          key: newId(),
          itemId: i.id,
          quantity: String(suggested(i)),
          unitCost: (i.averageCost || '') as number | '',
        }))
      : [blank()],
  );
  const [id, setId] = useState(newId);
  const { error, setError, busy, submit } = useSubmit(async (call) => {
    const e = await onSave(call);
    if (e) setId(newId());
    return e;
  });
  const set = (k: string, patch: Partial<(typeof lines)[number]>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const total = lines.reduce((n, l) => n + (toNumber(l.quantity) || 0) * (l.unitCost || 0), 0);
  return (
    <Panel
      title="New purchase order"
      onClose={onClose}
      wide
      footer={
        <Button
          variant="primary"
          busy={busy}
          onClick={() => {
            if (lines.some((l) => !(toNumber(l.quantity) > 0) || l.unitCost === ''))
              return setError('Give each line how much to order and the price of one.');
            if (new Set(lines.map((l) => l.itemId)).size !== lines.length)
              return setError('Each item only once: put the whole amount on one line.');
            void submit(() =>
              api.post<StockView>('/api/stock/orders', {
                id,
                propertyId: me.propertyId,
                supplierId,
                ...(expected ? { expectedDay: expected } : {}),
                notes: notes.trim() || undefined,
                lines: lines.map((l) => ({
                  itemId: l.itemId,
                  quantity: toNumber(l.quantity),
                  unitCost: l.unitCost || 0,
                })),
              }),
            );
          }}
        >
          {`Place the order, ${money(Math.round(total), me.currency)}`}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <SelectField
        label="Supplier"
        value={supplierId}
        onChange={(e) => setSupplierId(e.target.value)}
        options={v.suppliers.map((x) => ({ value: x.id, label: x.name }))}
      />
      <TextField
        label="Expected on (optional)"
        type="date"
        value={expected}
        onChange={(e) => setExpected(e.target.value)}
      />
      {lines.map((l) => {
        const item = items.find((i) => i.id === l.itemId);
        return (
          <div key={l.key} className={s.line}>
            <SelectField
              label="Item"
              value={l.itemId}
              onChange={(e) => set(l.key, { itemId: e.target.value })}
              options={items.map((i) => ({ value: i.id, label: `${i.name} (${qty(i.quantity)} ${i.unit} left)` }))}
            />
            <TextField
              label={`How much (${item?.unit ?? ''})`}
              inputMode="decimal"
              value={l.quantity}
              onChange={(e) => set(l.key, { quantity: e.target.value.replace(/[^0-9.,]/g, '') })}
            />
            <MoneyField
              label={`Price of one ${item?.unit ?? ''}`}
              currency={me.currency}
              value={l.unitCost}
              onChange={(c) => set(l.key, { unitCost: c })}
            />
            <Button
              variant="ghost"
              iconOnly
              icon={<Trash size={18} />}
              disabled={lines.length === 1}
              onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
            >
              Remove line
            </Button>
          </div>
        );
      })}
      <div>
        <Button icon={<Plus size={18} />} onClick={() => setLines((ls) => [...ls, blank()])}>
          Add a line
        </Button>
      </div>
      <TextField label="Notes for the supplier (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <p className={s.muted}>An order moves no money. The supplier is owed what is received, when it is received.</p>
    </Panel>
  );
}

/** One order: what was asked, what came, the invoice, paid and owed. */
export function OrderPanel({
  order,
  onClose,
  onOpen,
  onSave,
}: {
  order: PurchaseOrderView;
  onClose: () => void;
  onOpen: (a: OrderAction) => void;
  onSave: Save;
}) {
  const me = useMe();
  const [dialog, setDialog] = useState<null | 'invoice' | 'cancel'>(null);
  const save: Save = async (call) => {
    const e = await onSave(call);
    if (!e) setDialog(null);
    return e;
  };
  const manage = me.can('stock:manage');
  const m = (n: number) => money(n, me.currency);
  return (
    <Panel
      title={`${order.reference}, ${order.supplierName}`}
      subtitle={`${PURCHASE_ORDER_STATUS_LABEL[order.status]}. Placed by ${order.byName} on ${dayLabel(order.createdAt.slice(0, 10))}${order.expectedDay ? `, expected ${dayLabel(order.expectedDay)}` : ''}.`}
      onClose={onClose}
      wide
      footer={
        <>
          {isOpen(order) && manage ? (
            <Button variant="danger" disabled={me.offline} onClick={() => setDialog('cancel')}>
              Cancel the rest
            </Button>
          ) : null}
          {order.status !== 'cancelled' && manage ? (
            <Button disabled={me.offline} onClick={() => setDialog('invoice')}>
              {order.invoiceNumber ? 'Change the invoice' : 'Invoice arrived'}
            </Button>
          ) : null}
          {order.owed > 0 && me.can('money:expenses') ? (
            <Button disabled={me.offline} onClick={() => onOpen({ payOrder: order })}>
              Pay
            </Button>
          ) : null}
          {isOpen(order) && me.can('stock:receive') ? (
            <Button variant="primary" disabled={me.offline} onClick={() => onOpen({ receive: order })}>
              Receive
            </Button>
          ) : null}
        </>
      }
    >
      {order.cancelReason ? <Banner tone="warn">Cancelled: {order.cancelReason}</Banner> : null}
      <div className={s.scroll}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Item</th>
              <th data-align="right">Ordered</th>
              <th data-align="right">Received</th>
              <th data-align="right">Price of one</th>
              <th data-align="right">Value ordered</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.itemId}>
                <td className={s.strong}>{l.itemName}</td>
                <td data-align="right">
                  {qty(l.quantity)} {l.unit}
                </td>
                <td
                  data-align="right"
                  className={l.received >= l.quantity ? s.good : l.received > 0 ? undefined : s.muted}
                >
                  {qty(l.received)} {l.unit}
                </td>
                <td data-align="right">{m(l.unitCost)}</td>
                <td data-align="right">{m(Math.round(l.quantity * l.unitCost))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.scroll}>
        <table className={s.table}>
          <tbody>
            <tr>
              <td>Value ordered</td>
              <td data-align="right">{m(order.orderedValue)}</td>
            </tr>
            <tr>
              <td>Goods received, at cost</td>
              <td data-align="right">{m(order.receivedValue)}</td>
            </tr>
            <tr>
              <td>Paid</td>
              <td data-align="right">{m(order.paid)}</td>
            </tr>
            <tr>
              <td className={s.strong}>{order.prepaid > 0 ? 'Paid ahead' : 'Owed'}</td>
              <td data-align="right" className={`${s.strong} ${order.owed > 0 ? s.bad : ''}`}>
                {m(order.prepaid > 0 ? order.prepaid : order.owed)}
              </td>
            </tr>
            <tr>
              <td>Supplier's invoice</td>
              <td data-align="right">
                {order.invoiceNumber
                  ? `${order.invoiceNumber}, ${dayLabel(order.invoiceDay!)}${order.dueDay ? `, due ${dayLabel(order.dueDay)}` : ''}`
                  : 'Not yet'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {order.notes ? <p className={s.muted}>Notes: {order.notes}</p> : null}
      {dialog === 'invoice' ? <InvoiceDialog order={order} onClose={() => setDialog(null)} onSave={save} /> : null}
      {dialog === 'cancel' ? <CancelDialog order={order} onClose={() => setDialog(null)} onSave={save} /> : null}
    </Panel>
  );
}

function InvoiceDialog({ order, onClose, onSave }: { order: PurchaseOrderView; onClose: () => void; onSave: Save }) {
  const me = useMe();
  const [number, setNumber] = useState(order.invoiceNumber ?? '');
  const [day, setDay] = useState(order.invoiceDay ?? zonedNow(me.view.company?.timezone ?? 'Africa/Kigali').day);
  const [due, setDue] = useState(order.dueDay ?? '');
  const { error, busy, submit } = useSubmit(onSave);
  return (
    <Dialog
      title="The supplier's invoice"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!number.trim() || !day}
            onClick={() =>
              void submit(() =>
                api.post<StockView>(`/api/stock/orders/${order.id}/invoice`, {
                  invoiceNumber: number.trim(),
                  invoiceDay: day,
                  ...(due ? { dueDay: due } : {}),
                }),
              )
            }
          >
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <p className={s.muted}>
        Goods received so far cost {money(order.receivedValue, me.currency)}. Noting the invoice moves no money: the
        supplier is owed what was received, less what was paid.
      </p>
      <TextField label="Invoice number" value={number} onChange={(e) => setNumber(e.target.value)} />
      <TextField label="Invoice date" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <TextField label="Pay by (optional)" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
    </Dialog>
  );
}

function CancelDialog({ order, onClose, onSave }: { order: PurchaseOrderView; onClose: () => void; onSave: Save }) {
  const [reason, setReason] = useState('');
  const { error, busy, submit } = useSubmit(onSave);
  return (
    <Dialog
      title={`Cancel ${order.reference}?`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={reason.trim().length < 3}
            onClick={() =>
              void submit(() => api.post<StockView>(`/api/stock/orders/${order.id}/cancel`, { reason: reason.trim() }))
            }
          >
            Cancel the order
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <p>What has not arrived is no longer expected. What already arrived stays in stock and stays owed.</p>
      <TextField label="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
    </Dialog>
  );
}
