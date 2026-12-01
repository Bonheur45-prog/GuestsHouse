import { id } from '@gh/contracts';
import { Router } from 'express';
import { anyCompanyUser } from '../middleware/requirePermission';
import { today } from '../services/todayService';
import { query, work } from './helpers';

/** GET /api/today: the first screen for every person; each block follows their permissions. */
export function todayRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => {
    const propertyId = query(req, 'propertyId', id.optional()) ?? null;
    res.json(await work(req, (tx, a) => today(tx, a, propertyId)));
  });
  return r;
}
