import type { InboxView, ThreadDetail, ThreadView, TodayView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { api, newCompany, newId, openShift, person, withRooms } from './helpers';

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

describe('inbox', () => {
  it('tells the people who look after money, not the person who did it', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const desk = await person(c, 'receptionist');
    const shift = (await openShift(c, desk)).body;
    await api(desk).post(`/api/shifts/${shift.id}/close`, { countedCash: 500 });
    const owner = (await api(c.token).get('/api/inbox')).body as InboxView;
    expect(owner.unread).toBe(1);
    expect(owner.items[0]!.kind).toBe('cash_difference');
    expect(owner.items[0]!.title).toContain('over');
    expect(((await api(desk).get('/api/inbox')).body as InboxView).unread).toBe(0);

    // One cannot mark another person's notices; marking all clears one's own.
    await api(desk).post('/api/inbox/read', {});
    expect(((await api(c.token).get('/api/inbox')).body as InboxView).unread).toBe(1);
    const after = (await api(c.token).post('/api/inbox/read', { ids: [owner.items[0]!.id] })).body as InboxView;
    expect(after.unread).toBe(0);
    expect(after.items[0]!.read).toBe(true);
  });
});

describe('messages', () => {
  it('keeps group and direct conversations to the people in them', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const desk = await person(c, 'receptionist');
    const cook = await person(c, 'kitchen');
    const group = `p:${c.propertyId}`;
    const id = newId();
    const sent = await api(desk).post('/api/messages', { id, thread: group, body: 'Water is off until noon' });
    expect(sent.status).toBe(201);
    // Sent twice, kept once.
    await api(desk).post('/api/messages', { id, thread: group, body: 'Water is off until noon' });
    const ownerThreads = (await api(c.token).get('/api/messages')).body as ThreadView[];
    expect(ownerThreads.find((x) => x.thread === group)?.unread).toBe(1);
    const read = (await api(c.token).get(`/api/messages/${group}`)).body as ThreadDetail;
    expect(read.messages).toHaveLength(1);
    expect(
      ((await api(c.token).get('/api/messages')).body as ThreadView[]).find((x) => x.thread === group)?.unread,
    ).toBe(0);

    // A direct message is seen by the two people only.
    const deskId = JSON.parse(Buffer.from(desk.split('.')[1]!, 'base64url').toString()).sub as string;
    const ownerId = c.session.user.id;
    await api(desk).post('/api/messages', { id: newId(), thread: `u:${ownerId}`, body: 'Can I leave at 5?' });
    expect(((await api(c.token).get('/api/inbox')).body as InboxView).unreadMessages).toBe(1);
    const cookSees = (await api(cook).get(`/api/messages/u:${deskId}`)).body as ThreadDetail;
    expect(cookSees.messages).toHaveLength(0);
    // Not to oneself, not to another company, not empty.
    expect((await api(desk).post('/api/messages', { id: newId(), thread: `u:${deskId}`, body: 'hi' })).status).toBe(
      400,
    );
    const other = await newCompany('Elsewhere');
    expect(
      (await api(desk).post('/api/messages', { id: newId(), thread: `u:${other.session.user.id}`, body: 'hi' })).status,
    ).toBe(404);
    expect((await api(desk).post('/api/messages', { id: newId(), thread: group, body: '   ' })).status).toBe(400);
  });
});

describe('quick switching on a shared device', () => {
  it('needs the device, the right PIN, and locks after five wrong tries', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const desk = await person(c, 'receptionist');
    const deskId = JSON.parse(Buffer.from(desk.split('.')[1]!, 'base64url').toString()).sub as string;
    // Weak PINs are refused; the password confirms the change.
    expect((await api(desk).put('/api/me/pin', { currentPassword: 'staff password 1', pin: '1234' })).status).toBe(400);
    expect((await api(desk).put('/api/me/pin', { currentPassword: 'wrong', pin: '4826' })).status).toBe(400);

    // Without a set-up device, a PIN does nothing.
    expect((await api().post('/api/auth/pin', { userId: deskId, pin: '4826' })).status).toBe(401);
    // A receptionist cannot set up a device; the owner can.
    expect((await api(desk).post('/api/devices', { name: 'Front desk tablet' })).status).toBe(403);
    const setup = await api(c.token).post('/api/devices', { name: 'Front desk tablet' });
    expect(setup.status).toBe(201);
    const cookie = (setup.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('gh_device='))!;
    const device = cookie.split(';')[0]!;
    expect(cookie).toContain('HttpOnly');

    // Nobody has a PIN yet: the device lists no one.
    expect((await api().get('/api/auth/device').set('Cookie', device)).body.people).toEqual([]);
    expect((await api(desk).put('/api/me/pin', { currentPassword: 'staff password 1', pin: '4826' })).status).toBe(200);
    const listed = (await api().get('/api/auth/device').set('Cookie', device)).body;
    expect(listed.people.map((p: { id: string }) => p.id)).toEqual([deskId]);

    const ok = await api().post('/api/auth/pin').set('Cookie', device).send({ userId: deskId, pin: '4826' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.id).toBe(deskId);

    for (let i = 0; i < 4; i++)
      expect(
        (await api().post('/api/auth/pin').set('Cookie', device).send({ userId: deskId, pin: '1111' })).status,
      ).toBe(401);
    expect((await api().post('/api/auth/pin').set('Cookie', device).send({ userId: deskId, pin: '1111' })).status).toBe(
      429,
    );
    // Locked: even the right PIN waits.
    expect((await api().post('/api/auth/pin').set('Cookie', device).send({ userId: deskId, pin: '4826' })).status).toBe(
      429,
    );

    // Another company's device cannot switch into this company.
    const other = await newCompany('Elsewhere');
    const otherDevice = (
      (await api(other.token).post('/api/devices', { name: 'Tablet' })).headers['set-cookie'] as unknown as string[]
    )[0]!.split(';')[0]!;
    expect(
      (await api().post('/api/auth/pin').set('Cookie', otherDevice).send({ userId: deskId, pin: '4826' })).status,
    ).toBe(401);

    // Revoked devices stop working.
    const list = (await api(c.token).get('/api/devices')).body as { id: string }[];
    await api(c.token).post(`/api/devices/${list[0]!.id}/revoke`, {});
    expect((await api().get('/api/auth/device').set('Cookie', device)).status).toBe(401);
  });
});
