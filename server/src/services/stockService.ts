import {
  can,
  formatMoney,
  newId,
  type deliveryBody,
  type StockCategory,
  type stockCountBody,
  type stockItemBody,
  type stockItemPatch,
  type StockMoveKind,
  type stockUseBody,
  type StockView,
  type supplierBody,
  type supplierPaymentBody,
  type supplierPatch,
} from '../contracts';
import { and, desc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, isDayClosed, settingsAt } from './context';
import { openShiftOf } from './folioService';
import { moneyAccount, post, reverse } from './ledger';
import { peopleWith, notifyPeople } from './notifyService';
import { onOrderAt, orderRow, ordersAt, poReference, refreshStatus } from './purchaseService';

/*
 * Stock in the books: what is on the shelf is an asset (Stock, 1300) at average cost.
 *   delivery         Dr Stock            Cr Suppliers owed (2100)
 *   paying supplier  Dr Suppliers owed   Cr cash, mobile money, card or bank
 *   used             Dr Cost of sales    Cr Stock
 *   spoilt / missing Dr Stock lost       Cr Stock    (a count that finds more: the reverse)
 */

const round3 = (n: number) => Math.round(n * 1000) / 1000;

async function quantities(tx: Tx, itemIds: string[]): Promise<Map<string, number>> {
  if (!itemIds.length) return new Map();
  const rows = await tx
    .select({ itemId: t.stockMoves.itemId, q: sql<number>`coalesce(sum(${t.stockMoves.quantity}), 0)::float8` })
    .from(t.stockMoves)
    .where(inArray(t.stockMoves.itemId, itemIds))
    .groupBy(t.stockMoves.itemId);
  return new Map(rows.map((r) => [r.itemId, round3(Number(r.q))]));
}

export async function stockView(tx: Tx, actor: Actor, propertyId: string): Promise<StockView> {
  assertCan(actor, 'stock:view', propertyId);
  const items = await tx
    .select()
    .from(t.stockItems)
    .where(eq(t.stockItems.propertyId, propertyId))
    .orderBy(t.stockItems.name);
  const q = await quantities(
    tx,
    items.map((i) => i.id),
  );
  const suppliers = await tx.select().from(t.suppliers).where(isNull(t.suppliers.archivedAt)).orderBy(t.suppliers.name);
  const delivered = await tx
    .select({ id: t.stockDeliveries.supplierId, n: sql<number>`coalesce(sum(${t.stockDeliveries.total}), 0)::float8` })
    .from(t.stockDeliveries)
    .groupBy(t.stockDeliveries.supplierId);
  const paid = await tx
    .select({
      id: t.supplierPayments.supplierId,
      n: sql<number>`coalesce(sum(${t.supplierPayments.amount}), 0)::float8`,
    })
    .from(t.supplierPayments)
    .where(isNull(t.supplierPayments.voidedAt))
    .groupBy(t.supplierPayments.supplierId);
  const moves = await tx
    .select()
    .from(t.stockMoves)
    .where(eq(t.stockMoves.propertyId, propertyId))
    .orderBy(desc(t.stockMoves.createdAt))
    .limit(60);
  const deliveries = moves.some((m) => m.deliveryId)
    ? await tx
        .select({ id: t.stockDeliveries.id, supplierId: t.stockDeliveries.supplierId })
        .from(t.stockDeliveries)
        .where(
          inArray(
            t.stockDeliveries.id,
            moves.map((m) => m.deliveryId).filter((x): x is string => !!x),
          ),
        )
    : [];
  const people = moves.length
    ? await tx
        .select({ id: t.users.id, name: t.users.name })
        .from(t.users)
        .where(inArray(t.users.id, [...new Set(moves.map((m) => m.byUserId))]))
    : [];
  const today = await businessDay(tx, actor, propertyId);
  const monthRows = await tx
    .select({ kind: t.stockMoves.kind, v: sql<number>`coalesce(sum(${t.stockMoves.value}), 0)::float8` })
    .from(t.stockMoves)
    .where(and(eq(t.stockMoves.propertyId, propertyId), gte(t.stockMoves.day, `${today.slice(0, 8)}01`)))
    .groupBy(t.stockMoves.kind);
  const month = (k: string) => Number(monthRows.find((r) => r.kind === k)?.v ?? 0);
  const onOrder = await onOrderAt(tx, propertyId);
  const orders = await ordersAt(tx, propertyId);
  const viewItems = items.map((i) => {
    const quantity = q.get(i.id) ?? 0;
    return {
      id: i.id,
      name: i.name,
      unit: i.unit,
      category: i.category as StockCategory,
      quantity,
      lowLevel: i.lowLevel,
      low: !i.archivedAt && i.lowLevel > 0 && quantity <= i.lowLevel,
      averageCost: i.averageCost,
      value: Math.round(quantity * i.averageCost),
      archived: i.archivedAt !== null,
      barcode: i.barcode,
      onOrder: onOrder.get(i.id) ?? 0,
    };
  });
  return {
    items: viewItems,
    suppliers: suppliers.map((s) => ({
      id: s.id,
      name: s.name,
      phone: s.phone,
      owed: Number(delivered.find((d) => d.id === s.id)?.n ?? 0) - Number(paid.find((p) => p.id === s.id)?.n ?? 0),
      notes: s.notes,
      openOrders: orders.filter(
        (o) => o.supplierId === s.id && (o.status === 'ordered' || o.status === 'partly_received'),
      ).length,
      bought: Number(delivered.find((d) => d.id === s.id)?.n ?? 0),
    })),
    moves: moves.map((m) => {
      const item = items.find((i) => i.id === m.itemId);
      const supplierId = deliveries.find((d) => d.id === m.deliveryId)?.supplierId;
      return {
        id: m.id,
        itemName: item?.name ?? '',
        unit: item?.unit ?? '',
        kind: m.kind as StockMoveKind,
        quantity: m.quantity,
        value: m.value,
        note: m.note,
        supplierName: supplierId ? (suppliers.find((s) => s.id === supplierId)?.name ?? null) : null,
        byName: people.find((p) => p.id === m.byUserId)?.name ?? 'Someone',
        createdAt: m.createdAt.toISOString(),
      };
    }),
    month: { received: month('receive'), used: -month('use'), lost: -(month('waste') + month('count')) },
    totalValue: viewItems.filter((i) => !i.archived).reduce((n, i) => n + i.value, 0),
    orders,
  };
}

