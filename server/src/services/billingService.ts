import {
  billingStatus,
  INVOICE_AHEAD_DAYS,
  isModule,
  newId,
  nextPeriod,
  zonedNow,
  type BillingCycle,
  type BillingStatus,
  type CompanyBillingView,
  type invoiceBody,
  type InvoiceKind,
  type InvoiceStatus,
  type Module,
  type PlanView,
  type planBody,
  type planPatch,
  type PlatformInvoiceView,
  type PlatformPaymentMethod,
  type platformPaymentBody,
  type PlatformSettingsView,
  type platformSettingsBody,
  type subscriptionBody,
} from '@gh/contracts';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { asPlatform, inCompany, PLATFORM_REASON, t, type Tx } from '../data';
import { fail } from '../lib/errors';
import { sendAndLog } from '../mail/flows';
import { platformInvoice, platformPaymentReceived } from '../mail/messages';
import type { Actor } from './actor';
import { platformLog } from './platformLog';

/*
 * What companies pay GuestsHouse. The platform issues invoices and records payments; the
 * company's owner reads their own. Paying a subscription invoice moves "paid until" forward.
 */

type CompanyRow = typeof t.companies.$inferSelect;
type PlanRow = typeof t.plans.$inferSelect;
type InvoiceRow = typeof t.platformInvoices.$inferSelect;

export const invoiceNumber = (i: Pick<InvoiceRow, 'year' | 'seq'>) => `GH-${i.year}-${String(i.seq).padStart(4, '0')}`;

/** Where a company stands today, on its own calendar. */
export function billingOf(c: CompanyRow, now: Date = new Date()): BillingStatus {
  const today = zonedNow(c.timezone, now).day;
  const trialEndsOn = c.trialEndsAt ? zonedNow(c.timezone, c.trialEndsAt).day : null;
  return billingStatus({ status: c.status, trialEndsOn, paidUntil: c.paidUntil, today });
}

function planView(p: PlanRow, companies = 0): PlanView {
  return {
    id: p.id,
    key: p.key,
    name: p.name,
    description: p.description,
    monthlyPrice: p.monthlyPrice,
    yearlyPrice: p.yearlyPrice,
    setupFee: p.setupFee,
    currency: p.currency,
    modules: p.modules.filter(isModule) as Module[],
    maxRooms: p.maxRooms,
    maxProperties: p.maxProperties,
    active: p.active,
    companies,
  };
}

async function invoiceViews(tx: Tx, rows: InvoiceRow[]): Promise<PlatformInvoiceView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const payments = await tx
    .select({
      id: t.platformPayments.id,
      invoiceId: t.platformPayments.invoiceId,
      amount: t.platformPayments.amount,
      method: t.platformPayments.method,
      reference: t.platformPayments.reference,
      day: t.platformPayments.day,
      byName: t.users.name,
    })
    .from(t.platformPayments)
    .leftJoin(t.users, eq(t.users.id, t.platformPayments.byUserId))
    .where(inArray(t.platformPayments.invoiceId, ids))
    .orderBy(asc(t.platformPayments.createdAt));
  const names = await tx
    .select({ id: t.companies.id, name: t.companies.name })
    .from(t.companies)
    .where(inArray(t.companies.id, [...new Set(rows.map((r) => r.companyId))]));
  return rows.map((r) => {
    const mine = payments.filter((p) => p.invoiceId === r.id);
    return {
      id: r.id,
      number: invoiceNumber(r),
      companyId: r.companyId,
      companyName: names.find((n) => n.id === r.companyId)?.name ?? '',
      kind: r.kind as InvoiceKind,
      description: r.description,
      periodFrom: r.periodFrom,
      periodTo: r.periodTo,
      amount: r.amount,
      paid: mine.reduce((n, p) => n + p.amount, 0),
      currency: r.currency,
      status: r.status as InvoiceStatus,
      issuedOn: r.issuedOn,
      dueOn: r.dueOn,
      paidOn: r.paidOn,
      voidReason: r.voidReason,
      payments: mine.map((p) => ({
        id: p.id,
        amount: p.amount,
        method: p.method as PlatformPaymentMethod,
        reference: p.reference,
        day: p.day,
        byName: p.byName ?? 'GuestsHouse',
      })),
    };
  });
}

