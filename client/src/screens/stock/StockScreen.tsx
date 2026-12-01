import {
  newId,
  PAYMENT_METHOD_LABEL,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABEL,
  STOCK_MOVE_LABEL,
  type PaymentMethod,
  type StockItemView,
  type StockView,
  type SupplierView,
} from '@gh/contracts';
import { Package, Plus, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Empty,
  MoneyField,
  Row,
  Rows,
  Segmented,
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api, query, type Result } from '../../lib/api';
import { ago, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './Stock.module.css';

type Tab = 'items' | 'suppliers' | 'history';
type Open = 'delivery' | 'use' | 'count' | 'item' | 'supplier' | { pay: SupplierView } | { edit: StockItemView } | null;

const qty = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString('en', { maximumFractionDigits: 3 });
const toNumber = (v: string) => (v.trim() === '' ? NaN : Number(v.replace(',', '.')));

/** Kitchen and bar stock: deliveries, use, counts and suppliers, on one screen. */
export default function StockScreen() {
  const me = useMe();
  const pid = me.propertyId;
  const res = useResource<StockView>(pid ? `/api/stock${query({ propertyId: pid })}` : null);
  const [tab, setTab] = useState<Tab>('items');
  const [open, setOpen] = useState<Open>(null);
  const toast = useToast();
  const v = res.data;
  const done = (msg: string) => async (call: Promise<Result<StockView>>) => {
    const r = await call;
    if (!r.ok) return r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error;
    res.setData(r.data);
    setOpen(null);
    toast(msg);
    return null;
  };
  const live = v?.items.filter((i) => !i.archived) ?? [];
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1>Stock</h1>
        <div className={s.actions}>
          {me.can('stock:receive') ? (
            <Button
              variant="primary"
              icon={<Plus size={18} />}
              disabled={me.offline || !live.length || !v?.suppliers.length}
              onClick={() => setOpen('delivery')}
            >
              Record a delivery
            </Button>
          ) : null}
          {me.can('stock:use') ? (
            <Button disabled={me.offline || !live.length} onClick={() => setOpen('use')}>
              Use stock
            </Button>
          ) : null}
          {me.can('stock:count') ? (
            <Button disabled={me.offline || !live.length} onClick={() => setOpen('count')}>
              Count stock
            </Button>
          ) : null}
        </div>
      </header>
      {me.offline ? <Banner tone="warn">Stock needs a connection. It will be here when it returns.</Banner> : null}
      {res.error ? <Banner tone="error">{res.error}</Banner> : null}
      {!v && !res.error ? <Spinner /> : null}
      {v ? (
        <section className={s.totals} aria-label="Stock at a glance">
          <div>
            <span>Stock on the shelf</span>
            <strong className="num">{money(v.totalValue, me.currency)}</strong>
          </div>
          <div>
            <span>Used this month</span>
            <strong className="num">{money(v.month.used, me.currency)}</strong>
          </div>
          <div>
            <span>Spoilt or missing this month</span>
            <strong className={`num ${v.month.lost > 0 ? s.bad : ''}`}>{money(v.month.lost, me.currency)}</strong>
          </div>
          <div>
            <span>Owed to suppliers</span>
            <strong className="num">
              {money(
                v.suppliers.reduce((n, x) => n + Math.max(0, x.owed), 0),
                me.currency,
              )}
            </strong>
          </div>
        </section>
      ) : null}
      {v ? (
        <Segmented<Tab>
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'items', label: 'Items' },
            { value: 'suppliers', label: 'Suppliers' },
            { value: 'history', label: 'History' },
          ]}
        />
      ) : null}

      {v && tab === 'items' ? (
        <>
          {me.can('stock:manage') ? (
            <div>
              <Button icon={<Plus size={18} />} onClick={() => setOpen('item')} disabled={me.offline}>
                Add an item
              </Button>
            </div>
          ) : null}
          {!live.length ? (
            <Empty title="No stock items yet">Add rice, beer, cooking oil… then record deliveries.</Empty>
          ) : null}
          <div className={s.items}>
            {[...live]
              .sort((a, b) => Number(b.low) - Number(a.low))
              .map((i) => (
                <button
                  key={i.id}
                  type="button"
                  className={`${s.item} ${i.low ? s.low : ''}`}
                  onClick={() => (me.can('stock:manage') ? setOpen({ edit: i }) : undefined)}
                >
                  <span className={s.itemHead}>
                    <Package size={22} weight="duotone" aria-hidden />
                    <strong>{i.name}</strong>
                    {i.low ? <Badge tone="ochre">Low</Badge> : null}
                  </span>
                  <span className={s.qty}>
                    <strong className="num">{qty(i.quantity)}</strong> {i.unit}
                  </span>
                  <span className={s.muted}>
                    {STOCK_CATEGORY_LABEL[i.category]}, {money(i.averageCost, me.currency)} a {i.unit} on average, worth{' '}
                    {money(i.value, me.currency)}
                    {i.lowLevel ? `, order at ${qty(i.lowLevel)}` : ''}
                  </span>
                </button>
              ))}
          </div>
        </>
      ) : null}

      {v && tab === 'suppliers' ? (
        <>
          {me.can('stock:manage') ? (
            <div>
              <Button icon={<Plus size={18} />} onClick={() => setOpen('supplier')} disabled={me.offline}>
                Add a supplier
              </Button>
            </div>
          ) : null}
          {!v.suppliers.length ? (
            <Empty title="No suppliers yet">Add the market, the brewery, the butcher…</Empty>
          ) : null}
          <Rows>
            {v.suppliers.map((x) => (
              <Row
                key={x.id}
                title={x.name}
                sub={x.phone ?? undefined}
                end={
                  <span style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                    <span className="num" style={{ color: x.owed > 0 ? 'var(--ochre-strong)' : undefined }}>
                      {x.owed > 0 ? `Owed ${money(x.owed, me.currency)}` : 'Nothing owed'}
                    </span>
                    {x.owed > 0 && me.can('money:expenses') ? (
                      <Button size="small" onClick={() => setOpen({ pay: x })} disabled={me.offline}>
                        Pay
                      </Button>
                    ) : null}
                  </span>
                }
              />
            ))}
          </Rows>
        </>
      ) : null}

      {v && tab === 'history' ? (
        v.moves.length ? (
          <Rows>
            {v.moves.map((m) => (
              <Row
                key={m.id}
                title={`${m.itemName}: ${m.quantity > 0 ? '+' : ''}${qty(m.quantity)} ${m.unit}`}
                sub={`${STOCK_MOVE_LABEL[m.kind]}${m.supplierName ? ` from ${m.supplierName}` : ''}, ${m.byName}, ${ago(m.createdAt)}${m.note ? `. ${m.note}` : ''}`}
                end={<span className="num">{money(Math.abs(m.value), me.currency)}</span>}
              />
            ))}
          </Rows>
        ) : (
          <Empty title="Nothing recorded yet">Deliveries, use and counts show here.</Empty>
        )
      ) : null}

      {v && open === 'delivery' ? (
        <DeliveryPanel v={v} onClose={() => setOpen(null)} onSave={done('Delivery recorded')} />
      ) : null}
      {v && open === 'use' ? <UsePanel v={v} onClose={() => setOpen(null)} onSave={done('Recorded')} /> : null}
      {v && open === 'count' ? <CountPanel v={v} onClose={() => setOpen(null)} onSave={done('Count saved')} /> : null}
      {open === 'item' || (open && typeof open === 'object' && 'edit' in open) ? (
        <ItemPanel
          item={open !== 'item' && typeof open === 'object' && 'edit' in open ? open.edit : null}
          onClose={() => setOpen(null)}
          onSave={done('Item saved')}
        />
      ) : null}
      {open === 'supplier' ? <SupplierPanel onClose={() => setOpen(null)} onSave={done('Supplier added')} /> : null}
      {open && typeof open === 'object' && 'pay' in open ? (
        <PayPanel supplier={open.pay} onClose={() => setOpen(null)} onSave={done('Payment recorded')} />
      ) : null}
    </div>
  );
}

