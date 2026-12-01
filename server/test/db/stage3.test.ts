import type { BoardView, InboxView, JobsView, JobView, LaundryView, StayDetail } from '@gh/contracts';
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
    let v = (await api(c.token).post('/api/laundry/prices', { propertyId: c.propertyId, name: 'Shirt', price: 1000 }))
      .body as LaundryView;
    v = (await api(c.token).post('/api/laundry/prices', { propertyId: c.propertyId, name: 'Trousers', price: 1500 }))
      .body as LaundryView;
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
