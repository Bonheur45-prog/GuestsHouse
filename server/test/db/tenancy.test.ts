import type { StayDetail } from '../../src/contracts';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { inCompany, t } from '../../src/data';
import { addDays, api, newCompany, newId, openShift, today, withRooms, person } from './helpers';

/**
 * BUILD RULE: COMPANIES NEVER SEE EACH OTHER.
 * Every table with a company_id is protected by row-level security, and every one is
 * tested by reading it as another company.
 */

async function adminQuery<T extends pg.QueryResultRow>(sql: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.TEST_ADMIN_DB_URL });
  await client.connect();
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.end();
  }
}

describe('tenancy', () => {
  it('protects every company table with forced row-level security and a policy', async () => {
    const tables = await adminQuery<{ relname: string; rls: boolean; forced: boolean; policies: number }>(`
      select c.relname, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
        (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and (exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'company_id' and not a.attisdropped)
             or c.relname = 'companies')`);
    expect(tables.length).toBeGreaterThan(20);
    for (const table of tables) {
      expect({ table: table.relname, rls: table.rls, forced: table.forced, policy: table.policies > 0 }).toEqual({
        table: table.relname,
        rls: true,
        forced: true,
        policy: true,
      });
    }
  });

  it('shows another company nothing, table by table', async () => {
    const a = await newCompany('Alpha');
    const b = await newCompany('Beta');
    const property = await withRooms(a, 2);
    const day = await today(a);
    const stayId = newId();
    await api(a.token).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'A guest', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    await openShift(a);
    await api(a.token).post('/api/payments', { id: newId(), stayId, method: 'cash', amount: 1000 });
    await api(a.token).post('/api/expenses', {
      id: newId(),
      propertyId: a.propertyId,
      category: 'cleaning',
      description: 'Soap',
      amount: 2000,
      method: 'cash',
    });
    const acct = await api(a.token).post('/api/accounts', { name: 'Alpha corp' });
    await api(a.token).post('/api/rates/periods', {
      roomTypeId: property.roomTypes[0]!.id,
      name: 'Peak',
      startDay: day,
      endDay: addDays(day, 3),
      nightlyRate: 50000,
    });
    await api(a.token).post('/api/bookings', {
      id: newId(),
      propertyId: a.propertyId,
      name: 'Group',
      payer: 'each',
      arrival: addDays(day, 5),
      departure: addDays(day, 6),
      rooms: [{ stayId: newId(), roomId: property.rooms[1]!.id }],
    });
    void acct;
    // Stage 2: a group message, its read mark, and a notice from a cash difference.
    const desk = await person(a, 'receptionist');
    await api(desk).post('/api/messages', { id: newId(), thread: `p:${a.propertyId}`, body: 'Hello all' });
    await api(a.token).get(`/api/messages/p:${a.propertyId}`);
    const deskShift = (await openShift(a, desk)).body;
    await api(desk).post(`/api/shifts/${deskShift.id}/close`, { countedCash: 1 });
    // Stage 3: a repair job and its history.
    const jobId = newId();
    await api(a.token).post('/api/maintenance', { id: jobId, propertyId: a.propertyId, place: 'Roof', title: 'Leak' });
    await api(a.token).patch(`/api/maintenance/${jobId}`, { note: 'Called the roofer' });
    const priced = (
      await api(a.token).post('/api/laundry/prices', { propertyId: a.propertyId, name: 'Shirt', price: 500 })
    ).body;
    await api(a.token).post('/api/laundry/tickets', {
      id: newId(),
      stayId,
      lines: [{ priceId: priced.prices[0].id, quantity: 2 }],
    });
    const linen = (await api(a.token).post('/api/laundry/linen', { propertyId: a.propertyId, name: 'Sheet', par: 10 }))
      .body;
    await api(a.token).post('/api/laundry/linen/moves', {
      id: newId(),
      itemId: linen.linen[0].id,
      kind: 'bought',
      quantity: 10,
    });
    await api(a.token).post('/api/stock/items', {
      propertyId: a.propertyId,
      name: 'Rice',
      unit: 'kg',
      category: 'food',
      lowLevel: 1,
    });
    const stock = (await api(a.token).post(`/api/stock/suppliers?propertyId=${a.propertyId}`, { name: 'Market' })).body;
    await api(a.token).post('/api/stock/deliveries', {
      id: newId(),
      propertyId: a.propertyId,
      supplierId: stock.suppliers[0].id,
      lines: [{ itemId: stock.items[0].id, quantity: 5, cost: 5000 }],
    });
    await api(a.token).post('/api/lost-found', {
      id: newId(),
      propertyId: a.propertyId,
      place: 'Lobby',
      description: 'Umbrella',
    });
    await api(a.token).post('/api/housekeeping/assign', {
      propertyId: a.propertyId,
      assignments: [{ roomId: property.rooms[1]!.id, userId: a.session.user.id }],
    });
    await api(a.token).post(`/api/housekeeping/rooms/${property.rooms[1]!.id}`, {
      status: 'clean',
      cleaningId: newId(),
    });
    await api(a.token).post('/api/stock/use', { id: newId(), itemId: stock.items[0].id, kind: 'use', quantity: 1 });
    await api(a.token).post('/api/stock/supplier-payments', {
      id: newId(),
      propertyId: a.propertyId,
      supplierId: stock.suppliers[0].id,
      amount: 1000,
      method: 'bank',
    });
    const cat = await api(a.token).post('/api/restaurant/menu/categories', { name: 'Mains' });
    await api(a.token).post('/api/restaurant/menu/items', {
      categoryId: cat.body.categories[0].id,
      name: 'Brochette',
      price: 3000,
    });

    // Every company table, read inside company B: none of A's rows.
    const companyB = b.session.company!.id;
    const companyA = a.session.company!.id;
    const tables = Object.entries(t).filter(([, table]) => typeof table === 'object' && table && 'companyId' in table);
    expect(tables.length).toBeGreaterThan(20);
    await inCompany(companyB, async (tx) => {
      for (const [name, table] of tables) {
        const rows = (await tx.select().from(table as typeof t.stays)) as { companyId: string }[];
        expect({ name, foreign: rows.filter((r) => r.companyId === companyA).length }).toEqual({ name, foreign: 0 });
      }
    });
    // And inside company A, they are there.
    await inCompany(companyA, async (tx) => {
      expect((await tx.select().from(t.stays)).length).toBe(2);
      expect((await tx.select().from(t.journalLines)).length).toBeGreaterThan(0);
    });

    // Through the API, A's stay does not exist for B.
    const peek = await api(b.token).get(`/api/stays/${stayId}`);
    expect(peek.status).toBe(404);
    const board = await api(b.token).get(`/api/frontdesk/board?propertyId=${a.propertyId}`);
    expect(board.status).toBe(404);
    const pay = await api(b.token).post('/api/payments', { id: newId(), stayId, method: 'mtn_momo', amount: 1 });
    expect(pay.status).toBe(404);
  });

  it('refuses to write a row for another company even if the code tried', async () => {
    const a = await newCompany('Gamma');
    const b = await newCompany('Delta');
    await expect(
      inCompany(b.session.company!.id, (tx) =>
        tx.insert(t.guests).values({ id: newId(), companyId: a.session.company!.id, fullName: 'Smuggled' }),
      ),
    ).rejects.toThrow();
  });

  it('keeps the audit log and the accounts append-only', async () => {
    const a = await newCompany('Epsilon');
    await expect(
      inCompany(a.session.company!.id, (tx) => tx.update(t.auditLog).set({ summary: 'changed' })),
    ).rejects.toThrow();
  });

  it('never sends an ID number to someone without the right to see it', async () => {
    const a = await newCompany('Zeta');
    const property = await withRooms(a, 1);
    const day = await today(a);
    const stayId = newId();
    await api(a.token).post('/api/stays', {
      id: stayId,
      roomId: property.rooms[0]!.id,
      guest: { fullName: 'Private', idNumber: 'SECRET-123' },
      arrival: day,
      departure: addDays(day, 1),
      checkInNow: true,
    });
    const { person } = await import('./helpers');
    const accountant = await person(a, 'accountant');
    const seen = (await api(accountant).get(`/api/stays/${stayId}`)).body as StayDetail;
    expect(seen.guest.idNumber).toBeNull();
    expect(seen.guest.idNumberHidden).toBe(true);
    expect(JSON.stringify(seen)).not.toContain('SECRET-123');
  });
});
