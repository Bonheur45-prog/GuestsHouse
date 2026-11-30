import { shortDay } from '@gh/contracts';
import { type AccountStatement, type AccountStatementLine, type AccountView } from '@gh/contracts';
import type { accountBody, accountPatchBody, accountPaymentBody } from '@gh/contracts';
import type { z } from 'zod';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { assertCan, type Actor } from './actor';
import { audit } from './audit';
import { businessDay } from './context';
import { moneyAccount, post, reverse } from './ledger';
import { accountOwes } from './stayService';

/**
 * COMPANY ACCOUNTS (direct billing). A company's guests stay, their bills are moved to the
 * company's account at check-out, and the company pays later. The account's statement
 * lists every bill moved to it and every payment it made, with the running balance.
 */

type AccountRow = typeof t.accounts.$inferSelect;

async function view(tx: Tx, a: AccountRow): Promise<AccountView> {
  const owes = await accountOwes(tx, a.id);
  const [oldest] = await tx
    .select({ day: sql<string | null>`min(${t.payments.day})::text` })
    .from(t.payments)
    .where(and(eq(t.payments.accountId, a.id), isNull(t.payments.voidedAt)));
  return {
    id: a.id,
    name: a.name,
    contactName: a.contactName,
    phone: a.phone,
    email: a.email,
    taxNumber: a.taxNumber,
    address: a.address,
    creditLimit: a.creditLimit,
    paymentTermsDays: a.paymentTermsDays,
    notes: a.notes,
    archivedAt: a.archivedAt?.toISOString() ?? null,
    owes,
    oldestUnpaidDay: owes > 0 ? (oldest?.day ?? null) : null,
  };
}

export async function listAccounts(tx: Tx, actor: Actor): Promise<AccountView[]> {
  if (
    !actor.access.everywhere.includes('frontdesk:view') &&
    !Object.values(actor.access.byProperty).some((p) => p.includes('frontdesk:view'))
  ) {
    assertCan(actor, 'money:reports');
  }
  const rows = await tx.select().from(t.accounts).orderBy(asc(t.accounts.name));
  const out: AccountView[] = [];
  for (const r of rows) out.push(await view(tx, r));
  return out;
}

async function row(tx: Tx, id: string): Promise<AccountRow> {
  const [a] = await tx.select().from(t.accounts).where(eq(t.accounts.id, id));
  if (!a) fail('not_found');
  return a;
}

export async function createAccount(tx: Tx, actor: Actor, body: z.infer<typeof accountBody>): Promise<AccountView> {
  assertCan(actor, 'frontdesk:discount');
  const id = body.id ?? crypto.randomUUID();
  await tx.insert(t.accounts).values({
    id,
    companyId: actor.companyId,
    name: body.name,
    contactName: body.contactName || null,
    phone: body.phone ?? null,
    email: body.email ?? null,
    taxNumber: body.taxNumber || null,
    address: body.address || null,
    creditLimit: body.creditLimit,
    paymentTermsDays: body.paymentTermsDays,
    notes: body.notes || null,
  });
  await audit(tx, actor, {
    action: 'account.created',
    entity: 'account',
    entityId: id,
    summary: `Company account "${body.name}" opened`,
  });
  return view(tx, await row(tx, id));
}

export async function updateAccount(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof accountPatchBody>,
): Promise<AccountView> {
  assertCan(actor, 'frontdesk:discount');
  const a = await row(tx, id);
  if (body.archived && (await accountOwes(tx, id)) > 0)
    fail('bad_request', { archived: 'The account still owes money' });
  const { archived, ...fields } = body;
  // A field sent empty is cleared, not saved as empty text.
  const rest = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === '' ? null : v]));
  await tx
    .update(t.accounts)
    .set({
      ...rest,
      ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(t.accounts.id, id));
  if (body.creditLimit !== undefined && body.creditLimit !== a.creditLimit) {
    await audit(tx, actor, {
      action: 'account.limit',
      entity: 'account',
      entityId: id,
      summary: `${a.name}: credit limit ${a.creditLimit} to ${body.creditLimit}`,
    });
  }
  return view(tx, await row(tx, id));
}