type Save = (call: Promise<Result<StockView>>) => Promise<string | null>;

function useSubmit(onSave: Save) {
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

function DeliveryPanel({ v, onClose, onSave }: { v: StockView; onClose: () => void; onSave: Save }) {
  const me = useMe();
  const items = v.items.filter((i) => !i.archived);
  const [supplierId, setSupplierId] = useState(v.suppliers[0]?.id ?? '');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState([
    { key: newId(), itemId: items[0]?.id ?? '', quantity: '', cost: '' as number | '' },
  ]);
  const [id] = useState(newId);
  const { error, setError, busy, submit } = useSubmit(onSave);
  const total = lines.reduce((n, l) => n + (l.cost || 0), 0);
  const set = (k: string, patch: Partial<(typeof lines)[number]>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  return (
    <Panel
      title="Record a delivery"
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
      <SelectField
        label="Supplier"
        value={supplierId}
        onChange={(e) => setSupplierId(e.target.value)}
        options={v.suppliers.map((x) => ({ value: x.id, label: x.name }))}
      />
      <TextField
        label="Invoice or delivery note number (optional)"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
      />
      {lines.map((l) => {
        const item = items.find((i) => i.id === l.itemId);
        return (
          <div key={l.key} className={s.line}>
            <SelectField
              label="Item"
              value={l.itemId}
              onChange={(e) => set(l.key, { itemId: e.target.value })}
              options={items.map((i) => ({ value: i.id, label: i.name }))}
            />
            <TextField
              label={`How much (${item?.unit ?? ''})`}
              inputMode="decimal"
              value={l.quantity}
              onChange={(e) => set(l.key, { quantity: e.target.value.replace(/[^0-9.,]/g, '') })}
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
      <p className={s.muted}>The supplier is owed the total until it is paid from the Suppliers tab.</p>
    </Panel>
  );
}

function UsePanel({ v, onClose, onSave }: { v: StockView; onClose: () => void; onSave: Save }) {
  const items = v.items.filter((i) => !i.archived);
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [kind, setKind] = useState<'use' | 'waste'>('use');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [id, setId] = useState(newId);
  const { error, busy, submit } = useSubmit(async (call) => {
    const e = await onSave(call);
    if (e) setId(newId());
    return e;
  });
  const item = items.find((i) => i.id === itemId);
  return (
    <Panel
      title="Use stock"
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={!(toNumber(amount) > 0)}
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
      <SelectField
        label="Item"
        value={itemId}
        onChange={(e) => setItemId(e.target.value)}
        options={items.map((i) => ({ value: i.id, label: `${i.name} (${qty(i.quantity)} ${i.unit} in stock)` }))}
      />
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
        label={`How much (${item?.unit ?? ''})`}
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))}
      />
      <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
    </Panel>
  );
}

function CountPanel({ v, onClose, onSave }: { v: StockView; onClose: () => void; onSave: Save }) {
  const me = useMe();
  const items = v.items.filter((i) => !i.archived);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [id, setId] = useState(newId);
  const { error, busy, submit } = useSubmit(async (call) => {
    const e = await onSave(call);
    if (e) setId(newId());
    return e;
  });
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
                onChange={(e) => setCounts((c) => ({ ...c, [i.id]: e.target.value.replace(/[^0-9.,]/g, '') }))}
              />
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function ItemPanel({ item, onClose, onSave }: { item: StockItemView | null; onClose: () => void; onSave: Save }) {
  const me = useMe();
  const [f, setF] = useState({
    name: item?.name ?? '',
    unit: item?.unit ?? 'kg',
    category: item?.category ?? 'food',
    lowLevel: item ? String(item.lowLevel) : '',
  });
  const { error, busy, submit } = useSubmit(onSave);
  const body = { name: f.name.trim(), unit: f.unit.trim(), category: f.category, lowLevel: toNumber(f.lowLevel) || 0 };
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
        onChange={(e) => setF({ ...f, lowLevel: e.target.value.replace(/[^0-9.,]/g, '') })}
        hint="The storekeeper and managers are told when stock reaches this level. Leave empty for no warning."
      />
    </Panel>
  );
}

function SupplierPanel({ onClose, onSave }: { onClose: () => void; onSave: Save }) {
  const me = useMe();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const { error, busy, submit } = useSubmit(onSave);
  return (
    <Panel
      title="Add a supplier"
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={name.trim().length < 2}
          onClick={() =>
            void submit(() =>
              api.post<StockView>(`/api/stock/suppliers${query({ propertyId: me.propertyId ?? undefined })}`, {
                name: name.trim(),
                ...(phone.trim() ? { phone: phone.trim() } : {}),
              }),
            )
          }
        >
          Add
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <TextField label="Phone (optional)" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
    </Panel>
  );
}

function PayPanel({ supplier, onClose, onSave }: { supplier: SupplierView; onClose: () => void; onSave: Save }) {
  const me = useMe();
  const methods = me.view.company?.settings.paymentMethods ?? ['cash'];
  const [amount, setAmount] = useState<number | ''>(supplier.owed);
  const [method, setMethod] = useState<PaymentMethod>(methods[0] as PaymentMethod);
  const [id, setId] = useState(newId);
  const { error, busy, submit } = useSubmit(async (call) => {
    const e = await onSave(call);
    if (e) setId(newId());
    return e;
  });
  return (
    <Panel
      title={`Pay ${supplier.name}`}
      subtitle={`Owed ${money(supplier.owed, me.currency)}`}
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
