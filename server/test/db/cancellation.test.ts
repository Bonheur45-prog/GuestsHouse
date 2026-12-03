import type { CancellationTerms, GuestRegisterView, StayDetail } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, openShift, person, today, withRooms, type Company } from './helpers';

async function reserve(
  c: Company,
  roomId: string,
  arrival: string,
  nights: number,
  extra: Record<string, unknown> = {},
) {
  const res = await api(c.token).post('/api/stays', {
    id: newId(),
    roomId,
    guest: { fullName: 'Olivier Ndayisaba', phone: '+250 788 222 333', idType: 'passport', idNumber: 'PC123456' },
    arrival,
    departure: addDays(arrival, nights),
    checkInNow: false,
    ...extra,
  });
  expect(res.status).toBe(201);
  return res.body as StayDetail;
}

const terms = async (c: Company, id: string, noShow = false) =>
  (await api(c.token).get(`/api/stays/${id}/cancellation?noShow=${noShow}`)).body as CancellationTerms;

describe('cancellation rules', () => {
  it('is free well ahead, costs the first night late, and the fee goes on the bill', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 3, 30000);
    const day = await today(c);

    const later = await reserve(c, p.rooms[0]!.id, addDays(day, 5), 2);
    expect(await terms(c, later.id)).toMatchObject({ fee: 0, why: 'Free cancellation' });
    const freeCancel = await api(c.token).post(`/api/stays/${later.id}/cancel`, { reason: 'Plans changed' });
    expect((freeCancel.body as StayDetail).folio.charges).toEqual([]);

    // Arriving today: less than 24 hours before check-in, so the first night is charged.
    await openShift(c);
    const soon = await reserve(c, p.rooms[1]!.id, day, 2, {
      payment: { id: newId(), method: 'cash', amount: 10000 },
    });
    const t = await terms(c, soon.id);
    expect(t).toMatchObject({ fee: 30000, paid: 10000 });
    const done = (await api(c.token).post(`/api/stays/${soon.id}/cancel`, { reason: 'Guest called' }))
      .body as StayDetail;
    expect(done.status).toBe('cancelled');
    expect(done.folio.charges.map((x) => [x.kind, x.amount])).toEqual([['cancellation', 30000]]);
    expect(done.folio.balance).toBe(20000);
  });

  it('charges the whole stay on a non-refundable rate and the no-show charge for a guest who never came', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2, 20000);
    const day = await today(c);
    const plan = newId();
    await api(c.token).post('/api/rates/plans', {
      id: plan,
      propertyId: c.propertyId,
      name: 'Non-refundable',
      breakfastIncluded: false,
      adjustmentKind: 'none',
      adjustment: 0,
      minNights: 1,
      nonRefundable: true,
    });
    const nr = await reserve(c, p.rooms[0]!.id, addDays(day, 10), 3, { ratePlanId: plan });
    expect(await terms(c, nr.id)).toMatchObject({ fee: 60000 });

    await api(c.token).patch('/api/settings', { settings: { noShowCharge: 'whole_stay' } });
    const ns = await reserve(c, p.rooms[1]!.id, day, 2);
    expect((await terms(c, ns.id, true)).fee).toBe(40000);
    const gone = (await api(c.token).post(`/api/stays/${ns.id}/cancel`, { reason: 'Never came', noShow: true }))
      .body as StayDetail;
    expect(gone.status).toBe('no_show');
    expect(gone.folio.charges[0]).toMatchObject({ kind: 'cancellation', amount: 40000 });
  });

  it('lets only someone with the discount right waive the fee, and records it', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2, 30000);
    const day = await today(c);
    const a = await reserve(c, p.rooms[0]!.id, day, 1);
    const reception = await person(c, 'receptionist');
    const refused = await api(reception).post(`/api/stays/${a.id}/cancel`, { reason: 'Sick', waiveFee: true });
    expect(refused.status).toBe(403);
    const waived = (await api(c.token).post(`/api/stays/${a.id}/cancel`, { reason: 'Sick', waiveFee: true }))
      .body as StayDetail;
    expect(waived.folio.charges).toEqual([]);
    const log = (await api(c.token).get('/api/audit')).body as
      { items?: { summary: string }[] } | { summary: string }[];
    const items = Array.isArray(log) ? log : (log.items ?? []);
    expect(items.some((i) => i.summary.includes('waived'))).toBe(true);
  });
});

describe('guest register', () => {
  it('lists the guests who stayed, hides ID numbers from those who may not see them, and nothing of another company', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    const res = await api(c.token).post('/api/stays', {
      id: newId(),
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Aimée Kayitesi', idType: 'passport', idNumber: 'PB998877', nationality: 'Rwandan' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    expect(res.status).toBe(201);
    // A reservation that never checked in is not in the register.
    await reserve(c, p.rooms[1]!.id, addDays(day, 1), 1);
    const url = `/api/reports/guest-register?propertyId=${p.id}&from=${day}&to=${addDays(day, 1)}`;

    const owner = (await api(c.token).get(url)).body as GuestRegisterView;
    expect(owner.rows.map((r) => [r.fullName, r.idNumber, r.nationality])).toEqual([
      ['Aimée Kayitesi', 'PB998877', 'Rwandan'],
    ]);
    const accountant = await person(c, 'accountant');
    const hidden = (await api(accountant).get(url)).body as GuestRegisterView;
    expect(hidden.showsIdNumbers).toBe(false);
    expect(hidden.rows[0]).toMatchObject({ idNumber: null, idGiven: true });
    const housekeeper = await person(c, 'housekeeper');
    expect((await api(housekeeper).get(url)).status).toBe(403);
    const other = await newCompany();
    expect(((await api(other.token).get(url)).body as GuestRegisterView).rows).toEqual([]);
  });
});
