import type {
  AccountStatement,
  AccountView,
  BookingView,
  CalendarView,
  QuoteView,
  StayDetail,
} from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, openShift, person, today, upload, withRooms } from './helpers';

/** The next Friday on or after a day: its night is a weekend night. */
function nextFriday(day: string): string {
  let d = day;
  while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 5) d = addDays(d, 1);
  return d;
}

describe('rates and seasons', () => {
  it('prices each night by season, weekend and rate plan, and fixes the price on the stay', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2, 30000);
    const type = p.roomTypes[0]!;
    const day = await today(c);
    const fri = nextFriday(addDays(day, 3));
    // High season over the Friday, with a weekend price and a 2-night minimum.
    const season = await api(c.token).post('/api/rates/periods', {
      roomTypeId: type.id,
      name: 'High season',
      startDay: addDays(fri, -1),
      endDay: addDays(fri, 3),
      nightlyRate: 40000,
      weekendRate: 50000,
      minNights: 2,
    });
    expect(season.status).toBe(201);
    const roomOnly = await api(c.token).post('/api/rates/plans', {
      propertyId: c.propertyId,
      name: 'Room only',
      breakfastIncluded: false,
      adjustmentKind: 'fixed',
      adjustment: -5000,
      minNights: 1,
    });
    const plan = roomOnly.body.plans.find((x: { name: string }) => x.name === 'Room only');

    const q = (
      await api(c.token).get(
        `/api/frontdesk/quote?roomTypeId=${type.id}&ratePlanId=${plan.id}&arrival=${addDays(fri, -1)}&departure=${addDays(fri, 2)}`,
      )
    ).body as QuoteView;
    // Thursday 40k, Friday 50k, Saturday 50k, each 5k less.
    expect(q.nights.map((n) => n.amount)).toEqual([35000, 45000, 45000]);
    expect(q.total).toBe(125000);
    expect(q.problem).toBeNull();
    const short = (
      await api(c.token).get(`/api/frontdesk/quote?roomTypeId=${type.id}&arrival=${fri}&departure=${addDays(fri, 1)}`)
    ).body as QuoteView;
    expect(short.problem).toContain('at least 2 nights');

    // A receptionist can not book under the minimum stay; the price is fixed on the stay.
    const desk = await person(c, 'receptionist');
    const refused = await api(desk).post('/api/stays', {
      id: newId(),
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Short' },
      arrival: fri,
      departure: addDays(fri, 1),
      checkInNow: false,
    });
    expect(refused.body.code).toBe('min_stay');
    const stayId = newId();
    const made = (
      await api(desk).post('/api/stays', {
        id: stayId,
        roomId: p.rooms[0]!.id,
        ratePlanId: plan.id,
        guest: { fullName: 'Weekend' },
        arrival: addDays(fri, -1),
        departure: addDays(fri, 2),
        checkInNow: false,
      })
    ).body as StayDetail;
    expect(made.nightPrices.map((n) => n.amount)).toEqual([35000, 45000, 45000]);
    expect(made.breakfastIncluded).toBe(false);
    expect(made.folio.expectedRoomTotal).toBe(125000);

    // Raising the season price later does not change the booking already made.
    await api(c.token).patch(`/api/rates/periods/${season.body.periods[0].id}`, {
      roomTypeId: type.id,
      name: 'High season',
      startDay: addDays(fri, -1),
      endDay: addDays(fri, 3),
      nightlyRate: 90000,
      minNights: 2,
    });
    const again = (await api(c.token).get(`/api/stays/${stayId}`)).body as StayDetail;
    expect(again.folio.expectedRoomTotal).toBe(125000);
  });

  it('bills a walk-in night at its own price and keeps the rate history audited', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1, 30000);
    const day = await today(c);
    await api(c.token).post('/api/rates/periods', {
      roomTypeId: p.roomTypes[0]!.id,
      name: 'Festival',
      startDay: day,
      endDay: day,
      nightlyRate: 42000,
    });
    const s = (
      await api(c.token).post('/api/stays', {
        id: newId(),
        roomId: p.rooms[0]!.id,
        guest: { fullName: 'G', idNumber: '1' },
        arrival: day,
        departure: addDays(day, 2),
        checkInNow: true,
      })
    ).body as StayDetail;
    expect(s.folio.charges[0]!.amount).toBe(42000);
    expect(s.folio.expectedRoomTotal).toBe(30000);
    const audit = (await api(c.token).get('/api/audit')).body as { action: string }[];
    expect(audit.some((a) => a.action === 'rate.period')).toBe(true);
  });
});