/** A barcode belongs to one item at a property. */
async function barcodeFree(tx: Tx, propertyId: string, barcode: string | null | undefined, exceptId?: string) {
  if (!barcode) return;
  const [taken] = await tx
    .select({ id: t.stockItems.id, name: t.stockItems.name })
    .from(t.stockItems)
    .where(and(eq(t.stockItems.propertyId, propertyId), eq(t.stockItems.barcode, barcode)));
  if (taken && taken.id !== exceptId) fail('bad_request', { barcode: `${taken.name} already has this barcode` });
}

export async function addItem(tx: Tx, actor: Actor, body: z.infer<typeof stockItemBody>): Promise<StockView> {
  assertCan(actor, 'stock:manage', body.propertyId);
  await barcodeFree(tx, body.propertyId, body.barcode);
  await tx.insert(t.stockItems).values({ id: newId(), companyId: actor.companyId, ...body });
  return stockView(tx, actor, body.propertyId);
}

export async function updateItem(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof stockItemPatch>,
): Promise<StockView> {
  const [i] = await tx.select().from(t.stockItems).where(eq(t.stockItems.id, id));
  if (!i) fail('not_found');
  assertCan(actor, 'stock:manage', i.propertyId);
  await barcodeFree(tx, i.propertyId, body.barcode, i.id);
  const { archived, ...rest } = body;
  await tx
    .update(t.stockItems)
    .set({ ...rest, ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}) })
    .where(eq(t.stockItems.id, id));
  return stockView(tx, actor, i.propertyId);
}

export async function addSupplier(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  body: z.infer<typeof supplierBody>,
): Promise<StockView> {
  assertCan(actor, 'stock:manage', propertyId);
  await tx.insert(t.suppliers).values({
    id: newId(),
    companyId: actor.companyId,
    name: body.name,
    phone: body.phone ?? null,
    notes: body.notes ?? null,
  });
  return stockView(tx, actor, propertyId);
}

export async function updateSupplier(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  id: string,
  body: z.infer<typeof supplierPatch>,
): Promise<StockView> {
  assertCan(actor, 'stock:manage', propertyId);
  const [s] = await tx.select().from(t.suppliers).where(eq(t.suppliers.id, id));
  if (!s) fail('not_found');
  const { archived, ...rest } = body;
  await tx
    .update(t.suppliers)
    .set({ ...rest, ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}) })
    .where(eq(t.suppliers.id, id));
  return stockView(tx, actor, propertyId);
}

