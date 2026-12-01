import {
  can,
  LAUNDRY_NEXT,
  LAUNDRY_STATUS_LABEL,
  LINEN_MOVE_LABEL,
  newId,
  type laundryPriceBody,
  type laundryPricePatch,
  type LaundryStatus,
  type laundryTicketBody,
  type LaundryTicketView,
  type LaundryView,
  type linenItemBody,
  type linenMoveBody,
  type LinenItemView,
} from '@gh/contracts';
import { and, asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { settingsAt } from './context';
import { addChargeLine, nextCounter, voidCharge } from './folioService';
import { notify } from './notifyService';
import { getStayRow } from './stayService';

type TicketRow = typeof t.laundryTickets.$inferSelect;
const ENDED: LaundryStatus[] = ['returned', 'cancelled'];

const maySee = (a: Actor, p: string) =>
  can(a.access, 'laundry:take', p) ||
  can(a.access, 'laundry:work', p) ||
  can(a.access, 'laundry:prices', p) ||
  can(a.access, 'laundry:linen', p);

async function ticketViews(tx: Tx, rows: TicketRow[]): Promise<LaundryTicketView[]> {
  if (!rows.length) return [];
  const lines = await tx
    .select()
    .from(t.laundryLines)
    .where(
      inArray(
        t.laundryLines.ticketId,
        rows.map((r) => r.id),
      ),
    );
  const stays = await tx
    .select({ id: t.stays.id, guestId: t.stays.guestId, roomId: t.stays.roomId })
    .from(t.stays)
    .where(
      inArray(
        t.stays.id,
        rows.map((r) => r.stayId),
      ),
    );
  const guests = stays.length
    ? await tx
        .select({ id: t.guests.id, name: t.guests.fullName })
        .from(t.guests)
        .where(
          inArray(
            t.guests.id,
            stays.map((s) => s.guestId),
          ),
        )
    : [];
  const rooms = stays.length
    ? await tx
        .select({ id: t.rooms.id, number: t.rooms.number })
        .from(t.rooms)
        .where(
          inArray(
            t.rooms.id,
            stays.map((s) => s.roomId),
          ),
        )
    : [];
  const people = await tx
    .select({ id: t.users.id, name: t.users.name })
    .from(t.users)
    .where(inArray(t.users.id, [...new Set(rows.map((r) => r.createdBy))]));
  return rows.map((r) => {
    const stay = stays.find((s) => s.id === r.stayId);
    return {
      id: r.id,
      number: r.number,
      propertyId: r.propertyId,
      stayId: r.stayId,
      guestName: guests.find((g) => g.id === stay?.guestId)?.name ?? 'Guest',
      roomNumber: rooms.find((x) => x.id === stay?.roomId)?.number ?? '',
      status: r.status as LaundryStatus,
      express: r.express,
      lines: lines
        .filter((l) => l.ticketId === r.id)
        .map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount })),
      total: r.total,
      currency: r.currency,
      notes: r.notes,
      createdByName: people.find((p) => p.id === r.createdBy)?.name ?? 'Someone',
      createdAt: r.createdAt.toISOString(),
      returnedAt: r.returnedAt?.toISOString() ?? null,
    };
  });
}

async function linenView(tx: Tx, propertyId: string): Promise<LinenItemView[]> {
  const items = await tx
    .select()
    .from(t.linenItems)
    .where(eq(t.linenItems.propertyId, propertyId))
    .orderBy(asc(t.linenItems.name));
  if (!items.length) return [];
  const sums = await tx
    .select({
      itemId: t.linenMoves.itemId,
      shelf: sql<number>`coalesce(sum(${t.linenMoves.shelf}), 0)::int`,
      laundry: sql<number>`coalesce(sum(${t.linenMoves.laundry}), 0)::int`,
      lastCount: sql<Date | null>`max(case when ${t.linenMoves.kind} = 'count' then ${t.linenMoves.createdAt} end)`,
    })
    .from(t.linenMoves)
    .where(
      inArray(
        t.linenMoves.itemId,
        items.map((i) => i.id),
      ),
    )
    .groupBy(t.linenMoves.itemId);
  return items.map((i) => {
    const s = sums.find((x) => x.itemId === i.id);
    const shelf = Number(s?.shelf ?? 0);
    const laundry = Number(s?.laundry ?? 0);
    return {
      id: i.id,
      name: i.name,
      par: i.par,
      onShelf: shelf,
      atLaundry: laundry,
      owned: shelf + laundry,
      lastCountAt: s?.lastCount ? new Date(s.lastCount).toISOString() : null,
    };
  });
}

