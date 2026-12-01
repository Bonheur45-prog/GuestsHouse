import type { StockView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { api, newCompany, newId, openShift, person } from './helpers';

describe('purchase orders (StockPro flow)', () => {
  it('orders, receives in two deliveries, notes the invoice and shows paid and owed per order', async () => {
    const c = await newCompany();
    const add = (name: string, barcode?: string) =>
      api(c.token).post('/api/stock/items', {
        propertyId: c.propertyId,
        name,
        unit: 'kg',
        category: 'food',
        lowLevel: 5,
        ...(barcode ? { barcode } : {}),
      });
    await add('Rice', '6001234500017');
    // A barcode belongs to one item.
    const twice = await add('Beans', '6001234500017');
    expect(twice.status).toBe(400);
    expect(twice.body.fields.barcode).toContain('Rice');
    await add('Beans');
    let v: StockView;
    v = (await api(c.token).post(`/api/stock/suppliers?propertyId=${c.propertyId}`, { name: 'Kigali Foods' }))
      .body as StockView;
    const rice = v.items.find((i) => i.name === 'Rice')!;
    const beans = v.items.find((i) => i.name === 'Beans')!;
    const supplier = v.suppliers[0]!;

    const orderId = newId();
    const order = {
      id: orderId,
      propertyId: c.propertyId,
      supplierId: supplier.id,
      lines: [
        { itemId: rice.id, quantity: 50, unitCost: 1200 },
        { itemId: beans.id, quantity: 20, unitCost: 900 },
      ],
    };
    await api(c.token).post('/api/stock/orders', order);
    // Sending it again changes nothing.
    v = (await api(c.token).post('/api/stock/orders', order)).body as StockView;
    expect(v.orders).toHaveLength(1);
    expect(v.orders[0]).toMatchObject({ reference: 'PO-0001', status: 'ordered', orderedValue: 50 * 1200 + 20 * 900 });
    expect(v.items.find((i) => i.id === rice.id)!.onOrder).toBe(50);

    // First delivery: all the rice, at a slightly different price on the delivery note.
    v = (
      await api(c.token).post('/api/stock/deliveries', {
        id: newId(),
        propertyId: c.propertyId,
        supplierId: supplier.id,
        orderId,
        lines: [{ itemId: rice.id, quantity: 50, cost: 61000 }],
      })
    ).body as StockView;
    expect(v.orders[0]).toMatchObject({ status: 'partly_received', receivedValue: 61000, owed: 61000 });
    expect(v.items.find((i) => i.id === rice.id)).toMatchObject({ quantity: 50, onOrder: 0 });

    // Paying against the order.
    await openShift(c);
    v = (
      await api(c.token).post('/api/stock/supplier-payments', {
        id: newId(),
        propertyId: c.propertyId,
        supplierId: supplier.id,
        orderId,
        amount: 40000,
        method: 'cash',
      })
    ).body as StockView;
    expect(v.orders[0]).toMatchObject({ paid: 40000, owed: 21000 });

    // Second delivery fills the order.
    v = (
      await api(c.token).post('/api/stock/deliveries', {
        id: newId(),
        propertyId: c.propertyId,
        supplierId: supplier.id,
        orderId,
        lines: [{ itemId: beans.id, quantity: 20, cost: 18000 }],
      })
    ).body as StockView;
    expect(v.orders[0]).toMatchObject({ status: 'received', receivedValue: 79000, owed: 39000 });
    expect(v.suppliers[0]).toMatchObject({ owed: 39000, bought: 79000, openOrders: 0 });

    // Nothing more can arrive on a received order.
    const more = await api(c.token).post('/api/stock/deliveries', {
      id: newId(),
      propertyId: c.propertyId,
      supplierId: supplier.id,
      orderId,
      lines: [{ itemId: beans.id, quantity: 1, cost: 900 }],
    });
    expect(more.status).toBe(400);

    v = (
      await api(c.token).post(`/api/stock/orders/${orderId}/invoice`, {
        invoiceNumber: 'KF-221',
        invoiceDay: '2026-12-01',
        dueDay: '2026-12-31',
      })
    ).body as StockView;
    expect(v.orders[0]).toMatchObject({ invoiceNumber: 'KF-221', dueDay: '2026-12-31' });
  });

  it('cancels what has not arrived, refuses strangers and other companies', async () => {
    const c = await newCompany();
    await api(c.token).post('/api/stock/items', {
      propertyId: c.propertyId,
      name: 'Milk',
      unit: 'litre',
      category: 'drink',
      lowLevel: 0,
    });
    let v = (await api(c.token).post(`/api/stock/suppliers?propertyId=${c.propertyId}`, { name: 'Inyange' }))
      .body as StockView;
    const milk = v.items[0]!;
    const supplierId = v.suppliers[0]!.id;
    const orderId = newId();
    const body = {
      id: orderId,
      propertyId: c.propertyId,
      supplierId,
      lines: [{ itemId: milk.id, quantity: 10, unitCost: 800 }],
    };

    // A receptionist may not order.
    const reception = await person(c, 'receptionist');
    expect((await api(reception).post('/api/stock/orders', body)).status).toBe(403);

    await api(c.token).post('/api/stock/orders', body);
    // Another company can not see, receive on, or cancel it.
    const other = await newCompany('Other');
    expect((await api(other.token).post(`/api/stock/orders/${orderId}/cancel`, { reason: 'not mine' })).status).toBe(
      404,
    );
    expect(
      (
        await api(other.token).post('/api/stock/orders', {
          ...body,
          id: newId(),
          propertyId: other.propertyId,
        })
      ).status,
    ).toBe(404);

    v = (await api(c.token).post(`/api/stock/orders/${orderId}/cancel`, { reason: 'Found it cheaper' }))
      .body as StockView;
    expect(v.orders[0]).toMatchObject({ status: 'cancelled', cancelReason: 'Found it cheaper' });
    expect(v.items[0]!.onOrder).toBe(0);
    const late = await api(c.token).post('/api/stock/deliveries', {
      id: newId(),
      propertyId: c.propertyId,
      supplierId,
      orderId,
      lines: [{ itemId: milk.id, quantity: 10, cost: 8000 }],
    });
    expect(late.status).toBe(400);
  });
});
