import { addDays, nightsOf, type QuoteView, type RatesView, type RatePlanView } from '../contracts';
import type { ratePeriodBody, ratePlanBody, ratePlanPatchBody } from '../contracts';
import type { z } from 'zod';
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { getProperty } from './propertyService';

/**
 * PRICES. See src/data/schema/rates.ts for the order a night's price is worked out in.
 * The server is the only place a price is decided; a device only shows what it was told.
 */

type PlanRow = typeof t.ratePlans.$inferSelect;
type StayRow = typeof t.stays.$inferSelect;

export function isWeekendNight(night: string): boolean {
  const d = new Date(`${night}T12:00:00Z`).getUTCDay();
  return d === 5 || d === 6;
}

export function adjust(base: number, plan: Pick<PlanRow, 'adjustmentKind' | 'adjustment'> | null): number {
  if (!plan || plan.adjustmentKind === 'none') return base;
  const out =
    plan.adjustmentKind === 'percent' ? base + Math.round((base * plan.adjustment) / 100) : base + plan.adjustment;
  return Math.max(0, out);
}

export async function ratePlanOf(tx: Tx, id: string | null | undefined, propertyId: string): Promise<PlanRow | null> {
  if (!id) return null;
  const [plan] = await tx.select().from(t.ratePlans).where(eq(t.ratePlans.id, id));
  if (!plan || plan.propertyId !== propertyId || plan.archivedAt)
    fail('bad_request', { ratePlanId: 'Choose a rate of this property' });
  return plan;
}

export async function defaultPlan(tx: Tx, propertyId: string): Promise<PlanRow | null> {
  const [plan] = await tx
    .select()
    .from(t.ratePlans)
    .where(
      and(eq(t.ratePlans.propertyId, propertyId), eq(t.ratePlans.isDefault, true), isNull(t.ratePlans.archivedAt)),
    );
  return plan ?? null;
}

/** The price of each night for a room type and rate plan, and the minimum stay that applies. */
export async function priceNights(
  tx: Tx,
  roomTypeId: string,
  plan: PlanRow | null,
  nights: string[],
): Promise<{ nights: { night: string; amount: number; periodName: string | null }[]; minNights: number }> {
  const [roomType] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, roomTypeId));
  if (!roomType) fail('not_found');
  if (!nights.length) return { nights: [], minNights: plan?.minNights ?? 1 };
  const periods = await tx
    .select()
    .from(t.ratePeriods)
    .where(
      and(
        eq(t.ratePeriods.roomTypeId, roomTypeId),
        lte(t.ratePeriods.startDay, nights.at(-1)!),
        gte(t.ratePeriods.endDay, nights[0]!),
      ),
    );
  const span = (p: (typeof periods)[number]) => Date.parse(p.endDay) - Date.parse(p.startDay);
  const covering = (night: string) =>
    periods
      .filter((p) => p.startDay <= night && p.endDay >= night)
      .sort((a, b) => span(a) - span(b) || b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
  const out = nights.map((night) => {
    const p = covering(night);
    const base = p ? (isWeekendNight(night) && p.weekendRate ? p.weekendRate : p.nightlyRate) : roomType.nightlyRate;
    return { night, amount: adjust(base, plan), periodName: p?.name ?? null };
  });
  const arrivalPeriod = covering(nights[0]!);
  return { nights: out, minNights: Math.max(plan?.minNights ?? 1, arrivalPeriod?.minNights ?? 1) };
}

export async function quote(
  tx: Tx,
  actor: Actor,
  input: {
    roomId?: string | undefined;
    roomTypeId?: string | undefined;
    ratePlanId?: string | undefined;
    arrival: string;
    departure: string;
  },
): Promise<QuoteView> {
  let roomTypeId = input.roomTypeId;
  let propertyId: string | null = null;
  if (input.roomId) {
    const [room] = await tx.select().from(t.rooms).where(eq(t.rooms.id, input.roomId));
    if (!room) fail('not_found');
    roomTypeId = room.roomTypeId;
    propertyId = room.propertyId;
  }
  if (!roomTypeId) fail('bad_request', { roomTypeId: 'Choose a room or a room type' });
  const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, roomTypeId));
  if (!rt) fail('not_found');
  propertyId ??= rt.propertyId;
  assertCan(actor, 'frontdesk:view', propertyId);
  const plan = input.ratePlanId
    ? await ratePlanOf(tx, input.ratePlanId, propertyId)
    : await defaultPlan(tx, propertyId);
  const nights = nightsOf(input.arrival, input.departure);
  if (nights.length > 365) fail('bad_request', { departure: 'A stay can be at most a year' });
  const priced = await priceNights(tx, roomTypeId, plan, nights);
  let problem: string | null = null;
  if (!nights.length) problem = 'Leaving must be after arriving.';
  else if (nights.length < priced.minNights)
    problem = `These dates need a stay of at least ${priced.minNights} nights.`;
  if (!problem && input.roomId) {
    const [busy] = await tx
      .select({ id: t.stays.id })
      .from(t.stays)
      .where(
        and(
          eq(t.stays.roomId, input.roomId),
          inArray(t.stays.status, ['reserved', 'in_house']),
          sql`daterange(${t.stays.arrival}, ${t.stays.departure}, '[)') && daterange(${input.arrival}::date, ${input.departure}::date, '[)')`,
        ),
      )
      .limit(1);
    if (busy) problem = 'That room is already taken for some of those nights.';
  }
  return {
    roomTypeId,
    ratePlanId: plan?.id ?? null,
    nights: priced.nights,
    total: priced.nights.reduce((s, n) => s + n.amount, 0),
    minNights: priced.minNights,
    problem,
  };
}

