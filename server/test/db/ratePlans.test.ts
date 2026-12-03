import type { RatesView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { api, newCompany, newId, person } from './helpers';

describe('non-refundable rate plans', () => {
  it('keeps the flag, lets it change, and only people who change prices may', async () => {
    const c = await newCompany();
    const plan = {
      id: newId(),
      propertyId: c.propertyId,
      name: 'Non-refundable',
      breakfastIncluded: false,
      adjustmentKind: 'percent',
      adjustment: -10,
      minNights: 1,
      nonRefundable: true,
    };
    const reception = await person(c, 'receptionist');
    expect((await api(reception).post('/api/rates/plans', plan)).status).toBe(403);
    const made = (await api(c.token).post('/api/rates/plans', plan)).body as RatesView;
    expect(made.plans.find((p) => p.id === plan.id)).toMatchObject({ nonRefundable: true, adjustment: -10 });
    const changed = (await api(c.token).patch(`/api/rates/plans/${plan.id}`, { nonRefundable: false }))
      .body as RatesView;
    expect(changed.plans.find((p) => p.id === plan.id)?.nonRefundable).toBe(false);
    // A plan made without the flag is refundable.
    const plain = { ...plan, id: newId(), name: 'Plain', nonRefundable: undefined };
    const after = (await api(c.token).post('/api/rates/plans', plain)).body as RatesView;
    expect(after.plans.find((p) => p.id === plain.id)?.nonRefundable).toBe(false);
  });
});