async function settingsIn(tx: Tx): Promise<PlatformSettingsView> {
  const [row] = await tx.select().from(t.platformSettings).where(eq(t.platformSettings.id, 1));
  const v = (row?.values ?? {}) as Partial<PlatformSettingsView>;
  return { howToPay: v.howToPay ?? '', invoiceFooter: v.invoiceFooter ?? '', supportEmail: v.supportEmail ?? '' };
}

// ---------------------------------------------------------------- the company's side

/** Plan and billing, as the owner sees it. */
export async function companyBilling(actor: Actor): Promise<CompanyBillingView> {
  const howToPay = await asPlatform(PLATFORM_REASON.billing, async (tx) => (await settingsIn(tx)).howToPay);
  return inCompany(actor.companyId, async (tx) => {
    const [c] = await tx.select().from(t.companies).where(eq(t.companies.id, actor.companyId));
    if (!c) fail('not_found');
    const allPlans = await tx.select().from(t.plans).orderBy(asc(t.plans.sortOrder));
    const rows = await tx
      .select()
      .from(t.platformInvoices)
      .orderBy(desc(t.platformInvoices.issuedOn), desc(t.platformInvoices.seq))
      .limit(50);
    const invoices = await invoiceViews(tx, rows);
    const [usage] = await tx
      .select({
        rooms: sql<number>`(select count(*)::int from rooms where archived_at is null)`,
        properties: sql<number>`(select count(*)::int from properties where archived_at is null)`,
      })
      .from(t.companies)
      .where(eq(t.companies.id, c.id));
    const plan = allPlans.find((p) => p.id === c.planId);
    const status = billingOf(c);
    return {
      plan: plan ? planView(plan) : null,
      cycle: c.billingCycle as BillingCycle,
      status,
      trialEndsOn: c.trialEndsAt ? zonedNow(c.timezone, c.trialEndsAt).day : null,
      paidUntil: c.paidUntil,
      invoices,
      owed: invoices.filter((i) => i.status === 'open').reduce((n, i) => n + i.amount - i.paid, 0),
      currency: plan?.currency ?? c.currency,
      howToPay,
      usage: { rooms: Number(usage?.rooms ?? 0), properties: Number(usage?.properties ?? 0) },
      plans: allPlans.filter((p) => p.active || p.id === c.planId).map((p) => planView(p)),
    };
  });
}

/** Refuses a new room or property past the plan's limit. */
export async function assertPlanRoom(tx: Tx, actor: Actor, kind: 'rooms' | 'properties', adding: number) {
  const [c] = await tx
    .select({ planId: t.companies.planId })
    .from(t.companies)
    .where(eq(t.companies.id, actor.companyId));
  if (!c?.planId) return;
  const [plan] = await tx.select().from(t.plans).where(eq(t.plans.id, c.planId));
  const max = kind === 'rooms' ? plan?.maxRooms : plan?.maxProperties;
  if (max == null) return;
  const [row] = await tx
    .select({
      n:
        kind === 'rooms'
          ? sql<number>`(select count(*)::int from rooms where archived_at is null)`
          : sql<number>`(select count(*)::int from properties where archived_at is null)`,
    })
    .from(t.companies)
    .where(eq(t.companies.id, actor.companyId));
  const have = Number(row?.n ?? 0);
  if (have + adding > max)
    fail(
      'plan_limit',
      undefined,
      `The ${plan!.name} plan allows ${max} ${kind === 'rooms' ? 'rooms' : max === 1 ? 'property' : 'properties'}; you have ${have}. The owner can change the plan in Settings, Plan and billing.`,
    );
}

// ---------------------------------------------------------------- the platform's side

