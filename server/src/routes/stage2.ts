import { deviceBody, id, jobBody, jobPatchBody } from '@gh/contracts';
import { Router } from 'express';
import { trustDevice } from '../auth/quickSwitch';
import { parse } from '../lib/validate';
import { anyCompanyUser, requirePermission } from '../middleware/requirePermission';
import { auditDeviceAdded, listDevices, revokeDevice } from '../services/deviceService';
import { setDeviceCookie } from './auth';
import { getJobView, listJobs, reportJob, updateJob } from '../services/maintenanceService';
import { today } from '../services/todayService';
import { pId, query, work } from './helpers';

/** GET /api/today: the first screen for every person; each block follows their permissions. */
export function todayRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => {
    const propertyId = query(req, 'propertyId', id.optional()) ?? null;
    res.json(await work(req, (tx, a) => today(tx, a, propertyId)));
  });
  return r;
}

/** /api/devices: shared devices for quick switching (managers only). */
export function devicesRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('admin:settings'), async (req, res) => res.json(await work(req, listDevices)));
  // Sets up the browser that sends this request: it receives the device's secret cookie.
  r.post('/', requirePermission('admin:settings'), async (req, res) => {
    const body = parse(deviceBody, req.body);
    const list = await work(req, async (tx, a) => {
      const d = await trustDevice(tx, a.companyId, a.userId, body.name);
      await auditDeviceAdded(tx, a, d.id, body.name);
      setDeviceCookie(res, d.token);
      return listDevices(tx, a);
    });
    res.status(201).json(list);
  });
  r.post('/:id/revoke', requirePermission('admin:settings'), async (req, res) => {
    const deviceId = pId(req);
    res.json(await work(req, (tx, a) => revokeDevice(tx, a, deviceId)));
  });
  return r;
}

/** /api/maintenance: repair jobs. */
export function maintenanceRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => {
    const propertyId = query(req, 'propertyId', id);
    res.json(await work(req, (tx, a) => listJobs(tx, a, propertyId)));
  });
  r.get('/:id', anyCompanyUser(), async (req, res) => {
    const jobId = pId(req);
    res.json(await work(req, (tx, a) => getJobView(tx, a, jobId)));
  });
  r.post('/', anyCompanyUser(), async (req, res) => {
    const body = parse(jobBody, req.body);
    res.status(201).json(await work(req, (tx, a) => reportJob(tx, a, body)));
  });
  r.patch('/:id', anyCompanyUser(), async (req, res) => {
    const jobId = pId(req);
    const body = parse(jobPatchBody, req.body);
    res.json(await work(req, (tx, a) => updateJob(tx, a, jobId, body)));
  });
  return r;
}