async function itemsAt(tx: Tx, propertyId: string, ids: string[]) {
  const rows = await tx
    .select()
    .from(t.stockItems)
    .where(inArray(t.stockItems.id, [...new Set(ids)]));
  if (rows.length !== new Set(ids).size || rows.some((r) => r.propertyId !== propertyId || r.archivedAt))
    fail('bad_request', { lines: 'An item is not in stock here' });
  return rows;
}

async function openDay(tx: Tx, actor: Actor, propertyId: string): Promise<string> {
  const day = await businessDay(tx, actor, propertyId);
  if (await isDayClosed(tx, propertyId, day)) fail('day_closed');
  return day;
}

/** A delivery: stock goes up, the average cost moves, the supplier is owed the total. */
export async function receive(tx: Tx, actor: Actor, body: z.infer<typeof deliveryBody>): Promise<StockView> {
  assertCan(actor, 'stock:receive', body.propertyId);
  const [again] = await tx
    .select({ id: t.stockDeliveries.id })
    .from(t.stockDeliveries)
    .where(eq(t.stockDeliveries.id, body.id));
  if (again) return stockView(tx, actor, body.propertyId);
  const [supplier] = await tx.select().from(t.suppliers).where(eq(t.suppliers.id, body.supplierId));
  if (!supplier || supplier.archivedAt) fail('not_found');
  const order = body.orderId ? await orderRow(tx, body.orderId, true) : null;
  if (order) {
    if (order.propertyId !== body.propertyId || order.supplierId !== supplier.id) fail('not_found');
    if (order.status === 'cancelled' || order.status === 'received')
      fail(
        'bad_request',
        undefined,
        `${poReference(order.number)} is ${order.status === 'cancelled' ? 'cancelled' : 'fully received'}.`,
      );
    const ordered = await tx
      .select({ itemId: t.purchaseOrderLines.itemId })
      .from(t.purchaseOrderLines)
      .where(eq(t.purchaseOrderLines.orderId, order.id));
    if (body.lines.some((l) => !ordered.some((o) => o.itemId === l.itemId)))
      fail('bad_request', { lines: `An item is not on ${poReference(order.number)}` });
  }
  const items = await itemsAt(
    tx,
    body.propertyId,
    body.lines.map((l) => l.itemId),
  );
  const day = await openDay(tx, actor, body.propertyId);
  const total = body.lines.reduce((n, l) => n + l.cost, 0);
  await tx.insert(t.stockDeliveries).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    supplierId: supplier.id,
    reference: body.reference ?? null,
    orderId: order?.id ?? null,
    total,
    currency: actor.company.currency,
    day,
    byUserId: actor.userId,
  });
  const before = await quantities(
    tx,
    items.map((i) => i.id),
  );
  for (const line of body.lines) {
    const item = items.find((i) => i.id === line.itemId)!;
    const had = Math.max(0, before.get(item.id) ?? 0);
    // Weighted average: what was there at its cost, plus what came at its cost.
    const average = Math.round((had * item.averageCost + line.cost) / (had + line.quantity));
    await tx.update(t.stockItems).set({ averageCost: average }).where(eq(t.stockItems.id, item.id));
    item.averageCost = average;
    before.set(item.id, had + line.quantity);
    await tx.insert(t.stockMoves).values({
      id: newId(),
      companyId: actor.companyId,
      propertyId: body.propertyId,
      itemId: item.id,
      kind: 'receive',
      quantity: line.quantity,
      value: line.cost,
      deliveryId: body.id,
      day,
      byUserId: actor.userId,
    });
  }
  await post(tx, {
    companyId: actor.companyId,
    propertyId: body.propertyId,
    day,
    source: 'stock_delivery',
    sourceId: body.id,
    memo: `Delivery from ${supplier.name}${order ? `, ${poReference(order.number)}` : ''}${body.reference ? ` (${body.reference})` : ''}`,
    currency: actor.company.currency,
    lines: [
      { account: 'inventory', debit: total },
      { account: 'suppliers', credit: total },
    ],
  });
  if (order) await refreshStatus(tx, order);
  return stockView(tx, actor, body.propertyId);
}

