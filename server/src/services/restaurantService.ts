import {
  can,
  canSomewhere,
  newId,
  type MenuStation,
  type MenuView,
  type OrderLineStatus,
  type OrderService,
  type OrderStatus,
  type OrderView,
  type Settings,
} from '@gh/contracts';
import type {
  menuCategoryBody,
  menuItemBody,
  menuItemPatchBody,
  orderBody,
  orderLineInput,
  paymentBody,
} from '@gh/contracts';
import type { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay, settingsAt, vatFor } from './context';
import { addChargeLine, nextCounter, recordPayment } from './folioService';
import { post } from './ledger';
import { getStayRow } from './stayService';
import { photoToken } from './views';

/**
 * The restaurant: a menu, orders, kitchen tickets, and paying for an order or putting it
 * on a guest's room bill. Prices are copied onto each order line when it is ordered.
 */

// ---------------------------------------------------------------- menu

export async function getMenu(tx: Tx, actor: Actor): Promise<MenuView> {
  if (
    !['restaurant:menu', 'restaurant:order', 'restaurant:kitchen'].some((p) =>
      canSomewhere(actor.access, p as 'restaurant:menu'),
    )
  )
    fail('forbidden');
  const categories = await tx
    .select()
    .from(t.menuCategories)
    .where(isNull(t.menuCategories.archivedAt))
    .orderBy(asc(t.menuCategories.sortOrder), asc(t.menuCategories.createdAt));
  const items = await tx
    .select()
    .from(t.menuItems)
    .where(isNull(t.menuItems.archivedAt))
    .orderBy(asc(t.menuItems.name));
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder })),
    items: items.map((i) => ({
      id: i.id,
      categoryId: i.categoryId,
      name: i.name,
      description: i.description,
      price: i.price,
      station: i.station as MenuStation,
      kind: i.kind as 'food' | 'drink',
      available: i.available,
      photo: photoToken(i.photoKey),
      archivedAt: null,
    })),
  };
}

export async function saveCategory(
  tx: Tx,
  actor: Actor,
  body: z.infer<typeof menuCategoryBody>,
  id?: string,
): Promise<MenuView> {
  assertCan(actor, 'restaurant:menu');
  if (id) {
    const [c] = await tx.select().from(t.menuCategories).where(eq(t.menuCategories.id, id));
    if (!c) fail('not_found');
    await tx
      .update(t.menuCategories)
      .set({ name: body.name, ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}) })
      .where(eq(t.menuCategories.id, id));
  } else {
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(t.menuCategories);
    await tx.insert(t.menuCategories).values({
      id: body.id ?? newId(),
      companyId: actor.companyId,
      name: body.name,
      sortOrder: body.sortOrder ?? count?.n ?? 0,
    });
  }
  return getMenu(tx, actor);
}

export async function archiveCategory(tx: Tx, actor: Actor, id: string): Promise<MenuView> {
  assertCan(actor, 'restaurant:menu');
  const [item] = await tx
    .select({ id: t.menuItems.id })
    .from(t.menuItems)
    .where(and(eq(t.menuItems.categoryId, id), isNull(t.menuItems.archivedAt)))
    .limit(1);
  if (item) fail('bad_request', { category: 'Move or remove its dishes first' });
  await tx.update(t.menuCategories).set({ archivedAt: new Date() }).where(eq(t.menuCategories.id, id));
  return getMenu(tx, actor);
}

export async function createItem(tx: Tx, actor: Actor, body: z.infer<typeof menuItemBody>): Promise<MenuView> {
  assertCan(actor, 'restaurant:menu');
  const [c] = await tx.select().from(t.menuCategories).where(eq(t.menuCategories.id, body.categoryId));
  if (!c) fail('bad_request', { categoryId: 'Choose a category' });
  const id = body.id ?? newId();
  await tx.insert(t.menuItems).values({
    id,
    companyId: actor.companyId,
    categoryId: body.categoryId,
    name: body.name,
    description: body.description ?? null,
    price: body.price,
    station: body.station,
    kind: body.kind,
    available: body.available,
  });
  await audit(tx, actor, {
    action: 'menu.added',
    entity: 'menu_item',
    entityId: id,
    summary: `"${body.name}" added to the menu at ${body.price}`,
  });
  return getMenu(tx, actor);
}

