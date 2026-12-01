import type {
  BoardView,
  HousekeepingView,
  InboxView,
  JobsView,
  JobView,
  LaundryView,
  LostItemView,
  StayDetail,
  StockView,
  TodayView,
} from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, person, today, withRooms } from './helpers';

const idOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sub as string;

async function roomStatus(token: string, propertyId: string, roomId: string) {
  const b = (await api(token).get(`/api/frontdesk/board?propertyId=${propertyId}`)).body as BoardView;
  return b.rooms.find((r) => r.room.id === roomId)!.room.status;
}

describe('new companies', () => {
  it('start with the Stage 3 modules and roles', async () => {
    const c = await newCompany();
    expect(c.session.access!.modules).toEqual(expect.arrayContaining(['maintenance', 'laundry', 'stock']));
    const roles = (await api(c.token).get('/api/roles')).body as { key: string | null }[];
    expect(roles.map((r) => r.key)).toEqual(
      expect.arrayContaining(['supervisor', 'laundry', 'maintenance', 'storekeeper']),
    );
  });
});

describe('maintenance', () => {
  it('runs a repair from report to fixed, holding and giving back the room', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const room = p.rooms[0]!;
    const desk = await person(c, 'receptionist');
    const fixer = await person(c, 'maintenance');

    // A receptionist reports, but may not take the room out of order.
    const refused = await api(desk).post('/api/maintenance', {
      id: newId(),
      propertyId: c.propertyId,
      roomId: room.id,
      title: 'Shower leaking',
      holdRoom: true,
    });
    expect(refused.status).toBe(403);
    const jobId = newId();
    const job = (
      await api(c.token).post('/api/maintenance', {
        id: jobId,
        propertyId: c.propertyId,
        roomId: room.id,
        title: 'Shower leaking',
        priority: 'urgent',
        holdRoom: true,
      })
    ).body as JobView;
    expect(job.holdsRoom).toBe(true);
    expect(await roomStatus(c.token, c.propertyId, room.id)).toBe('out_of_order');
    // Sent twice, kept once.
    await api(c.token).post('/api/maintenance', {
      id: jobId,
      propertyId: c.propertyId,
      roomId: room.id,
      title: 'Shower leaking',
    });
    expect(
      ((await api(c.token).get(`/api/maintenance?propertyId=${c.propertyId}`)).body as JobsView).jobs,
    ).toHaveLength(1);
    // Urgent: the repair person hears about it.
    expect(((await api(fixer).get('/api/inbox')).body as InboxView).items[0]!.kind).toBe('maintenance');

    // Only a manager gives the job; only the person given it (or a manager) moves it on.
    expect((await api(desk).patch(`/api/maintenance/${jobId}`, { status: 'done' })).status).toBe(403);
    expect((await api(fixer).patch(`/api/maintenance/${jobId}`, { status: 'in_progress' })).status).toBe(403);
    const list = (await api(c.token).get(`/api/maintenance?propertyId=${c.propertyId}`)).body as JobsView;
    expect(list.workers.map((w) => w.id)).toContain(idOf(fixer));
    expect((await api(c.token).patch(`/api/maintenance/${jobId}`, { assigneeId: idOf(desk) })).status).toBe(400);
    await api(c.token).patch(`/api/maintenance/${jobId}`, { assigneeId: idOf(fixer) });
    await api(fixer).patch(`/api/maintenance/${jobId}`, { status: 'in_progress', note: 'Washer replaced' });
    const done = (await api(fixer).patch(`/api/maintenance/${jobId}`, { status: 'done' })).body as JobView;
    expect(done.status).toBe('done');
    expect(done.events.map((e) => e.text)).toEqual(
      expect.arrayContaining(['Washer replaced', 'Fixed', expect.stringContaining('Given to')]),
    );
    // The room comes back, to be cleaned after the work.
    expect(await roomStatus(c.token, c.propertyId, room.id)).toBe('dirty');
    // An ended job stays ended.
    expect((await api(c.token).patch(`/api/maintenance/${jobId}`, { status: 'open' })).status).toBe(400);
  });

  it('does not take an occupied room out of order, and needs a room or a place', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1);
    const day = await today(c);
    await api(c.token).post('/api/stays', {
      id: newId(),
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'In house', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    const busy = await api(c.token).post('/api/maintenance', {
      id: newId(),
      propertyId: c.propertyId,
      roomId: p.rooms[0]!.id,
      title: 'Light broken',
      holdRoom: true,
    });
    expect(busy.status).toBe(400);
    const nowhere = await api(c.token).post('/api/maintenance', {
      id: newId(),
      propertyId: c.propertyId,
      title: 'Something',
    });
    expect(nowhere.status).toBe(400);
    const place = await api(c.token).post('/api/maintenance', {
      id: newId(),
      propertyId: c.propertyId,
      place: 'Generator',
      title: 'Will not start',
    });
    expect(place.status).toBe(201);
    // A cook may report; another company cannot see it.
    const cook = await person(c, 'kitchen');
    expect(
      (
        await api(cook).post('/api/maintenance', {
          id: newId(),
          propertyId: c.propertyId,
          place: 'Kitchen',
          title: 'Fridge warm',
        })
      ).status,
    ).toBe(201);
    const other = await newCompany('Elsewhere');
    expect((await api(other.token).get(`/api/maintenance/${place.body.id}`)).status).toBe(404);
  });
});