export async function laundryView(tx: Tx, actor: Actor, propertyId: string): Promise<LaundryView> {
  if (!maySee(actor, propertyId)) fail('forbidden');
  const open = await tx
    .select()
    .from(t.laundryTickets)
    .where(and(eq(t.laundryTickets.propertyId, propertyId), notInArray(t.laundryTickets.status, ENDED)))
    .orderBy(asc(t.laundryTickets.createdAt));
  const ended = await tx
    .select()
    .from(t.laundryTickets)
    .where(and(eq(t.laundryTickets.propertyId, propertyId), inArray(t.laundryTickets.status, ENDED)))
    .orderBy(desc(t.laundryTickets.updatedAt))
    .limit(30);
  const prices = await tx
    .select()
    .from(t.laundryPrices)
    .where(eq(t.laundryPrices.propertyId, propertyId))
    .orderBy(asc(t.laundryPrices.name));
  const settings = await settingsAt(tx, actor, propertyId);
  return {
    tickets: await ticketViews(tx, [...open.sort((a, b) => Number(b.express) - Number(a.express)), ...ended]),
    prices: prices
      .filter((p) => !p.archivedAt || can(actor.access, 'laundry:prices', propertyId))
      .map((p) => ({ id: p.id, name: p.name, price: p.price, archived: p.archivedAt !== null })),
    linen: can(actor.access, 'laundry:linen', propertyId) ? await linenView(tx, propertyId) : null,
    expressPercent: settings.laundryExpressPercent,
  };
}

export async function addPrice(tx: Tx, actor: Actor, body: z.infer<typeof laundryPriceBody>): Promise<LaundryView> {
  assertCan(actor, 'laundry:prices', body.propertyId);
  const id = newId();
  await tx
    .insert(t.laundryPrices)
    .values({ id, companyId: actor.companyId, propertyId: body.propertyId, name: body.name, price: body.price });
  await audit(tx, actor, {
    action: 'laundry.price_added',
    entity: 'laundry_price',
    entityId: id,
    summary: `Laundry price: ${body.name} ${body.price}`,
  });
  return laundryView(tx, actor, body.propertyId);
}

export async function updatePrice(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof laundryPricePatch>,
): Promise<LaundryView> {
  const [p] = await tx.select().from(t.laundryPrices).where(eq(t.laundryPrices.id, id));
  if (!p) fail('not_found');
  assertCan(actor, 'laundry:prices', p.propertyId);
  await tx
    .update(t.laundryPrices)
    .set({
      ...(body.name ? { name: body.name } : {}),
      ...(body.price !== undefined ? { price: body.price } : {}),
      ...(body.archived !== undefined ? { archivedAt: body.archived ? new Date() : null } : {}),
    })
    .where(eq(t.laundryPrices.id, id));
  await audit(tx, actor, {
    action: 'laundry.price_changed',
    entity: 'laundry_price',
    entityId: id,
    summary: `Laundry price "${p.name}": ${body.archived ? 'removed' : `${p.price} to ${body.price ?? p.price}`}`,
  });
  return laundryView(tx, actor, p.propertyId);
}

