import { REPORT_KINDS, type ReportDoc } from '../../src/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { addDays, api, app, newCompany, newId, person, today, withRooms } from './helpers';

const sumOf = (doc: ReportDoc, label: string) => doc.figures.find((f) => f.label === label)?.value;

describe('reports', () => {
  it('builds every report, balances the books, and downloads PDF and Excel', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    const stayId = newId();
    await api(c.token).post('/api/stays', {
      id: stayId,
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Report Guest', idNumber: '1' },
      arrival: day,
      departure: addDays(day, 2),
      checkInNow: true,
    });
    await api(c.token).post(`/api/stays/${stayId}/charges`, {
      id: newId(),
      kind: 'other',
      description: 'Airport pick-up',
      unitAmount: 20000,
    });
    await api(c.token).post('/api/payments', { id: newId(), stayId, method: 'mtn_momo', amount: 15000 });
    await api(c.token).post('/api/expenses', {
      id: newId(),
      propertyId: c.propertyId,
      category: 'utilities',
      description: 'Water bill',
      amount: 5000,
      method: 'bank',
    });

    for (const kind of REPORT_KINDS) {
      if (kind === 'vat') continue; // needs the tax module, tested below
      const res = await api(c.token).get(`/api/reports/doc/${kind}?propertyId=${c.propertyId}`);
      expect(res.status, kind).toBe(200);
      expect((res.body as ReportDoc).tables.length, kind).toBeGreaterThan(0);
    }

    const pl = (await api(c.token).get(`/api/reports/doc/profit_loss?propertyId=${c.propertyId}`)).body as ReportDoc;
    expect(sumOf(pl, 'Expenses')).toBe(5000);
    expect(sumOf(pl, 'Profit')).toBe(sumOf(pl, 'Income')! - 5000);

    const bs = (await api(c.token).get(`/api/reports/doc/balance_sheet?propertyId=${c.propertyId}`)).body as ReportDoc;
    expect(sumOf(bs, 'Has')).toBe(sumOf(bs, 'Owes')! + sumOf(bs, "Owner's share")!);

    const owed = (await api(c.token).get(`/api/reports/doc/receivables?propertyId=${c.propertyId}`)).body as ReportDoc;
    expect(owed.tables[0]!.rows[0]).toMatchObject({ who: 'Report Guest' });
    expect(sumOf(owed, 'Guests owe')).toBeGreaterThanOrEqual(5000);

    const flow = (await api(c.token).get(`/api/reports/doc/cash_flow?propertyId=${c.propertyId}`)).body as ReportDoc;
    expect(sumOf(flow, 'Change')).toBe(15000 - 5000);

    const pdf = await request(app)
      .get(`/api/reports/doc/profit_loss?propertyId=${c.propertyId}&format=pdf`)
      .set('Authorization', `Bearer ${c.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const xlsx = await request(app)
      .get(`/api/reports/doc/receivables?propertyId=${c.propertyId}&format=xlsx`)
      .set('Authorization', `Bearer ${c.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect(String(xlsx.headers['content-disposition'])).toContain('.xlsx');
  });

  it('follows permissions: reception sees none, the accountant sees money, shifts need the right', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const desk = await person(c, 'receptionist');
    expect((await api(desk).get(`/api/reports/doc/profit_loss?propertyId=${c.propertyId}`)).status).toBe(403);
    const accountant = await person(c, 'accountant');
    expect((await api(accountant).get(`/api/reports/doc/profit_loss?propertyId=${c.propertyId}`)).status).toBe(200);
    expect((await api(accountant).get(`/api/reports/doc/nope`)).status).toBe(400);
    // VAT needs the tax module; it is off for a new company.
    expect((await api(c.token).get(`/api/reports/doc/vat?propertyId=${c.propertyId}`)).status).toBe(403);
    // Another company's property is not reachable.
    const other = await newCompany('Elsewhere');
    expect((await api(other.token).get(`/api/reports/doc/profit_loss?propertyId=${c.propertyId}`)).status).toBe(404);
  });
});

describe('another company’s property', () => {
  it('can never be used, even by an owner who may act everywhere', async () => {
    const a = await newCompany('Company A');
    await withRooms(a, 1);
    const b = await newCompany('Company B');
    const pb = await withRooms(b, 1);
    // A's owner tries to write rows pointing at B's property and room.
    expect(
      (
        await api(a.token).post('/api/stock/items', {
          propertyId: b.propertyId,
          name: 'Rice',
          unit: 'kg',
          category: 'food',
          lowLevel: 0,
        })
      ).status,
    ).toBe(404);
    expect(
      (await api(a.token).post('/api/laundry/prices', { propertyId: b.propertyId, name: 'Shirt', price: 1000 })).status,
    ).toBe(404);
    expect(
      (
        await api(a.token).post('/api/lost-found', {
          id: newId(),
          propertyId: b.propertyId,
          place: 'Lobby',
          description: 'Hat',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(a.token).post('/api/maintenance', {
          id: newId(),
          propertyId: b.propertyId,
          roomId: pb.rooms[0]!.id,
          title: 'Leak',
        })
      ).status,
    ).toBe(404);
    // And B sees nothing new.
    expect(
      ((await api(b.token).get(`/api/stock?propertyId=${b.propertyId}`)).body as { items: unknown[] }).items,
    ).toHaveLength(0);
  });
});
