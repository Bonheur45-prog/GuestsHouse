import {
  accountBody,
  accountPatchBody,
  accountPaymentBody,
  bookingBody,
  bookingCheckoutBody,
  bookingPaymentBody,
  calendarDay,
  guestFlagsBody,
  id,
  quoteQuery,
  ratePeriodBody,
  ratePlanBody,
  ratePlanPatchBody,
  voidBody,
} from '@gh/contracts';
import express, { Router } from 'express';
import { z } from 'zod';
import { parse } from '../lib/validate';
import { AppError } from '../lib/errors';
import { anyCompanyUser, actorOf, requirePermission } from '../middleware/requirePermission';
import {
  createAccount,
  listAccounts,
  recordAccountPayment,
  statement,
  updateAccount,
  voidAccountPayment,
} from '../services/accountService';
import {
  bookingView,
  checkInBooking,
  checkOutBooking,
  createBooking,
  listBookings,
  payBooking,
} from '../services/bookingService';
import { calendar } from '../services/calendarService';
import { companyToday } from '../services/context';
import { mayUploadKind, readPicture, removePicture, savePicture } from '../services/fileService';
import { setGuestFlags } from '../services/guestService';
import {
  createRatePlan,
  deleteRatePeriod,
  listRates,
  quote,
  saveRatePeriod,
  updateRatePlan,
} from '../services/rateService';
import { FILE_KINDS, MAX_PICTURE_BYTES, type FileKind } from '../storage/storage';
import { pId, qId, query, work } from './helpers';

/** Stage 1 routes: calendar, prices, groups, company accounts, pictures. */

export function calendarRoutes(r: Router): void {
  r.get('/calendar', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    const from = query(req, 'from', calendarDay.optional());
    const days = query(req, 'days', z.coerce.number().int().min(1).max(62).default(14));
    res.json(await work(req, (tx, a) => calendar(tx, a, propertyId, from ?? companyToday(a), days)));
  });
  r.get('/quote', requirePermission('frontdesk:view'), async (req, res) => {
    const q = parse(quoteQuery, Object.fromEntries(Object.entries(req.query).filter(([, v]) => typeof v === 'string')));
    res.json(await work(req, (tx, a) => quote(tx, a, q)));
  });
}

export function guestFlagRoutes(r: Router): void {
  r.post('/:id/flags', requirePermission('frontdesk:guests'), async (req, res) => {
    const body = parse(guestFlagsBody, req.body);
    res.json(await work(req, (tx, a) => setGuestFlags(tx, a, pId(req), body)));
  });
}

export function ratesRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    res.json(await work(req, (tx, a) => listRates(tx, a, propertyId)));
  });
  r.post('/plans', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(ratePlanBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createRatePlan(tx, a, body)));
  });
  r.patch('/plans/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(ratePlanPatchBody, req.body);
    res.json(await work(req, (tx, a) => updateRatePlan(tx, a, pId(req), body)));
  });
  r.post('/periods', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(ratePeriodBody, req.body);
    res.status(201).json(await work(req, (tx, a) => saveRatePeriod(tx, a, body)));
  });
  r.patch('/periods/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(ratePeriodBody, req.body);
    res.json(await work(req, (tx, a) => saveRatePeriod(tx, a, body, pId(req))));
  });
  r.delete('/periods/:id', requirePermission('admin:properties'), async (req, res) => {
    res.json(await work(req, (tx, a) => deleteRatePeriod(tx, a, pId(req))));
  });
  return r;
}

export function bookingsRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    res.json(await work(req, (tx, a) => listBookings(tx, a, propertyId)));
  });
  r.post('/', requirePermission('frontdesk:reserve'), async (req, res) => {
    const body = parse(bookingBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createBooking(tx, a, body)));
  });
  r.get('/:id', requirePermission('frontdesk:view'), async (req, res) => {
    res.json(await work(req, (tx, a) => bookingView(tx, a, pId(req))));
  });
  r.post('/:id/payments', requirePermission('money:take_payment'), async (req, res) => {
    const body = parse(bookingPaymentBody, req.body);
    res.status(201).json(await work(req, (tx, a) => payBooking(tx, a, pId(req), body)));
  });
  r.post('/:id/checkin', requirePermission('frontdesk:checkin'), async (req, res) => {
    res.json(await work(req, (tx, a) => checkInBooking(tx, a, pId(req))));
  });
  r.post('/:id/checkout', requirePermission('frontdesk:checkout'), async (req, res) => {
    const body = parse(bookingCheckoutBody, req.body);
    res.json(await work(req, (tx, a) => checkOutBooking(tx, a, pId(req), body)));
  });
  return r;
}

export function accountsRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => res.json(await work(req, listAccounts)));
  r.post('/', requirePermission('frontdesk:discount'), async (req, res) => {
    const body = parse(accountBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createAccount(tx, a, body)));
  });
  r.patch('/:id', requirePermission('frontdesk:discount'), async (req, res) => {
    const body = parse(accountPatchBody, req.body);
    res.json(await work(req, (tx, a) => updateAccount(tx, a, pId(req), body)));
  });
  r.get('/:id/statement', anyCompanyUser(), async (req, res) => {
    res.json(await work(req, (tx, a) => statement(tx, a, pId(req))));
  });
  r.post('/:id/payments', requirePermission('money:take_payment'), async (req, res) => {
    const body = parse(accountPaymentBody, req.body);
    res.status(201).json(await work(req, (tx, a) => recordAccountPayment(tx, a, pId(req), body)));
  });
  r.post('/payments/:id/void', requirePermission('money:refund'), async (req, res) => {
    const body = parse(voidBody, req.body);
    res.json(await work(req, (tx, a) => voidAccountPayment(tx, a, pId(req), body.reason)));
  });
  return r;
}

const kindOf = (value: unknown): FileKind => {
  if (typeof value === 'string' && (FILE_KINDS as readonly string[]).includes(value)) return value as FileKind;
  throw new AppError('not_found');
};

export function filesRouter(): Router {
  const r = Router();
  const checkKind: express.RequestHandler = (req, _res, next) => {
    const actor = actorOf(req);
    const kind = kindOf(req.params.kind);
    const target = parse(z.object({ v: id }), { v: req.params.id }).v;
    // The right to add this kind of picture is checked before the picture is read.
    if (!mayUploadKind(actor, kind, actor.userId, target)) return next(new AppError('forbidden'));
    next();
  };
  r.get('/:kind/:id', anyCompanyUser(), async (req, res) => {
    const kind = kindOf(req.params.kind);
    const file = await work(req, (tx, a) => readPicture(tx, a, kind, pId(req)));
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(file.bytes);
  });
  r.post(
    '/:kind/:id',
    anyCompanyUser(),
    checkKind,
    express.raw({ type: () => true, limit: MAX_PICTURE_BYTES }),
    async (req, res) => {
      const kind = kindOf(req.params.kind);
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!bytes.length) throw new AppError('bad_request', { file: 'Choose a picture' });
      const key = await work(req, (tx, a) => savePicture(tx, a, kind, pId(req), bytes));
      res.status(201).json({ ok: true, photo: key.slice(key.lastIndexOf('-') + 1, key.lastIndexOf('.')) });
    },
  );
  r.delete('/:kind/:id', anyCompanyUser(), async (req, res) => {
    const kind = kindOf(req.params.kind);
    await work(req, (tx, a) => removePicture(tx, a, kind, pId(req)));
    res.json({ ok: true });
  });
  return r;
}
