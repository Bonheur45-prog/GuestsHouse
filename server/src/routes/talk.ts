import { markReadBody, messageBody, threadKey } from '@gh/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../lib/validate';
import { anyCompanyUser } from '../middleware/requirePermission';
import { colleagues, send, thread, threads } from '../services/messageService';
import { inbox, markRead } from '../services/notifyService';
import { work } from './helpers';

/** /api/inbox: one's own notices. */
export function inboxRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => res.json(await work(req, inbox)));
  r.post('/read', anyCompanyUser(), async (req, res) => {
    const body = parse(markReadBody, req.body);
    res.json(await work(req, (tx, a) => markRead(tx, a, body.ids)));
  });
  return r;
}

/** /api/messages: staff conversations, a property's group or one person. */
export function messagesRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => res.json(await work(req, threads)));
  r.get('/people', anyCompanyUser(), async (req, res) => res.json(await work(req, colleagues)));
  r.get('/:thread', anyCompanyUser(), async (req, res) => {
    const key = parse(z.object({ v: threadKey }), { v: req.params.thread }).v;
    res.json(await work(req, (tx, a) => thread(tx, a, key)));
  });
  r.post('/', anyCompanyUser(), async (req, res) => {
    const body = parse(messageBody, req.body);
    res.status(201).json(await work(req, (tx, a) => send(tx, a, body)));
  });
  return r;
}
