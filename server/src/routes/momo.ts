import { momoAccountBody, momoRequestBody } from '../contracts';
import { Router } from 'express';
import { parse } from '../lib/validate';
import { anyCompanyUser, requirePermission } from '../middleware/requirePermission';
import { momoClient } from '../payments/momoClient';
import {
  failMomoRequest,
  momoAccount,
  momoKeys,
  momoStatus,
  newMomoRequest,
  pendingMomoRequest,
  saveMomoAccount,
  settleMomoRequest,
} from '../services/momoService';
import { pId, work } from './helpers';

/**
 * MTN MoMo: the owner connects the company's own account; the desk asks a guest's phone to
 * pay. Each call to MTN sits between two short transactions, never inside one.
 */
export function momoRouter(): Router {
  const r = Router();
  r.get('/status', anyCompanyUser(), async (req, res) => {
    res.json(await work(req, (tx) => momoStatus(tx)));
  });
  r.get('/account', requirePermission('admin:settings'), async (req, res) => {
    res.json(await work(req, momoAccount));
  });
  r.put('/account', requirePermission('admin:settings'), async (req, res) => {
    const body = parse(momoAccountBody, req.body);
    res.json(await work(req, (tx, a) => saveMomoAccount(tx, a, body)));
  });
  r.post('/account/check', requirePermission('admin:settings'), async (req, res) => {
    const keys = await work(req, momoKeys);
    const result = await momoClient().check(keys);
    res.json(result.ok ? { ok: true, message: 'MTN accepted the keys.' } : { ok: false, message: result.reason });
  });
  r.post('/requests', requirePermission('money:take_payment'), async (req, res) => {
    const body = parse(momoRequestBody, req.body);
    const made = await work(req, (tx, a) => newMomoRequest(tx, a, body));
    if (!made.isNew) return res.status(200).json(made.request);
    const sent = await momoClient().requestToPay(made.keys, made.request.id, {
      amount: made.request.amount,
      currency: made.keys.currency,
      phone: made.request.phone,
      externalId: made.request.id,
      message: made.message,
    });
    if (!sent.ok)
      return res.status(201).json(await work(req, (tx, a) => failMomoRequest(tx, a, made.request.id, sent.reason)));
    res.status(201).json(made.request);
  });
  r.get('/requests/:id', requirePermission('money:take_payment'), async (req, res) => {
    const id = pId(req);
    const { request, keys } = await work(req, (tx, a) => pendingMomoRequest(tx, a, id));
    if (!keys) return res.json(request);
    const answer = await momoClient().status(keys, id);
    // MTN could not be reached: still waiting; the device asks again.
    if ('error' in answer) return res.json(request);
    res.json(await work(req, (tx, a) => settleMomoRequest(tx, a, id, answer)));
  });
  return r;
}