describe('the reservation calendar', () => {
  it('shows stays as bars and moves a reservation to another room and dates', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 3, 20000);
    const day = await today(c);
    const id = newId();
    await api(c.token).post('/api/stays', {
      id,
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Mover' },
      arrival: addDays(day, 1),
      departure: addDays(day, 3),
      checkInNow: false,
    });
    const blocker = newId();
    await api(c.token).post('/api/stays', {
      id: blocker,
      roomId: p.rooms[2]!.id,
      guest: { fullName: 'Blocker' },
      arrival: addDays(day, 5),
      departure: addDays(day, 7),
      checkInNow: false,
    });
    const cal = (await api(c.token).get(`/api/frontdesk/calendar?propertyId=${c.propertyId}&from=${day}&days=14`))
      .body as CalendarView;
    expect(cal.rooms).toHaveLength(3);
    expect(cal.stays.map((s) => s.id).sort()).toEqual([id, blocker].sort());

    const moved = (
      await api(c.token).post(`/api/stays/${id}/reschedule`, {
        roomId: p.rooms[1]!.id,
        arrival: addDays(day, 2),
        departure: addDays(day, 5),
      })
    ).body as StayDetail;
    expect(moved.roomId).toBe(p.rooms[1]!.id);
    expect(moved.nightPrices).toHaveLength(3);
    expect(moved.movedFrom).toHaveLength(1);
    // Onto a room taken those nights: refused by the database.
    const clash = await api(c.token).post(`/api/stays/${id}/reschedule`, {
      roomId: p.rooms[2]!.id,
      arrival: addDays(day, 4),
      departure: addDays(day, 6),
    });
    expect(clash.body.code).toBe('room_taken');
    // Into the past: refused.
    const past = await api(c.token).post(`/api/stays/${id}/reschedule`, {
      roomId: p.rooms[1]!.id,
      arrival: addDays(day, -2),
      departure: addDays(day, 1),
    });
    expect(past.status).toBe(400);
  });

  it('keeps a guest in the house on their arrival day when dragged', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    const id = newId();
    await api(c.token).post('/api/stays', {
      id,
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'In', idNumber: '9' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    const bad = await api(c.token).post(`/api/stays/${id}/reschedule`, {
      roomId: p.rooms[0]!.id,
      arrival: addDays(day, 1),
      departure: addDays(day, 3),
    });
    expect(bad.status).toBe(400);
    const ok = (
      await api(c.token).post(`/api/stays/${id}/reschedule`, {
        roomId: p.rooms[1]!.id,
        arrival: day,
        departure: addDays(day, 4),
      })
    ).body as StayDetail;
    expect(ok.roomId).toBe(p.rooms[1]!.id);
    expect(ok.departure).toBe(addDays(day, 4));
  });
});

