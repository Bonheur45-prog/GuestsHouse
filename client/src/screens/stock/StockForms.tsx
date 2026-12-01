import {
  newId,
  PAYMENT_METHOD_LABEL,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABEL,
  type PaymentMethod,
  type PurchaseOrderView,
  type StockItemView,
  type StockView,
  type SupplierView,
} from '../../contracts';
import { Barcode, Plus, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { BarcodeScanner } from '../../components/BarcodeScanner';
import { Panel } from '../../components/Panel';
import { Banner, Button, MoneyField, Segmented, SelectField, TextField } from '../../components/ui';
import { api, query, type Result } from '../../lib/api';
import { money } from '../../lib/format';
import { useMe } from '../../lib/session';
import s from './Stock.module.css';
import { qty } from './StockGauge';

export type Save = (call: Promise<Result<StockView>>) => Promise<string | null>;
export const toNumber = (v: string) => (v.trim() === '' ? NaN : Number(v.replace(',', '.')));
const decimal = (v: string) => v.replace(/[^0-9.,]/g, '');

export function useSubmit(onSave: Save) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (call: () => Promise<Result<StockView>>) => {
    setBusy(true);
    setError(null);
    setError(await onSave(call()));
    setBusy(false);
  };
  return { error, setError, busy, submit };
}

/** A fresh id after a refusal, so a corrected retry is a new record and not a replay. */
function useRetryId(onSave: Save) {
  const [id, setId] = useState(newId);
  const sub = useSubmit(async (call) => {
    const e = await onSave(call);
    if (e) setId(newId());
    return e;
  });
  return { id, ...sub };
}

