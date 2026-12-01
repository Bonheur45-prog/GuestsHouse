import {
  STOCK_CATEGORY_LABEL,
  STOCK_MOVE_LABEL,
  type PurchaseOrderView,
  type StockItemView,
  type StockView,
  type SupplierView,
} from '../../contracts';
import { ClipboardText, Package, Plus, SlidersHorizontal } from '@phosphor-icons/react';
import { useState } from 'react';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Empty, Segmented, Spinner } from '../../components/ui';
import { query, type Result } from '../../lib/api';
import { ago, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { NewOrderPanel, OrderPanel, OrdersTab, type OrderAction } from './Orders';
import s from './Stock.module.css';
import { AdjustPanel, CountPanel, ItemPanel, PayPanel, RestockPanel, SupplierPanel } from './StockForms';
import { qty, StockGauge } from './StockGauge';

type Tab = 'levels' | 'orders' | 'suppliers' | 'activity';
type Open =
  | null
  | 'restock'
  | 'adjust'
  | 'count'
  | 'item'
  | { edit: StockItemView }
  | { supplier: SupplierView | null }
  | { pay: SupplierView }
  | OrderAction;

/** Kitchen and bar stock in StockPro's style: levels, orders, suppliers and every movement. */
export default function StockScreen() {
  const me = useMe();
  const pid = me.propertyId;
  const res = useResource<StockView>(pid ? `/api/stock${query({ propertyId: pid })}` : null);
  const [tab, setTab] = useState<Tab>('levels');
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
  const sorted = [...live].sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name));
  // A panel shows the newest copy of its order after each save.
  const fresh = (o: PurchaseOrderView) => v?.orders.find((x) => x.id === o.id) ?? o;
  const supplierOf = (o: PurchaseOrderView): SupplierView =>
    v?.suppliers.find((x) => x.id === o.supplierId) ?? {
      id: o.supplierId,
      name: o.supplierName,
      phone: o.supplierPhone,
      owed: o.owed,
      notes: null,
      openOrders: 0,
      bought: 0,
    };
  const o = typeof open === 'object' && open !== null ? open : null;
  const editing = o && 'edit' in o ? o.edit : null;
  const supplierOpen = o && 'supplier' in o ? o : null;
  const paying = o && 'pay' in o ? o.pay : null;
  const payingOrder = o && 'payOrder' in o ? o.payOrder : null;
  const newOrder = o && 'new' in o ? o.new : null;
  const receiving = o && 'receive' in o ? o.receive : null;
  const showing = o && 'show' in o ? o.show : null;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1>Stock</h1>
          <p className={s.sub}>Every change here is logged: who, when and why.</p>
        </div>
        <div className={s.actions}>
          {me.can('stock:count') ? (
            <Button
              icon={<ClipboardText size={18} />}
              disabled={me.offline || !live.length}
              onClick={() => setOpen('count')}
            >
              Count
            </Button>
          ) : null}
          {me.can('stock:use') ? (
            <Button
              icon={<SlidersHorizontal size={18} />}
              disabled={me.offline || !live.length}
              onClick={() => setOpen('adjust')}
            >
              Adjust
            </Button>
          ) : null}
          {me.can('stock:receive') ? (
            <Button
              variant="primary"
              icon={<Package size={18} />}
              disabled={me.offline || !live.length || !v?.suppliers.length}
              onClick={() => setOpen('restock')}
            >
              Restock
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
            { value: 'levels', label: 'Stock levels' },
            {
              value: 'orders',
              label: `Orders${v.orders.filter((o) => o.status === 'ordered' || o.status === 'partly_received').length ? ` (${v.orders.filter((o) => o.status === 'ordered' || o.status === 'partly_received').length})` : ''}`,
            },
            { value: 'suppliers', label: 'Suppliers' },
            { value: 'activity', label: 'Activity' },
          ]}
        />
      ) : null}

      {v && tab === 'levels' ? (
        <>
          {!live.length ? (
            <Empty title="No stock items yet">Add rice, beer, cooking oil… then restock them.</Empty>
          ) : (
            <div className={s.levels}>
              {sorted.slice(0, 8).map((i) => (
                <div key={i.id} className={s.level}>
                  <span className={s.levelName}>{i.name}</span>
                  <StockGauge quantity={i.quantity} lowLevel={i.lowLevel} unit={i.unit} />
                </div>
              ))}
            </div>
          )}
          {live.length ? (
            <section className={s.card}>
              <div className={s.cardHead}>
                <h2>All items</h2>
                {me.can('stock:manage') ? (
                  <Button icon={<Plus size={18} />} onClick={() => setOpen('item')} disabled={me.offline}>
                    Add an item
                  </Button>
                ) : null}
              </div>
              <div className={s.scroll}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Kind</th>
                      <th data-align="right">On hand</th>
                      <th data-align="right">Order at</th>
                      <th data-align="right">On order</th>
                      <th data-align="right">Average cost</th>
                      <th data-align="right">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((i) => (
                      <tr
                        key={i.id}
                        data-click={me.can('stock:manage') ? '' : undefined}
                        onClick={() => (me.can('stock:manage') ? setOpen({ edit: i }) : undefined)}
                      >
                        <td className={s.strong}>
                          {i.name} {i.low ? <Badge tone="danger">Low</Badge> : null}
                        </td>
                        <td>{STOCK_CATEGORY_LABEL[i.category]}</td>
                        <td data-align="right" className={i.low ? s.bad : undefined}>
                          {qty(i.quantity)} {i.unit}
                        </td>
                        <td data-align="right">{i.lowLevel ? qty(i.lowLevel) : '—'}</td>
                        <td data-align="right">{i.onOrder ? `${qty(i.onOrder)} ${i.unit}` : '—'}</td>
                        <td data-align="right">{money(i.averageCost, me.currency)}</td>
                        <td data-align="right">{money(i.value, me.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : me.can('stock:manage') ? (
            <div>
              <Button icon={<Plus size={18} />} onClick={() => setOpen('item')} disabled={me.offline}>
                Add an item
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      {v && tab === 'orders' ? <OrdersTab v={v} onOpen={setOpen} /> : null}

      {v && tab === 'suppliers' ? (
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2>Suppliers</h2>
            {me.can('stock:manage') ? (
              <Button icon={<Plus size={18} />} onClick={() => setOpen({ supplier: null })} disabled={me.offline}>
                Add a supplier
              </Button>
            ) : null}
          </div>
          {!v.suppliers.length ? (
            <Empty title="No suppliers yet">Add the market, the brewery, the butcher…</Empty>
          ) : (
            <div className={s.scroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Phone</th>
                    <th data-align="right">Open orders</th>
                    <th data-align="right">Bought</th>
                    <th data-align="right">Owed</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {v.suppliers.map((x) => (
                    <tr
                      key={x.id}
                      data-click={me.can('stock:manage') ? '' : undefined}
                      onClick={() => (me.can('stock:manage') ? setOpen({ supplier: x }) : undefined)}
                    >
                      <td className={s.strong}>
                        {x.name}
                        {x.notes ? <div className={s.muted}>{x.notes}</div> : null}
                      </td>
                      <td>
                        {x.phone ? (
                          <a href={`tel:${x.phone}`} onClick={(e) => e.stopPropagation()}>
                            {x.phone}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-align="right">{x.openOrders || '—'}</td>
                      <td data-align="right">{money(x.bought, me.currency)}</td>
                      <td data-align="right" className={x.owed > 0 ? s.bad : undefined}>
                        {x.owed > 0 ? money(x.owed, me.currency) : 'Nothing'}
                      </td>
                      <td data-align="right" onClick={(e) => e.stopPropagation()}>
                        {x.owed > 0 && me.can('money:expenses') ? (
                          <Button size="small" onClick={() => setOpen({ pay: x })} disabled={me.offline}>
                            Pay
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {v && tab === 'activity' ? (
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2>Recent activity</h2>
          </div>
          {v.moves.length ? (
            <div className={s.scroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Item</th>
                    <th data-align="right">Change</th>
                    <th data-align="right">Value</th>
                    <th>Why</th>
                    <th>Who</th>
                    <th data-align="right">When</th>
                  </tr>
                </thead>
                <tbody>
                  {v.moves.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <Badge tone={m.quantity >= 0 ? 'leaf' : 'danger'}>{STOCK_MOVE_LABEL[m.kind]}</Badge>
                      </td>
                      <td className={s.strong}>{m.itemName}</td>
                      <td data-align="right" className={m.quantity >= 0 ? s.plus : s.minus}>
                        {m.quantity > 0 ? '+' : ''}
                        {qty(m.quantity)} {m.unit}
                      </td>
                      <td data-align="right">{money(Math.abs(m.value), me.currency)}</td>
                      <td>{m.supplierName ? `From ${m.supplierName}` : (m.note ?? '—')}</td>
                      <td>{m.byName}</td>
                      <td data-align="right">{ago(m.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nothing recorded yet">Restocks, use, spoilage and counts show here.</Empty>
          )}
        </section>
      ) : null}

      {v && open === 'restock' ? (
        <RestockPanel v={v} onClose={() => setOpen(null)} onSave={done('Delivery recorded')} />
      ) : null}
      {v && open === 'adjust' ? <AdjustPanel v={v} onClose={() => setOpen(null)} onSave={done('Recorded')} /> : null}
      {v && open === 'count' ? <CountPanel v={v} onClose={() => setOpen(null)} onSave={done('Count saved')} /> : null}
      {open === 'item' || editing ? (
        <ItemPanel item={editing} onClose={() => setOpen(null)} onSave={done('Item saved')} />
      ) : null}
      {supplierOpen ? (
        <SupplierPanel supplier={supplierOpen.supplier} onClose={() => setOpen(null)} onSave={done('Supplier saved')} />
      ) : null}
      {paying ? <PayPanel supplier={paying} onClose={() => setOpen(null)} onSave={done('Payment recorded')} /> : null}
      {payingOrder ? (
        <PayPanel
          supplier={supplierOf(payingOrder)}
          order={fresh(payingOrder)}
          onClose={() => setOpen(null)}
          onSave={done('Payment recorded')}
        />
      ) : null}
      {v && newOrder ? (
        <NewOrderPanel v={v} start={newOrder} onClose={() => setOpen(null)} onSave={done('Order placed')} />
      ) : null}
      {v && receiving ? (
        <RestockPanel v={v} order={fresh(receiving)} onClose={() => setOpen(null)} onSave={done('Delivery recorded')} />
      ) : null}
      {v && showing ? (
        <OrderPanel
          order={fresh(showing)}
          onClose={() => setOpen(null)}
          onOpen={setOpen}
          onSave={async (call) => {
            const r = await call;
            if (!r.ok) return r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error;
            res.setData(r.data);
            toast('Saved');
            return null;
          }}
        />
      ) : null}
    </div>
  );
}
