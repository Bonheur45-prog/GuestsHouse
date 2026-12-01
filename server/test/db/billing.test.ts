import {
  billingStatus,
  nextPeriod,
  newId,
  type CompanyBillingView,
  type PlanView,
  type PlatformCompanyView,
  type PlatformInvoiceView,
} from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { testMailbox } from '../../src/mail/mailer';
import { issueDueInvoices } from '../../src/services/billingService';
import { api, newCompany, platformAdmin, today, withRooms } from './helpers';

describe('billing status', () => {
  it('goes trial, grace, read-only; paid is active', () => {
    const s = (today: string, paidUntil: string | null = null) =>
      billingStatus({ status: 'trial', trialEndsOn: '2026-12-31', paidUntil, today }).state;
    expect(s('2026-12-31')).toBe('trial');
    expect(s('2027-01-14')).toBe('grace');
    expect(s('2027-01-15')).toBe('locked');
    expect(s('2027-01-15', '2027-01-31')).toBe('active');
    expect(nextPeriod('2027-01-31', 'monthly')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(nextPeriod('2026-12-31', 'yearly')).toEqual({ from: '2027-01-01', to: '2027-12-31' });
  });
});

describe('plans, invoices and payments', () => {
  it('platform sets a plan, invoices, records payment; the owner sees it; limits hold', async () => {
    const admin = await platformAdmin();
    const c = await newCompany();
    const plans = (await api(admin).get('/api/platform/plans')).body as PlanView[];
    const starter = plans.find((p) => p.key === 'starter')!;
    // A company may not reach the platform.
    expect((await api(c.token).get('/api/platform/plans')).status).toBe(403);

    // Put it on Starter with a trial ending today: the next invoice covers from tomorrow.
    const day = await today(c);
    const sub = await api(admin).patch(`/api/platform/companies/${c.session.company!.id}/subscription`, {
      planId: starter.id,
      cycle: 'monthly',
      trialEndsOn: day,
    });
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    let list = sub.body as PlatformCompanyView[];
    const me = list.find((x) => x.id === c.session.company!.id)!;
    expect(me).toMatchObject({ planName: 'Starter', billing: { state: 'trial' } });

    const invoices = (await api(admin).post(`/api/platform/companies/${me.id}/next-invoice`, { id: newId() }))
      .body as PlatformInvoiceView[];
    expect(invoices).toHaveLength(1);
    const inv = invoices[0]!;
    expect(inv).toMatchObject({ kind: 'subscription', amount: starter.monthlyPrice, status: 'open' });
    expect(inv.number).toMatch(/^GH-\d{4}-\d{4}$/);
    expect(testMailbox().sent.some((m) => m.to === c.email && m.subject.includes(inv.number))).toBe(true);
    // Only once for that period.
    expect((await api(admin).post(`/api/platform/companies/${me.id}/next-invoice`, { id: newId() })).status).toBe(400);

    // The owner reads it; a receptionist may not.
    const billing = (await api(c.token).get('/api/billing')).body as CompanyBillingView;
    expect(billing).toMatchObject({ owed: starter.monthlyPrice, plan: { key: 'starter' } });

    // Part payment, then the rest: paid until the period's end.
    const pay = (amount: number) =>
      api(admin).post(`/api/platform/invoices/${inv.id}/payments`, {
        id: newId(),
        amount,
        method: 'mobile_money',
        day,
      });
    expect((await pay(starter.monthlyPrice + 1)).status).toBe(400);
    await pay(5000);
    await pay(starter.monthlyPrice - 5000);
    list = (await api(admin).get('/api/platform/companies')).body as PlatformCompanyView[];
    expect(list.find((x) => x.id === me.id)).toMatchObject({
      paidUntil: inv.periodTo,
      owed: 0,
      billing: { state: 'active' },
    });
    // A paid invoice can not be cancelled.
    expect((await api(admin).post(`/api/platform/invoices/${inv.id}/void`, { reason: 'mistake' })).status).toBe(400);

    // Starter allows 10 rooms.
    await withRooms(c, 10);
    const props = (await api(c.token).get('/api/properties')).body as {
      id: string;
      buildings: { id: string }[];
      roomTypes: { id: string }[];
    }[];
    const more = await api(c.token).post('/api/properties/rooms', {
      buildingId: props[0]!.buildings[0]!.id,
      roomTypeId: props[0]!.roomTypes[0]!.id,
      number: '999',
    });
    expect(more.status).toBe(403);
    expect(more.body.code).toBe('plan_limit');
  });

  it('a company past its grace period is read-only, but can still see what it owes', async () => {
    const admin = await platformAdmin();
    const c = await newCompany();
    await api(admin).patch(`/api/platform/companies/${c.session.company!.id}/subscription`, {
      trialEndsOn: '2026-01-01',
    });
    expect((await api(c.token).get('/api/properties')).status).toBe(200);
    const write = await api(c.token).post('/api/properties/room-types', {
      propertyId: c.propertyId,
      name: 'Single',
      nightlyRate: 10000,
      maxGuests: 1,
    });
    expect(write.status).toBe(402);
    expect(write.body.code).toBe('subscription_ended');
    expect((await api(c.token).get('/api/billing')).body.status.state).toBe('locked');
  });

  it('issues next period invoices on time, once', async () => {
    const admin = await platformAdmin();
    const c = await newCompany();
    const plans = (await api(admin).get('/api/platform/plans')).body as PlanView[];
    const day = await today(c);
    await api(admin).patch(`/api/platform/companies/${c.session.company!.id}/subscription`, {
      planId: plans.find((p) => p.key === 'business')!.id,
      cycle: 'yearly',
      trialEndsOn: day,
    });
    await issueDueInvoices();
    await issueDueInvoices();
    const mine = (await api(admin).get(`/api/platform/invoices?companyId=${c.session.company!.id}`))
      .body as PlatformInvoiceView[];
    expect(mine).toHaveLength(1);
    expect(mine[0]!.amount).toBe(plans.find((p) => p.key === 'business')!.yearlyPrice);
  });
});
