import {
  orderCancelBody,
  orderInvoiceBody,
  purchaseOrderBody,
  supplierPatch,
  deliveryBody,
  deviceBody,
  id,
  jobBody,
  jobPatchBody,
  laundryPriceBody,
  laundryPricePatch,
  laundryStatusBody,
  laundryTicketBody,
  linenItemBody,
  linenMoveBody,
  stockCountBody,
  stockItemBody,
  stockItemPatch,
  stockUseBody,
  supplierBody,
  supplierPaymentBody,
  voidBody,
} from '@gh/contracts';
import { Router } from 'express';
import { trustDevice } from '../auth/quickSwitch';
import { parse } from '../lib/validate';
import { anyCompanyUser, requirePermission } from '../middleware/requirePermission';
import { auditDeviceAdded, listDevices, revokeDevice } from '../services/deviceService';
import { setDeviceCookie } from './auth';
import {
  addLinenItem,
  addPrice,
  laundryGuests,
  laundryView,
  moveLinen,
  setLaundryStatus,
  takeLaundry,
  updatePrice,
} from '../services/laundryService';
import {
  addItem as addStockItem,
  addSupplier,
  updateSupplier,
  countStock,
  paySupplier,
  receive,
  stockView,
  updateItem as updateStockItem,
  useStock,
  voidSupplierPayment,
} from '../services/stockService';
import { getJobView, listJobs, reportJob, updateJob } from '../services/maintenanceService';
import { today } from '../services/todayService';
import { cancelOrder, createOrder, noteInvoice } from '../services/purchaseService';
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

/** /api/laundry: guest laundry, the price list and hotel linen. */
export function laundryRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => {
    const propertyId = query(req, 'propertyId', id);
    res.json(await work(req, (tx, a) => laundryView(tx, a, propertyId)));
  });
  r.get('/guests', requirePermission('laundry:take'), async (req, res) => {
    const propertyId = query(req, 'propertyId', id);
    res.json(await work(req, (tx, a) => laundryGuests(tx, a, propertyId)));
  });
  r.post('/prices', requirePermission('laundry:prices'), async (req, res) => {
    const body = parse(laundryPriceBody, req.body);
    res.status(201).json(await work(req, (tx, a) => addPrice(tx, a, body)));
  });
  r.patch('/prices/:id', requirePermission('laundry:prices'), async (req, res) => {
    const priceId = pId(req);
    const body = parse(laundryPricePatch, req.body);
    res.json(await work(req, (tx, a) => updatePrice(tx, a, priceId, body)));
  });
  r.post('/tickets', requirePermission('laundry:take'), async (req, res) => {
    const body = parse(laundryTicketBody, req.body);
    res.status(201).json(await work(req, (tx, a) => takeLaundry(tx, a, body)));
  });
  r.post('/tickets/:id/status', anyCompanyUser(), async (req, res) => {
    const ticketId = pId(req);
    const body = parse(laundryStatusBody, req.body);
    res.json(await work(req, (tx, a) => setLaundryStatus(tx, a, ticketId, body.status, body.reason)));
  });
  r.post('/linen', requirePermission('laundry:linen'), async (req, res) => {
    const body = parse(linenItemBody, req.body);
    res.status(201).json(await work(req, (tx, a) => addLinenItem(tx, a, body)));
  });
  r.post('/linen/moves', requirePermission('laundry:linen'), async (req, res) => {
    const body = parse(linenMoveBody, req.body);
    res.status(201).json(await work(req, (tx, a) => moveLinen(tx, a, body)));
  });
  return r;
}

/** /api/stock: kitchen and bar stock, suppliers and what they are owed. */
export function stockRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('stock:view'), async (req, res) => {
    const propertyId = query(req, 'propertyId', id);
    res.json(await work(req, (tx, a) => stockView(tx, a, propertyId)));
  });
  r.post('/items', requirePermission('stock:manage'), async (req, res) => {
    const body = parse(stockItemBody, req.body);
    res.status(201).json(await work(req, (tx, a) => addStockItem(tx, a, body)));
  });
  r.patch('/items/:id', requirePermission('stock:manage'), async (req, res) => {
    const itemId = pId(req);
    const body = parse(stockItemPatch, req.body);
    res.json(await work(req, (tx, a) => updateStockItem(tx, a, itemId, body)));
  });
  r.post('/suppliers', requirePermission('stock:manage'), async (req, res) => {
    const propertyId = query(req, 'propertyId', id);
    const body = parse(supplierBody, req.body);
    res.status(201).json(await work(req, (tx, a) => addSupplier(tx, a, propertyId, body)));
  });
  r.patch('/suppliers/:id', requirePermission('stock:manage'), async (req, res) => {
    const propertyId = query(req, 'propertyId', id);
    const supplierId = pId(req);
    const body = parse(supplierPatch, req.body);
    res.json(await work(req, (tx, a) => updateSupplier(tx, a, propertyId, supplierId, body)));
  });
  r.post('/orders', requirePermission('stock:manage'), async (req, res) => {
    const body = parse(purchaseOrderBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createOrder(tx, a, body)));
  });
  r.post('/orders/:id/invoice', requirePermission('stock:manage'), async (req, res) => {
    const orderId = pId(req);
    const body = parse(orderInvoiceBody, req.body);
    res.json(await work(req, (tx, a) => noteInvoice(tx, a, orderId, body)));
  });
  r.post('/orders/:id/cancel', requirePermission('stock:manage'), async (req, res) => {
    const orderId = pId(req);
    const body = parse(orderCancelBody, req.body);
    res.json(await work(req, (tx, a) => cancelOrder(tx, a, orderId, body.reason)));
  });
  r.post('/deliveries', requirePermission('stock:receive'), async (req, res) => {
    const body = parse(deliveryBody, req.body);
    res.status(201).json(await work(req, (tx, a) => receive(tx, a, body)));
  });
  r.post('/use', requirePermission('stock:use'), async (req, res) => {
    const body = parse(stockUseBody, req.body);
    res.status(201).json(await work(req, (tx, a) => useStock(tx, a, body)));
  });
  r.post('/counts', requirePermission('stock:count'), async (req, res) => {
    const body = parse(stockCountBody, req.body);
    res.status(201).json(await work(req, (tx, a) => countStock(tx, a, body)));
  });
  r.post('/supplier-payments', requirePermission('money:expenses'), async (req, res) => {
    const body = parse(supplierPaymentBody, req.body);
    res.status(201).json(await work(req, (tx, a) => paySupplier(tx, a, body)));
  });
  r.post('/supplier-payments/:id/void', requirePermission('money:shifts_all'), async (req, res) => {
    const paymentId = pId(req);
    const body = parse(voidBody, req.body);
    res.json(await work(req, (tx, a) => voidSupplierPayment(tx, a, paymentId, body.reason)));
  });
  return r;
}