describe('groups', () => {
  it('books several rooms at once, shares a group payment out, and checks the group in and out', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 4, 20000);
    const day = await today(c);
    const bookingId = newId();
    const body = {
      id: bookingId,
      propertyId: c.propertyId,
      name: 'Uwase wedding',
      contactName: 'Alice Uwase',
      contactPhone: '+250 788 111 222',
      payer: 'group',
      arrival: day,
      departure: addDays(day, 2),
      rooms: p.rooms.slice(0, 3).map((r) => ({ stayId: newId(), roomId: r.id, adults: 2 })),
    };
    const made = await api(c.token).post('/api/bookings', body);
    expect(made.status).toBe(201);
    const g = made.body as BookingView;
    expect(g.reference).toMatch(/^G-\d{4}$/);
    expect(g.stays).toHaveLength(3);
    expect(g.balance).toBe(3 * 2 * 20000);
    // Sent twice (a retry): still one group.
    expect(((await api(c.token).post('/api/bookings', body)).body as BookingView).stays).toHaveLength(3);
    // The same room twice is refused.
    const twice = await api(c.token).post('/api/bookings', {
      ...body,
      id: newId(),
      rooms: [
        { stayId: newId(), roomId: p.rooms[3]!.id },
        { stayId: newId(), roomId: p.rooms[3]!.id },
      ],
    });
    expect(twice.status).toBe(400);

    // Rooms held under the organiser have no ID yet: check-in says which need one.
    const first = (await api(c.token).post(`/api/bookings/${bookingId}/checkin`)).body as {
      results: { ok: boolean; reason: string | null }[];
    };
    expect(first.results.every((r) => !r.ok && r.reason?.includes('ID'))).toBe(true);
    await api(c.token).patch(`/api/settings`, { settings: { requireGuestId: false } });
    const second = (await api(c.token).post(`/api/bookings/${bookingId}/checkin`)).body as {
      results: { ok: boolean }[];
      booking: BookingView;
    };
    expect(second.results.every((r) => r.ok)).toBe(true);
    expect(second.booking.stays.every((s) => s.status === 'in_house')).toBe(true);

    // One payment for the group, shared room by room; more than owed is refused.
    expect(
      (
        await api(c.token).post(`/api/bookings/${bookingId}/payments`, {
          id: newId(),
          method: 'mtn_momo',
          amount: 999999,
        })
      ).body.code,
    ).toBe('overpayment');
    const paid = (
      await api(c.token).post(`/api/bookings/${bookingId}/payments`, { id: newId(), method: 'mtn_momo', amount: 50000 })
    ).body as BookingView;
    expect(paid.paid).toBe(50000);
    expect(paid.stays[0]!.balance).toBeLessThan(0);

    // Check-out of the group: rooms that still owe stay in.
    const out = (await api(c.token).post(`/api/bookings/${bookingId}/checkout`, {})).body as {
      results: { ok: boolean; reason: string | null }[];
    };
    expect(out.results.filter((r) => r.ok)).toHaveLength(1);
    expect(out.results.filter((r) => !r.ok).every((r) => r.reason?.startsWith('Still owes'))).toBe(true);
  });
});

