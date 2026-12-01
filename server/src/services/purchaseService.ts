import {
  newId,
  type orderInvoiceBody,
  type purchaseOrderBody,
  type PurchaseOrderStatus,
  type PurchaseOrderView,
  type StockView,
} from '@gh/contracts';
import { and, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { stockView } from './stockService';

/*
 * Purchase orders, as in StockPro: order -> receive (one or more deliveries) -> the supplier's
 * invoice is noted -> paid. An order itself moves no money: the deliveries post the stock and
 * what is owed, the payments post what was paid. Paid and owed are shown per order.
 */

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const poReference = (n: number) => `PO-${String(n).padStart(4, '0')}`;

type OrderRow = typeof t.purchaseOrders.$inferSelect;

export async function orderRow(tx: Tx, id: string, lock = false): Promise<OrderRow> {
  const q = tx.select().from(t.purchaseOrders).where(eq(t.purchaseOrders.id, id));
  const [row] = lock ? await q.for('update') : await q;
  if (!row) fail('not_found');
  return row;
}

/** How much of each item of these orders has arrived, by order and item. */
export async function receivedByOrder(tx: Tx, orderIds: string[]): Promise<Map<string, number>> {
  if (!orderIds.length) return new Map();
  const rows = await tx
    .select({
      orderId: t.stockDeliveries.orderId,
      itemId: t.stockMoves.itemId,
      q: sql<number>`coalesce(sum(${t.stockMoves.quantity}), 0)::float8`,
      v: sql<number>`coalesce(sum(${t.stockMoves.value}), 0)::float8`,
    })
    .from(t.stockMoves)
    .innerJoin(t.stockDeliveries, eq(t.stockDeliveries.id, t.stockMoves.deliveryId))
    .where(and(inArray(t.stockDeliveries.orderId, orderIds), eq(t.stockMoves.kind, 'receive')))
    .groupBy(t.stockDeliveries.orderId, t.stockMoves.itemId);
  return new Map(rows.map((r) => [`${r.orderId}:${r.itemId}`, round3(Number(r.q))]));
}

/** The status an order has from what has arrived. */
export async function refreshStatus(tx: Tx, order: OrderRow): Promise<PurchaseOrderStatus> {
  if (order.status === 'cancelled') return 'cancelled';
  const lines = await tx.select().from(t.purchaseOrderLines).where(eq(t.purchaseOrderLines.orderId, order.id));
  const got = await receivedByOrder(tx, [order.id]);
  const amounts = lines.map((l) => got.get(`${order.id}:${l.itemId}`) ?? 0);
  const status: PurchaseOrderStatus = lines.every((l, i) => amounts[i]! >= l.quantity - 0.0005)
    ? 'received'
    : amounts.some((a) => a > 0)
      ? 'partly_received'
      : 'ordered';
  if (status !== order.status)
    await tx.update(t.purchaseOrders).set({ status, updatedAt: new Date() }).where(eq(t.purchaseOrders.id, order.id));
  return status;
}

/** Every open order and the last 40 closed ones at a property, newest first. */
export async function ordersAt(tx: Tx, propertyId: string): Promise<PurchaseOrderView[]> {
  const open = await tx
    .select()
    .from(t.purchaseOrders)
    .where(
      and(
        eq(t.purchaseOrders.propertyId, propertyId),
        inArray(t.purchaseOrders.status, ['ordered', 'partly_received']),
      ),
    )
    .orderBy(desc(t.purchaseOrders.createdAt));
  const closed = await tx
    .select()
    .from(t.purchaseOrders)
    .where(
      and(
        eq(t.purchaseOrders.propertyId, propertyId),
        notInArray(t.purchaseOrders.status, ['ordered', 'partly_received']),
      ),
    )
    .orderBy(desc(t.purchaseOrders.createdAt))
    .limit(40);
  const orders = [...open, ...closed];
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id);
  const lines = await tx
    .select({
      orderId: t.purchaseOrderLines.orderId,
      itemId: t.purchaseOrderLines.itemId,
      quantity: t.purchaseOrderLines.quantity,
      unitCost: t.purchaseOrderLines.unitCost,
      name: t.stockItems.name,
      unit: t.stockItems.unit,
    })
    .from(t.purchaseOrderLines)
    .innerJoin(t.stockItems, eq(t.stockItems.id, t.purchaseOrderLines.itemId))
    .where(inArray(t.purchaseOrderLines.orderId, ids))
    .orderBy(t.stockItems.name);
  const got = await receivedByOrder(tx, ids);
  const deliveredValue = await tx
    .select({ id: t.stockDeliveries.orderId, n: sql<number>`coalesce(sum(${t.stockDeliveries.total}), 0)::float8` })
    .from(t.stockDeliveries)
    .where(inArray(t.stockDeliveries.orderId, ids))
    .groupBy(t.stockDeliveries.orderId);
  const paidRows = await tx
    .select({ id: t.supplierPayments.orderId, n: sql<number>`coalesce(sum(${t.supplierPayments.amount}), 0)::float8` })
    .from(t.supplierPayments)
    .where(and(inArray(t.supplierPayments.orderId, ids), isNull(t.supplierPayments.voidedAt)))
    .groupBy(t.supplierPayments.orderId);
  const suppliers = await tx
    .select({ id: t.suppliers.id, name: t.suppliers.name, phone: t.suppliers.phone })
    .from(t.suppliers)
    .where(inArray(t.suppliers.id, [...new Set(orders.map((o) => o.supplierId))]));
  const people = await tx
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(inArray(t.users.id, [...new Set(orders.map((o) => o.byUserId))]));

  return orders.map((o) => {
    const mine = lines.filter((l) => l.orderId === o.id);
    const receivedValue = Number(deliveredValue.find((d) => d.id === o.id)?.n ?? 0);
    const paid = Number(paidRows.find((p) => p.id === o.id)?.n ?? 0);
    const supplier = suppliers.find((s) => s.id === o.supplierId);
    return {
      id: o.id,
      reference: poReference(o.number),
      propertyId: o.propertyId,
      supplierId: o.supplierId,
      supplierName: supplier?.name ?? '',
      supplierPhone: supplier?.phone ?? null,
      status: o.status as PurchaseOrderStatus,
      expectedDay: o.expectedDay,
      notes: o.notes,
      lines: mine.map((l) => ({
        itemId: l.itemId,
        itemName: l.name,
        unit: l.unit,
        quantity: l.quantity,
        unitCost: l.unitCost,
        received: got.get(`${o.id}:${l.itemId}`) ?? 0,
      })),
      orderedValue: Math.round(mine.reduce((n, l) => n + l.quantity * l.unitCost, 0)),
      receivedValue,
      paid,
      owed: Math.max(0, receivedValue - paid),
      prepaid: Math.max(0, paid - receivedValue),
      invoiceNumber: o.invoiceNumber,
      invoiceDay: o.invoiceDay,
      dueDay: o.dueDay,
      cancelReason: o.cancelReason,
      byName: people.find((p) => p.id === o.byUserId)?.name ?? 'Someone',
      createdAt: o.createdAt.toISOString(),
      currency: o.currency,
    };
  });
}

