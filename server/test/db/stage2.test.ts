import type { InboxView, ThreadDetail, ThreadView, TodayView } from '@gh/contracts';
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
