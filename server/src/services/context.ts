import { addDays, effectiveSettings, vatOf, zonedNow, type Settings } from '@gh/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import type { Actor } from './actor';
import { getProperty } from './propertyService';

/** Today in the company's own time zone. */
export function companyToday(actor: Actor): string {
  return zonedNow(actor.company.timezone).day;
}

export function companyTime(actor: Actor): string {
  return zonedNow(actor.company.timezone).time;
}

/**
 * The business day new money lands on at a property: today, or the first day after it
 * that is not closed yet (when today was closed early, late work counts on tomorrow).
 */
export async function businessDay(tx: Tx, actor: Actor, propertyId: string): Promise<string> {
  let day = companyToday(actor);
  const closed = await tx
    .select({ day: t.dayCloses.day })
    .from(t.dayCloses)
    .where(
      and(eq(t.dayCloses.propertyId, propertyId), inArray(t.dayCloses.day, [day, addDays(day, 1), addDays(day, 2)])),
    );
  const closedDays = new Set(closed.map((c) => c.day));
  while (closedDays.has(day)) day = addDays(day, 1);
  return day;
}

export async function isDayClosed(tx: Tx, propertyId: string, day: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: t.dayCloses.id })
    .from(t.dayCloses)
    .where(and(eq(t.dayCloses.propertyId, propertyId), eq(t.dayCloses.day, day)));
  return Boolean(row);
}

/** The settings in force at one property: the company's, with that property's overrides. */
export async function settingsAt(tx: Tx, actor: Actor, propertyId: string): Promise<Settings> {
  const property = await getProperty(tx, propertyId);
  if (property.archivedAt) fail('not_found');
  return effectiveSettings(actor.company.settings, property.settings);
}

/** VAT on an amount, or 0 when the Tax module is off. */
export function vatFor(actor: Actor, settings: Settings, amount: number): number {
  if (!actor.access.modules.includes('tax')) return 0;
  return vatOf(amount, settings.vatRatePercent, settings.pricesIncludeVat);
}

/**
 * The amount a guest pays for a price. With "prices include VAT" (the usual case) it is
 * the price itself; otherwise VAT is added on top.
 */
export function grossFor(actor: Actor, settings: Settings, price: number): { amount: number; vat: number } {
  if (!actor.access.modules.includes('tax') || settings.pricesIncludeVat) {
    return { amount: price, vat: vatFor(actor, settings, price) };
  }
  const vat = vatOf(price, settings.vatRatePercent, false);
  return { amount: price + vat, vat };
}