export async function statement(tx: Tx, actor: Actor, id: string): Promise<AccountStatement> {
  if (
    !actor.access.everywhere.includes('frontdesk:view') &&
    !Object.values(actor.access.byProperty).some((p) => p.includes('frontdesk:view'))
  ) {
    assertCan(actor, 'money:reports');
  }
  const a = await row(tx, id);
  const bills = await tx
    .select({
      id: t.payments.id,
      day: t.payments.day,
      amount: t.payments.amount,
      voidedAt: t.payments.voidedAt,
      guest: t.guests.fullName,
      room: t.rooms.number,
      arrival: t.stays.arrival,
      departure: t.stays.departure,
    })
    .from(t.payments)
    .innerJoin(t.stays, eq(t.stays.id, t.payments.stayId))
    .innerJoin(t.guests, eq(t.guests.id, t.stays.guestId))
    .innerJoin(t.rooms, eq(t.rooms.id, t.stays.roomId))
    .where(eq(t.payments.accountId, id));
  const pays = await tx.select().from(t.accountPayments).where(eq(t.accountPayments.accountId, id));
  const lines: Omit<AccountStatementLine, 'balance'>[] = [
    ...bills.map((b) => ({
      id: b.id,
      day: b.day,
      kind: 'bill' as const,
      description: `${b.guest}, room ${b.room}, ${shortDay(b.arrival)} to ${shortDay(b.departure)}`,
      amount: b.amount,
      voided: Boolean(b.voidedAt),
    })),
    ...pays.map((p) => ({
      id: p.id,
      day: p.day,
      kind: 'payment' as const,
      description: `Payment${p.reference ? `, ref ${p.reference}` : ''}`,
      amount: p.amount,
      voided: Boolean(p.voidedAt),
    })),
  ].sort((x, y) => x.day.localeCompare(y.day) || (x.kind === 'bill' ? -1 : 1));
  let running = 0;
  const withBalance = lines.map((l) => {
    if (!l.voided) running += l.kind === 'bill' ? l.amount : -l.amount;
    return { ...l, balance: running };
  });
  return { account: await view(tx, a), lines: withBalance };
}

export async function recordAccountPayment(
  tx: Tx,
  actor: Actor,
  id: string,
  body: z.infer<typeof accountPaymentBody>,
): Promise<AccountStatement> {
  assertCan(actor, 'money:take_payment', body.propertyId);
  const a = await row(tx, id);
  const [again] = await tx
    .select({ id: t.accountPayments.id })
    .from(t.accountPayments)
    .where(eq(t.accountPayments.id, body.id));
  if (!again) {
    const owes = await accountOwes(tx, id);
    if (body.amount > owes) fail('overpayment', { amount: `The account owes ${owes}` });
    const day = await businessDay(tx, actor, body.propertyId);
    await tx.insert(t.accountPayments).values({
      id: body.id,
      companyId: actor.companyId,
      accountId: id,
      propertyId: body.propertyId,
      method: body.method,
      amount: body.amount,
      reference: body.reference ?? null,
      day,
      currency: actor.company.currency,
      createdBy: actor.userId,
    });
    await post(tx, {
      companyId: actor.companyId,
      propertyId: body.propertyId,
      day,
      source: 'account_payment',
      sourceId: body.id,
      memo: `${a.name} paid its account`,
      currency: actor.company.currency,
      lines: [
        { account: moneyAccount(body.method), debit: body.amount },
        { account: 'accounts', credit: body.amount },
      ],
    });
    await audit(tx, actor, {
      action: 'account.paid',
      entity: 'account',
      entityId: id,
      summary: `${a.name} paid ${body.amount} by ${body.method}`,
    });
  }
  return statement(tx, actor, id);
}

export async function voidAccountPayment(
  tx: Tx,
  actor: Actor,
  paymentId: string,
  reason: string,
): Promise<AccountStatement> {
  const [p] = await tx.select().from(t.accountPayments).where(eq(t.accountPayments.id, paymentId)).for('update');
  if (!p) fail('not_found');
  assertCan(actor, 'money:refund', p.propertyId);
  if (p.voidedAt) fail('already_voided');
  const day = await businessDay(tx, actor, p.propertyId);
  await tx
    .update(t.accountPayments)
    .set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason })
    .where(eq(t.accountPayments.id, paymentId));
  await reverse(tx, paymentId, day, `Account payment cancelled (${reason})`);
  await audit(tx, actor, {
    action: 'account.payment_voided',
    entity: 'account',
    entityId: p.accountId,
    summary: `Account payment of ${p.amount} cancelled: ${reason}`,
  });
  return statement(tx, actor, p.accountId);
}
