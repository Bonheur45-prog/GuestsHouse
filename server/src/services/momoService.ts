import type { MomoAccountView, MomoRequestView, MomoStatus, momoAccountBody, momoRequestBody } from '../contracts';
import { eq, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { open, seal, secretsAvailable } from '../lib/secrets';
import type { MomoKeys } from '../payments/momoClient';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { settingsAt } from './context';
import { balancesOf, recordPayment, remainingRoomTotal } from './folioService';
import { getRoom } from './propertyService';

/**
 * MTN MoMo Collections for one company. Database work only: the calls to MTN happen in the
 * route, between two transactions, so a slow answer from MTN never holds the database.
 */

type AccountRow = typeof t.momoAccounts.$inferSelect;
type RequestRow = typeof t.momoRequests.$inferSelect;

function accountView(a: AccountRow | undefined): MomoAccountView {
  return {
    available: secretsAvailable(),
    connected: Boolean(a),
    environment: (a?.environment as MomoAccountView['environment']) ?? null,
    targetEnvironment: a?.targetEnvironment ?? null,
    apiUser: a?.apiUser ?? null,
    currency: a?.currency ?? null,
    updatedAt: a?.updatedAt.toISOString() ?? null,
  };
}

/** Whether the desk can ask a guest's phone to pay: anyone in the company may know this. */
export async function momoStatus(tx: Tx): Promise<{ connected: boolean; sandbox: boolean }> {
  const [a] = await tx.select({ environment: t.momoAccounts.environment }).from(t.momoAccounts);
  return { connected: Boolean(a) && secretsAvailable(), sandbox: a?.environment === 'sandbox' };
}

export async function momoAccount(tx: Tx, actor: Actor): Promise<MomoAccountView> {
  assertCan(actor, 'admin:settings');
  const [a] = await tx.select().from(t.momoAccounts);
  return accountView(a);
}

export async function saveMomoAccount(
  tx: Tx,
  actor: Actor,
  body: z.infer<typeof momoAccountBody>,
): Promise<MomoAccountView> {
  assertCan(actor, 'admin:settings');
  if (!secretsAvailable()) fail('momo_not_available');
  const [old] = await tx.select().from(t.momoAccounts);
  if (!old && (!body.apiKey || !body.subscriptionKey))
    fail('bad_request', {
      ...(body.apiKey ? {} : { apiKey: 'Paste the API key from MTN' }),
      ...(body.subscriptionKey ? {} : { subscriptionKey: 'Paste the subscription key from MTN' }),
    });
  const sandbox = body.environment === 'sandbox';
  const values = {
    environment: body.environment,
    // The sandbox only takes EUR and the 'sandbox' target; live Rwanda collects RWF.
    targetEnvironment: sandbox ? 'sandbox' : (body.targetEnvironment ?? 'mtnrwanda'),
    currency: sandbox ? 'EUR' : actor.company.currency,
    apiUser: body.apiUser,
    ...(body.apiKey ? { apiKeyEnc: seal(body.apiKey) } : {}),
    ...(body.subscriptionKey ? { subscriptionKeyEnc: seal(body.subscriptionKey) } : {}),
    updatedBy: actor.userId,
    updatedAt: new Date(),
  };
  if (old) await tx.update(t.momoAccounts).set(values).where(eq(t.momoAccounts.id, old.id));
  else
    await tx.insert(t.momoAccounts).values({
      id: crypto.randomUUID(),
      companyId: actor.companyId,
      ...values,
      apiKeyEnc: values.apiKeyEnc!,
      subscriptionKeyEnc: values.subscriptionKeyEnc!,
    });
  // The keys are never written to the audit log: only that they changed.
  await audit(tx, actor, {
    action: 'momo.account',
    entity: 'company',
    entityId: actor.companyId,
    summary: `MTN MoMo ${old ? 'changed' : 'connected'} (${body.environment}${body.apiKey || body.subscriptionKey ? ', new keys' : ''})`,
  });
  return momoAccount(tx, actor);
}

/** The company's keys, opened for one call to MTN. Never sent to a device. */
export async function momoKeys(tx: Tx, actor: Actor): Promise<MomoKeys> {
  if (!secretsAvailable()) fail('momo_not_available');
  const [a] = await tx.select().from(t.momoAccounts);
  if (!a) fail('momo_not_set_up');
  return {
    companyId: actor.companyId,
    environment: a.environment as MomoKeys['environment'],
    targetEnvironment: a.targetEnvironment,
    apiUser: a.apiUser,
    apiKey: open(a.apiKeyEnc),
    subscriptionKey: open(a.subscriptionKeyEnc),
    currency: a.currency,
  };
}

function requestView(r: RequestRow, sandbox: boolean): MomoRequestView {
  return {
    id: r.id,
    stayId: r.stayId,
    amount: r.amount,
    currency: r.currency,
    phone: r.phone,
    status: r.status as MomoStatus,
    reason: r.reason,
    recorded: Boolean(r.recordedAt),
    sandbox,
    createdAt: r.createdAt.toISOString(),
  };
}

/** A Rwandan number typed as 07XXXXXXXX becomes 2507XXXXXXXX, as MTN wants it. */
export function momoNumber(digits: string): string {
  return /^07\d{8}$/.test(digits) ? `250${digits.slice(1)}` : digits;
}

/**
 * Saves a new request to pay (or returns the one already saved with this id), after checking
 * the stay, the amount still owed and that MoMo is accepted. The route then asks MTN.
 */
export async function newMomoRequest(
  tx: Tx,
  actor: Actor,
  body: z.infer<typeof momoRequestBody>,
): Promise<{ request: MomoRequestView; keys: MomoKeys; message: string; isNew: boolean }> {
  const keys = await momoKeys(tx, actor);
  const [again] = await tx.select().from(t.momoRequests).where(eq(t.momoRequests.id, body.id));
  const [account] = await tx.select().from(t.momoAccounts);
  const sandbox = account!.environment === 'sandbox';
  const [stay] = await tx.select().from(t.stays).where(eq(t.stays.id, body.stayId));
  if (!stay) fail('not_found');
  assertCan(actor, 'money:take_payment', stay.propertyId);
  const room = await getRoom(tx, stay.roomId);
  const message = `${actor.company.name}, room ${room.number}`;
  if (again) return { request: requestView(again, sandbox), keys, message, isNew: false };
  if (stay.status === 'cancelled' || stay.status === 'no_show') fail('stay_wrong_status');
  const settings = await settingsAt(tx, actor, stay.propertyId);
  if (!settings.paymentMethods.includes('mtn_momo')) fail('payment_method_off');
  const still = ((await balancesOf(tx, [stay.id])).get(stay.id) ?? 0) + (await remainingRoomTotal(tx, stay));
  if (body.amount > still) fail('overpayment', { amount: `At most ${still}` });
  const [row] = await tx
    .insert(t.momoRequests)
    .values({
      id: body.id,
      companyId: actor.companyId,
      propertyId: stay.propertyId,
      stayId: stay.id,
      amount: body.amount,
      currency: stay.currency,
      phone: momoNumber(body.phone),
      paymentId: crypto.randomUUID(),
      createdBy: actor.userId,
    })
    .returning();
  return { request: requestView(row!, sandbox), keys, message, isNew: true };
}

/** What MTN said about a request; a success puts the payment on the bill, once. */
export async function settleMomoRequest(
  tx: Tx,
  actor: Actor,
  id: string,
  answer: { status: MomoStatus; financialTransactionId: string | null; reason: string | null } | null,
): Promise<MomoRequestView> {
  // Locked, so two devices asking at once never record the payment twice.
  const [r] = await tx.select().from(t.momoRequests).where(eq(t.momoRequests.id, id)).for('update');
  if (!r) fail('not_found');
  assertCan(actor, 'money:take_payment', r.propertyId);
  const [account] = await tx.select({ environment: t.momoAccounts.environment }).from(t.momoAccounts);
  const sandbox = account?.environment === 'sandbox';
  if (!answer || r.status !== 'pending') return requestView(r, sandbox);
  let recordedAt: Date | null = null;
  if (answer.status === 'successful' && !r.recordedAt) {
    // The money has moved on MTN's side, so it is recorded even if the bill changed since.
    await recordPayment(tx, actor, {
      id: r.paymentId,
      propertyId: r.propertyId,
      stayId: r.stayId,
      method: 'mtn_momo',
      amount: r.amount,
      reference: answer.financialTransactionId ?? `MoMo ${r.id.slice(0, 8)}`,
      currency: r.currency,
      memo: `MTN MoMo from ${r.phone}`,
    });
    recordedAt = new Date();
  }
  const [row] = await tx
    .update(t.momoRequests)
    .set({
      status: answer.status,
      reason: answer.reason,
      financialTransactionId: answer.financialTransactionId,
      ...(recordedAt ? { recordedAt } : {}),
      checks: sql`${t.momoRequests.checks} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(t.momoRequests.id, id))
    .returning();
  return requestView(row!, sandbox);
}

/** A request MTN refused straight away: nothing was asked of the guest. */
export async function failMomoRequest(tx: Tx, actor: Actor, id: string, reason: string): Promise<MomoRequestView> {
  return settleMomoRequest(tx, actor, id, { status: 'failed', financialTransactionId: null, reason });
}

/** The request and the keys to ask MTN about it, when it is still waiting. */
export async function pendingMomoRequest(
  tx: Tx,
  actor: Actor,
  id: string,
): Promise<{ request: MomoRequestView; keys: MomoKeys | null }> {
  const [r] = await tx.select().from(t.momoRequests).where(eq(t.momoRequests.id, id));
  if (!r) fail('not_found');
  assertCan(actor, 'money:take_payment', r.propertyId);
  const [account] = await tx.select({ environment: t.momoAccounts.environment }).from(t.momoAccounts);
  const view = requestView(r, account?.environment === 'sandbox');
  return { request: view, keys: r.status === 'pending' ? await momoKeys(tx, actor) : null };
}