async function takeOut(
  tx: Tx,
  actor: Actor,
  item: typeof t.stockItems.$inferSelect,
  id: string,
  kind: 'use' | 'waste' | 'count',
  delta: number,
  day: string,
  note: string | null,
) {
  const value = Math.round(delta * item.averageCost);
  await tx.insert(t.stockMoves).values({
    id,
    companyId: actor.companyId,
    propertyId: item.propertyId,
    itemId: item.id,
    kind,
    quantity: round3(delta),
    value,
    note,
    day,
    byUserId: actor.userId,
  });
  if (value === 0) return;
  const expense = kind === 'use' ? 'costOfSales' : 'stockLoss';
  await post(tx, {
    companyId: actor.companyId,
    propertyId: item.propertyId,
    day,
    source: `stock_${kind}`,
    sourceId: id,
    memo: `${item.name}: ${kind === 'use' ? 'used' : kind === 'waste' ? 'spoilt or thrown away' : 'count difference'}`,
    currency: actor.company.currency,
    lines:
      value < 0
        ? [
            { account: expense, debit: -value },
            { account: 'inventory', credit: -value },
          ]
        : [
            { account: 'inventory', debit: value },
            { account: expense, credit: value },
          ],
  });
}

async function warnIfLow(tx: Tx, actor: Actor, item: typeof t.stockItems.$inferSelect, before: number, after: number) {
  if (!(item.lowLevel > 0 && before > item.lowLevel && after <= item.lowLevel)) return;
  const to = [
    ...new Set([
      ...(await peopleWith(tx, 'stock:manage', item.propertyId)),
      ...(await peopleWith(tx, 'stock:receive', item.propertyId)),
    ]),
  ];
  await notifyPeople(tx, actor, to, {
    propertyId: item.propertyId,
    kind: 'low_stock',
    title: `Low stock: ${item.name}`,
    body: `${round3(after)} ${item.unit} left (order at ${item.lowLevel}).`,
    link: '/stock',
  });
}

/** Stock used in the kitchen or bar, or spoilt. It can not go below zero. */
export async function useStock(tx: Tx, actor: Actor, body: z.infer<typeof stockUseBody>): Promise<StockView> {
  const [item] = await tx.select().from(t.stockItems).where(eq(t.stockItems.id, body.itemId)).for('update');
  if (!item || item.archivedAt) fail('not_found');
  assertCan(actor, 'stock:use', item.propertyId);
  const [again] = await tx.select({ id: t.stockMoves.id }).from(t.stockMoves).where(eq(t.stockMoves.id, body.id));
  if (again) return stockView(tx, actor, item.propertyId);
  const have = (await quantities(tx, [item.id])).get(item.id) ?? 0;
  if (body.quantity > have + 1e-9)
    fail('bad_request', {
      quantity: `Only ${have} ${item.unit} in stock. Record the delivery first, or count the stock.`,
    });
  const day = await openDay(tx, actor, item.propertyId);
  await takeOut(tx, actor, item, body.id, body.kind, -body.quantity, day, body.note ?? null);
  await warnIfLow(tx, actor, item, have, have - body.quantity);
  return stockView(tx, actor, item.propertyId);
}

/** A stock count: each difference against the books is recorded and valued, and audited. */
export async function countStock(tx: Tx, actor: Actor, body: z.infer<typeof stockCountBody>): Promise<StockView> {
  assertCan(actor, 'stock:count', body.propertyId);
  const [again] = await tx.select({ id: t.stockMoves.id }).from(t.stockMoves).where(eq(t.stockMoves.id, body.id));
  if (again) return stockView(tx, actor, body.propertyId);
  const items = await itemsAt(
    tx,
    body.propertyId,
    body.counts.map((c) => c.itemId),
  );
  const have = await quantities(
    tx,
    items.map((i) => i.id),
  );
  const day = await openDay(tx, actor, body.propertyId);
  let missing = 0;
  let first = true;
  for (const c of body.counts) {
    const item = items.find((i) => i.id === c.itemId)!;
    const delta = round3(c.quantity - (have.get(item.id) ?? 0));
    if (delta === 0) continue;
    // The first difference takes the count's own id, so sending the count twice records it once.
    await takeOut(tx, actor, item, first ? body.id : newId(), 'count', delta, day, body.note ?? null);
    first = false;
    if (delta < 0) missing += Math.round(-delta * item.averageCost);
    await warnIfLow(tx, actor, item, have.get(item.id) ?? 0, c.quantity);
  }
  if (!first)
    await audit(tx, actor, {
      action: 'stock.counted',
      entity: 'stock_count',
      entityId: body.id,
      summary: `Stock count: ${missing ? `${formatMoney(missing, actor.company.currency)} missing` : 'differences recorded'}`,
    });
  return stockView(tx, actor, body.propertyId);
}

