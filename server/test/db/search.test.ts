import type { PropertyView, SearchView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, person, today, withRooms } from './helpers';

async function stay(token: string, roomId: string, day: string, fullName: string, phone: string) {
  const res = await api(token).post('/api/stays', {
    id: newId(),
    roomId,
    guest: { fullName, phone, idType: 'national_id', idNumber: `ID-${phone}` },
    arrival: day,
    departure: addDays(day, 1),
    checkInNow: true,
  });
  expect(res.status).toBe(201);
}

const find = async (token: string, q: string, propertyId: string) =>
  (await api(token).get(`/api/search?q=${encodeURIComponent(q)}&propertyId=${propertyId}`)).body as SearchView;

describe('search box', () => {
  it('finds guests, stays and rooms, and nothing of another company', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 3);
    const day = await today(c);
    await stay(c.token, p.rooms[0]!.id, day, 'Mukamana Claudine', '+250 788 111 222');
    await stay(c.token, p.rooms[1]!.id, day, 'Habimana Eric', '+250 722 333 444');

    const byName = await find(c.token, 'claud', p.id);
    expect(byName.guests.map((g) => g.name)).toEqual(['Mukamana Claudine']);
    expect(byName.stays.map((s) => s.guestName)).toEqual(['Mukamana Claudine']);
    expect(byName.stays[0]!.status).toBe('in_house');

    // A name with no digits must not match every phone number.
    expect((await find(c.token, 'eric', p.id)).guests.map((g) => g.name)).toEqual(['Habimana Eric']);
    expect((await find(c.token, '722 333', p.id)).guests.map((g) => g.name)).toEqual(['Habimana Eric']);
    expect((await find(c.token, '10', p.id)).rooms.map((r) => r.number)).toEqual(['101', '102', '103']);
    // One letter finds nothing; % is not "anything".
    expect(await find(c.token, 'm', p.id)).toEqual({ guests: [], stays: [], rooms: [] });
    expect((await find(c.token, '%%', p.id)).guests).toEqual([]);

    // Another company sees none of it, even with this company's property id.
    const other = await newCompany();
    expect(await find(other.token, 'claud', p.id)).toEqual({ guests: [], stays: [], rooms: [] });
  });

  it('gives each person only what they may see', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    await stay(c.token, p.rooms[0]!.id, day, 'Uwase Diane', '+250 788 555 666');

    // A housekeeper has no front desk access: no guests, no stays.
    const housekeeper = await person(c, 'housekeeper');
    expect(await find(housekeeper, 'uwase', p.id)).toEqual({ guests: [], stays: [], rooms: [] });

    // A receptionist at the second house sees no stays or rooms of the first.
    const second = (await api(c.token).post('/api/properties', { name: 'Second house' })).body as PropertyView;
    const desk = await person(c, 'receptionist', second.id);
    const seen = await find(desk, 'uwase', p.id);
    expect(seen.stays).toEqual([]);
    expect((await find(desk, '10', p.id)).rooms).toEqual([]);

    // A bad property id is refused before any work.
    expect((await api(c.token).get('/api/search?q=uwase&propertyId=nope')).status).toBe(400);
  });
});

describe('stays of one room', () => {
  it('lists only that room, and another company gets nothing', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    await stay(c.token, p.rooms[0]!.id, day, 'Room One Guest', '+250 788 999 001');
    await stay(c.token, p.rooms[1]!.id, day, 'Room Two Guest', '+250 788 999 002');
    const list = (await api(c.token).get(`/api/stays?propertyId=${p.id}&status=all&roomId=${p.rooms[1]!.id}`)).body as {
      guestName: string;
    }[];
    expect(list.map((s) => s.guestName)).toEqual(['Room Two Guest']);
    expect((await api(c.token).get(`/api/stays?propertyId=${p.id}&roomId=bad`)).status).toBe(400);
    const other = await newCompany();
    expect((await api(other.token).get(`/api/stays?propertyId=${p.id}&roomId=${p.rooms[1]!.id}`)).body).toEqual([]);
  });
});