export async function updateItem(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof menuItemPatchBody>,
  archived?: boolean,
): Promise<MenuView> {
  // Marking a dish sold out is part of taking orders; changing it needs the menu right.
  const onlyAvailability = Object.keys(body).every((k) => k === 'available') && archived === undefined;
  if (onlyAvailability) {
    if (!canSomewhere(actor.access, 'restaurant:order') && !can(actor.access, 'restaurant:menu')) fail('forbidden');
  } else assertCan(actor, 'restaurant:menu');
  const [item] = await tx.select().from(t.menuItems).where(eq(t.menuItems.id, id));
  if (!item) fail('not_found');
  await tx
    .update(t.menuItems)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.price !== undefined ? { price: body.price } : {}),
      ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
      ...(body.station !== undefined ? { station: body.station } : {}),
      ...(body.kind !== undefined ? { kind: body.kind } : {}),
      ...(body.available !== undefined ? { available: body.available } : {}),
      ...(archived ? { archivedAt: new Date() } : {}),
      updatedAt: new Date(),
    })
    .where(eq(t.menuItems.id, id));
  if (body.price !== undefined && body.price !== item.price) {
    await audit(tx, actor, {
      action: 'menu.price',
      entity: 'menu_item',
      entityId: id,
      summary: `"${item.name}" price changed from ${item.price} to ${body.price}`,
    });
  }
  return getMenu(tx, actor);
}

// ---------------------------------------------------------------- orders

type OrderRow = typeof t.orders.$inferSelect;

async function orderRow(tx: Tx, id: string, lock = false): Promise<OrderRow> {
  const q = tx.select().from(t.orders).where(eq(t.orders.id, id));
  const [o] = lock ? await q.for('update') : await q;
  if (!o) fail('not_found');
  return o;
}

function serviceFeeFor(settings: Settings, service: OrderService, subtotal: number): number {
  if (service !== 'room' || subtotal <= 0) return 0;
  if (settings.roomServiceFeeKind === 'fixed') return settings.roomServiceFee;
  if (settings.roomServiceFeeKind === 'percent') return Math.round((subtotal * settings.roomServiceFee) / 100);
  return 0;
}

export async function orderViews(tx: Tx, rows: OrderRow[]): Promise<OrderView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const lines = await tx
    .select()
    .from(t.orderLines)
    .where(inArray(t.orderLines.orderId, ids))
    .orderBy(asc(t.orderLines.createdAt));
  const paid = await tx
    .select({ orderId: t.payments.orderId, total: sql<number>`sum(${t.payments.amount})::float8` })
    .from(t.payments)
    .where(and(inArray(t.payments.orderId, ids), isNull(t.payments.voidedAt)))
    .groupBy(t.payments.orderId);
  const stayIds = rows.map((r) => r.stayId).filter((x): x is string => Boolean(x));
  const stays = stayIds.length
    ? await tx
        .select({ id: t.stays.id, room: t.rooms.number, guest: t.guests.fullName })
        .from(t.stays)
        .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
        .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
        .where(inArray(t.stays.id, stayIds))
    : [];
  const userIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => Boolean(x)))];
  const users = userIds.length
    ? await tx.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, userIds))
    : [];
  return rows.map((o) => {
    const mine = lines.filter((l) => l.orderId === o.id);
    const subtotal = mine.filter((l) => l.status !== 'void').reduce((s, l) => s + l.quantity * l.unitPrice, 0);
    const stay = stays.find((s) => s.id === o.stayId);
    return {
      id: o.id,
      number: o.number,
      propertyId: o.propertyId,
      service: o.service as OrderService,
      stayId: o.stayId,
      roomNumber: stay?.room ?? null,
      guestName: stay?.guest ?? null,
      tableLabel: o.tableLabel,
      status: o.status as OrderStatus,
      lines: mine.map((l) => ({
        id: l.id,
        menuItemId: l.menuItemId,
        name: l.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        amount: l.quantity * l.unitPrice,
        note: l.note,
        station: l.station as MenuStation,
        status: l.status as OrderLineStatus,
        sentAt: l.sentAt?.toISOString() ?? null,
      })),
      serviceFee: o.serviceFee,
      total: subtotal + o.serviceFee,
      paid: Number(paid.find((p) => p.orderId === o.id)?.total ?? 0),
      createdAt: o.createdAt.toISOString(),
      createdByName: users.find((u) => u.id === o.createdBy)?.name ?? null,
    };
  });
}