/** Paying a supplier. Cash needs an open shift, like an expense. */
export async function paySupplier(tx: Tx, actor: Actor, body: z.infer<typeof supplierPaymentBody>): Promise<StockView> {
  assertCan(actor, 'money:expenses', body.propertyId);
  if (!can(actor.access, 'stock:view', body.propertyId)) fail('forbidden');
  const [again] = await tx
    .select({ id: t.supplierPayments.id })
    .from(t.supplierPayments)
    .where(eq(t.supplierPayments.id, body.id));
  if (again) return stockView(tx, actor, body.propertyId);
  const [supplier] = await tx.select().from(t.suppliers).where(eq(t.suppliers.id, body.supplierId));
  if (!supplier) fail('not_found');
  if (body.orderId) {
    const order = await orderRow(tx, body.orderId);
    if (order.propertyId !== body.propertyId || order.supplierId !== supplier.id) fail('not_found');
  }
  const day = await openDay(tx, actor, body.propertyId);
  const settings = await settingsAt(tx, actor, body.propertyId);
  const shift = await openShiftOf(tx, actor, body.propertyId);
  if (body.method === 'cash' && settings.cashShifts && !shift)
    fail('shift_required', undefined, 'Open your cash shift to pay a supplier in cash.');
  await tx.insert(t.supplierPayments).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    supplierId: supplier.id,
    orderId: body.orderId ?? null,
    amount: body.amount,
    method: body.method,
    shiftId: body.method === 'cash' ? (shift?.id ?? null) : null,
    note: body.note ?? null,
    day,
    currency: actor.company.currency,
    byUserId: actor.userId,
  });
  await post(tx, {
    companyId: actor.companyId,
    propertyId: body.propertyId,
    day,
    source: 'supplier_payment',
    sourceId: body.id,
    memo: `Paid ${supplier.name}`,
    currency: actor.company.currency,
    lines: [
      { account: 'suppliers', debit: body.amount },
      { account: moneyAccount(body.method), credit: body.amount },
    ],
  });
  await audit(tx, actor, {
    action: 'supplier.paid',
    entity: 'supplier_payment',
    entityId: body.id,
    summary: `Paid ${supplier.name} ${formatMoney(body.amount, actor.company.currency)} by ${body.method}`,
  });
  return stockView(tx, actor, body.propertyId);
}

export async function voidSupplierPayment(tx: Tx, actor: Actor, id: string, reason: string): Promise<StockView> {
  const [p] = await tx.select().from(t.supplierPayments).where(eq(t.supplierPayments.id, id)).for('update');
  if (!p) fail('not_found');
  assertCan(actor, 'money:shifts_all', p.propertyId);
  if (p.voidedAt) fail('already_voided');
  const day = await businessDay(tx, actor, p.propertyId);
  await tx
    .update(t.supplierPayments)
    .set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason })
    .where(eq(t.supplierPayments.id, id));
  await reverse(tx, id, day, `Supplier payment cancelled (${reason})`);
  await audit(tx, actor, {
    action: 'supplier.payment_voided',
    entity: 'supplier_payment',
    entityId: id,
    summary: `Cancelled a supplier payment of ${formatMoney(p.amount, p.currency)}: ${reason}`,
  });
  return stockView(tx, actor, p.propertyId);
}

/** Only the items at or below their order level, for the Today screen: two queries, not the whole stock view. */
export async function lowStockAt(
  tx: Tx,
  actor: Actor,
  propertyId: string,
): Promise<{ name: string; unit: string; quantity: number }[]> {
  assertCan(actor, 'stock:view', propertyId);
  const items = await tx
    .select({ id: t.stockItems.id, name: t.stockItems.name, unit: t.stockItems.unit, lowLevel: t.stockItems.lowLevel })
    .from(t.stockItems)
    .where(and(eq(t.stockItems.propertyId, propertyId), isNull(t.stockItems.archivedAt), gt(t.stockItems.lowLevel, 0)))
    .orderBy(t.stockItems.name);
  if (!items.length) return [];
  const q = await quantities(
    tx,
    items.map((i) => i.id),
  );
  return items
    .map((i) => ({ name: i.name, unit: i.unit, quantity: q.get(i.id) ?? 0, lowLevel: i.lowLevel }))
    .filter((i) => i.quantity <= i.lowLevel)
    .map(({ name, unit, quantity }) => ({ name, unit, quantity }));
}