describe('company accounts', () => {
  it('sends a guest bill to the company at check-out, keeps its statement, and takes its payment', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2, 25000);
    const day = await today(c);
    const account = (
      await api(c.token).post('/api/accounts', {
        name: 'Kivu Tours Ltd',
        contactName: 'Eric',
        creditLimit: 30000,
        paymentTermsDays: 30,
      })
    ).body as AccountView;
    expect(account.owes).toBe(0);
    // Fields left empty are stored as nothing, and can be cleared again.
    const blank = (
      await api(c.token).post('/api/accounts', { name: 'Blank Ltd', contactName: '', taxNumber: '', notes: '' })
    ).body as AccountView;
    expect([blank.contactName, blank.taxNumber, blank.notes]).toEqual([null, null, null]);
    const cleared = (await api(c.token).patch(`/api/accounts/${account.id}`, { contactName: '' })).body as AccountView;
    expect(cleared.contactName).toBeNull();
    const desk = await person(c, 'receptionist');
    // Only managers open company accounts.
    expect((await api(desk).post('/api/accounts', { name: 'Mine' })).body.code).toBe('forbidden');

    const stayId = newId();
    await api(desk).post('/api/stays', {
      id: stayId,
      roomId: p.rooms[0]!.id,
      accountId: account.id,
      guest: { fullName: 'Tour guide', idNumber: '5' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    const out = (await api(desk).post(`/api/stays/${stayId}/checkout`, { toAccount: true })).body as StayDetail;
    expect(out.status).toBe('checked_out');
    expect(out.folio.balance).toBe(0);
    expect(out.folio.payments[0]!.method).toBe('account');

    // A second bill would pass the credit limit: a receptionist is stopped, a manager may.
    const second = newId();
    await api(c.token).post('/api/stays', {
      id: second,
      roomId: p.rooms[1]!.id,
      accountId: account.id,
      guest: { fullName: 'Driver', idNumber: '6' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    expect((await api(desk).post(`/api/stays/${second}/checkout`, { toAccount: true })).body.code).toBe('forbidden');
    expect((await api(c.token).post(`/api/stays/${second}/checkout`, { toAccount: true })).status).toBe(200);

    const st = (await api(c.token).get(`/api/accounts/${account.id}/statement`)).body as AccountStatement;
    expect(st.account.owes).toBe(50000);
    expect(st.lines.filter((l) => l.kind === 'bill')).toHaveLength(2);

    await openShift(c);
    expect(
      (
        await api(c.token).post(`/api/accounts/${account.id}/payments`, {
          id: newId(),
          propertyId: c.propertyId,
          method: 'bank',
          amount: 60000,
        })
      ).body.code,
    ).toBe('overpayment');
    const paid = (
      await api(c.token).post(`/api/accounts/${account.id}/payments`, {
        id: newId(),
        propertyId: c.propertyId,
        method: 'bank',
        amount: 50000,
        reference: 'TRF-88',
      })
    ).body as AccountStatement;
    expect(paid.account.owes).toBe(0);
    expect(paid.lines.at(-1)!.balance).toBe(0);
    const acc = (await api(c.token).get(`/api/reports/accounts?from=${day}&to=${day}`)).body as {
      totalDebit: number;
      totalCredit: number;
      lines: { code: string; balance: number }[];
    };
    expect(acc.totalDebit).toBe(acc.totalCredit);
    expect(acc.lines.find((l) => l.code === '1150')?.balance ?? 0).toBe(0);
    expect(acc.lines.find((l) => l.code === '1100')?.balance ?? 0).toBe(0);
  });
});

describe('guests and pictures', () => {
  const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

  it('stores pictures privately, by their real type, and only for people allowed', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1);
    const day = await today(c);
    const s = (
      await api(c.token).post('/api/stays', {
        id: newId(),
        roomId: p.rooms[0]!.id,
        guest: { fullName: 'Pic', idNumber: '1' },
        arrival: day,
        departure: addDays(day, 1),
        checkInNow: true,
      })
    ).body as StayDetail;
    const up = await upload(c.token, `/api/files/guest-id/${s.guestId}`, PNG);
    expect(up.status).toBe(201);
    // HTML pretending to be a picture is refused.
    const fake = await upload(
      c.token,
      `/api/files/room-type/${p.roomTypes[0]!.id}`,
      Buffer.from('<html>hi</html>'),
      'image/png',
    );
    expect(fake.status).toBe(400);
    const got = await api(c.token).get(`/api/files/guest-id/${s.guestId}`).buffer(true);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    // A housekeeper can not see ID documents; another company finds nothing.
    const hk = await person(c, 'housekeeper');
    expect((await api(hk).get(`/api/files/guest-id/${s.guestId}`)).status).toBe(403);
    const other = await newCompany('Other');
    expect((await api(other.token).get(`/api/files/guest-id/${s.guestId}`)).status).toBe(404);
    const detail = (await api(c.token).get(`/api/stays/${s.id}`)).body as StayDetail;
    expect(detail.guest.idPhoto).toBeTruthy();
    const accountant = await person(c, 'accountant');
    expect(((await api(accountant).get(`/api/stays/${s.id}`)).body as StayDetail).guest.idPhoto).toBeNull();
  });

  it('blocks a guest from new stays, with a reason, and lets a manager lift it', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1);
    const day = await today(c);
    const s = (
      await api(c.token).post('/api/stays', {
        id: newId(),
        roomId: p.rooms[0]!.id,
        guest: { fullName: 'Trouble', idNumber: '1' },
        arrival: addDays(day, 3),
        departure: addDays(day, 4),
        checkInNow: false,
      })
    ).body as StayDetail;
    expect((await api(c.token).post(`/api/guests/${s.guestId}/flags`, { blocked: true })).status).toBe(400);
    await api(c.token).post(`/api/guests/${s.guestId}/flags`, { blocked: true, blockedReason: 'Damaged the room' });
    const again = await api(c.token).post('/api/stays', {
      id: newId(),
      roomId: p.rooms[0]!.id,
      guestId: s.guestId,
      arrival: addDays(day, 5),
      departure: addDays(day, 6),
      checkInNow: false,
    });
    expect(again.body.code).toBe('guest_blocked');
    const desk = await person(c, 'receptionist');
    expect((await api(desk).post(`/api/guests/${s.guestId}/flags`, { blocked: false })).body.code).toBe('forbidden');
    await api(c.token).post(`/api/guests/${s.guestId}/flags`, { blocked: false, vip: true });
    const g = (await api(c.token).get(`/api/guests/${s.guestId}`)).body as {
      guest: { vip: boolean; blocked: boolean };
    };
    expect(g.guest).toMatchObject({ vip: true, blocked: false });
  });

  it("keeps each person's menu layout choice", async () => {
    const c = await newCompany();
    const res = await api(c.token).patch('/api/me/preferences', { navLayout: 'side' });
    expect(res.body.navLayout).toBe('side');
    expect((await api(c.token).patch('/api/me/preferences', { navLayout: 'top' })).status).toBe(400);
    const session = (await api(c.token).get('/api/me/session')).body as {
      user: { preferences: { navLayout: string } };
    };
    expect(session.user.preferences.navLayout).toBe('side');
  });
});