/**
 * Fixes the price of every night of a stay that is not on the bill yet, from `from`
 * onwards. Nights already on the bill never change. A price set by hand (manualRate)
 * is used for every night; otherwise the rate rules decide.
 */
export async function writeStayNights(tx: Tx, actor: Actor, stay: StayRow, from: string = stay.arrival): Promise<void> {
  const posted = await tx
    .select({ night: t.charges.night })
    .from(t.charges)
    .where(and(eq(t.charges.stayId, stay.id), isNull(t.charges.voidedAt), sql`${t.charges.night} is not null`));
  const done = new Set(posted.map((p) => p.night));
  // Nights outside the stay, or not yet billed from `from` on, are worked out again.
  await tx
    .delete(t.stayNights)
    .where(
      and(
        eq(t.stayNights.stayId, stay.id),
        sql`(${t.stayNights.night} >= ${from} or ${t.stayNights.night} < ${stay.arrival} or ${t.stayNights.night} >= ${stay.departure})`,
      ),
    );
  const nights = nightsOf(from < stay.arrival ? stay.arrival : from, stay.departure).filter((n) => !done.has(n));
  if (!nights.length) return;
  let prices: { night: string; amount: number }[];
  if (stay.manualRate) prices = nights.map((night) => ({ night, amount: stay.nightlyRate }));
  else {
    const [room] = await tx.select({ roomTypeId: t.rooms.roomTypeId }).from(t.rooms).where(eq(t.rooms.id, stay.roomId));
    const plan = stay.ratePlanId ? await ratePlanOf(tx, stay.ratePlanId, stay.propertyId) : null;
    prices = (await priceNights(tx, room!.roomTypeId, plan, nights)).nights;
  }
  for (const p of prices) {
    await tx
      .insert(t.stayNights)
      .values({
        id: crypto.randomUUID(),
        companyId: actor.companyId,
        stayId: stay.id,
        night: p.night,
        amount: p.amount,
      })
      .onConflictDoUpdate({ target: [t.stayNights.stayId, t.stayNights.night], set: { amount: p.amount } });
  }
}

/** Fixed prices of a stay's nights, by night. */
export async function nightPrices(tx: Tx, stayId: string): Promise<Map<string, number>> {
  const rows = await tx
    .select({ night: t.stayNights.night, amount: t.stayNights.amount })
    .from(t.stayNights)
    .where(eq(t.stayNights.stayId, stayId));
  return new Map(rows.map((r) => [r.night, r.amount]));
}

// ---------------------------------------------------------------- managing rates

function planView(p: PlanRow): RatePlanView {
  return {
    id: p.id,
    propertyId: p.propertyId,
    name: p.name,
    description: p.description,
    breakfastIncluded: p.breakfastIncluded,
    adjustmentKind: p.adjustmentKind as RatePlanView['adjustmentKind'],
    adjustment: p.adjustment,
    minNights: p.minNights,
    isDefault: p.isDefault,
    nonRefundable: p.nonRefundable,
    archivedAt: p.archivedAt?.toISOString() ?? null,
  };
}

export async function listRates(tx: Tx, actor: Actor, propertyId: string): Promise<RatesView> {
  assertCan(actor, 'frontdesk:view', propertyId);
  const plans = await tx
    .select()
    .from(t.ratePlans)
    .where(eq(t.ratePlans.propertyId, propertyId))
    .orderBy(asc(t.ratePlans.createdAt));
  const types = await tx.select({ id: t.roomTypes.id }).from(t.roomTypes).where(eq(t.roomTypes.propertyId, propertyId));
  const periods = types.length
    ? await tx
        .select()
        .from(t.ratePeriods)
        .where(
          inArray(
            t.ratePeriods.roomTypeId,
            types.map((x) => x.id),
          ),
        )
        .orderBy(asc(t.ratePeriods.startDay))
    : [];
  return {
    plans: plans.map(planView),
    periods: periods.map((p) => ({
      id: p.id,
      roomTypeId: p.roomTypeId,
      name: p.name,
      startDay: p.startDay,
      endDay: p.endDay,
      nightlyRate: p.nightlyRate,
      weekendRate: p.weekendRate,
      minNights: p.minNights,
    })),
  };
}

async function onlyDefault(tx: Tx, propertyId: string, keepId: string): Promise<void> {
  await tx
    .update(t.ratePlans)
    .set({ isDefault: false })
    .where(and(eq(t.ratePlans.propertyId, propertyId), sql`${t.ratePlans.id} <> ${keepId}`));
}

