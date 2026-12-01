import type { TodayView } from '@gh/contracts';
import { describe, expect, it } from 'vitest';
import { api, newCompany, openShift, person, withRooms } from './helpers';

const todayOf = async (token: string, propertyId?: string) =>
  (await api(token).get(`/api/today${propertyId ? `?propertyId=${propertyId}` : ''}`)).body as TodayView;

describe('today', () => {
  it('shows each person only the blocks their permissions allow', async () => {
    const c = await newCompany();
    await withRooms(c, 3);
    const owner = await todayOf(c.token, c.propertyId);
    const p = owner.properties[0]!;
    expect(p.rooms?.total).toBe(3);
    expect(p.money).not.toBeNull();
    expect(owner.trend).toHaveLength(30);

    const desk = await todayOf(await person(c, 'receptionist'));
    expect(desk.properties[0]!.rooms).not.toBeNull();
    expect(desk.properties[0]!.money).toBeNull();
    expect(desk.trend).toBeNull();

    const cleaner = await todayOf(await person(c, 'housekeeper'));
    expect(cleaner.properties[0]!.rooms).toBeNull();
    expect(cleaner.properties[0]!.money).toBeNull();
    expect(typeof cleaner.properties[0]!.toClean).toBe('number');
    expect(cleaner.alerts).toEqual([]);

    const cook = await todayOf(await person(c, 'kitchen'));
    expect(cook.me.kitchenWaiting).toBe(0);
    expect(cook.properties[0]!.money).toBeNull();
  });

  it('warns the owner about a cash difference and a receptionist about a closed shift', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const desk = await person(c, 'receptionist');
    expect((await todayOf(desk, c.propertyId)).alerts.map((a) => a.kind)).toContain('no_shift');
    const shift = (await openShift(c, desk, 10000)).body;
    expect((await todayOf(desk, c.propertyId)).me.shift?.id).toBe(shift.id);
    await api(desk).post(`/api/shifts/${shift.id}/close`, { countedCash: 8000 });
    const owner = await todayOf(c.token, c.propertyId);
    const cash = owner.alerts.find((a) => a.kind === 'cash_difference');
    expect(cash?.tone).toBe('danger');
    expect(cash?.title).toContain('short');
    // The receptionist does not see other people's cash.
    expect((await todayOf(desk, c.propertyId)).alerts.some((a) => a.kind === 'cash_difference')).toBe(false);
  });
});
