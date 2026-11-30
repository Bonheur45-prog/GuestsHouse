import { platformCompanyPatchBody } from '@gh/contracts';
import { Router } from 'express';
import { parse } from '../lib/validate';
import { authOf } from '../middleware/requireAuth';
import { requirePlatformAdmin } from '../middleware/requirePermission';
import { listCompanies, updateCompany } from '../services/platformService';
import { pId } from './helpers';

/** The Platform Super Admin. Every route starts with requirePlatformAdmin(). */
export function platformRouter(): Router {
  const r = Router();
  r.get('/companies', requirePlatformAdmin(), async (_req, res) => res.json(await listCompanies()));
  r.patch('/companies/:id', requirePlatformAdmin(), async (req, res) => {
    const body = parse(platformCompanyPatchBody, req.body);
    res.json(await updateCompany(authOf(req).userId, pId(req), body));
  });
  return r;
}
