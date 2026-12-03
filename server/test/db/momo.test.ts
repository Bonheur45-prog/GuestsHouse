import type { MomoAccountView, MomoRequestView, StayDetail } from '../../src/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { setMomoClientForTests, type MomoClient, type MomoStatus } from '../../src/payments/momoClient';
import { adminQuery } from './globalSetup';
import { addDays, api, newCompany, newId, person, today, withRooms, type Company } from './helpers';

const API_USER = '0a5c7e5e-2b9a-4c1e-9d55-0a0b0c0d0e0f';

/** MTN stands in: it remembers what was asked and answers what the test says. */
function fakeMtn(answer: { status: MomoStatus; reason?: string }, refuse?: string) {
  const asked: { reference: string; amount: number; currency: string; phone: string }[] = [];
  const client: MomoClient = {
    check: async (k) =>
      k.apiKey === 'good-api-key' ? { ok: true } : { ok: false, reason: 'MTN did not accept these keys.' },
    requestToPay: async (_k, reference, p) => {
      asked.push({ reference, amount: p.amount, currency: p.currency, phone: p.phone });
      return refuse ? { ok: false, reason: refuse } : { ok: true };
    },
    status: async () => ({
      status: answer.status,
      financialTransactionId: answer.status === 'successful' ? 'FT123' : null,
      reason: answer.reason ?? null,
    }),
  };
  setMomoClientForTests(client);
  return asked;
}

async function connect(c: Company) {
  const res = await api(c.token).put('/api/momo/account', {
    environment: 'sandbox',
    apiUser: API_USER,
    apiKey: 'good-api-key',
    subscriptionKey: 'subscription-key-1',
  });
  expect(res.status).toBe(200);
  return res.body as MomoAccountView;
}

async function guestIn(c: Company, rate = 30000) {
  const p = await withRooms(c, 1, rate);
  const day = await today(c);
  const res = await api(c.token).post('/api/stays', {
    id: newId(),
    roomId: p.rooms[0]!.id,
    guest: { fullName: 'Jeanne Uwera', phone: '0788123456', idType: 'national_id', idNumber: `ID${newId()}` },
    arrival: day,
    departure: addDays(day, 1),
    checkInNow: true,
  });
  return res.body as StayDetail;
}

afterEach(() => setMomoClientForTests(null));

describe('MTN MoMo', () => {
  it('keeps the keys encrypted and never sends them back', async () => {
    const c = await newCompany();
    fakeMtn({ status: 'pending' });
    expect((await api(c.token).get('/api/momo/account')).body).toMatchObject({ available: true, connected: false });
    const view = await connect(c);
    expect(view).toMatchObject({ connected: true, environment: 'sandbox', currency: 'EUR', apiUser: API_USER });
    expect(JSON.stringify(view)).not.toContain('good-api-key');
    const [row] = await adminQuery<{ api_key_enc: string; subscription_key_enc: string }>(
      `select api_key_enc, subscription_key_enc from momo_accounts where company_id = '${c.session.company!.id}'`,
    );
    expect(row!.api_key_enc.startsWith('v1:')).toBe(true);
    expect(row!.api_key_enc).not.toContain('good-api-key');
    expect((await api(c.token).post('/api/momo/account/check')).body).toEqual({
      ok: true,
      message: 'MTN accepted the keys.',
    });
    // Only the owner side may see or change it.
    const reception = await person(c, 'receptionist');
    expect((await api(reception).get('/api/momo/account')).status).toBe(403);
  });

  it('asks the guest to pay, and records the payment once when MTN says it succeeded', async () => {
    const c = await newCompany();
    await connect(c);
    const stay = await guestIn(c);
    const asked = fakeMtn({ status: 'pending' });
    const id = newId();
    const sent = await api(c.token).post('/api/momo/requests', {
      id,
      stayId: stay.id,
      amount: 30000,
      phone: '078 812 3456',
    });
    expect(sent.status).toBe(201);
    expect(sent.body as MomoRequestView).toMatchObject({ status: 'pending', phone: '250788123456', sandbox: true });
    expect(asked).toEqual([{ reference: id, amount: 30000, currency: 'EUR', phone: '250788123456' }]);
    // Sent twice (a retry): MTN is not asked again.
    expect(
      (await api(c.token).post('/api/momo/requests', { id, stayId: stay.id, amount: 30000, phone: '0788123456' }))
        .status,
    ).toBe(200);
    expect(asked.length).toBe(1);

    expect(((await api(c.token).get(`/api/momo/requests/${id}`)).body as MomoRequestView).status).toBe('pending');
    fakeMtn({ status: 'successful' });
    const done = (await api(c.token).get(`/api/momo/requests/${id}`)).body as MomoRequestView;
    expect(done).toMatchObject({ status: 'successful', recorded: true });
    // Asked again after success: nothing more is recorded.
    await api(c.token).get(`/api/momo/requests/${id}`);
    const bill = (await api(c.token).get(`/api/stays/${stay.id}`)).body as StayDetail;
    expect(bill.folio.payments.map((p) => [p.method, p.amount, p.reference])).toEqual([['mtn_momo', 30000, 'FT123']]);
    expect(bill.folio.balance).toBe(0);
  });

  it('says why when MTN refuses or the guest declines, and records nothing', async () => {
    const c = await newCompany();
    await connect(c);
    const stay = await guestIn(c);
    fakeMtn({ status: 'pending' }, 'This number has no MoMo account.');
    const refused = (
      await api(c.token).post('/api/momo/requests', { id: newId(), stayId: stay.id, amount: 1000, phone: '0788000000' })
    ).body as MomoRequestView;
    expect(refused).toMatchObject({ status: 'failed', reason: 'This number has no MoMo account.' });

    fakeMtn({ status: 'failed', reason: 'The guest refused the payment on their phone.' });
    const id = newId();
    await api(c.token).post('/api/momo/requests', { id, stayId: stay.id, amount: 1000, phone: '0788000000' });
    const declined = (await api(c.token).get(`/api/momo/requests/${id}`)).body as MomoRequestView;
    expect(declined).toMatchObject({ status: 'failed', recorded: false });
    expect(((await api(c.token).get(`/api/stays/${stay.id}`)).body as StayDetail).folio.payments).toEqual([]);
    // More than the bill is refused before MTN is asked.
    expect(
      (
        await api(c.token).post('/api/momo/requests', {
          id: newId(),
          stayId: stay.id,
          amount: 999999,
          phone: '0788000000',
        })
      ).body.code,
    ).toBe('overpayment');
  });

  it('is refused without a connection, and another company finds nothing', async () => {
    const c = await newCompany();
    const stay = await guestIn(c);
    fakeMtn({ status: 'pending' });
    const none = await api(c.token).post('/api/momo/requests', {
      id: newId(),
      stayId: stay.id,
      amount: 1000,
      phone: '0788000000',
    });
    expect(none.body.code).toBe('momo_not_set_up');
    await connect(c);
    const id = newId();
    await api(c.token).post('/api/momo/requests', { id, stayId: stay.id, amount: 1000, phone: '0788000000' });
    const other = await newCompany();
    await connect(other);
    expect((await api(other.token).get(`/api/momo/requests/${id}`)).status).toBe(404);
    const housekeeper = await person(c, 'housekeeper');
    expect((await api(housekeeper).get(`/api/momo/requests/${id}`)).status).toBe(403);
  });
});
