import type { StayDetail } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, person, today, upload, withRooms, type Company } from './helpers';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

async function rulesRequired(c: Company) {
  const res = await api(c.token).patch('/api/settings', {
    settings: { houseRules: 'No smoking in the rooms.\nQuiet after 22:00.', houseRulesRequired: true },
  });
  expect(res.status).toBe(200);
}

function walkIn(roomId: string, day: string, extra: Record<string, unknown> = {}, email?: string) {
  return {
    id: newId(),
    roomId,
    guest: { fullName: 'Ange Mutoni', idType: 'national_id', idNumber: `ID-${newId()}`, ...(email ? { email } : {}) },
    arrival: day,
    departure: addDays(day, 1),
    checkInNow: true,
    ...extra,
  };
}

describe('house rules at check-in', () => {
  it('waits for the rules when the property requires them, and keeps how they were accepted', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 3);
    const day = await today(c);
    await rulesRequired(c);

    const refused = await api(c.token).post('/api/stays', walkIn(p.rooms[0]!.id, day));
    expect(refused.body.code).toBe('rules_not_accepted');

    // A typed name needs the name.
    const noName = await api(c.token).post('/api/stays', walkIn(p.rooms[0]!.id, day, { rules: { method: 'typed' } }));
    expect(noName.status).toBe(400);

    const typed = await api(c.token).post(
      '/api/stays',
      walkIn(p.rooms[0]!.id, day, { rules: { method: 'typed', signedName: 'Ange Mutoni' } }),
    );
    expect(typed.status).toBe(201);
    const stay = typed.body as StayDetail;
    expect(stay.rules).toMatchObject({ method: 'typed', signedName: 'Ange Mutoni', signature: null });

    // By email: only when the guest has an address.
    const noAddress = await api(c.token).post(
      '/api/stays',
      walkIn(p.rooms[1]!.id, day, { rules: { method: 'email' } }),
    );
    expect(noAddress.body.code).toBe('rules_email_needs_address');
    const emailed = await api(c.token).post(
      '/api/stays',
      walkIn(p.rooms[1]!.id, day, { rules: { method: 'email', signedName: 'ignored' } }, 'ange@example.com'),
    );
    expect(emailed.status).toBe(201);
    expect((emailed.body as StayDetail).rules).toMatchObject({ method: 'email', signedName: null });
  });

  it('asks for the rules when a reservation checks in, and a signature can be added', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    const booked = await api(c.token).post('/api/stays', { ...walkIn(p.rooms[0]!.id, day), checkInNow: false });
    expect(booked.status).toBe(201);
    const id = (booked.body as StayDetail).id;
    await rulesRequired(c);

    expect((await api(c.token).post(`/api/stays/${id}/checkin`, {})).body.code).toBe('rules_not_accepted');
    const done = await api(c.token).post(`/api/stays/${id}/checkin`, {
      rules: { method: 'drawn', signedName: 'Ange Mutoni' },
    });
    expect(done.status).toBe(200);
    expect((done.body as StayDetail).rules?.method).toBe('drawn');

    // The drawn signature: front desk may add it, a housekeeper may not, another company finds nothing.
    const housekeeper = await person(c, 'housekeeper');
    expect((await upload(housekeeper, `/api/files/signature/${id}`, PNG)).status).toBe(403);
    expect((await upload(c.token, `/api/files/signature/${id}`, PNG)).status).toBe(201);
    const after = (await api(c.token).get(`/api/stays/${id}`)).body as StayDetail;
    expect(after.rules?.signature).toBeTruthy();
    const other = await newCompany();
    expect((await upload(other.token, `/api/files/signature/${id}`, PNG)).status).toBe(404);
  });

  it('checks in without the rules when the property does not require them', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1);
    const day = await today(c);
    const res = await api(c.token).post('/api/stays', walkIn(p.rooms[0]!.id, day));
    expect(res.status).toBe(201);
    expect((res.body as StayDetail).rules).toBeNull();
  });
});
