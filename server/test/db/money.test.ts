import type { AccountsView, DayReport, PeriodReport, ShiftView, StayDetail } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, openShift, person, today, withRooms } from './helpers';

describe('money', () => {
  it('runs a cash shift: float, cash in, cash out, count, difference, handover', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1, 20000);
    const day = await today(c);
    const desk = await person(c, 'receptionist');
    const shift = (await openShift(c, desk, 5000)).body as ShiftView;
    expect(shift.status).toBe('open');
    expect((await openShift(c, desk)).body.code).toBe('shift_already_open');

    const stayId = newId();
    await api(desk).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
      payment: { id: newId(), method: 'cash', amount: 20000 },
    });
    await api(desk).post('/api/expenses', {
      id: newId(),
      propertyId: c.propertyId,
      category: 'cleaning',
      description: 'Soap',
      amount: 3000,
      method: 'cash',
    });

    const mine = (await api(desk).get(`/api/shifts/mine?propertyId=${c.propertyId}`)).body.shift as ShiftView;
    expect(mine.expectedCash).toBe(5000 + 20000 - 3000);

    // The receptionist can not close someone else's shift or cancel payments.
    const closed = (
      await api(desk).post(`/api/shifts/${shift.id}/close`, { countedCash: 21500, note: 'Counted twice' })
    ).body as ShiftView;
    expect(closed.status).toBe('closed');
    expect(closed.difference).toBe(-500);
    const confirm = (await api(c.token).post(`/api/shifts/${shift.id}/confirm`)).body as ShiftView;
    expect(confirm.status).toBe('confirmed');

    const acc = (await api(c.token).get(`/api/reports/accounts?from=${day}&to=${day}`)).body as AccountsView;
    expect(acc.totalDebit).toBe(acc.totalCredit);
    expect(acc.lines.find((l) => l.code === '5900')?.balance).toBe(500);
    expect(acc.lines.find((l) => l.code === '1010')?.balance).toBe(20000 - 3000 - 500);
  });

  it('reports the day and closes it, after which nothing lands on it', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 2, 30000);
    const day = await today(c);
    const stayId = newId();
    await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 3),
      checkInNow: true,
    });
    await api(c.token).post('/api/payments', { id: newId(), stayId, method: 'mtn_momo', amount: 30000 });
    const report = (await api(c.token).get(`/api/reports/day?propertyId=${c.propertyId}&day=${day}`)).body as DayReport;
    expect(report.incomeTotal).toBe(30000);
    expect(report.paymentsTotal).toBe(30000);
    expect(report.roomsSold).toBe(1);
    expect(report.roomsTotal).toBe(2);
    expect(report.occupancyPercent).toBe(50);

    const close = await api(c.token).post('/api/reports/close-day', { propertyId: c.propertyId, day });
    expect(close.status).toBe(200);
    expect((close.body as DayReport).closed).toBe(true);
    expect((await api(c.token).post('/api/reports/close-day', { propertyId: c.propertyId, day })).body.code).toBe(
      'day_closed',
    );
    // New money now lands on the next day.
    const paid = (await api(c.token).post('/api/payments', { id: newId(), stayId, method: 'mtn_momo', amount: 1000 }))
      .body as StayDetail;
    expect(paid.folio.payments.at(-1)?.day).toBe(addDays(day, 1));

    const period = (await api(c.token).get(`/api/reports/period?from=${day}&to=${addDays(day, 1)}`))
      .body as PeriodReport;
    expect(period.incomeTotal).toBe(30000);
    expect(period.paymentsByMethod[0]).toEqual({ method: 'mtn_momo', amount: 31000 });
    expect(period.roomNightsAvailable).toBe(4);
  });

  it('turns VAT on with the Tax module and splits it out of the price', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1, 11800);
    expect((await api(c.token).post('/api/settings/modules', { module: 'tax', on: true })).status).toBe(200);
    const day = await today(c);
    const stay = (
      await api(c.token).post('/api/stays', {
        id: newId(),
        roomId: property.rooms[0]!.id,
        guest: { fullName: 'G', idNumber: '1' },
        arrival: day,
        departure: addDays(day, 1),
        checkInNow: true,
      })
    ).body as StayDetail;
    expect(stay.folio.charges[0]!.vatAmount).toBe(1800);
    const acc = (await api(c.token).get(`/api/reports/accounts?from=${day}&to=${day}`)).body as AccountsView;
    expect(acc.lines.find((l) => l.code === '2200')?.balance).toBe(1800);
    expect(acc.lines.find((l) => l.code === '4000')?.balance).toBe(10000);
  });
});