export async function listPlans(): Promise<PlanView[]> {
  return asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const rows = await tx.select().from(t.plans).orderBy(asc(t.plans.sortOrder), asc(t.plans.name));
    const counts = await tx
      .select({ id: t.companies.planId, n: sql<number>`count(*)::int` })
      .from(t.companies)
      .groupBy(t.companies.planId);
    return rows.map((p) => planView(p, Number(counts.find((c) => c.id === p.id)?.n ?? 0)));
  });
}

export async function createPlan(adminId: string, body: z.infer<typeof planBody>): Promise<PlanView[]> {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [taken] = await tx.select({ id: t.plans.id }).from(t.plans).where(eq(t.plans.key, body.key));
    if (taken) fail('bad_request', { key: 'Another plan has this key' });
    const [last] = await tx.select({ n: sql<number>`coalesce(max(sort_order), 0)::int` }).from(t.plans);
    await tx.insert(t.plans).values({ id: newId(), ...body, sortOrder: Number(last?.n ?? 0) + 1 });
    await platformLog(tx, adminId, 'plan.created', `Plan ${body.name} created`, null, body);
  });
  return listPlans();
}

export async function updatePlan(adminId: string, id: string, body: z.infer<typeof planPatch>): Promise<PlanView[]> {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [plan] = await tx.select().from(t.plans).where(eq(t.plans.id, id));
    if (!plan) fail('not_found');
    await tx
      .update(t.plans)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(t.plans.id, id));
    // Companies on this plan get its modules at once (the owner's own switches stay).
    if (body.modules) await tx.update(t.companies).set({ planModules: body.modules }).where(eq(t.companies.planId, id));
    await platformLog(
      tx,
      adminId,
      'plan.changed',
      `Plan ${plan.name} changed: ${Object.keys(body).join(', ')}`,
      null,
      body,
    );
  });
  return listPlans();
}

/** The plan, cycle, trial end, paid-until day or status of one company. */
export async function setSubscription(adminId: string, companyId: string, body: z.infer<typeof subscriptionBody>) {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [c] = await tx.select().from(t.companies).where(eq(t.companies.id, companyId));
    if (!c) fail('not_found');
    const plan = body.planId ? (await tx.select().from(t.plans).where(eq(t.plans.id, body.planId)))[0] : null;
    if (body.planId && !plan) fail('bad_request', { planId: 'No such plan' });
    await tx
      .update(t.companies)
      .set({
        ...(plan ? { planId: plan.id, plan: plan.key, planModules: plan.modules } : {}),
        ...(body.cycle ? { billingCycle: body.cycle } : {}),
        ...(body.trialEndsOn ? { trialEndsAt: new Date(`${body.trialEndsOn}T12:00:00Z`) } : {}),
        ...(body.paidUntil !== undefined ? { paidUntil: body.paidUntil } : {}),
        ...(body.status ? { status: body.status } : {}),
        updatedAt: new Date(),
      })
      .where(eq(t.companies.id, companyId));
    const what = Object.keys(body)
      .filter((k) => k !== 'note')
      .join(', ');
    await platformLog(
      tx,
      adminId,
      'company.subscription',
      `${c.name}: ${what}${body.note ? ` (${body.note})` : ''}`,
      companyId,
      body,
    );
  });
}

