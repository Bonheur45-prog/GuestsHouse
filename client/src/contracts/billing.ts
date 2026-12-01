import { z } from 'zod';
import { addDays } from './dates';
import { MODULES, type Module } from './modules';

/*
 * What a company pays GuestsHouse: a plan, billed monthly or yearly, a one-off setup fee, and
 * invoices the platform issues and records payments against. This money is the platform's own,
 * never in a company's books.
 */

export const BILLING_CYCLES = ['monthly', 'yearly'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export const BILLING_CYCLE_LABEL: Record<BillingCycle, string> = { monthly: 'Every month', yearly: 'Every year' };

export const INVOICE_KINDS = ['subscription', 'setup', 'maintenance', 'other'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const INVOICE_KIND_LABEL: Record<InvoiceKind, string> = {
  subscription: 'Subscription',
  setup: 'Setup',
  maintenance: 'Maintenance',
  other: 'Other',
};

export const INVOICE_STATUSES = ['open', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = { open: 'To pay', paid: 'Paid', void: 'Cancelled' };

export const PLATFORM_PAYMENT_METHODS = ['bank', 'mobile_money', 'cash', 'card', 'online'] as const;
export type PlatformPaymentMethod = (typeof PLATFORM_PAYMENT_METHODS)[number];
export const PLATFORM_PAYMENT_METHOD_LABEL: Record<PlatformPaymentMethod, string> = {
  bank: 'Bank transfer',
  mobile_money: 'Mobile money',
  cash: 'Cash',
  card: 'Card',
  online: 'Online payment',
};

/** Days of warnings after the trial or the paid period ends, before the company goes read-only. */
export const GRACE_DAYS = 14;
/** Invoices for the next period are issued this many days before it starts. */
export const INVOICE_AHEAD_DAYS = 7;

/**
 * trial: in the free trial. active: paid. grace: ended, still working, warned every day.
 * locked: read-only until paid. suspended: switched off by the platform.
 */
export const BILLING_STATES = ['trial', 'active', 'grace', 'locked', 'suspended'] as const;
export type BillingState = (typeof BILLING_STATES)[number];
export const BILLING_STATE_LABEL: Record<BillingState, string> = {
  trial: 'Free trial',
  active: 'Paid',
  grace: 'Payment due',
  locked: 'Read-only until paid',
  suspended: 'Suspended',
};

export interface BillingStatus {
  state: BillingState;
  /** The last day covered: the trial's last day or the paid-until day. */
  endsOn: string | null;
  /** The last day of the grace period. */
  graceEndsOn: string | null;
  /** Days left until endsOn (negative once past). */
  daysLeft: number | null;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The one place that decides where a company stands. Days are the company's own calendar days. */
export function billingStatus(input: {
  status: string;
  trialEndsOn: string | null;
  paidUntil: string | null;
  today: string;
}): BillingStatus {
  const endsOn = input.paidUntil ?? input.trialEndsOn;
  const graceEndsOn = endsOn ? addDays(endsOn, GRACE_DAYS) : null;
  const daysLeft = endsOn ? daysBetween(input.today, endsOn) : null;
  const base = { endsOn, graceEndsOn, daysLeft };
  if (input.status === 'suspended') return { state: 'suspended', ...base };
  if (!endsOn) return { state: 'active', ...base };
  if (input.today <= endsOn) return { state: input.paidUntil ? 'active' : 'trial', ...base };
  if (input.today <= graceEndsOn!) return { state: 'grace', ...base };
  return { state: 'locked', ...base };
}

/** The period after `lastDay`: one month or one year, ending the day before the same date. */
export function nextPeriod(lastDay: string, cycle: BillingCycle): { from: string; to: string } {
  const from = addDays(lastDay, 1);
  const d = new Date(`${from}T00:00:00Z`);
  if (cycle === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCFullYear(d.getUTCFullYear() + 1);
  return { from, to: addDays(d.toISOString().slice(0, 10), -1) };
}

export interface PlanView {
  id: string;
  key: string;
  name: string;
  description: string;
  monthlyPrice: number;
  yearlyPrice: number;
  setupFee: number;
  currency: string;
  modules: Module[];
  /** null: no limit. */
  maxRooms: number | null;
  maxProperties: number | null;
  active: boolean;
  companies: number;
}

export interface PlatformPaymentView {
  id: string;
  amount: number;
  method: PlatformPaymentMethod;
  reference: string | null;
  day: string;
  byName: string;
}

export interface PlatformInvoiceView {
  id: string;
  /** GH-2026-0001 */
  number: string;
  companyId: string;
  companyName: string;
  kind: InvoiceKind;
  description: string;
  periodFrom: string | null;
  periodTo: string | null;
  amount: number;
  paid: number;
  currency: string;
  status: InvoiceStatus;
  issuedOn: string;
  dueOn: string;
  paidOn: string | null;
  voidReason: string | null;
  payments: PlatformPaymentView[];
}

/** What a company's owner sees in Plan and billing. */
export interface CompanyBillingView {
  plan: PlanView | null;
  cycle: BillingCycle;
  status: BillingStatus;
  trialEndsOn: string | null;
  paidUntil: string | null;
  invoices: PlatformInvoiceView[];
  owed: number;
  currency: string;
  /** How to pay, written by the platform (bank, mobile money...). */
  howToPay: string;
  usage: { rooms: number; properties: number };
  /** Plans the company could move to, for comparison. */
  plans: PlanView[];
}

export interface PlatformSettingsView {
  howToPay: string;
  invoiceFooter: string;
  supportEmail: string;
}

// ---------------------------------------------------------------- request shapes

const money = z.number().int().min(0).max(1_000_000_000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Not a date');
const uuid = z.uuid();

export const planBody = z.strictObject({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,30}$/, 'Small letters, numbers and _ only'),
  name: z.string().trim().min(2).max(40),
  description: z.string().trim().max(300),
  monthlyPrice: money,
  yearlyPrice: money,
  setupFee: money,
  currency: z.string().regex(/^[A-Z]{3}$/),
  modules: z.array(z.enum(MODULES)),
  maxRooms: z.number().int().min(1).max(10_000).nullable(),
  maxProperties: z.number().int().min(1).max(1_000).nullable(),
  active: z.boolean(),
});
export const planPatch = planBody.omit({ key: true }).partial();

export const subscriptionBody = z.strictObject({
  planId: uuid.optional(),
  cycle: z.enum(BILLING_CYCLES).optional(),
  /** Give more trial days, or correct the paid-until day by hand. */
  trialEndsOn: day.optional(),
  paidUntil: day.nullable().optional(),
  status: z.enum(['active', 'suspended']).optional(),
  note: z.string().trim().max(300).optional(),
});

export const invoiceBody = z.strictObject({
  id: uuid,
  companyId: uuid,
  kind: z.enum(INVOICE_KINDS),
  description: z.string().trim().min(2).max(200),
  amount: money.min(1),
  dueOn: day,
  periodFrom: day.optional(),
  periodTo: day.optional(),
});

/** Issue the next subscription invoice now, priced from the plan. */
export const nextInvoiceBody = z.strictObject({ id: uuid });

export const platformPaymentBody = z.strictObject({
  id: uuid,
  amount: money.min(1),
  method: z.enum(PLATFORM_PAYMENT_METHODS),
  reference: z.string().trim().max(80).optional(),
  day,
});

export const invoiceVoidBody = z.strictObject({ reason: z.string().trim().min(3).max(300) });

export const platformSettingsBody = z.strictObject({
  howToPay: z.string().trim().max(1000).optional(),
  invoiceFooter: z.string().trim().max(300).optional(),
  supportEmail: z.email().optional(),
});

// ---------------------------------------------------------------- support access, announcements, platform log

export const SUPPORT_HOURS = [1, 4, 24, 72] as const;

export const supportGrantBody = z.strictObject({
  hours: z.number().int().min(1).max(72),
  reason: z.string().trim().max(200).optional(),
});

export interface SupportAccessView {
  /** Open now: support may look, read-only, until `endsAt`. */
  active: { id: string; endsAt: string; grantedBy: string; reason: string | null } | null;
  /** The times support looked, newest first. */
  looks: { at: string; by: string }[];
}

export const ANNOUNCEMENT_TONES = ['info', 'warning'] as const;
export type AnnouncementTone = (typeof ANNOUNCEMENT_TONES)[number];

export interface AnnouncementView {
  id: string;
  title: string;
  body: string;
  tone: AnnouncementTone;
  startsAt: string;
  endsAt: string | null;
}

export const announcementBody = z.strictObject({
  id: uuid,
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().max(1000),
  tone: z.enum(ANNOUNCEMENT_TONES),
  endsOn: day.optional(),
});

export interface PlatformActivityView {
  id: string;
  at: string;
  byName: string;
  action: string;
  companyId: string | null;
  companyName: string | null;
  summary: string;
}
