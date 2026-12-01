import type { BoardView, InboxView, JobsView, JobView } from '@gh/contracts';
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