export async function createRatePlan(tx: Tx, actor: Actor, body: z.infer<typeof ratePlanBody>): Promise<RatesView> {
  assertCan(actor, 'admin:properties', body.propertyId);
  await getProperty(tx, body.propertyId);
  const id = body.id ?? crypto.randomUUID();
  const existing = await tx
    .select({ id: t.ratePlans.id })
    .from(t.ratePlans)
    .where(and(eq(t.ratePlans.propertyId, body.propertyId), isNull(t.ratePlans.archivedAt)));
  const isDefault = body.isDefault ?? existing.length === 0;
  await tx.insert(t.ratePlans).values({
    id,
    companyId: actor.companyId,
    propertyId: body.propertyId,
    name: body.name,
    description: body.description ?? null,
    breakfastIncluded: body.breakfastIncluded,
    adjustmentKind: body.adjustmentKind,
    adjustment: body.adjustmentKind === 'none' ? 0 : body.adjustment,
    minNights: body.minNights,
    isDefault,
    nonRefundable: body.nonRefundable ?? false,
  });
  if (isDefault) await onlyDefault(tx, body.propertyId, id);
  await audit(tx, actor, {
    action: 'rate.plan_created',
    entity: 'rate_plan',
    entityId: id,
    summary: `Rate "${body.name}" created`,
  });
  return listRates(tx, actor, body.propertyId);
}

export async function updateRatePlan(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof ratePlanPatchBody>,
): Promise<RatesView> {
  const [plan] = await tx.select().from(t.ratePlans).where(eq(t.ratePlans.id, id));
  if (!plan) fail('not_found');
  assertCan(actor, 'admin:properties', plan.propertyId);
  if (body.archived && plan.isDefault) fail('bad_request', { archived: 'Choose another default rate first' });
  const kind = body.adjustmentKind ?? plan.adjustmentKind;
  await tx
    .update(t.ratePlans)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.breakfastIncluded !== undefined ? { breakfastIncluded: body.breakfastIncluded } : {}),
      adjustmentKind: kind,
      adjustment: kind === 'none' ? 0 : (body.adjustment ?? plan.adjustment),
      ...(body.minNights !== undefined ? { minNights: body.minNights } : {}),
      ...(body.isDefault ? { isDefault: true } : {}),
      ...(body.nonRefundable !== undefined ? { nonRefundable: body.nonRefundable } : {}),
      ...(body.archived !== undefined ? { archivedAt: body.archived ? new Date() : null } : {}),
    })
    .where(eq(t.ratePlans.id, id));
  if (body.isDefault) await onlyDefault(tx, plan.propertyId, id);
  await audit(tx, actor, {
    action: 'rate.plan_changed',
    entity: 'rate_plan',
    entityId: id,
    summary: `Rate "${plan.name}" changed`,
    details: body,
  });
  return listRates(tx, actor, plan.propertyId);
}

export async function saveRatePeriod(
  tx: Tx,
  actor: Actor,
  body: z.infer<typeof ratePeriodBody>,
  id?: string,
): Promise<RatesView> {
  const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, body.roomTypeId));
  if (!rt) fail('bad_request', { roomTypeId: 'Choose a room type' });
  assertCan(actor, 'admin:properties', rt.propertyId);
  if (addDays(body.startDay, 400) < body.endDay)
    fail('bad_request', { endDay: 'A price period can be at most about a year' });
  const values = {
    roomTypeId: body.roomTypeId,
    name: body.name,
    startDay: body.startDay,
    endDay: body.endDay,
    nightlyRate: body.nightlyRate,
    weekendRate: body.weekendRate ?? null,
    minNights: body.minNights ?? null,
  };
  if (id) {
    const [p] = await tx.select().from(t.ratePeriods).where(eq(t.ratePeriods.id, id));
    if (!p) fail('not_found');
    await tx.update(t.ratePeriods).set(values).where(eq(t.ratePeriods.id, id));
  } else {
    await tx
      .insert(t.ratePeriods)
      .values({ id: body.id ?? crypto.randomUUID(), companyId: actor.companyId, ...values });
  }
  await audit(tx, actor, {
    action: 'rate.period',
    entity: 'room_type',
    entityId: rt.id,
    summary: `"${rt.name}" ${body.name}: ${body.nightlyRate} a night from ${body.startDay} to ${body.endDay}`,
  });
  return listRates(tx, actor, rt.propertyId);
}

export async function deleteRatePeriod(tx: Tx, actor: Actor, id: string): Promise<RatesView> {
  const [p] = await tx.select().from(t.ratePeriods).where(eq(t.ratePeriods.id, id));
  if (!p) fail('not_found');
  const [rt] = await tx.select().from(t.roomTypes).where(eq(t.roomTypes.id, p.roomTypeId));
  assertCan(actor, 'admin:properties', rt!.propertyId);
  // Prices already fixed on stays are kept; only new bookings stop using this period.
  await tx.delete(t.ratePeriods).where(eq(t.ratePeriods.id, id));
  await audit(tx, actor, {
    action: 'rate.period_removed',
    entity: 'room_type',
    entityId: rt!.id,
    summary: `Price period "${p.name}" removed`,
  });
  return listRates(tx, actor, rt!.propertyId);
}