async function oneOrder(tx: Tx, id: string): Promise<OrderView> {
  return (await orderViews(tx, [await orderRow(tx, id)]))[0]!;
}

async function addLines(
  tx: Tx,
  actor: Actor,
  order: OrderRow,
  lines: z.infer<typeof orderLineInput>[],
  send: boolean,
): Promise<void> {
  const itemIds = [...new Set(lines.map((l) => l.menuItemId))];
  const items = await tx
    .select()
    .from(t.menuItems)
    .where(and(inArray(t.menuItems.id, itemIds), isNull(t.menuItems.archivedAt)));
  for (const line of lines) {
    const [again] = await tx.select({ id: t.orderLines.id }).from(t.orderLines).where(eq(t.orderLines.id, line.id));
    if (again) continue;
    const item = items.find((i) => i.id === line.menuItemId);
    if (!item) fail('bad_request', { lines: 'A dish on this order is no longer on the menu' });
    if (!item.available) fail('bad_request', { lines: `${item.name} is sold out` });
    await tx.insert(t.orderLines).values({
      id: line.id,
      companyId: actor.companyId,
      orderId: order.id,
      menuItemId: item.id,
      name: item.name,
      kind: item.kind,
      station: item.station,
      quantity: line.quantity,
      unitPrice: item.price,
      note: line.note ?? null,
      status: send ? 'sent' : 'new',
      sentAt: send ? new Date() : null,
    });
  }
}

async function refreshFee(tx: Tx, actor: Actor, order: OrderRow): Promise<void> {
  const settings = await settingsAt(tx, actor, order.propertyId);
  const [sum] = await tx
    .select({ s: sql<number>`coalesce(sum(${t.orderLines.quantity} * ${t.orderLines.unitPrice}), 0)::float8` })
    .from(t.orderLines)
    .where(and(eq(t.orderLines.orderId, order.id), ne(t.orderLines.status, 'void')));
  const fee = serviceFeeFor(settings, order.service as OrderService, Number(sum?.s ?? 0));
  if (fee !== order.serviceFee) await tx.update(t.orders).set({ serviceFee: fee }).where(eq(t.orders.id, order.id));
}

export async function createOrder(tx: Tx, actor: Actor, body: z.infer<typeof orderBody>): Promise<OrderView> {
  assertCan(actor, 'restaurant:order', body.propertyId);
  const [again] = await tx.select({ id: t.orders.id }).from(t.orders).where(eq(t.orders.id, body.id));
  if (again) return oneOrder(tx, body.id);
  const settings = await settingsAt(tx, actor, body.propertyId);
  if (body.service === 'room') {
    if (!settings.mealsInRooms) fail('meals_in_rooms_off');
    if (!body.stayId) fail('bad_request', { stayId: 'Choose the room' });
  }
  if (body.stayId) {
    const stay = await getStayRow(tx, body.stayId);
    if (stay.propertyId !== body.propertyId || stay.status !== 'in_house')
      fail('bad_request', { stayId: 'Choose a guest who is staying now' });
  }
  const number = await nextCounter(tx, actor.companyId, 'order');
  await tx.insert(t.orders).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    number,
    service: body.service,
    stayId: body.stayId ?? null,
    tableLabel: body.tableLabel ?? null,
    day: await businessDay(tx, actor, body.propertyId),
    createdBy: actor.userId,
  });
  const order = await orderRow(tx, body.id);
  await addLines(tx, actor, order, body.lines, body.sendToKitchen);
  await refreshFee(tx, actor, order);
  return oneOrder(tx, body.id);
}

export async function addToOrder(
  tx: Tx,
  actor: Actor,
  id: string,
  lines: z.infer<typeof orderLineInput>[],
  send: boolean,
): Promise<OrderView> {
  const order = await orderRow(tx, id, true);
  assertCan(actor, 'restaurant:order', order.propertyId);
  if (order.status !== 'open') fail('order_closed');
  await addLines(tx, actor, order, lines, send);
  await refreshFee(tx, actor, order);
  return oneOrder(tx, id);
}

export async function sendOrder(tx: Tx, actor: Actor, id: string): Promise<OrderView> {
  const order = await orderRow(tx, id, true);
  assertCan(actor, 'restaurant:order', order.propertyId);
  if (order.status !== 'open') fail('order_closed');
  await tx
    .update(t.orderLines)
    .set({ status: 'sent', sentAt: new Date() })
    .where(and(eq(t.orderLines.orderId, id), eq(t.orderLines.status, 'new')));
  return oneOrder(tx, id);
}