describe('laundry', () => {
  it('prices from the list, charges the room, moves step by step, and cancels with the charge', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1);
    const day = await today(c);
    const stayId = newId();
    await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Guest', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    const desk = await person(c, 'receptionist');
    const washer = await person(c, 'laundry');
    // Only someone with the price list permission edits it.
    expect(
      (await api(desk).post('/api/laundry/prices', { propertyId: c.propertyId, name: 'Shirt', price: 1000 })).status,
    ).toBe(403);
    await api(c.token).post('/api/laundry/prices', { propertyId: c.propertyId, name: 'Shirt', price: 1000 });
    let v = (
      await api(c.token).post('/api/laundry/prices', { propertyId: c.propertyId, name: 'Trousers', price: 1500 })
    ).body as LaundryView;
    const shirt = v.prices.find((x) => x.name === 'Shirt')!;
    const trousers = v.prices.find((x) => x.name === 'Trousers')!;

    // The device sends counts only; a same-day ticket adds 50%.
    const ticketId = newId();
    v = (
      await api(desk).post('/api/laundry/tickets', {
        id: ticketId,
        stayId,
        express: true,
        lines: [
          { priceId: shirt.id, quantity: 3 },
          { priceId: trousers.id, quantity: 1 },
        ],
      })
    ).body as LaundryView;
    const ticket = v.tickets.find((x) => x.id === ticketId)!;
    expect(ticket.total).toBe(3 * 1500 + 2250);
    expect(ticket.number).toBe('L-0001');
    const bill = (await api(c.token).get(`/api/stays/${stayId}`)).body as StayDetail;
    expect(bill.folio.charges.find((x) => x.kind === 'laundry')?.amount).toBe(ticket.total);
    // Sent twice, charged once.
    await api(desk).post('/api/laundry/tickets', { id: ticketId, stayId, lines: [{ priceId: shirt.id, quantity: 1 }] });
    expect(
      ((await api(c.token).get(`/api/stays/${stayId}`)).body as StayDetail).folio.charges.filter(
        (x) => x.kind === 'laundry',
      ),
    ).toHaveLength(1);

    // Steps in order; the laundry moves it, not reception.
    expect((await api(washer).post(`/api/laundry/tickets/${ticketId}/status`, { status: 'ready' })).status).toBe(400);
    expect((await api(desk).post(`/api/laundry/tickets/${ticketId}/status`, { status: 'washing' })).status).toBe(403);
    await api(washer).post(`/api/laundry/tickets/${ticketId}/status`, { status: 'washing' });
    await api(washer).post(`/api/laundry/tickets/${ticketId}/status`, { status: 'ready' });
    expect(((await api(desk).get('/api/inbox')).body as InboxView).items[0]!.kind).toBe('laundry');

    // Cancelling needs the right to cancel charges, and takes the charge off.
    expect(
      (await api(washer).post(`/api/laundry/tickets/${ticketId}/status`, { status: 'cancelled', reason: 'Wrong room' }))
        .status,
    ).toBe(403);
    await api(c.token).post(`/api/laundry/tickets/${ticketId}/status`, { status: 'cancelled', reason: 'Wrong room' });
    const after = (await api(c.token).get(`/api/stays/${stayId}`)).body as StayDetail;
    expect(after.folio.charges.find((x) => x.kind === 'laundry')?.voidedAt).not.toBeNull();
  });

  it('keeps linen numbers that never go below zero', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    let v = (await api(c.token).post('/api/laundry/linen', { propertyId: c.propertyId, name: 'Bath towel', par: 40 }))
      .body as LaundryView;
    const towel = v.linen![0]!;
    const move = (kind: string, quantity: number, extra = {}) =>
      api(c.token).post('/api/laundry/linen/moves', { id: newId(), itemId: towel.id, kind, quantity, ...extra });
    await move('bought', 30);
    await move('to_laundry', 12);
    await move('from_laundry', 5);
    expect((await move('to_laundry', 99)).status).toBe(400);
    await move('discarded', 2, { from: 'laundry' });
    v = (await move('count', 20)).body as LaundryView;
    expect(v.linen![0]).toMatchObject({ onShelf: 20, atLaundry: 5, owned: 25 });
    // A housekeeper counts linen; a cook does not see it.
    const cook = await person(c, 'kitchen');
    expect((await api(cook).get(`/api/laundry?propertyId=${c.propertyId}`)).status).toBe(403);
  });
});

