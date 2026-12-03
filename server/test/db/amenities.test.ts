import type { BoardView, PropertyView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { api, newCompany, person, today, withRooms } from './helpers';

describe('room cards', () => {
  it("the board carries the type's price, picture slot and amenities joined with the room's own", async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2, 42000);
    const type = p.roomTypes[0]!;
    const room = p.rooms[0]!;
    expect(
      (await api(c.token).patch(`/api/properties/room-types/${type.id}`, { amenities: ['wifi', 'tv', 'wifi'] })).status,
    ).toBe(200);
    expect(
      (await api(c.token).patch(`/api/properties/rooms/${room.id}`, { amenities: ['balcony', 'tv'] })).status,
    ).toBe(200);
    // Something that is not an amenity is refused.
    expect((await api(c.token).patch(`/api/properties/rooms/${room.id}`, { amenities: ['jacuzzi'] })).status).toBe(400);

    const props = (await api(c.token).get('/api/properties')).body as PropertyView[];
    expect(props[0]!.roomTypes[0]!.amenities).toEqual(['wifi', 'tv']);
    const day = await today(c);
    const board = (await api(c.token).get(`/api/frontdesk/board?propertyId=${p.id}&day=${day}`)).body as BoardView;
    const card = board.rooms.find((r) => r.room.id === room.id)!;
    expect(card).toMatchObject({ typeRate: 42000, typePhoto: null, maxGuests: 2 });
    expect(card.amenities).toEqual(['wifi', 'tv', 'balcony']);

    // Only people who change rooms may change what a room offers.
    const reception = await person(c, 'receptionist');
    expect((await api(reception).patch(`/api/properties/rooms/${room.id}`, { amenities: [] })).status).toBe(403);
  });
});
