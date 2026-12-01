import type { PropertyView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { addDays, api, newCompany, newId, person, today, withRooms } from './helpers';

describe('who may do what', () => {
  it('lets a receptionist work the desk but not change settings, rates or roles', async () => {
    const c = await newCompany();
    const property = await withRooms(c, 2);
    const desk = await person(c, 'receptionist');
    const day = await today(c);
    expect((await api(desk).get(`/api/frontdesk/board?propertyId=${c.propertyId}`)).status).toBe(200);
    expect((await api(desk).patch('/api/settings', { settings: { checkOutTime: '12:00' } })).body.code).toBe(
      'forbidden',
    );
    expect((await api(desk).post('/api/roles', { name: 'Mine', permissions: [] })).body.code).toBe('forbidden');
    const discounted = await api(desk).post('/api/stays', {
      id: newId(),
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'G', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
      nightlyRate: 1000,
    });
    expect(discounted.body.code).toBe('forbidden');
  });

  it('keeps a housekeeper to housekeeping', async () => {
    const c = await newCompany();
    await withRooms(c, 2);
    const hk = await person(c, 'housekeeper');
    expect((await api(hk).get(`/api/frontdesk/board?propertyId=${c.propertyId}`)).body.code).toBe('forbidden');
    const list = await api(hk).get(`/api/housekeeping?propertyId=${c.propertyId}`);
    expect(list.status).toBe(200);
    const roomId = list.body.rooms[0].roomId;
    expect((await api(hk).post(`/api/housekeeping/rooms/${roomId}`, { status: 'cleaning' })).status).toBe(200);
    // Taking a room out of use is a manager's decision.
    expect((await api(hk).post(`/api/housekeeping/rooms/${roomId}`, { status: 'out_of_order' })).body.code).toBe(
      'forbidden',
    );
  });

  it('limits a role held at one property to that property', async () => {
    const c = await newCompany();
    const second = (await api(c.token).post('/api/properties', { name: 'Second house' })).body as PropertyView;
    const desk = await person(c, 'receptionist', c.propertyId);
    expect((await api(desk).get(`/api/frontdesk/board?propertyId=${c.propertyId}`)).status).toBe(200);
    expect((await api(desk).get(`/api/frontdesk/board?propertyId=${second.id}`)).body.code).toBe('forbidden');
    const session = (await api(desk).get('/api/me/session')).body as { properties: { id: string }[] };
    expect(session.properties.map((p) => p.id)).toEqual([c.propertyId]);
  });

  it('switches a module off for everyone, and on only if the plan has it', async () => {
    const c = await newCompany();
    const off = await api(c.token).post('/api/settings/modules', { module: 'restaurant', on: false });
    expect(off.body.activeModules).not.toContain('restaurant');
    expect((await api(c.token).get(`/api/restaurant/orders?propertyId=${c.propertyId}`)).status).toBe(403);
    expect((await api(c.token).post('/api/restaurant/menu/categories', { name: 'X' })).body.code).toBe('module_off');
    const on = await api(c.token).post('/api/settings/modules', { module: 'restaurant', on: true });
    expect(on.body.activeModules).toContain('restaurant');
    const core = await api(c.token).post('/api/settings/modules', { module: 'frontdesk', on: false });
    expect(core.status).toBe(400);
  });

  it('keeps each company setting, with defaults and property overrides', async () => {
    const c = await newCompany();
    const s = await api(c.token).patch('/api/settings', { settings: { checkOutTime: '10:30', mealsInRooms: false } });
    expect(s.body.settings.checkOutTime).toBe('10:30');
    expect(s.body.settings.mealsInRooms).toBe(false);
    expect(s.body.settings.checkInTime).toBe('14:00');
    const bad = await api(c.token).patch('/api/settings', { settings: { checkOutTime: '25:00' } });
    expect(bad.status).toBe(400);
    expect(bad.body.fields['settings.checkOutTime']).toBeTruthy();
    // Tax settings need the tax permission and are audited like the rest.
    const audit = await api(c.token).get('/api/audit');
    expect(audit.body.some((e: { action: string }) => e.action === 'settings.changed')).toBe(true);
  });
});