describe('stock', () => {
  it('receives at average cost, uses into cost of sales, owes and pays the supplier, and warns when low', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const day = await today(c);
    const store = await person(c, 'storekeeper');
    const cook = await person(c, 'kitchen');
    // Only a manager sets up items and suppliers.
    expect(
      (
        await api(store).post('/api/stock/items', {
          propertyId: c.propertyId,
          name: 'Rice',
          unit: 'kg',
          category: 'food',
          lowLevel: 5,
        })
      ).status,
    ).toBe(403);
    await api(c.token).post('/api/stock/items', {
      propertyId: c.propertyId,
      name: 'Rice',
      unit: 'kg',
      category: 'food',
      lowLevel: 5,
    });
    let v = (await api(c.token).post(`/api/stock/suppliers?propertyId=${c.propertyId}`, { name: 'Kimironko market' }))
      .body as StockView;
    const rice = v.items[0]!;
    const supplier = v.suppliers[0]!;

    // 10 kg for 15,000, then 10 kg for 25,000: average 2,000 a kg.
    const delivery = {
      id: newId(),
      propertyId: c.propertyId,
      supplierId: supplier.id,
      lines: [{ itemId: rice.id, quantity: 10, cost: 15000 }],
    };
    await api(store).post('/api/stock/deliveries', delivery);
    await api(store).post('/api/stock/deliveries', delivery); // sent twice, received once
    v = (
      await api(store).post('/api/stock/deliveries', {
        id: newId(),
        propertyId: c.propertyId,
        supplierId: supplier.id,
        lines: [{ itemId: rice.id, quantity: 10, cost: 25000 }],
      })
    ).body as StockView;
    expect(v.items[0]).toMatchObject({ quantity: 20, averageCost: 2000, value: 40000 });
    expect(v.suppliers[0]!.owed).toBe(40000);

    // The kitchen uses 15.5 kg: cost of sales 31,000; a little left, so the managers hear.
    expect(
      (await api(cook).post('/api/stock/use', { id: newId(), itemId: rice.id, kind: 'use', quantity: 25 })).status,
    ).toBe(400);
    v = (await api(cook).post('/api/stock/use', { id: newId(), itemId: rice.id, kind: 'use', quantity: 15.5 }))
      .body as StockView;
    expect(v.items[0]).toMatchObject({ quantity: 4.5, low: true });
    expect(v.month.used).toBe(31000);
    const inbox = (await api(c.token).get('/api/inbox')).body as InboxView;
    expect(inbox.items.some((n) => n.kind === 'low_stock')).toBe(true);

    // A count finds 4 kg: half a kilo missing, worth 1,000, recorded as a loss.
    v = (
      await api(store).post('/api/stock/counts', {
        id: newId(),
        propertyId: c.propertyId,
        counts: [{ itemId: rice.id, quantity: 4 }],
      })
    ).body as StockView;
    expect(v.items[0]!.quantity).toBe(4);
    expect(v.month.lost).toBe(1000);

    // Paying the supplier: cash needs an open shift; the debt goes down.
    const pay = { id: newId(), propertyId: c.propertyId, supplierId: supplier.id, amount: 30000, method: 'mtn_momo' };
    expect((await api(store).post('/api/stock/supplier-payments', pay)).status).toBe(403);
    v = (await api(c.token).post('/api/stock/supplier-payments', pay)).body as StockView;
    expect(v.suppliers[0]!.owed).toBe(10000);

    // The books balance: stock on hand equals what the ledger says.
    const accounts = (await api(c.token).get(`/api/reports/accounts?propertyId=${c.propertyId}&from=${day}&to=${day}`))
      .body as {
      lines: { code: string; balance: number }[];
    };
    expect(accounts.lines.find((l) => l.code === '1300')?.balance).toBe(v.totalValue);
    expect(accounts.lines.find((l) => l.code === '2100')?.balance).toBe(10000);
  });
});