export async function setLineStatus(
  tx: Tx,
  actor: Actor,
  lineId: string,
  status: 'ready' | 'served',
): Promise<OrderView> {
  const [line] = await tx.select().from(t.orderLines).where(eq(t.orderLines.id, lineId)).for('update');
  if (!line) fail('not_found');
  const order = await orderRow(tx, line.orderId);
  if (status === 'ready') assertCan(actor, 'restaurant:kitchen', order.propertyId);
  else if (!can(actor.access, 'restaurant:order', order.propertyId))
    assertCan(actor, 'restaurant:kitchen', order.propertyId);
  if (line.status === 'void') fail('already_voided');
  await tx
    .update(t.orderLines)
    .set({ status, ...(status === 'ready' ? { readyAt: new Date() } : { servedAt: new Date() }) })
    .where(eq(t.orderLines.id, lineId));
  return oneOrder(tx, line.orderId);
}

export async function voidLine(tx: Tx, actor: Actor, lineId: string, reason: string): Promise<OrderView> {
  const [line] = await tx.select().from(t.orderLines).where(eq(t.orderLines.id, lineId)).for('update');
  if (!line) fail('not_found');
  const order = await orderRow(tx, line.orderId, true);
  if (order.status !== 'open') fail('order_closed');
  // Taking back something the kitchen has not seen is fine; after that it needs the right.
  assertCan(actor, line.status === 'new' ? 'restaurant:order' : 'restaurant:void', order.propertyId);
  if (line.status === 'void') fail('already_voided');
  await tx.update(t.orderLines).set({ status: 'void', voidReason: reason }).where(eq(t.orderLines.id, lineId));
  if (line.status !== 'new') {
    await audit(tx, actor, {
      action: 'order.line_voided',
      entity: 'order',
      entityId: order.id,
      summary: `Order ${order.number}: ${line.quantity} × ${line.name} cancelled: ${reason}`,
    });
  }
  await refreshFee(tx, actor, order);
  return oneOrder(tx, order.id);
}

export async function cancelOrder(tx: Tx, actor: Actor, id: string, reason: string): Promise<OrderView> {
  const order = await orderRow(tx, id, true);
  if (order.status !== 'open') fail('order_closed');
  const view = await oneOrder(tx, id);
  const sent = view.lines.some((l) => l.status !== 'new' && l.status !== 'void');
  assertCan(actor, sent ? 'restaurant:void' : 'restaurant:order', order.propertyId);
  if (view.paid > 0) fail('bad_request', { order: 'This order has payments. Cancel them first.' });
  await tx
    .update(t.orderLines)
    .set({ status: 'void', voidReason: reason })
    .where(and(eq(t.orderLines.orderId, id), ne(t.orderLines.status, 'void')));
  await tx
    .update(t.orders)
    .set({ status: 'cancelled', cancelReason: reason, closedAt: new Date(), serviceFee: 0 })
    .where(eq(t.orders.id, id));
  await audit(tx, actor, {
    action: 'order.cancelled',
    entity: 'order',
    entityId: id,
    summary: `Order ${order.number} cancelled: ${reason}`,
  });
  return oneOrder(tx, id);
}

/** Puts an open order on a staying guest's bill, one line per dish. */
export async function chargeOrderToRoom(tx: Tx, actor: Actor, id: string, stayId: string): Promise<OrderView> {
  const order = await orderRow(tx, id, true);
  assertCan(actor, 'restaurant:order', order.propertyId);
  assertCan(actor, 'frontdesk:charge', order.propertyId);
  if (order.status !== 'open') fail('order_closed');
  const settings = await settingsAt(tx, actor, order.propertyId);
  if (!settings.chargeMealsToRoom) fail('charge_to_room_off');
  const stay = await getStayRow(tx, stayId, true);
  if (stay.propertyId !== order.propertyId || stay.status !== 'in_house')
    fail('bad_request', { stayId: 'Choose a guest who is staying now' });
  const view = await oneOrder(tx, id);
  if (view.paid > 0) fail('bad_request', { order: 'Part of this order is paid. Take the rest as a payment.' });
  const live = view.lines.filter((l) => l.status !== 'void');
  if (!live.length) fail('order_empty');
  for (const line of live) {
    const [row] = await tx.select({ kind: t.orderLines.kind }).from(t.orderLines).where(eq(t.orderLines.id, line.id));
    await addChargeLine(tx, actor, stay, {
      kind: row!.kind === 'drink' ? 'drink' : 'food',
      description: `${line.name}${line.quantity > 1 ? ` × ${line.quantity}` : ''} (order ${order.number})`,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      orderId: order.id,
      settings,
    });
  }
  if (view.serviceFee > 0) {
    await addChargeLine(tx, actor, stay, {
      kind: 'room_service',
      description: `Room service fee (order ${order.number})`,
      quantity: 1,
      unitPrice: view.serviceFee,
      orderId: order.id,
      settings,
    });
  }
  await tx.update(t.orders).set({ status: 'charged', stayId, closedAt: new Date() }).where(eq(t.orders.id, id));
  return oneOrder(tx, id);
}