/** Takes a guest's laundry: prices from the list, charged to the room bill at once. */
export async function takeLaundry(tx: Tx, actor: Actor, body: z.infer<typeof laundryTicketBody>): Promise<LaundryView> {
  const stay = await getStayRow(tx, body.stayId, true);
  assertCan(actor, 'laundry:take', stay.propertyId);
  const [again] = await tx.select().from(t.laundryTickets).where(eq(t.laundryTickets.id, body.id));
  if (again) return laundryView(tx, actor, again.propertyId);
  if (stay.status !== 'in_house') fail('stay_wrong_status');
  const priceIds = [...new Set(body.lines.map((l) => l.priceId))];
  const prices = await tx
    .select()
    .from(t.laundryPrices)
    .where(and(inArray(t.laundryPrices.id, priceIds), eq(t.laundryPrices.propertyId, stay.propertyId)));
  if (prices.length !== priceIds.length || prices.some((p) => p.archivedAt))
    fail('bad_request', { lines: 'An item is no longer on the price list' });
  const settings = await settingsAt(tx, actor, stay.propertyId);
  const unitOf = (price: number) =>
    body.express ? Math.round((price * (100 + settings.laundryExpressPercent)) / 100) : price;
  const lines = body.lines.map((l) => {
    const p = prices.find((x) => x.id === l.priceId)!;
    const unitPrice = unitOf(p.price);
    return { name: p.name, quantity: l.quantity, unitPrice, amount: unitPrice * l.quantity };
  });
  const listTotal = lines.reduce((n, l) => n + l.amount, 0);
  const number = `L-${String(await nextCounter(tx, actor.companyId, 'laundry')).padStart(4, '0')}`;
  const pieces = lines.reduce((n, l) => n + l.quantity, 0);
  const chargeId = newId();
  await addChargeLine(tx, actor, stay, {
    id: chargeId,
    kind: 'laundry',
    description: `Laundry ${number}: ${pieces} ${pieces === 1 ? 'piece' : 'pieces'}${body.express ? ', same day' : ''}`,
    quantity: 1,
    unitPrice: listTotal,
    settings,
  });
  const [charge] = await tx.select({ amount: t.charges.amount }).from(t.charges).where(eq(t.charges.id, chargeId));
  await tx.insert(t.laundryTickets).values({
    id: body.id,
    companyId: actor.companyId,
    propertyId: stay.propertyId,
    number,
    stayId: stay.id,
    express: body.express,
    notes: body.notes ?? null,
    total: charge?.amount ?? listTotal,
    currency: stay.currency,
    chargeId,
    createdBy: actor.userId,
  });
  await tx
    .insert(t.laundryLines)
    .values(lines.map((l) => ({ id: newId(), companyId: actor.companyId, ticketId: body.id, ...l })));
  return laundryView(tx, actor, stay.propertyId);
}

/** Moves a ticket one step on (washing, ready, returned), or cancels it with its charge. */
export async function setLaundryStatus(
  tx: Tx,
  actor: Actor,
  id: string,
  status: LaundryStatus,
  reason: string | undefined,
): Promise<LaundryView> {
  const [ticket] = await tx.select().from(t.laundryTickets).where(eq(t.laundryTickets.id, id)).for('update');
  if (!ticket || !maySee(actor, ticket.propertyId)) fail('not_found');
  const from = ticket.status as LaundryStatus;
  if (from === status) return laundryView(tx, actor, ticket.propertyId);
  if (status === 'cancelled') {
    if (from === 'returned') fail('bad_request', { status: 'Returned laundry can not be cancelled' });
    if (!reason) fail('bad_request', { reason: 'Say why the laundry is cancelled' });
    // Cancelling takes the charge off the bill: the same rule as cancelling any charge.
    if (ticket.chargeId) await voidCharge(tx, actor, ticket.chargeId, `Laundry ${ticket.number} cancelled: ${reason}`);
    else assertCan(actor, 'frontdesk:void_charge', ticket.propertyId);
  } else {
    if (LAUNDRY_NEXT[from] !== status)
      fail('bad_request', {
        status: `Laundry that is ${LAUNDRY_STATUS_LABEL[from].toLowerCase()} can not become ${LAUNDRY_STATUS_LABEL[status].toLowerCase()}`,
      });
    const may =
      status === 'returned'
        ? can(actor.access, 'laundry:work', ticket.propertyId) || can(actor.access, 'laundry:take', ticket.propertyId)
        : can(actor.access, 'laundry:work', ticket.propertyId);
    if (!may) fail('forbidden');
  }
  await tx
    .update(t.laundryTickets)
    .set({ status, updatedAt: new Date(), ...(status === 'returned' ? { returnedAt: new Date() } : {}) })
    .where(eq(t.laundryTickets.id, id));
  if (status === 'ready') {
    const [v] = await ticketViews(tx, [ticket]);
    await notify(tx, actor, {
      permission: 'frontdesk:checkin',
      propertyId: ticket.propertyId,
      kind: 'laundry',
      title: `Laundry ready for room ${v!.roomNumber}`,
      body: `${ticket.number} for ${v!.guestName} can be taken up.`,
      link: '/laundry',
    });
  }
  return laundryView(tx, actor, ticket.propertyId);
}

