import { nightsOf, PAYMENT_METHOD_LABEL } from '../contracts';
import { and, eq } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import type { Actor } from '../services/actor';
import { settingsAt } from '../services/context';
import { stayDetail } from '../services/stayService';
import type { Mail } from './mailer';
import { bookingConfirmation, branded, receipt } from './messages';

export type StayMailKind = 'receipt' | 'confirmation' | 'rules';
export const STAY_MAIL_LOG_KIND: Record<StayMailKind, string> = {
  receipt: 'guest_receipt',
  confirmation: 'booking_confirmation',
  rules: 'house_rules',
};

/**
 * Builds a guest's email about one stay. Nothing is sent here: the caller sends it after the
 * transaction, so a slow email never holds the database. Fails when there is no address.
 */
export async function stayMail(
  tx: Tx,
  actor: Actor,
  stayId: string,
  kind: StayMailKind,
  to?: string,
): Promise<{ mail: Mail; companyId: string }> {
  const stay = await stayDetail(tx, actor, stayId);
  const address = to ?? stay.guest.email;
  if (!address) fail('bad_request', { to: 'This guest has no email address. Type one.' });
  const settings = await settingsAt(tx, actor, stay.propertyId);
  const [property] = await tx.select().from(t.properties).where(eq(t.properties.id, stay.propertyId));
  const companyName = actor.company.name;
  const propertyName = property?.name ?? companyName;
  const folio = stay.folio;

  if (kind === 'confirmation' || kind === 'rules') {
    const nights = nightsOf(stay.arrival, stay.departure).length;
    const m = bookingConfirmation({
      guestName: stay.guestName,
      companyName,
      propertyName,
      roomType: stay.roomTypeName,
      arrival: stay.arrival,
      departure: stay.departure,
      nights,
      total: Math.max(
        folio.expectedRoomTotal,
        stay.nightPrices.reduce((s, n) => s + n.amount, 0),
      ),
      paid: folio.totalPaid,
      currency: stay.currency,
      checkInTime: settings.checkInTime,
      checkOutTime: settings.checkOutTime,
      phone: property?.phone ?? null,
      reference: stay.id.slice(-6).toUpperCase(),
      houseRules: kind === 'rules' ? settings.houseRules : null,
    });
    return { mail: { to: address!, ...branded(m, settings.brandColor) }, companyId: actor.companyId };
  }

  const charges = folio.charges.filter((c) => !c.voidedAt);
  const payments = folio.payments.filter((p) => !p.voidedAt);
  const m = receipt({
    guestName: stay.guestName,
    companyName,
    propertyName,
    room: stay.roomNumber,
    arrival: stay.arrival,
    departure: stay.departure,
    lines: charges.map((c) => ({ description: c.description, amount: c.amount })),
    payments: payments.map((p) => ({ method: PAYMENT_METHOD_LABEL[p.method], amount: p.amount, day: p.day })),
    total: folio.totalCharges,
    paid: folio.totalPaid,
    vat: charges.reduce((s, c) => s + c.vatAmount, 0),
    currency: stay.currency,
    taxNumber: actor.access.modules.includes('tax') && settings.taxNumber ? settings.taxNumber : null,
  });
  return { mail: { to: address!, ...branded(m, settings.brandColor) }, companyId: actor.companyId };
}

/** Whether a booking confirmation for this stay was already sent (repeated creates send once). */
export async function confirmationSent(tx: Tx, stayId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: t.emailLog.id })
    .from(t.emailLog)
    .where(
      and(
        eq(t.emailLog.ref, stayId),
        eq(t.emailLog.kind, STAY_MAIL_LOG_KIND.confirmation),
        eq(t.emailLog.status, 'sent'),
      ),
    );
  return Boolean(row);
}