async function nextSeq(tx: Tx, year: number): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(seq), 0)::int` })
    .from(t.platformInvoices)
    .where(eq(t.platformInvoices.year, year));
  return Number(row?.n ?? 0) + 1;
}

/** The owner's address for billing emails. */
async function ownerEmail(tx: Tx, companyId: string): Promise<{ email: string; userId: string } | null> {
  const [row] = await tx
    .select({ email: t.users.email, userId: t.users.id })
    .from(t.users)
    .innerJoin(t.roleAssignments, eq(t.roleAssignments.userId, t.users.id))
    .innerJoin(t.roles, eq(t.roles.id, t.roleAssignments.roleId))
    .where(and(eq(t.users.companyId, companyId), eq(t.roles.key, 'owner'), eq(t.users.status, 'active')))
    .orderBy(asc(t.users.createdAt))
    .limit(1);
  return row ?? null;
}

async function emailInvoice(invoiceId: string) {
  const ready = await asPlatform(PLATFORM_REASON.billing, async (tx) => {
    const [inv] = await tx.select().from(t.platformInvoices).where(eq(t.platformInvoices.id, invoiceId));
    if (!inv) return null;
    const [c] = await tx.select().from(t.companies).where(eq(t.companies.id, inv.companyId));
    const owner = await ownerEmail(tx, inv.companyId);
    const s = await settingsIn(tx);
    if (!c || !owner) return null;
    const m = platformInvoice({
      companyName: c.name,
      number: invoiceNumber(inv),
      description: inv.description,
      amount: inv.amount,
      currency: inv.currency,
      dueOn: inv.dueOn,
      howToPay: s.howToPay,
      link: `${env().APP_URL}/settings?tab=billing`,
      footer: s.invoiceFooter,
    });
    return { companyId: c.id, owner, m, ref: inv.id };
  });
  if (ready)
    await sendAndLog(
      ready.companyId,
      'platform_invoice',
      { to: ready.owner.email, ...ready.m },
      { ref: ready.ref, userId: ready.owner.userId },
    );
}

async function insertInvoice(
  tx: Tx,
  adminId: string | null,
  v: {
    id: string;
    companyId: string;
    kind: InvoiceKind;
    description: string;
    amount: number;
    currency: string;
    issuedOn: string;
    dueOn: string;
    periodFrom?: string | null;
    periodTo?: string | null;
  },
): Promise<boolean> {
  const [again] = await tx
    .select({ id: t.platformInvoices.id })
    .from(t.platformInvoices)
    .where(eq(t.platformInvoices.id, v.id));
  if (again) return false;
  const year = Number(v.issuedOn.slice(0, 4));
  const seq = await nextSeq(tx, year);
  await tx.insert(t.platformInvoices).values({
    ...v,
    periodFrom: v.periodFrom ?? null,
    periodTo: v.periodTo ?? null,
    year,
    seq,
    byUserId: adminId,
  });
  await platformLog(
    tx,
    adminId,
    'invoice.issued',
    `Invoice ${invoiceNumber({ year, seq })}: ${v.description}, ${v.amount} ${v.currency}`,
    v.companyId,
  );
  return true;
}

export async function issueInvoice(adminId: string, body: z.infer<typeof invoiceBody>): Promise<void> {
  const made = await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [c] = await tx.select().from(t.companies).where(eq(t.companies.id, body.companyId));
    if (!c) fail('not_found');
    const plan = c.planId ? (await tx.select().from(t.plans).where(eq(t.plans.id, c.planId)))[0] : null;
    return insertInvoice(tx, adminId, {
      ...body,
      currency: plan?.currency ?? c.currency,
      issuedOn: zonedNow(c.timezone).day,
    });
  });
  if (made) await emailInvoice(body.id);
}

/** The subscription invoice for the period after the one paid (or the trial), priced from the plan. */
async function nextInvoiceFor(tx: Tx, adminId: string | null, c: CompanyRow, id: string, now = new Date()) {
  if (!c.planId) fail('bad_request', undefined, 'Choose a plan for this company first.');
  const [plan] = await tx.select().from(t.plans).where(eq(t.plans.id, c.planId));
  const today = zonedNow(c.timezone, now).day;
  const status = billingOf(c, now);
  const last = status.endsOn && status.endsOn >= today ? status.endsOn : addDay(today, -1);
  const cycle = c.billingCycle as BillingCycle;
  const period = nextPeriod(last, cycle);
  const [open] = await tx
    .select({ id: t.platformInvoices.id })
    .from(t.platformInvoices)
    .where(
      and(
        eq(t.platformInvoices.companyId, c.id),
        eq(t.platformInvoices.kind, 'subscription'),
        eq(t.platformInvoices.periodFrom, period.from),
        ne(t.platformInvoices.status, 'void'),
      ),
    );
  if (open) return false;
  return insertInvoice(tx, adminId, {
    id,
    companyId: c.id,
    kind: 'subscription',
    description: `${plan!.name} plan, ${period.from} to ${period.to}`,
    amount: cycle === 'yearly' ? plan!.yearlyPrice : plan!.monthlyPrice,
    currency: plan!.currency,
    issuedOn: today,
    dueOn: period.from > today ? period.from : today,
    periodFrom: period.from,
    periodTo: period.to,
  });
}
const addDay = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export async function issueNextInvoice(adminId: string, companyId: string, id: string): Promise<void> {
  const made = await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [c] = await tx.select().from(t.companies).where(eq(t.companies.id, companyId));
    if (!c) fail('not_found');
    const ok = await nextInvoiceFor(tx, adminId, c, id);
    if (!ok) fail('bad_request', undefined, 'The invoice for the next period was issued already.');
    return ok;
  });
  if (made) await emailInvoice(id);
}

/** Money received for an invoice. Paying a subscription invoice in full moves "paid until". */
export async function recordPayment(adminId: string, invoiceId: string, body: z.infer<typeof platformPaymentBody>) {
  const done = await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [again] = await tx
      .select({ id: t.platformPayments.id })
      .from(t.platformPayments)
      .where(eq(t.platformPayments.id, body.id));
    if (again) return null;
    const [inv] = await tx.select().from(t.platformInvoices).where(eq(t.platformInvoices.id, invoiceId)).for('update');
    if (!inv) fail('not_found');
    if (inv.status !== 'open')
      fail(
        'bad_request',
        undefined,
        `Invoice ${invoiceNumber(inv)} is ${inv.status === 'paid' ? 'paid' : 'cancelled'}.`,
      );
    const [sum] = await tx
      .select({ n: sql<number>`coalesce(sum(amount), 0)::int` })
      .from(t.platformPayments)
      .where(eq(t.platformPayments.invoiceId, inv.id));
    const before = Number(sum?.n ?? 0);
    if (before + body.amount > inv.amount)
      fail('bad_request', { amount: `Only ${inv.amount - before} is left to pay on this invoice` });
    await tx.insert(t.platformPayments).values({
      id: body.id,
      companyId: inv.companyId,
      invoiceId: inv.id,
      amount: body.amount,
      method: body.method,
      reference: body.reference ?? null,
      day: body.day,
      byUserId: adminId,
    });
    const full = before + body.amount === inv.amount;
    const [c] = await tx.select().from(t.companies).where(eq(t.companies.id, inv.companyId));
    let paidUntil = c!.paidUntil;
    if (full) {
      await tx
        .update(t.platformInvoices)
        .set({ status: 'paid', paidOn: body.day, updatedAt: new Date() })
        .where(eq(t.platformInvoices.id, inv.id));
      if (inv.kind === 'subscription' && inv.periodTo && (!paidUntil || inv.periodTo > paidUntil)) {
        paidUntil = inv.periodTo;
        await tx
          .update(t.companies)
          .set({ paidUntil, status: c!.status === 'suspended' ? 'suspended' : 'active', updatedAt: new Date() })
          .where(eq(t.companies.id, inv.companyId));
      }
    }
    await platformLog(
      tx,
      adminId,
      'invoice.payment',
      `${body.amount} ${inv.currency} received for ${invoiceNumber(inv)}${full ? ', paid in full' : ''}`,
      inv.companyId,
      { method: body.method, reference: body.reference },
    );
    const owner = await ownerEmail(tx, inv.companyId);
    return owner
      ? {
          owner,
          companyId: inv.companyId,
          m: platformPaymentReceived({
            companyName: c!.name,
            number: invoiceNumber(inv),
            amount: body.amount,
            currency: inv.currency,
            left: inv.amount - before - body.amount,
            paidUntil: inv.kind === 'subscription' ? paidUntil : null,
          }),
        }
      : null;
  });
  if (done)
    await sendAndLog(done.companyId, 'platform_payment', { to: done.owner.email, ...done.m }, { ref: invoiceId });
}

export async function voidInvoice(adminId: string, invoiceId: string, reason: string) {
  await asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const [inv] = await tx.select().from(t.platformInvoices).where(eq(t.platformInvoices.id, invoiceId)).for('update');
    if (!inv) fail('not_found');
    if (inv.status === 'void') return;
    const [paid] = await tx
      .select({ id: t.platformPayments.id })
      .from(t.platformPayments)
      .where(eq(t.platformPayments.invoiceId, inv.id));
    if (paid) fail('bad_request', undefined, 'Money was received for this invoice, so it can not be cancelled.');
    await tx
      .update(t.platformInvoices)
      .set({ status: 'void', voidReason: reason, updatedAt: new Date() })
      .where(eq(t.platformInvoices.id, inv.id));
    await platformLog(tx, adminId, 'invoice.void', `Invoice ${invoiceNumber(inv)} cancelled: ${reason}`, inv.companyId);
  });
}

export async function listInvoices(companyId?: string): Promise<PlatformInvoiceView[]> {
  return asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const rows = await tx
      .select()
      .from(t.platformInvoices)
      .where(companyId ? eq(t.platformInvoices.companyId, companyId) : undefined)
      .orderBy(desc(t.platformInvoices.issuedOn), desc(t.platformInvoices.seq))
      .limit(300);
    return invoiceViews(tx, rows);
  });
}

export async function platformSettings(): Promise<PlatformSettingsView> {
  return asPlatform(PLATFORM_REASON.superAdmin, settingsIn);
}

export async function savePlatformSettings(adminId: string, body: z.infer<typeof platformSettingsBody>) {
  return asPlatform(PLATFORM_REASON.superAdmin, async (tx) => {
    const now = await settingsIn(tx);
    const values = { ...now, ...body };
    await tx
      .insert(t.platformSettings)
      .values({ id: 1, values })
      .onConflictDoUpdate({ target: t.platformSettings.id, set: { values, updatedAt: new Date() } });
    await platformLog(tx, adminId, 'settings.changed', `Platform settings changed: ${Object.keys(body).join(', ')}`);
    return values;
  });
}

/**
 * Issues next period's invoices on time: a week before a company's paid period (or trial)
 * ends, if it has a plan and no invoice for that period yet. Run by the billing timer.
 */
export async function issueDueInvoices(now: Date = new Date()): Promise<number> {
  const due = await asPlatform(PLATFORM_REASON.billing, async (tx) => {
    const companies = await tx
      .select()
      .from(t.companies)
      .where(and(ne(t.companies.status, 'suspended'), sql`${t.companies.planId} is not null`));
    const made: string[] = [];
    for (const c of companies) {
      const s = billingOf(c, now);
      if (s.daysLeft === null || s.daysLeft > INVOICE_AHEAD_DAYS) continue;
      const id = newId();
      if (await nextInvoiceFor(tx, null, c, id, now)) made.push(id);
    }
    return made;
  });
  for (const id of due) await emailInvoice(id);
  return due.length;
}

export function startBillingTimer(): () => void {
  const run = () =>
    void issueDueInvoices().catch((err: unknown) => logger.error({ err: String(err) }, 'Billing timer'));
  const first = setTimeout(run, 60_000);
  const timer = setInterval(run, 60 * 60_000);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

// Kept for the platform list: invoices still to pay, per company.
export async function owedByCompany(tx: Tx): Promise<Map<string, number>> {
  const rows = await tx
    .select({
      id: t.platformInvoices.companyId,
      n: sql<number>`coalesce(sum(${t.platformInvoices.amount} - coalesce((select sum(p.amount) from platform_payments p where p.invoice_id = ${t.platformInvoices.id}), 0)), 0)::int`,
    })
    .from(t.platformInvoices)
    .where(and(eq(t.platformInvoices.status, 'open'), isNull(t.platformInvoices.voidReason)))
    .groupBy(t.platformInvoices.companyId);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}