/** Still coming, by item: ordered minus received on open orders. */
export async function onOrderAt(tx: Tx, propertyId: string): Promise<Map<string, number>> {
  const open = await tx
    .select({ id: t.purchaseOrders.id })
    .from(t.purchaseOrders)
    .where(
      and(
        eq(t.purchaseOrders.propertyId, propertyId),
        inArray(t.purchaseOrders.status, ['ordered', 'partly_received']),
      ),
    );
  const ids = open.map((o) => o.id);
  if (!ids.length) return new Map();
  const lines = await tx.select().from(t.purchaseOrderLines).where(inArray(t.purchaseOrderLines.orderId, ids));
  const got = await receivedByOrder(tx, ids);
  const out = new Map<string, number>();
  for (const l of lines) {
    const left = Math.max(0, l.quantity - (got.get(`${l.orderId}:${l.itemId}`) ?? 0));
    out.set(l.itemId, round3((out.get(l.itemId) ?? 0) + left));
  }
  return out;
}

export async function createOrder(tx: Tx, actor: Actor, body: z.infer<typeof purchaseOrderBody>): Promise<StockView> {
  assertCan(actor, 'stock:manage', body.propertyId);
  const [again] = await tx
    .select({ id: t.purchaseOrders.id })
    .from(t.purchaseOrders)
    .where(eq(t.purchaseOrders.id, body.id));
  if (again) return stockView(tx, actor, body.propertyId);
  const [supplier] = await tx.select().from(t.suppliers).where(eq(t.suppliers.id, body.supplierId));
  if (!supplier || supplier.archivedAt) fail('not_found');
  const items = await tx
    .select({ id: t.stockItems.id, propertyId: t.stockItems.propertyId, archivedAt: t.stockItems.archivedAt })
    .from(t.stockItems)
    .where(
      inArray(
        t.stockItems.id,
        body.lines.map((l) => l.itemId),
      ),
    );
  if (items.length !== body.lines.length || items.some((i) => i.propertyId !== body.propertyId || i.archivedAt))
    fail('bad_request', { lines: 'An item is not in stock here' });
  // Numbers count up per company; the unique index refuses a clash if two are made at once.
  const [last] = await tx
    .select({ n: sql<number>`coalesce(max(${t.purchaseOrders.number}), 0)::int` })
    .from(t.purchaseOrders);
  const number = Number(last?.n ?? 0) + 1;
  await tx.insert(t.purchaseOrders).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    supplierId: supplier.id,
    number,
    expectedDay: body.expectedDay ?? null,
    notes: body.notes ?? null,
    currency: actor.company.currency,
    byUserId: actor.userId,
  });
  for (const l of body.lines) {
    await tx.insert(t.purchaseOrderLines).values({
      id: newId(),
      companyId: actor.companyId,
      orderId: body.id,
      itemId: l.itemId,
      quantity: l.quantity,
      unitCost: l.unitCost,
    });
  }
  await audit(tx, actor, {
    action: 'purchase_order.created',
    entity: 'purchase_order',
    entityId: body.id,
    summary: `Ordered from ${supplier.name}: ${poReference(number)}, ${body.lines.length} item${body.lines.length === 1 ? '' : 's'}`,
  });
  return stockView(tx, actor, body.propertyId);
}