/** An item picker with a scan button beside it (StockPro's product picker). */
function ItemPick({
  items,
  value,
  onChange,
  label = 'Item',
}: {
  items: StockItemView[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div>
      <div className={s.pick}>
        <SelectField
          label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          options={items.map((i) => ({ value: i.id, label: `${i.name} (${qty(i.quantity)} ${i.unit})` }))}
        />
        <Button iconOnly icon={<Barcode size={20} />} onClick={() => setScanning(true)}>
          Scan a barcode
        </Button>
      </div>
      {notice ? <p className={s.notice}>{notice}</p> : null}
      {scanning ? (
        <BarcodeScanner
          onClose={() => setScanning(false)}
          onDetected={(code) => {
            const hit = items.find((i) => i.barcode === code);
            if (hit) {
              onChange(hit.id);
              setNotice(`Chosen: ${hit.name}`);
            } else setNotice(`No item has the barcode ${code}. Choose it in the list, and add the barcode to it.`);
            setScanning(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** Restock: goods arrived from a supplier, on an order or not. */
export function RestockPanel({
  v,
  order,
  onClose,
  onSave,
}: {
  v: StockView;
  order?: PurchaseOrderView | undefined;
  onClose: () => void;
  onSave: Save;
}) {
  const me = useMe();
  const onOrder = order ? new Set(order.lines.map((l) => l.itemId)) : null;
  const items = v.items.filter((i) => !i.archived && (!onOrder || onOrder.has(i.id)));
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? v.suppliers[0]?.id ?? '');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState(() =>
    order
      ? order.lines
          .filter((l) => l.received < l.quantity)
          .map((l) => {
            const left = Math.round((l.quantity - l.received) * 1000) / 1000;
            return {
              key: newId(),
              itemId: l.itemId,
              quantity: String(left),
              cost: Math.round(left * l.unitCost) as number | '',
            };
          })
      : [{ key: newId(), itemId: items[0]?.id ?? '', quantity: '', cost: '' as number | '' }],
  );
  const { id, error, setError, busy, submit } = useRetryId(onSave);
  const total = lines.reduce((n, l) => n + (l.cost || 0), 0);
  const set = (k: string, patch: Partial<(typeof lines)[number]>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  return (
    <Panel
      title={order ? `Receive ${order.reference}` : 'Restock'}
      subtitle={
        order
          ? `From ${order.supplierName}. Change a line if less came, or the price on the delivery note differs.`
          : 'Goods that came without an order.'
      }
      onClose={onClose}
      wide
      footer={
        <Button
          variant="primary"
          busy={busy}
          onClick={() => {
            const bad = lines.find((l) => !(toNumber(l.quantity) > 0) || l.cost === '');
            if (bad) return setError('Give each line how much came and what it cost.');
            void submit(() =>
              api.post<StockView>('/api/stock/deliveries', {
                id,
                propertyId: me.propertyId,
                supplierId,
                ...(order ? { orderId: order.id } : {}),
                reference: reference.trim() || undefined,
                lines: lines.map((l) => ({ itemId: l.itemId, quantity: toNumber(l.quantity), cost: l.cost || 0 })),
              }),
            );
          }}
        >
          {`Save, ${money(total, me.currency)} owed to the supplier`}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      {order ? null : (
        <SelectField
          label="Supplier"
          value={supplierId}
          onChange={(e) => setSupplierId(e.target.value)}
          options={v.suppliers.map((x) => ({ value: x.id, label: x.name }))}
        />
      )}
      <TextField
        label="Delivery note or invoice number (optional)"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
      />
      {lines.map((l) => {
        const item = items.find((i) => i.id === l.itemId);
        return (
          <div key={l.key} className={s.line}>
            <ItemPick items={items} value={l.itemId} onChange={(itemId) => set(l.key, { itemId })} />
            <TextField
              label={`How much (${item?.unit ?? ''})`}
              inputMode="decimal"
              value={l.quantity}
              onChange={(e) => set(l.key, { quantity: decimal(e.target.value) })}
            />
            <MoneyField
              label="Cost of this line"
              currency={me.currency}
              value={l.cost}
              onChange={(c) => set(l.key, { cost: c })}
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
      {order ? null : (
        <div>
          <Button
            icon={<Plus size={18} />}
            onClick={() =>
              setLines((ls) => [...ls, { key: newId(), itemId: items[0]?.id ?? '', quantity: '', cost: '' }])
            }
          >
            Add a line
          </Button>
        </div>
      )}
      <p className={s.muted}>The supplier is owed the total until it is paid.</p>
    </Panel>
  );
}

/** Adjust: stock used in the kitchen or bar, or spoilt. It never goes below zero. */
export function AdjustPanel({ v, onClose, onSave }: { v: StockView; onClose: () => void; onSave: Save }) {
  const items = v.items.filter((i) => !i.archived);
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [kind, setKind] = useState<'use' | 'waste'>('use');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const { id, error, busy, submit } = useRetryId(onSave);
  const item = items.find((i) => i.id === itemId);
  return (
    <Panel
      title="Adjust stock"
      subtitle="Every change is logged: who, when and why."
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={!(toNumber(amount) > 0) || (kind === 'waste' && !note.trim())}
          onClick={() =>
            void submit(() =>
              api.post<StockView>('/api/stock/use', {
                id,
                itemId,
                kind,
                quantity: toNumber(amount),
                note: note.trim() || undefined,
              }),
            )
          }
        >
          Save
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ItemPick items={items} value={itemId} onChange={setItemId} />
      <Segmented
        label="What happened"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'use', label: 'Used in the kitchen or bar' },
          { value: 'waste', label: 'Spoilt or thrown away' },
        ]}
      />
      <TextField
        label={`How much went (${item?.unit ?? ''})`}
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(decimal(e.target.value))}
      />
      <TextField
        label={kind === 'waste' ? 'Why' : 'Note (optional)'}
        hint={kind === 'waste' ? 'For example: went off, broken bottle.' : undefined}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </Panel>
  );
}

export function CountPanel({ v, onClose, onSave }: { v: StockView; onClose: () => void; onSave: Save }) {
  const me = useMe();
  const items = v.items.filter((i) => !i.archived);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const { id, error, busy, submit } = useRetryId(onSave);
  const entered = items.filter((i) => counts[i.id] !== undefined && counts[i.id] !== '');
  const missing = entered.reduce((n, i) => n + Math.max(0, (i.quantity - toNumber(counts[i.id]!)) * i.averageCost), 0);
  return (
    <Panel
      title="Count stock"
      subtitle="Type what is on the shelf. Leave an item empty to skip it."
      onClose={onClose}
      wide
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={!entered.length}
          onClick={() =>
            void submit(() =>
              api.post<StockView>('/api/stock/counts', {
                id,
                propertyId: me.propertyId,
                counts: entered.map((i) => ({ itemId: i.id, quantity: toNumber(counts[i.id]!) })),
              }),
            )
          }
        >
          {missing > 0 ? `Save, ${money(Math.round(missing), me.currency)} missing` : 'Save count'}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ul className={s.count}>
        {items.map((i) => {
          const typed = counts[i.id];
          const diff = typed !== undefined && typed !== '' ? toNumber(typed) - i.quantity : 0;
          return (
            <li key={i.id}>
              <span>
                <strong>{i.name}</strong>
                <span className={s.muted}>
                  Books say {qty(i.quantity)} {i.unit}
                  {diff ? `, ${diff > 0 ? '+' : ''}${qty(diff)}` : ''}
                </span>
              </span>
              <input
                aria-label={`${i.name}, ${i.unit} on the shelf`}
                inputMode="decimal"
                placeholder={qty(i.quantity)}
                value={typed ?? ''}
                onChange={(e) => setCounts((c) => ({ ...c, [i.id]: decimal(e.target.value) }))}
              />
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function ItemPanel({
  item,
  onClose,
  onSave,
}: {
  item: StockItemView | null;
  onClose: () => void;
  onSave: Save;
}) {
  const me = useMe();
  const [f, setF] = useState({
    name: item?.name ?? '',
    unit: item?.unit ?? 'kg',
    category: item?.category ?? 'food',
    lowLevel: item ? String(item.lowLevel) : '',
    barcode: item?.barcode ?? '',
  });
  const [scanning, setScanning] = useState(false);
  const { error, busy, submit } = useSubmit(onSave);
  const code = f.barcode.trim();
  const body = {
    name: f.name.trim(),
    unit: f.unit.trim(),
    category: f.category,
    lowLevel: toNumber(f.lowLevel) || 0,
    ...(code ? { barcode: code } : item?.barcode ? { barcode: null } : {}),
  };
  return (
    <Panel
      title={item ? item.name : 'Add an item'}
      onClose={onClose}
      footer={
        <>
          {item ? (
            <Button
              variant="danger"
              onClick={() => void submit(() => api.patch<StockView>(`/api/stock/items/${item.id}`, { archived: true }))}
            >
              Remove
            </Button>
          ) : null}
          <Button
            variant="primary"
            busy={busy}
            disabled={body.name.length < 2 || !body.unit}
            onClick={() =>
              void submit(() =>
                item
                  ? api.patch<StockView>(`/api/stock/items/${item.id}`, body)
                  : api.post<StockView>('/api/stock/items', { propertyId: me.propertyId, ...body }),
              )
            }
          >
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Name"
        placeholder="Rice"
        value={f.name}
        onChange={(e) => setF({ ...f, name: e.target.value })}
      />
      <TextField
        label="Unit"
        placeholder="kg, litre, bottle, piece"
        value={f.unit}
        onChange={(e) => setF({ ...f, unit: e.target.value })}
      />
      <SelectField
        label="Kind"
        value={f.category}
        onChange={(e) => setF({ ...f, category: e.target.value as typeof f.category })}
        options={STOCK_CATEGORIES.map((c) => ({ value: c, label: STOCK_CATEGORY_LABEL[c] }))}
      />
      <TextField
        label="Order more when it falls to"
        inputMode="decimal"
        value={f.lowLevel}
        onChange={(e) => setF({ ...f, lowLevel: decimal(e.target.value) })}
        hint="The storekeeper and managers are told when stock reaches this level. Leave empty for no warning."
      />
      <div className={s.pick}>
        <TextField
          label="Barcode (optional)"
          inputMode="numeric"
          value={f.barcode}
          onChange={(e) => setF({ ...f, barcode: e.target.value })}
          hint="Scan the pack once; after that a scan finds this item."
        />
        <Button iconOnly icon={<Barcode size={20} />} onClick={() => setScanning(true)}>
          Scan the barcode
        </Button>
      </div>
      {scanning ? (
        <BarcodeScanner
          onClose={() => setScanning(false)}
          onDetected={(c) => {
            setF((x) => ({ ...x, barcode: c }));
            setScanning(false);
          }}
        />
      ) : null}
    </Panel>
  );
}

export function SupplierPanel({
  supplier,
  onClose,
  onSave,
}: {
  supplier: SupplierView | null;
  onClose: () => void;
  onSave: Save;
}) {
  const me = useMe();
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [notes, setNotes] = useState(supplier?.notes ?? '');
  const { error, busy, submit } = useSubmit(onSave);
  const at = query({ propertyId: me.propertyId ?? undefined });
  return (
    <Panel
      title={supplier ? supplier.name : 'Add a supplier'}
      onClose={onClose}
      footer={
        <>
          {supplier ? (
            <Button
              variant="danger"
              disabled={supplier.owed > 0 || supplier.openOrders > 0}
              onClick={() =>
                void submit(() => api.patch<StockView>(`/api/stock/suppliers/${supplier.id}${at}`, { archived: true }))
              }
            >
              Remove
            </Button>
          ) : null}
          <Button
            variant="primary"
            busy={busy}
            disabled={name.trim().length < 2}
            onClick={() =>
              void submit(() =>
                supplier
                  ? api.patch<StockView>(`/api/stock/suppliers/${supplier.id}${at}`, {
                      name: name.trim(),
                      phone: phone.trim() || null,
                      notes: notes.trim() || null,
                    })
                  : api.post<StockView>(`/api/stock/suppliers${at}`, {
                      name: name.trim(),
                      ...(phone.trim() ? { phone: phone.trim() } : {}),
                      ...(notes.trim() ? { notes: notes.trim() } : {}),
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
      {supplier && (supplier.owed > 0 || supplier.openOrders > 0) ? (
        <p className={s.muted}>A supplier can be removed once nothing is owed and no order is open.</p>
      ) : null}
      <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <TextField label="Phone (optional)" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <TextField
        label="Notes (optional)"
        hint="What they sell, when they deliver, their MoMo number…"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
    </Panel>
  );
}

export function PayPanel({
  supplier,
  order,
  onClose,
  onSave,
}: {
  supplier: SupplierView;
  order?: PurchaseOrderView | undefined;
  onClose: () => void;
  onSave: Save;
}) {
  const me = useMe();
  const methods = me.view.company?.settings.paymentMethods ?? ['cash'];
  const owed = order ? order.owed : supplier.owed;
  const [amount, setAmount] = useState<number | ''>(owed > 0 ? owed : '');
  const [method, setMethod] = useState<PaymentMethod>(methods[0] as PaymentMethod);
  const { id, error, busy, submit } = useRetryId(onSave);
  return (
    <Panel
      title={`Pay ${supplier.name}`}
      subtitle={
        order
          ? `${order.reference}: owes ${money(order.owed, me.currency)}`
          : `Owed ${money(supplier.owed, me.currency)}`
      }
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={!amount}
          onClick={() =>
            void submit(() =>
              api.post<StockView>('/api/stock/supplier-payments', {
                id,
                propertyId: me.propertyId,
                supplierId: supplier.id,
                ...(order ? { orderId: order.id } : {}),
                amount,
                method,
              }),
            )
          }
        >
          {amount ? `Pay ${money(amount, me.currency)}` : 'Pay'}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <MoneyField label="Amount" currency={me.currency} value={amount} onChange={setAmount} />
      <SelectField
        label="Paid by"
        value={method}
        onChange={(e) => setMethod(e.target.value as PaymentMethod)}
        options={methods.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m as PaymentMethod] }))}
        hint={method === 'cash' ? 'Cash comes out of your open cash shift.' : undefined}
      />
    </Panel>
  );
}
