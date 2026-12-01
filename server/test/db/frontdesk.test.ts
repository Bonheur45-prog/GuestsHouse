import type { AccountsView, BoardView, StayDetail } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, openShift, person, today, withRooms } from './helpers';

describe('front desk: a guest from arrival to departure', () => {
  it('checks a walk-in in, bills the night, refuses double booking, takes payment and checks out', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 3, 25000);
    const room = property.rooms[0]!;
    const day = await today(c);

    const stayId = newId();
    const checkIn = await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: room.id,
      guest: { fullName: 'Jean Guest', phone: '+250 788 000 111', idType: 'national_id', idNumber: '1199080012345678' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    expect(checkIn.status).toBe(201);
    const stay = checkIn.body as StayDetail;
    expect(stay.status).toBe('in_house');
    // The first night goes on the bill at check-in.
    expect(stay.folio.charges).toHaveLength(1);
    expect(stay.folio.balance).toBe(25000);
    expect(stay.folio.expectedRoomTotal).toBe(25000);

    // The database refuses a second stay in the same room on the same night.
    const clash = await api(c.token).post('/api/stays', {
      id: newId(),
      roomId: room.id,
      guest: { fullName: 'Other Person', idNumber: 'X1' },
      arrival: addDays(day, 1),
      departure: addDays(day, 3),
      checkInNow: false,
    });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('room_taken');

    // Sending the same check-in again (a retry) answers with the same stay, not a new one.
    const again = await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: room.id,
      guest: { fullName: 'Jean Guest', idNumber: '1199080012345678' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    expect(again.status).toBe(201);
    expect((again.body as StayDetail).folio.charges).toHaveLength(1);

    // A drink on the bill.
    const charge = await api(c.token).post(`/api/stays/${stayId}/charges`, {
      id: newId(),
      kind: 'drink',
      description: 'Primus',
      quantity: 2,
      unitAmount: 1500,
    });
    expect(charge.status).toBe(201);
    expect((charge.body as StayDetail).folio.balance).toBe(28000);

    // Cash needs an open shift.
    const noShift = await api(c.token).post('/api/payments', { id: newId(), stayId, method: 'cash', amount: 10000 });
    expect(noShift.body.code).toBe('shift_required');
    expect((await openShift(c)).status).toBe(201);
    const paid = await api(c.token).post('/api/payments', { id: newId(), stayId, method: 'cash', amount: 10000 });
    expect(paid.status).toBe(201);
    expect((paid.body as StayDetail).folio.balance).toBe(18000);

    // More than the whole stay will cost is refused.
    const over = await api(c.token).post('/api/payments', { id: newId(), stayId, method: 'mtn_momo', amount: 999999 });
    expect(over.body.code).toBe('overpayment');

    // Leaving early, owing money, is refused.
    const owing = await api(c.token).post(`/api/stays/${stayId}/checkout`, {});
    expect(owing.body.code).toBe('balance_due');

    await api(c.token).post('/api/payments', {
      id: newId(),
      stayId,
      method: 'mtn_momo',
      amount: 18000,
      reference: 'MP123',
    });
    const out = await api(c.token).post(`/api/stays/${stayId}/checkout`, {});
    expect(out.status).toBe(200);
    const done = out.body as StayDetail;
    expect(done.status).toBe('checked_out');
    expect(done.folio.balance).toBe(0);
    // Checked out on the day of arrival: one night, departure moved to tomorrow.
    expect(done.departure).toBe(addDays(day, 1));

    const board = (await api(c.token).get(`/api/frontdesk/board?propertyId=${c.propertyId}`)).body as BoardView;
    const boardRoom = board.rooms.find((r) => r.room.id === room.id)!;
    expect(boardRoom.stay).toBeNull();
    expect(boardRoom.room.status).toBe('dirty');

    // The accounts balance, and the guests owe nothing.
    const acc = (await api(c.token).get(`/api/reports/accounts?from=${addDays(day, -1)}&to=${addDays(day, 1)}`))
      .body as AccountsView;
    expect(acc.totalDebit).toBe(acc.totalCredit);
    expect(acc.lines.find((l) => l.code === '1100')?.balance ?? 0).toBe(0);
    expect(acc.lines.find((l) => l.code === '4000')?.balance).toBe(25000);
    expect(acc.lines.find((l) => l.code === '4110')?.balance).toBe(3000);
  });

  it('turns a reservation into a stay and keeps the guest ID rule', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 2);
    const day = await today(c);
    const id = newId();
    const res = await api(c.token).post('/api/stays', {
      id,
      roomId: property.rooms[1]!.id,
      guest: { fullName: 'Reserved Guest', phone: '0788123456' },
      arrival: day,
      departure: addDays(day, 3),
      checkInNow: false,
      source: 'phone',
    });
    expect(res.status).toBe(201);
    expect((res.body as StayDetail).folio.charges).toHaveLength(0);

    const board = (await api(c.token).get(`/api/frontdesk/board?propertyId=${c.propertyId}`)).body as BoardView;
    expect(board.arrivals.map((a) => a.id)).toContain(id);

    const noId = await api(c.token).post(`/api/stays/${id}/checkin`, {});
    expect(noId.body.code).toBe('guest_id_required');
    const ok = await api(c.token).post(`/api/stays/${id}/checkin`, { idNumber: 'PA998877' });
    expect(ok.status).toBe(200);
    expect((ok.body as StayDetail).status).toBe('in_house');
    expect((ok.body as StayDetail).folio.totalCharges).toBe(30000);

    // Moving rooms keeps the bill and frees the old room.
    const move = await api(c.token).post(`/api/stays/${id}/move`, {
      roomId: property.rooms[0]!.id,
      reason: 'Broken shower',
    });
    expect(move.status).toBe(200);
    expect((move.body as StayDetail).roomNumber).toBe(property.rooms[0]!.number);
    expect((move.body as StayDetail).movedFrom).toHaveLength(1);
  });

  it('cancels a charge with a reason and reverses it in the accounts', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1);
    const day = await today(c);
    const id = newId();
    await api(c.token).post('/api/stays', {
      id,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    const chargeId = newId();
    await api(c.token).post(`/api/stays/${id}/charges`, {
      id: chargeId,
      kind: 'laundry',
      description: 'Laundry',
      unitAmount: 5000,
    });
    const voided = await api(c.token).post(`/api/charges/${chargeId}/void`, { reason: 'Entered twice' });
    expect(voided.status).toBe(200);
    expect((voided.body as StayDetail).folio.balance).toBe(30000);
    const again = await api(c.token).post(`/api/charges/${chargeId}/void`, { reason: 'Entered twice' });
    expect(again.body.code).toBe('already_voided');
    const acc = (await api(c.token).get(`/api/reports/accounts?from=${day}&to=${day}`)).body as AccountsView;
    expect(acc.totalDebit).toBe(acc.totalCredit);
    expect(acc.lines.find((l) => l.code === '4200')?.balance ?? 0).toBe(0);
  });

  it('replays the first answer when a write is sent twice with the same key', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1);
    const day = await today(c);
    const stayId = newId();
    await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    const key = `k${newId().replace(/-/g, '')}`;
    const body = { id: newId(), stayId, method: 'mtn_momo', amount: 5000 };
    const first = await api(c.token).post('/api/payments', body).set('Idempotency-Key', key);
    const second = await api(c.token).post('/api/payments', body).set('Idempotency-Key', key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect((second.body as StayDetail).folio.payments).toHaveLength(1);
    const misuse = await api(c.token)
      .post('/api/payments', { ...body, amount: 6000 })
      .set('Idempotency-Key', key);
    expect(misuse.body.code).toBe('idempotency_reused');
  });
});

describe('front desk rules from settings', () => {
  it('asks for the deposit at check-in when the company requires one', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1, 20000);
    await api(c.token).patch('/api/settings', { settings: { depositRequired: true, depositPercent: 50 } });
    const day = await today(c);
    const base = {
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    };
    const none = await api(c.token).post('/api/stays', { id: newId(), ...base });
    expect(none.body.code).toBe('deposit_required');
    const ok = await api(c.token).post('/api/stays', {
      id: newId(),
      ...base,
      payment: { id: newId(), method: 'mtn_momo', amount: 10000 },
    });
    expect(ok.status).toBe(201);
  });

  it('makes a person with a first password change it', async () => {
    const c = await newCompany();
    const token = await person(c, 'receptionist');
    const session = (await api(token).get('/api/me/session')).body as { user: { mustChangePassword: boolean } };
    expect(session.user.mustChangePassword).toBe(true);
    const changed = await api(token).post('/api/me/password', {
      currentPassword: 'staff password 1',
      newPassword: 'my own password 9',
    });
    expect(changed.status).toBe(200);
    const after = (await api(token).get('/api/me/session')).body as { user: { mustChangePassword: boolean } };
    expect(after.user.mustChangePassword).toBe(false);
  });
});
