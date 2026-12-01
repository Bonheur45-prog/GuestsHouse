import type { MenuView, OrderView, StayDetail } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, openShift, person, today, withRooms } from './helpers';

async function menu(token: string) {
  const cat = (await api(token).post('/api/restaurant/menu/categories', { name: 'Mains' })).body as MenuView;
  const withItems = (
    await api(token).post('/api/restaurant/menu/items', {
      categoryId: cat.categories[0]!.id,
      name: 'Tilapia',
      price: 8000,
    })
  ).body as MenuView;
  const full = (
    await api(token).post('/api/restaurant/menu/items', {
      categoryId: cat.categories[0]!.id,
      name: 'Fanta',
      price: 1000,
      kind: 'drink',
      station: 'bar',
    })
  ).body as MenuView;
  void withItems;
  return { fish: full.items.find((i) => i.name === 'Tilapia')!, soda: full.items.find((i) => i.name === 'Fanta')! };
}

describe('restaurant', () => {
  it('takes an order, sends it to the kitchen, and puts it on the room bill with the room service fee', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1, 20000);
    await api(c.token).patch('/api/settings', { settings: { roomServiceFeeKind: 'fixed', roomServiceFee: 1000 } });
    const day = await today(c);
    const stayId = newId();
    await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'Hungry', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    const { fish, soda } = await menu(c.token);

    const order = (
      await api(c.token).post('/api/restaurant/orders', {
        id: newId(),
        propertyId: c.propertyId,
        service: 'room',
        stayId,
        lines: [
          { id: newId(), menuItemId: fish.id, quantity: 1 },
          { id: newId(), menuItemId: soda.id, quantity: 2, note: 'Cold' },
        ],
      })
    ).body as OrderView;
    expect(order.total).toBe(8000 + 2000 + 1000);
    expect(order.lines.every((l) => l.status === 'sent')).toBe(true);

    const kitchen = await person(c, 'kitchen');
    const tickets = (await api(kitchen).get(`/api/restaurant/orders?propertyId=${c.propertyId}&scope=kitchen`))
      .body as OrderView[];
    expect(tickets).toHaveLength(1);
    const ready = await api(kitchen).post(`/api/restaurant/order-lines/${order.lines[0]!.id}/status`, {
      status: 'ready',
    });
    expect(ready.status).toBe(200);
    // The kitchen can not take payments or charge rooms.
    expect((await api(kitchen).post(`/api/restaurant/orders/${order.id}/charge`, { stayId })).body.code).toBe(
      'forbidden',
    );

    const charged = (await api(c.token).post(`/api/restaurant/orders/${order.id}/charge`, { stayId }))
      .body as OrderView;
    expect(charged.status).toBe('charged');
    const stay = (await api(c.token).get(`/api/stays/${stayId}`)).body as StayDetail;
    expect(stay.folio.totalCharges).toBe(20000 + 11000);
    expect(stay.folio.charges.map((ch) => ch.kind)).toEqual(
      expect.arrayContaining(['room', 'food', 'drink', 'room_service']),
    );
  });

  it('takes payment for a walk-in order and closes it', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const { fish } = await menu(c.token);
    const waiter = await person(c, 'waiter');
    const order = (
      await api(waiter).post('/api/restaurant/orders', {
        id: newId(),
        propertyId: c.propertyId,
        service: 'dine_in',
        tableLabel: 'T4',
        lines: [{ id: newId(), menuItemId: fish.id, quantity: 2 }],
      })
    ).body as OrderView;
    expect(order.total).toBe(16000);
    expect(
      (await api(waiter).post('/api/payments', { id: newId(), orderId: order.id, method: 'cash', amount: 16000 })).body
        .code,
    ).toBe('shift_required');
    await openShift(c, waiter);
    expect(
      (await api(waiter).post('/api/payments', { id: newId(), orderId: order.id, method: 'cash', amount: 20000 })).body
        .code,
    ).toBe('overpayment');
    await api(waiter).post('/api/payments', { id: newId(), orderId: order.id, method: 'cash', amount: 6000 });
    const done = (
      await api(waiter).post('/api/payments', { id: newId(), orderId: order.id, method: 'airtel_money', amount: 10000 })
    ).body as OrderView;
    expect(done.status).toBe('paid');
    expect(done.paid).toBe(16000);
    const day = await today(c);
    const report = (await api(c.token).get(`/api/reports/day?propertyId=${c.propertyId}&day=${day}`)).body;
    expect(report.incomeTotal).toBe(16000);
    const acc = (await api(c.token).get(`/api/reports/accounts?from=${day}&to=${day}`)).body;
    expect(acc.totalDebit).toBe(acc.totalCredit);
    expect(acc.lines.find((l: { code: string }) => l.code === '1100')?.balance ?? 0).toBe(0);
  });

  it('follows the meals-in-rooms setting', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 1);
    const day = await today(c);
    const stayId = newId();
    await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    const { fish } = await menu(c.token);
    await api(c.token).patch('/api/settings', { settings: { mealsInRooms: false } });
    const res = await api(c.token).post('/api/restaurant/orders', {
      id: newId(),
      propertyId: c.propertyId,
      service: 'room',
      stayId,
      lines: [{ id: newId(), menuItemId: fish.id, quantity: 1 }],
    });
    expect(res.body.code).toBe('meals_in_rooms_off');
  });
});