describe('housekeeping', () => {
  it('gives out rooms, checks the checklist, and inspects or sends a room back', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const room = p.rooms[0]!;
    const hk = await person(c, 'housekeeper');
    const boss = await person(c, 'supervisor');
    const desk = await person(c, 'receptionist');
    const cook = await person(c, 'kitchen');
    await api(c.token).post(`/api/housekeeping/rooms/${room.id}`, { status: 'dirty' });

    // The supervisor writes the checklist and gives the room out; reception may not.
    let v = (
      await api(boss).put(`/api/housekeeping/checklists/${room.roomTypeId}`, {
        items: ['Bed made', 'Bathroom', 'Towels'],
      })
    ).body as HousekeepingView;
    expect(v.roomTypes.find((x) => x.id === room.roomTypeId)?.checklist).toHaveLength(3);
    expect(
      (
        await api(desk).post('/api/housekeeping/assign', {
          propertyId: c.propertyId,
          assignments: [{ roomId: room.id, userId: idOf(hk) }],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(boss).post('/api/housekeeping/assign', {
          propertyId: c.propertyId,
          assignments: [{ roomId: room.id, userId: idOf(cook) }],
        })
      ).status,
    ).toBe(400);
    v = (
      await api(boss).post('/api/housekeeping/assign', {
        propertyId: c.propertyId,
        assignments: [{ roomId: room.id, userId: idOf(hk) }],
      })
    ).body as HousekeepingView;
    expect(v.rooms.find((r) => r.roomId === room.id)?.assigneeId).toBe(idOf(hk));
    expect(((await api(hk).get(`/api/today?propertyId=${c.propertyId}`)).body as TodayView).me.myRooms).toBe(1);

    // Every item ticked, or a reason.
    const cleaningId = newId();
    expect(
      (await api(hk).post(`/api/housekeeping/rooms/${room.id}`, { status: 'clean', cleaningId, checked: ['Bed made'] }))
        .status,
    ).toBe(400);
    await api(hk).post(`/api/housekeeping/rooms/${room.id}`, {
      status: 'clean',
      cleaningId,
      checked: ['Bed made', 'Bathroom', 'Towels'],
      linenChanged: true,
    });
    await api(hk).post(`/api/housekeeping/rooms/${room.id}`, {
      status: 'clean',
      cleaningId,
      checked: ['Bed made', 'Bathroom', 'Towels'],
    });

    // A housekeeper does not inspect; the supervisor sends it back, and the cleaner hears why.
    expect((await api(hk).post(`/api/housekeeping/rooms/${room.id}`, { status: 'inspected' })).status).toBe(403);
    await api(boss).post(`/api/housekeeping/rooms/${room.id}/send-back`, { reason: 'Dust under the bed' });
    v = (await api(boss).get(`/api/housekeeping?propertyId=${c.propertyId}`)).body as HousekeepingView;
    const r = v.rooms.find((x) => x.roomId === room.id)!;
    expect(r.status).toBe('dirty');
    expect(r.lastCleaning).toMatchObject({ passed: false, linenChanged: true, inspectionNote: 'Dust under the bed' });
    expect(((await api(hk).get('/api/inbox')).body as InboxView).items[0]!.title).toContain('needs another clean');

    await api(hk).post(`/api/housekeeping/rooms/${room.id}`, {
      status: 'clean',
      cleaningId: newId(),
      checked: ['Bed made', 'Bathroom', 'Towels'],
    });
    await api(boss).post(`/api/housekeeping/rooms/${room.id}`, { status: 'inspected' });
    v = (await api(boss).get(`/api/housekeeping?propertyId=${c.propertyId}`)).body as HousekeepingView;
    expect(v.rooms.find((x) => x.roomId === room.id)?.lastCleaning?.passed).toBe(true);
  });

  it('keeps lost and found items until they go back to someone', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 1);
    const day = await today(c);
    await api(c.token).post('/api/stays', {
      id: newId(),
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Owner Of Watch', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    const hk = await person(c, 'housekeeper');
    const id = newId();
    const list = (
      await api(hk).post('/api/lost-found', {
        id,
        propertyId: c.propertyId,
        roomId: p.rooms[0]!.id,
        description: 'Silver watch',
      })
    ).body as LostItemView[];
    expect(list[0]).toMatchObject({ status: 'kept', lastGuest: 'Owner Of Watch', roomNumber: p.rooms[0]!.number });
    expect((await api(hk).post(`/api/lost-found/${id}/handle`, { status: 'returned' })).status).toBe(400);
    const done = (
      await api(hk).post(`/api/lost-found/${id}/handle`, { status: 'returned', handedTo: 'Owner Of Watch, by courier' })
    ).body as LostItemView[];
    expect(done[0]!.status).toBe('returned');
    expect((await api(hk).post(`/api/lost-found/${id}/handle`, { status: 'disposed' })).status).toBe(400);
    const cook = await person(c, 'kitchen');
    expect((await api(cook).get(`/api/lost-found?propertyId=${c.propertyId}`)).status).toBe(403);
  });
});