/** A payment on an order. When the order is fully paid it closes and its sale is posted. */
export async function payOrder(tx: Tx, actor: Actor, body: z.infer<typeof paymentBody>): Promise<OrderView> {
  const order = await orderRow(tx, body.orderId!, true);
  if (order.status !== 'open') fail('order_closed');
  const before = await oneOrder(tx, order.id);
  if (!before.lines.some((l) => l.status !== 'void')) fail('order_empty');
  const due = before.total - before.paid;
  if (body.amount > due) fail('overpayment');
  await recordPayment(tx, actor, {
    id: body.id,
    propertyId: order.propertyId,
    orderId: order.id,
    method: body.method,
    amount: body.amount,
    reference: body.reference,
    currency: actor.company.currency,
    memo: `Payment for order ${order.number}`,
  });
  if (body.amount === due) await closePaidOrder(tx, actor, order, before);
  return oneOrder(tx, order.id);
}

async function closePaidOrder(tx: Tx, actor: Actor, order: OrderRow, view: OrderView): Promise<void> {
  const settings = await settingsAt(tx, actor, order.propertyId);
  const lines = await tx
    .select()
    .from(t.orderLines)
    .where(and(eq(t.orderLines.orderId, order.id), ne(t.orderLines.status, 'void')));
  const food =
    lines.filter((l) => l.kind !== 'drink').reduce((s, l) => s + l.quantity * l.unitPrice, 0) + view.serviceFee;
  const drink = lines.filter((l) => l.kind === 'drink').reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const vatFood = vatFor(actor, settings, food);
  const vatDrink = vatFor(actor, settings, drink);
  const day = await businessDay(tx, actor, order.propertyId);
  await post(tx, {
    companyId: actor.companyId,
    propertyId: order.propertyId,
    day,
    source: 'order',
    sourceId: order.id,
    memo: `Restaurant order ${order.number}`,
    currency: actor.company.currency,
    lines: [
      { account: 'guests', debit: food + drink },
      { account: 'foodIncome', credit: food - vatFood },
      { account: 'drinkIncome', credit: drink - vatDrink },
      { account: 'vat', credit: vatFood + vatDrink },
    ],
  });
  await tx.update(t.orders).set({ status: 'paid', closedAt: new Date(), day }).where(eq(t.orders.id, order.id));
}

export async function listOrders(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  scope: 'open' | 'today' | 'kitchen',
): Promise<OrderView[]> {
  if (scope === 'kitchen') assertCan(actor, 'restaurant:kitchen', propertyId);
  else if (!can(actor.access, 'restaurant:order', propertyId)) assertCan(actor, 'restaurant:kitchen', propertyId);
  const day = await businessDay(tx, actor, propertyId);
  const rows = await tx
    .select()
    .from(t.orders)
    .where(
      and(
        eq(t.orders.propertyId, propertyId),
        scope === 'open' ? eq(t.orders.status, 'open') : eq(t.orders.day, day),
        ...(scope === 'kitchen' ? [ne(t.orders.status, 'cancelled')] : []),
      ),
    )
    .orderBy(scope === 'today' ? desc(t.orders.createdAt) : asc(t.orders.createdAt))
    .limit(200);
  const views = await orderViews(tx, rows);
  if (scope !== 'kitchen') return views;
  // The kitchen sees only orders with something still to make or serve.
  return views
    .map((o) => ({ ...o, lines: o.lines.filter((l) => l.status === 'sent' || l.status === 'ready') }))
    .filter((o) => o.lines.length > 0);
}
