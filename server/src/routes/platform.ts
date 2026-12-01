import {
  announcementBody,
  invoiceBody,
  invoiceVoidBody,
  nextInvoiceBody,
  planBody,
  planPatch,
  platformCompanyPatchBody,
  platformPaymentBody,
  platformSettingsBody,
  subscriptionBody,
  id,
} from '@gh/contracts';
import { Router } from 'express';
import { parse } from '../lib/validate';
import { authOf } from '../middleware/requireAuth';
import { requirePlatformAdmin } from '../middleware/requirePermission';
import {
  createPlan,
  issueInvoice,
  issueNextInvoice,
  listInvoices,
  listPlans,
  platformSettings,
  recordPayment,
  savePlatformSettings,
  setSubscription,
  updatePlan,
  voidInvoice,
} from '../services/billingService';
import { listCompanies, updateCompany } from '../services/platformService';
import { sessionView } from '../auth/authService';
import {
  createAnnouncement,
  endAnnouncement,
  listAnnouncements,
  openSupport,
  platformActivity,
} from '../services/supportService';
import { pId, query } from './helpers';

/** The Platform Super Admin. Every route starts with requirePlatformAdmin(). */
export function platformRouter(): Router {
  const r = Router();
  const admin = (req: Parameters<typeof authOf>[0]) => authOf(req).userId;

  r.get('/companies', requirePlatformAdmin(), async (_req, res) => res.json(await listCompanies()));
  r.patch('/companies/:id', requirePlatformAdmin(), async (req, res) => {
    const body = parse(platformCompanyPatchBody, req.body);
    res.json(await updateCompany(admin(req), pId(req), body));
  });
  r.patch('/companies/:id/subscription', requirePlatformAdmin(), async (req, res) => {
    const body = parse(subscriptionBody, req.body);
    await setSubscription(admin(req), pId(req), body);
    res.json(await listCompanies());
  });
  r.post('/companies/:id/next-invoice', requirePlatformAdmin(), async (req, res) => {
    const body = parse(nextInvoiceBody, req.body);
    const companyId = pId(req);
    await issueNextInvoice(admin(req), companyId, body.id);
    res.status(201).json(await listInvoices(companyId));
  });

  r.get('/plans', requirePlatformAdmin(), async (_req, res) => res.json(await listPlans()));
  r.post('/plans', requirePlatformAdmin(), async (req, res) => {
    const body = parse(planBody, req.body);
    res.status(201).json(await createPlan(admin(req), body));
  });
  r.patch('/plans/:id', requirePlatformAdmin(), async (req, res) => {
    const body = parse(planPatch, req.body);
    res.json(await updatePlan(admin(req), pId(req), body));
  });

  r.get('/invoices', requirePlatformAdmin(), async (req, res) => {
    const companyId = query(req, 'companyId', id.optional());
    res.json(await listInvoices(companyId));
  });
  r.post('/invoices', requirePlatformAdmin(), async (req, res) => {
    const body = parse(invoiceBody, req.body);
    await issueInvoice(admin(req), body);
    res.status(201).json(await listInvoices(body.companyId));
  });
  r.post('/invoices/:id/payments', requirePlatformAdmin(), async (req, res) => {
    const body = parse(platformPaymentBody, req.body);
    await recordPayment(admin(req), pId(req), body);
    res.status(201).json(await listInvoices());
  });
  r.post('/invoices/:id/void', requirePlatformAdmin(), async (req, res) => {
    const body = parse(invoiceVoidBody, req.body);
    await voidInvoice(admin(req), pId(req), body.reason);
    res.json(await listInvoices());
  });

  r.post('/companies/:id/support', requirePlatformAdmin(), async (req, res) => {
    const auth = authOf(req);
    const companyId = pId(req);
    const until = await openSupport(auth.userId, companyId);
    res.json(await sessionView(auth.userId, companyId, auth.sessionId, true, until));
  });
  r.get('/announcements', requirePlatformAdmin(), async (_req, res) => res.json(await listAnnouncements()));
  r.post('/announcements', requirePlatformAdmin(), async (req, res) => {
    const body = parse(announcementBody, req.body);
    res.status(201).json(await createAnnouncement(admin(req), body));
  });
  r.post('/announcements/:id/end', requirePlatformAdmin(), async (req, res) =>
    res.json(await endAnnouncement(admin(req), pId(req))),
  );
  r.get('/activity', requirePlatformAdmin(), async (_req, res) => res.json(await platformActivity()));

  r.get('/settings', requirePlatformAdmin(), async (_req, res) => res.json(await platformSettings()));
  r.patch('/settings', requirePlatformAdmin(), async (req, res) => {
    const body = parse(platformSettingsBody, req.body);
    res.json(await savePlatformSettings(admin(req), body));
  });
  return r;
}
