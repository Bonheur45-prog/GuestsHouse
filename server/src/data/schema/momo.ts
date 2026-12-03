import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, currency, idColumn, money, updatedAt } from './common';
import { companyColumn, users } from './core';
import { properties } from './places';

/**
 * A company's own MTN MoMo Collections account. Each guesthouse signs its own contract with
 * MTN and gets its own keys; the keys are kept encrypted (AES-256-GCM, key in SECRETS_KEY)
 * and never leave the server.
 */
export const momoAccounts = pgTable('momo_accounts', {
  id: idColumn(),
  companyId: companyColumn().unique(),
  /** 'sandbox' to try it with MTN's test money, 'production' for real payments. */
  environment: text('environment').notNull().default('sandbox'),
  /** MTN's name for where the money goes: 'sandbox', or 'mtnrwanda' in production. */
  targetEnvironment: text('target_environment').notNull().default('sandbox'),
  apiUser: text('api_user').notNull(),
  subscriptionKeyEnc: text('subscription_key_enc').notNull(),
  apiKeyEnc: text('api_key_enc').notNull(),
  /** The currency MTN collects in: EUR in the sandbox, RWF in Rwanda. */
  currency: text('currency').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One "request to pay" sent to a guest's phone. Its id is the X-Reference-Id MTN knows it by.
 * When MTN says it succeeded, the payment is recorded once (paymentId) on the stay's bill.
 */
export const momoRequests = pgTable(
  'momo_requests',
  {
    id: idColumn(),
    companyId: companyColumn(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    stayId: uuid('stay_id'),
    amount: money('amount').notNull(),
    currency: currency(),
    /** The phone number asked to pay, digits only with the country code. */
    phone: text('phone').notNull(),
    /** pending, successful or failed (MOMO_STATUSES). */
    status: text('status').notNull().default('pending'),
    reason: text('reason'),
    financialTransactionId: text('financial_transaction_id'),
    /** The payment made on the bill when it succeeded; made once, with this id. */
    paymentId: uuid('payment_id').notNull(),
    recordedAt: at('recorded_at'),
    checks: integer('checks').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('momo_requests_company').on(t.companyId, t.createdAt), index('momo_requests_stay').on(t.stayId)],
);