export async function addLinenItem(tx: Tx, actor: Actor, body: z.infer<typeof linenItemBody>): Promise<LaundryView> {
  assertCan(actor, 'laundry:linen', body.propertyId);
  await tx
    .insert(t.linenItems)
    .values({ id: newId(), companyId: actor.companyId, propertyId: body.propertyId, name: body.name, par: body.par });
  return laundryView(tx, actor, body.propertyId);
}

/** Records a movement of linen. Numbers can never go below zero. */
export async function moveLinen(tx: Tx, actor: Actor, body: z.infer<typeof linenMoveBody>): Promise<LaundryView> {
  const [item] = await tx.select().from(t.linenItems).where(eq(t.linenItems.id, body.itemId)).for('update');
  if (!item) fail('not_found');
  assertCan(actor, 'laundry:linen', item.propertyId);
  const [again] = await tx.select({ id: t.linenMoves.id }).from(t.linenMoves).where(eq(t.linenMoves.id, body.id));
  if (again) return laundryView(tx, actor, item.propertyId);
  const now = (await linenView(tx, item.propertyId)).find((i) => i.id === item.id)!;
  const q = body.quantity;
  if (q === 0 && body.kind !== 'count') fail('bad_request', { quantity: 'Enter how many' });
  let shelf = 0;
  let laundry = 0;
  if (body.kind === 'bought') shelf = q;
  else if (body.kind === 'to_laundry') [shelf, laundry] = [-q, q];
  else if (body.kind === 'from_laundry') [shelf, laundry] = [q, -q];
  else if (body.kind === 'discarded') {
    if (body.from === 'laundry') laundry = -q;
    else shelf = -q;
  } else shelf = q - now.onShelf;
  if (now.onShelf + shelf < 0 || now.atLaundry + laundry < 0)
    fail('bad_request', { quantity: `There are only ${now.onShelf} on the shelf and ${now.atLaundry} at the laundry` });
  await tx.insert(t.linenMoves).values({
    id: body.id,
    companyId: actor.companyId,
    itemId: item.id,
    kind: body.kind,
    shelf,
    laundry,
    note:
      body.note ?? (body.kind === 'count' && shelf !== 0 ? `${shelf > 0 ? '+' : ''}${shelf} against the books` : null),
    byUserId: actor.userId,
  });
  if (body.kind === 'count' && shelf < 0)
    await audit(tx, actor, {
      action: 'linen.missing',
      entity: 'linen_item',
      entityId: item.id,
      summary: `${LINEN_MOVE_LABEL.count}: ${item.name} ${-shelf} fewer than expected`,
    });
  return laundryView(tx, actor, item.propertyId);
}

/** Guests in the house, to take laundry from (names and rooms only). */
export async function laundryGuests(
  tx: Tx,
  actor: Actor,
  propertyId: string,
): Promise<{ stayId: string; guestName: string; roomNumber: string }[]> {
  assertCan(actor, 'laundry:take', propertyId);
  const rows = await tx
    .select({ stayId: t.stays.id, guestName: t.guests.fullName, roomNumber: t.rooms.number })
    .from(t.stays)
    .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
    .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
    .where(and(eq(t.stays.propertyId, propertyId), eq(t.stays.status, 'in_house')))
    .orderBy(asc(t.rooms.number));
  return rows;
}