/** The supplier's invoice arrived. Noting it changes no money; the deliveries already did. */
export async function noteInvoice(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof orderInvoiceBody>,
): Promise<StockView> {
  const order = await orderRow(tx, id, true);
  assertCan(actor, 'stock:manage', order.propertyId);
  if (order.status === 'cancelled') fail('bad_request', undefined, 'This order was cancelled.');
  if (body.dueDay && body.dueDay < body.invoiceDay)
    fail('bad_request', { dueDay: 'The due date can not be before the invoice date' });
  await tx
    .update(t.purchaseOrders)
    .set({
      invoiceNumber: body.invoiceNumber,
      invoiceDay: body.invoiceDay,
      dueDay: body.dueDay ?? null,
      updatedAt: new Date(),
    })
    .where(eq(t.purchaseOrders.id, id));
  await audit(tx, actor, {
    action: 'purchase_order.invoiced',
    entity: 'purchase_order',
    entityId: id,
    summary: `Invoice ${body.invoiceNumber} noted on ${poReference(order.number)}`,
  });
  return stockView(tx, actor, order.propertyId);
}

/** Cancels what has not arrived. Goods already received stay received, and stay owed. */
export async function cancelOrder(tx: Tx, actor: Actor, id: string, reason: string): Promise<StockView> {
  const order = await orderRow(tx, id, true);
  assertCan(actor, 'stock:manage', order.propertyId);
  if (order.status === 'cancelled') return stockView(tx, actor, order.propertyId);
  if (order.status === 'received') fail('bad_request', undefined, 'Everything on this order has arrived already.');
  await tx
    .update(t.purchaseOrders)
    .set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason, updatedAt: new Date() })
    .where(and(eq(t.purchaseOrders.id, id), ne(t.purchaseOrders.status, 'cancelled')));
  await audit(tx, actor, {
    action: 'purchase_order.cancelled',
    entity: 'purchase_order',
    entityId: id,
    summary: `Cancelled ${poReference(order.number)}: ${reason}`,
  });
  return stockView(tx, actor, order.propertyId);
}
