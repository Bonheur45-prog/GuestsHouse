import { env } from '../config/env';

/**
 * MTN MoMo Collections: "request to pay" from a customer's phone, then ask how it went.
 * https://momodeveloper.mtn.com (Collection API v1_0). Only this file talks to MTN.
 */

export interface MomoKeys {
  companyId: string;
  environment: 'sandbox' | 'production';
  targetEnvironment: string;
  apiUser: string;
  apiKey: string;
  subscriptionKey: string;
  /** What MTN collects in on this account: EUR in the sandbox. */
  currency: string;
}

export type MomoStatus = 'pending' | 'successful' | 'failed';

export interface MomoClient {
  /** Checks the keys by asking MTN for an access token. */
  check(keys: MomoKeys): Promise<{ ok: true } | { ok: false; reason: string }>;
  requestToPay(
    keys: MomoKeys,
    reference: string,
    p: { amount: number; currency: string; phone: string; externalId: string; message: string },
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  status(
    keys: MomoKeys,
    reference: string,
  ): Promise<{ status: MomoStatus; financialTransactionId: string | null; reason: string | null } | { error: string }>;
}

const TIMEOUT = 15_000;
const tokens = new Map<string, { token: string; until: number }>();

function base(keys: MomoKeys): string {
  return keys.environment === 'production' ? env().MOMO_PRODUCTION_URL : env().MOMO_SANDBOX_URL;
}

async function call(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
}

/** MTN's reasons are codes like PAYER_NOT_FOUND; this says them in words for the desk. */
function words(code: string | undefined | null): string {
  const known: Record<string, string> = {
    PAYER_NOT_FOUND: 'This number has no MoMo account.',
    NOT_ENOUGH_FUNDS: 'Not enough money on the MoMo account.',
    PAYEE_NOT_ALLOWED_TO_RECEIVE: 'MTN does not allow this account to receive payments yet.',
    APPROVAL_REJECTED: 'The guest refused the payment on their phone.',
    EXPIRED: 'The guest did not approve in time.',
    TRANSACTION_CANCELED: 'The payment was cancelled.',
    NOT_ALLOWED: 'MTN refused this payment.',
    RESOURCE_ALREADY_EXIST: 'This payment was already sent.',
  };
  return (code && known[code]) || (code ? `MTN refused it (${code}).` : 'MTN refused it.');
}

async function token(keys: MomoKeys): Promise<string | { error: string }> {
  const cacheKey = `${keys.companyId}:${keys.environment}:${keys.apiUser}`;
  const cached = tokens.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached.token;
  try {
    const res = await call(`${base(keys)}/collection/token/`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${keys.apiUser}:${keys.apiKey}`).toString('base64')}`,
        'Ocp-Apim-Subscription-Key': keys.subscriptionKey,
      },
    });
    if (res.status === 401)
      return { error: 'MTN did not accept these keys. Check the API user, API key and subscription key.' };
    if (!res.ok) return { error: `MTN answered ${res.status}. Try again in a moment.` };
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) return { error: 'MTN sent no access token.' };
    // Kept a minute less than MTN allows, so a token never runs out mid-request.
    tokens.set(cacheKey, { token: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 60) * 1000 });
    return body.access_token;
  } catch {
    return { error: 'MTN MoMo could not be reached. Check the connection and try again.' };
  }
}

function headers(keys: MomoKeys, bearer: string): Record<string, string> {
  return {
    Authorization: `Bearer ${bearer}`,
    'X-Target-Environment': keys.targetEnvironment,
    'Ocp-Apim-Subscription-Key': keys.subscriptionKey,
    'Content-Type': 'application/json',
  };
}

export const mtnClient: MomoClient = {
  async check(keys) {
    const t = await token(keys);
    return typeof t === 'string' ? { ok: true } : { ok: false, reason: t.error };
  },
  async requestToPay(keys, reference, p) {
    const t = await token(keys);
    if (typeof t !== 'string') return { ok: false, reason: t.error };
    try {
      const res = await call(`${base(keys)}/collection/v1_0/requesttopay`, {
        method: 'POST',
        headers: { ...headers(keys, t), 'X-Reference-Id': reference },
        body: JSON.stringify({
          amount: String(p.amount),
          currency: p.currency,
          externalId: p.externalId,
          payer: { partyIdType: 'MSISDN', partyId: p.phone },
          payerMessage: p.message.slice(0, 160),
          payeeNote: p.message.slice(0, 160),
        }),
      });
      if (res.status === 202) return { ok: true };
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      return { ok: false, reason: words(body.code) };
    } catch {
      return { ok: false, reason: 'MTN MoMo could not be reached. Nothing was asked of the guest.' };
    }
  },
  async status(keys, reference) {
    const t = await token(keys);
    if (typeof t !== 'string') return { error: t.error };
    try {
      const res = await call(`${base(keys)}/collection/v1_0/requesttopay/${reference}`, {
        headers: headers(keys, t),
      });
      if (res.status === 404) return { status: 'pending', financialTransactionId: null, reason: null };
      if (!res.ok) return { error: `MTN answered ${res.status}.` };
      const body = (await res.json()) as {
        status?: string;
        financialTransactionId?: string;
        reason?: string | { code?: string };
      };
      const code = typeof body.reason === 'string' ? body.reason : body.reason?.code;
      if (body.status === 'SUCCESSFUL')
        return { status: 'successful', financialTransactionId: body.financialTransactionId ?? null, reason: null };
      if (body.status === 'FAILED' || body.status === 'REJECTED' || body.status === 'TIMEOUT')
        return { status: 'failed', financialTransactionId: null, reason: words(code ?? body.status) };
      return { status: 'pending', financialTransactionId: null, reason: null };
    } catch {
      return { error: 'MTN MoMo could not be reached.' };
    }
  },
};

let client: MomoClient = mtnClient;
export function momoClient(): MomoClient {
  return client;
}
/** Tests replace MTN with a stand-in; nothing else may. */
export function setMomoClientForTests(c: MomoClient | null): void {
  client = c ?? mtnClient;
}
