import {
  supportGrantBody,
  checkInBody,
  id,
  stayEmailBody,
  buildingBody,
  buildingPatchBody,
  cancelStayBody,
  chargeBody,
  checkoutBody,
  closeDayBody,
  closeShiftBody,
  expenseBody,
  extendBody,
  guestPatchBody,
  checklistBody,
  hkAssignBody,
  housekeepingBody,
  lostHandleBody,
  lostItemBody,
  menuCategoryBody,
  menuItemBody,
  menuItemPatchBody,
  moduleSwitchBody,
  moveBody,
  openShiftBody,
  orderAddBody,
  orderBody,
  orderChargeBody,
  orderLineStatusBody,
  paymentBody,
  personBody,
  personPatchBody,
  propertyBody,
  propertyPatchBody,
  rateBody,
  rescheduleBody,
  resetPasswordBody,
  roleBody,
  rolePatchBody,
  roomPatchBody,
  roomsBody,
  roomTypeBody,
  roomTypePatchBody,
  settingsBody,
  stayBody,
  stayGuestBody,
  voidBody,
  REPORT_KINDS,
  reportQuery,
  wingBody,
  wingPatchBody,
} from '../contracts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { parse } from '../lib/validate';
import { actorOf, anyCompanyUser, requirePermission } from '../middleware/requirePermission';
import { board, freeRooms } from '../services/boardService';
import { businessDay, companyToday, settingsAt } from '../services/context';
import { voidCharge, voidPayment } from '../services/folioService';
import { getGuest, searchGuests, updateGuest } from '../services/guestService';
import {
  assignRooms,
  failInspection,
  handleLost,
  housekeepingList,
  listLost,
  recordLost,
  setChecklist,
  updateRoomStatus,
} from '../services/housekeepingService';
import {
  accounts,
  closeDay,
  closeShift,
  confirmShift,
  dayReport,
  listExpenses,
  listShifts,
  myShift,
  openShift,
  periodReport,
  recordExpense,
  voidExpense,
} from '../services/moneyService';
import {
  addPerson,
  auditTrail,
  createRole,
  deleteRole,
  listPeople,
  listRoles,
  resetPassword,
  updatePerson,
  updateRole,
  invitationFor,
} from '../services/peopleService';
import {
  archiveProperty,
  createBuilding,
  createProperty,
  createRooms,
  createRoomType,
  createWing,
  listProperties,
  updateBuilding,
  updateProperty,
  updateRoom,
  updateRoomType,
  updateWing,
} from '../services/propertyService';
import {
  addToOrder,
  archiveCategory,
  cancelOrder,
  chargeOrderToRoom,
  createItem,
  createOrder,
  getMenu,
  listOrders,
  payOrder,
  saveCategory,
  sendOrder,
  setLineStatus,
  updateItem,
  voidLine,
} from '../services/restaurantService';
import { getSettings, switchModule, updateSettings } from '../services/settingsService';
import {
  addManualCharge,
  cancelStay,
  cancellationTerms,
  changeRate,
  checkIn,
  checkOut,
  createStay,
  extendStay,
  getStayRow,
  lateCheckoutDue,
  listStays,
  moveStay,
  payStay,
  reschedule,
  setStayGuest,
  stayDetail,
} from '../services/stayService';
import { fail } from '../lib/errors';
import { sendAndLog, sendInvitation } from '../mail/flows';
import { companyBilling } from '../services/billingService';
import { currentAnnouncements, endSupport, grantSupport, supportAccess } from '../services/supportService';
import { confirmationSent, STAY_MAIL_LOG_KIND, stayMail } from '../mail/stayMail';
import { logger } from '../config/logger';
import { t } from '../data';
import { eq } from 'drizzle-orm';
import { reportPdf, reportXlsx } from '../reports/files';
import { buildReport, defaultParams } from '../services/reportService';
import { devicesRouter, laundryRouter, maintenanceRouter, stockRouter, todayRouter } from './stage2';
import { inboxRouter, messagesRouter } from './talk';
import { search } from '../services/searchService';
import { sendOwnerReportNow } from '../mail/ownerReports';
import { momoRouter } from './momo';
import { guestRegister } from '../services/registerService';
import { pId, qDay, qId, qOptionalDay, query, work } from './helpers';
import { accountsRouter, bookingsRouter, calendarRoutes, filesRouter, guestFlagRoutes, ratesRouter } from './stage1';

/**
 * Every company route. Each one starts with exactly one access check
 * (test/routeGuards.test.ts fails otherwise); the service then checks the property.
 */

function settingsRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => res.json(await work(req, getSettings)));
  r.patch('/', requirePermission('admin:settings'), async (req, res) => {
    const body = parse(settingsBody, req.body);
    res.json(await work(req, (tx, a) => updateSettings(tx, a, body)));
  });
  r.post('/modules', requirePermission('admin:settings'), async (req, res) => {
    const body = parse(moduleSwitchBody, req.body);
    res.json(await work(req, (tx, a) => switchModule(tx, a, body.module, body.on)));
  });
  return r;
}

function propertiesRouter(): Router {
  const r = Router();
  const archived = z.object({ archived: z.boolean() });
  r.get('/', anyCompanyUser(), async (req, res) => {
    const all = req.query.archived === 'true';
    res.json(await work(req, (tx, a) => listProperties(tx, a, all)));
  });
  r.post('/', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(propertyBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createProperty(tx, a, body)));
  });
  r.patch('/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(propertyPatchBody, req.body);
    res.json(await work(req, (tx, a) => updateProperty(tx, a, pId(req), body)));
  });
  r.post('/:id/archive', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(archived, req.body);
    res.json(await work(req, (tx, a) => archiveProperty(tx, a, pId(req), body.archived)));
  });
  r.post('/buildings', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(buildingBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createBuilding(tx, a, body)));
  });
  r.patch('/buildings/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(buildingPatchBody.extend({ archived: z.boolean().optional() }), req.body);
    const { archived: arch, ...rest } = body;
    res.json(await work(req, (tx, a) => updateBuilding(tx, a, pId(req), rest, arch)));
  });
  r.post('/wings', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(wingBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createWing(tx, a, body)));
  });
  r.patch('/wings/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(wingPatchBody.extend({ archived: z.boolean().optional() }), req.body);
    const { archived: arch, ...rest } = body;
    res.json(await work(req, (tx, a) => updateWing(tx, a, pId(req), rest, arch)));
  });
  r.post('/room-types', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(roomTypeBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createRoomType(tx, a, body)));
  });
  r.patch('/room-types/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(roomTypePatchBody.extend({ archived: z.boolean().optional() }), req.body);
    const { archived: arch, ...rest } = body;
    res.json(await work(req, (tx, a) => updateRoomType(tx, a, pId(req), rest, arch)));
  });
  r.post('/rooms', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(roomsBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createRooms(tx, a, body)));
  });
  r.patch('/rooms/:id', requirePermission('admin:properties'), async (req, res) => {
    const body = parse(roomPatchBody.extend({ archived: z.boolean().optional() }), req.body);
    const { archived: arch, ...rest } = body;
    res.json(await work(req, (tx, a) => updateRoom(tx, a, pId(req), rest, arch)));
  });
  return r;
}

function frontdeskRouter(): Router {
  const r = Router();
  r.get('/board', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    const day = qOptionalDay(req, 'day');
    res.json(await work(req, (tx, a) => board(tx, a, propertyId, day)));
  });
  r.get('/free-rooms', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    const arrival = qDay(req, 'arrival');
    const departure = qDay(req, 'departure');
    res.json(await work(req, (tx, a) => freeRooms(tx, a, propertyId, arrival, departure)));
  });
  calendarRoutes(r);
  r.get('/today', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    res.json(
      await work(req, async (tx, a) => ({ today: companyToday(a), businessDay: await businessDay(tx, a, propertyId) })),
    );
  });
  return r;
}

function staysRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    const status = query(req, 'status', z.enum(['reserved', 'in_house', 'checked_out', 'all']).default('all'));
    const q = query(req, 'q', z.string().max(60).default(''));
    const roomId = query(req, 'roomId', id.optional());
    res.json(await work(req, (tx, a) => listStays(tx, a, propertyId, status, q, roomId ?? null)));
  });
  r.post('/', requirePermission('frontdesk:view'), async (req, res) => {
    const body = parse(stayBody, req.body);
    const stay = await work(req, (tx, a) => createStay(tx, a, body));
    res.status(201).json(stay);
    // A reservation: the guest gets a confirmation by email, once, after the answer went out.
    if (stay.status === 'reserved') setImmediate(() => void autoConfirm(req, stay.id));
  });
  r.post('/:id/email', requirePermission('frontdesk:view'), async (req, res) => {
    const body = parse(stayEmailBody, req.body);
    const stayId = pId(req);
    const { mail, companyId } = await work(req, (tx, a) => stayMail(tx, a, stayId, body.kind, body.to));
    const result = await sendAndLog(companyId, STAY_MAIL_LOG_KIND[body.kind], mail, { ref: stayId });
    if (!result.ok) fail('email_not_sent', undefined, result.error);
    res.json({ ok: true, to: mail.to });
  });
  r.get('/:id', requirePermission('frontdesk:view'), async (req, res) => {
    res.json(
      await work(req, async (tx, a) => {
        const detail = await stayDetail(tx, a, pId(req));
        const stay = await getStayRow(tx, detail.id);
        return { ...detail, lateCheckoutDue: await lateCheckoutDue(tx, a, stay) };
      }),
    );
  });
  r.post('/:id/checkin', requirePermission('frontdesk:checkin'), async (req, res) => {
    const body = parse(checkInBody, req.body);
    res.json(await work(req, (tx, a) => checkIn(tx, a, pId(req), body.idNumber, body.rules)));
  });
  r.post('/:id/extend', requirePermission('frontdesk:view'), async (req, res) => {
    const body = parse(extendBody, req.body);
    res.json(await work(req, (tx, a) => extendStay(tx, a, pId(req), body.departure)));
  });
  r.post('/:id/move', requirePermission('frontdesk:checkin'), async (req, res) => {
    const body = parse(moveBody, req.body);
    res.json(await work(req, (tx, a) => moveStay(tx, a, pId(req), body.roomId, body.reason, body.keepRate)));
  });
  r.post('/:id/reschedule', requirePermission('frontdesk:view'), async (req, res) => {
    const body = parse(rescheduleBody, req.body);
    res.json(await work(req, (tx, a) => reschedule(tx, a, pId(req), body)));
  });
  r.post('/:id/guest', requirePermission('frontdesk:checkin'), async (req, res) => {
    const body = parse(stayGuestBody, req.body);
    res.json(await work(req, (tx, a) => setStayGuest(tx, a, pId(req), body)));
  });
  r.post('/:id/rate', requirePermission('frontdesk:discount'), async (req, res) => {
    const body = parse(rateBody, req.body);
    res.json(await work(req, (tx, a) => changeRate(tx, a, pId(req), body.nightlyRate, body.reason)));
  });
  r.post('/:id/checkout', requirePermission('frontdesk:checkout'), async (req, res) => {
    const body = parse(checkoutBody, req.body);
    res.json(await work(req, (tx, a) => checkOut(tx, a, pId(req), body)));
  });
  r.get('/:id/cancellation', requirePermission('frontdesk:reserve'), async (req, res) => {
    const noShow = query(req, 'noShow', z.enum(['true', 'false']).default('false')) === 'true';
    res.json(await work(req, (tx, a) => cancellationTerms(tx, a, pId(req), noShow)));
  });
  r.post('/:id/cancel', requirePermission('frontdesk:reserve'), async (req, res) => {
    const body = parse(cancelStayBody, req.body);
    res.json(await work(req, (tx, a) => cancelStay(tx, a, pId(req), body)));
  });
  r.post('/:id/charges', requirePermission('frontdesk:charge'), async (req, res) => {
    const body = parse(chargeBody, req.body);
    res.status(201).json(await work(req, (tx, a) => addManualCharge(tx, a, pId(req), body)));
  });
  return r;
}

function chargesRouter(): Router {
  const r = Router();
  r.post('/:id/void', requirePermission('frontdesk:void_charge'), async (req, res) => {
    const body = parse(voidBody, req.body);
    res.json(
      await work(req, async (tx, a) => {
        const stay = await voidCharge(tx, a, pId(req), body.reason);
        return stayDetail(tx, a, stay.id);
      }),
    );
  });
  return r;
}

function paymentsRouter(): Router {
  const r = Router();
  r.post('/', requirePermission('money:take_payment'), async (req, res) => {
    const body = parse(paymentBody, req.body);
    res
      .status(201)
      .json(await work<unknown>(req, (tx, a) => (body.stayId ? payStay(tx, a, body) : payOrder(tx, a, body))));
  });
  r.post('/:id/void', requirePermission('money:refund'), async (req, res) => {
    const body = parse(voidBody, req.body);
    res.json(
      await work(req, async (tx, a) => {
        const payment = await voidPayment(tx, a, pId(req), body.reason);
        return payment.stayId ? stayDetail(tx, a, payment.stayId) : { ok: true };
      }),
    );
  });
  return r;
}

/** The search box (Ctrl+K). The service fills only the parts the caller may see. */
function searchRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => {
    const q = query(req, 'q', z.string().max(60).default(''));
    const propertyId = query(req, 'propertyId', id.optional());
    res.json(await work(req, (tx, a) => search(tx, a, propertyId ?? null, q)));
  });
  return r;
}

function guestsRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('frontdesk:view'), async (req, res) => {
    const q = query(req, 'q', z.string().max(60).default(''));
    res.json(await work(req, (tx, a) => searchGuests(tx, a, q)));
  });
  r.get('/:id', requirePermission('frontdesk:view'), async (req, res) => {
    res.json(await work(req, (tx, a) => getGuest(tx, a, pId(req))));
  });
  guestFlagRoutes(r);
  r.patch('/:id', requirePermission('frontdesk:guests'), async (req, res) => {
    const body = parse(guestPatchBody, req.body);
    res.json(await work(req, (tx, a) => updateGuest(tx, a, pId(req), body)));
  });
  return r;
}

function shiftsRouter(): Router {
  const r = Router();
  r.get('/mine', anyCompanyUser(), async (req, res) => {
    const propertyId = qId(req);
    res.json({ shift: await work(req, (tx, a) => myShift(tx, a, propertyId)) });
  });
  r.get('/', anyCompanyUser(), async (req, res) => {
    const propertyId = qId(req);
    const from = qDay(req, 'from');
    const to = qDay(req, 'to');
    res.json(await work(req, (tx, a) => listShifts(tx, a, propertyId, from, to)));
  });
  r.post('/open', requirePermission('money:shift'), async (req, res) => {
    const body = parse(openShiftBody, req.body);
    res.status(201).json(await work(req, (tx, a) => openShift(tx, a, body)));
  });
  r.post('/:id/close', anyCompanyUser(), async (req, res) => {
    const body = parse(closeShiftBody, req.body);
    res.json(await work(req, (tx, a) => closeShift(tx, a, pId(req), body)));
  });
  r.post('/:id/confirm', requirePermission('money:shifts_all'), async (req, res) => {
    res.json(await work(req, (tx, a) => confirmShift(tx, a, pId(req))));
  });
  return r;
}

function expensesRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('money:expenses'), async (req, res) => {
    const propertyId = qId(req);
    const from = qDay(req, 'from');
    const to = qDay(req, 'to');
    res.json(await work(req, (tx, a) => listExpenses(tx, a, propertyId, from, to)));
  });
  r.post('/', requirePermission('money:expenses'), async (req, res) => {
    const body = parse(expenseBody, req.body);
    res.status(201).json(await work(req, (tx, a) => recordExpense(tx, a, body)));
  });
  r.post('/:id/void', requirePermission('money:shifts_all'), async (req, res) => {
    const body = parse(voidBody, req.body);
    res.json(await work(req, (tx, a) => voidExpense(tx, a, pId(req), body.reason)));
  });
  return r;
}

function reportsRouter(): Router {
  const r = Router();
  // The morning report, sent to the caller now, so they see what they will get.
  r.post('/owner-report/sample', requirePermission('money:reports'), async (req, res) => {
    const result = await sendOwnerReportNow(actorOf(req));
    if (!result.ok && result.error === 'forbidden') fail('forbidden');
    if (!result.ok) fail('email_not_sent', undefined, result.error);
    res.json({ ok: true, to: result.to });
  });
  r.get('/guest-register', requirePermission('frontdesk:view'), async (req, res) => {
    const propertyId = qId(req);
    const from = qDay(req, 'from');
    const to = qDay(req, 'to');
    res.json(await work(req, (tx, a) => guestRegister(tx, a, propertyId, from, to)));
  });
  const optionalProperty = (req: Parameters<typeof qId>[0]) =>
    query(req, 'propertyId', z.string().uuid().optional()) ?? null;
  r.get('/day', requirePermission('money:reports'), async (req, res) => {
    const propertyId = qId(req);
    const day = qOptionalDay(req, 'day');
    res.json(await work(req, (tx, a) => dayReport(tx, a, propertyId, day ?? companyToday(a))));
  });
  r.post('/close-day', requirePermission('money:close_day'), async (req, res) => {
    const body = parse(closeDayBody, req.body);
    res.json(await work(req, (tx, a) => closeDay(tx, a, body.propertyId, body.day, body.note)));
  });
  r.get('/period', requirePermission('money:reports'), async (req, res) => {
    const propertyId = optionalProperty(req);
    const from = qDay(req, 'from');
    const to = qDay(req, 'to');
    res.json(await work(req, (tx, a) => periodReport(tx, a, propertyId, from, to)));
  });
  // Every report as one document; ?format=pdf or xlsx downloads it as a file.
  r.get('/doc/:kind', anyCompanyUser(), async (req, res) => {
    const kind = parse(z.object({ kind: z.enum(REPORT_KINDS) }), { kind: req.params.kind }).kind;
    const q = parse(reportQuery, req.query);
    const doc = await work(req, (tx, a) => buildReport(tx, a, kind, defaultParams(a, q)));
    if (!q.format) return void res.json(doc);
    const name = `${doc.title} ${q.day ?? `${q.from ?? ''} ${q.to ?? ''}`}`
      .trim()
      .replace(/[^A-Za-z0-9 -]/g, '')
      .replace(/\s+/g, '-');
    const file = q.format === 'pdf' ? await reportPdf(doc) : await reportXlsx(doc);
    res.setHeader(
      'Content-Type',
      q.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${name}.${q.format}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file);
  });
  r.get('/accounts', requirePermission('money:reports'), async (req, res) => {
    const propertyId = optionalProperty(req);
    const from = qDay(req, 'from');
    const to = qDay(req, 'to');
    res.json(await work(req, (tx, a) => accounts(tx, a, propertyId, from, to)));
  });
  return r;
}

function restaurantRouter(): Router {
  const r = Router();
  const archive = z.object({ archived: z.boolean().optional() });
  r.get('/menu', anyCompanyUser(), async (req, res) => res.json(await work(req, getMenu)));
  r.post('/menu/categories', requirePermission('restaurant:menu'), async (req, res) => {
    const body = parse(menuCategoryBody, req.body);
    res.status(201).json(await work(req, (tx, a) => saveCategory(tx, a, body)));
  });
  r.patch('/menu/categories/:id', requirePermission('restaurant:menu'), async (req, res) => {
    const body = parse(menuCategoryBody.omit({ id: true }), req.body);
    res.json(await work(req, (tx, a) => saveCategory(tx, a, body, pId(req))));
  });
  r.post('/menu/categories/:id/archive', requirePermission('restaurant:menu'), async (req, res) => {
    res.json(await work(req, (tx, a) => archiveCategory(tx, a, pId(req))));
  });
  r.post('/menu/items', requirePermission('restaurant:menu'), async (req, res) => {
    const body = parse(menuItemBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createItem(tx, a, body)));
  });
  r.patch('/menu/items/:id', anyCompanyUser(), async (req, res) => {
    const body = parse(menuItemPatchBody.extend(archive.shape), req.body);
    const { archived, ...rest } = body;
    res.json(await work(req, (tx, a) => updateItem(tx, a, pId(req), rest, archived)));
  });
  r.get('/orders', anyCompanyUser(), async (req, res) => {
    const propertyId = qId(req);
    const scope = query(req, 'scope', z.enum(['open', 'today', 'kitchen']).default('open'));
    res.json(await work(req, (tx, a) => listOrders(tx, a, propertyId, scope)));
  });
  r.post('/orders', requirePermission('restaurant:order'), async (req, res) => {
    const body = parse(orderBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createOrder(tx, a, body)));
  });
  r.post('/orders/:id/lines', requirePermission('restaurant:order'), async (req, res) => {
    const body = parse(orderAddBody, req.body);
    res.json(await work(req, (tx, a) => addToOrder(tx, a, pId(req), body.lines, body.sendToKitchen)));
  });
  r.post('/orders/:id/send', requirePermission('restaurant:order'), async (req, res) => {
    res.json(await work(req, (tx, a) => sendOrder(tx, a, pId(req))));
  });
  r.post('/orders/:id/cancel', requirePermission('restaurant:order'), async (req, res) => {
    const body = parse(voidBody, req.body);
    res.json(await work(req, (tx, a) => cancelOrder(tx, a, pId(req), body.reason)));
  });
  r.post('/orders/:id/charge', requirePermission('restaurant:order'), async (req, res) => {
    const body = parse(orderChargeBody, req.body);
    res.json(await work(req, (tx, a) => chargeOrderToRoom(tx, a, pId(req), body.stayId)));
  });
  r.post('/order-lines/:id/status', anyCompanyUser(), async (req, res) => {
    const body = parse(orderLineStatusBody, req.body);
    res.json(await work(req, (tx, a) => setLineStatus(tx, a, pId(req), body.status)));
  });
  r.post('/order-lines/:id/void', requirePermission('restaurant:order'), async (req, res) => {
    const body = parse(voidBody, req.body);
    res.json(await work(req, (tx, a) => voidLine(tx, a, pId(req), body.reason)));
  });
  return r;
}

function housekeepingRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('housekeeping:view'), async (req, res) => {
    const propertyId = qId(req);
    res.json(await work(req, (tx, a) => housekeepingList(tx, a, propertyId, companyToday(a))));
  });
  r.post('/rooms/:id', anyCompanyUser(), async (req, res) => {
    const body = parse(housekeepingBody, req.body);
    await work(req, (tx, a) =>
      updateRoomStatus(tx, a, pId(req), body.status, body.note ?? null, {
        id: body.cleaningId,
        checked: body.checked,
        linenChanged: body.linenChanged,
      }),
    );
    res.json({ ok: true });
  });
  r.post('/rooms/:id/send-back', requirePermission('housekeeping:inspect'), async (req, res) => {
    const roomId = pId(req);
    const body = parse(voidBody, req.body);
    await work(req, (tx, a) => failInspection(tx, a, roomId, body.reason));
    res.json({ ok: true });
  });
  r.post('/assign', requirePermission('housekeeping:assign'), async (req, res) => {
    const body = parse(hkAssignBody, req.body);
    res.json(await work(req, (tx, a) => assignRooms(tx, a, body.propertyId, body.assignments)));
  });
  r.put('/checklists/:id', requirePermission('housekeeping:assign'), async (req, res) => {
    const typeId = pId(req);
    const body = parse(checklistBody, req.body);
    res.json(await work(req, (tx, a) => setChecklist(tx, a, typeId, body.items)));
  });
  return r;
}

function lostFoundRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('housekeeping:lost_found'), async (req, res) => {
    const propertyId = qId(req);
    res.json(await work(req, (tx, a) => listLost(tx, a, propertyId)));
  });
  r.post('/', requirePermission('housekeeping:lost_found'), async (req, res) => {
    const body = parse(lostItemBody, req.body);
    res.status(201).json(await work(req, (tx, a) => recordLost(tx, a, body)));
  });
  r.post('/:id/handle', requirePermission('housekeeping:lost_found'), async (req, res) => {
    const itemId = pId(req);
    const body = parse(lostHandleBody, req.body);
    res.json(await work(req, (tx, a) => handleLost(tx, a, itemId, body.status, body.handedTo, body.note)));
  });
  return r;
}

/** Sends (again) the email that lets a person choose their password. */
/** Sends a reservation's confirmation if the company sends guest emails and the guest has an address. */
async function autoConfirm(req: Request, stayId: string): Promise<void> {
  try {
    const ready = await work(req, async (tx, a) => {
      const stay = await getStayRow(tx, stayId);
      const settings = await settingsAt(tx, a, stay.propertyId);
      if (!settings.guestEmails || (await confirmationSent(tx, stayId))) return null;
      const [guest] = await tx.select({ email: t.guests.email }).from(t.guests).where(eq(t.guests.id, stay.guestId));
      if (!guest?.email) return null;
      return stayMail(tx, a, stayId, 'confirmation');
    });
    if (ready) await sendAndLog(ready.companyId, STAY_MAIL_LOG_KIND.confirmation, ready.mail, { ref: stayId });
  } catch (err) {
    logger.warn({ err: String(err) }, 'Booking confirmation not sent');
  }
}

async function invite(req: Request, userId: string) {
  return sendInvitation(await work(req, (tx, a) => invitationFor(tx, a, userId)));
}

function peopleRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('admin:people'), async (req, res) => res.json(await work(req, listPeople)));
  r.post('/', requirePermission('admin:people'), async (req, res) => {
    const body = parse(personBody, req.body);
    const people = await work(req, (tx, a) => addPerson(tx, a, body));
    // No first password: the person gets an email to choose their own.
    const added = people.find((p) => p.email === body.email.toLowerCase());
    const invited = body.password || !added ? null : await invite(req, added.id);
    res.status(201).json(invited && !invited.ok ? { people, emailError: invited.error } : { people });
  });
  r.post('/:id/invite', requirePermission('admin:people'), async (req, res) => {
    const result = await invite(req, pId(req));
    if (!result.ok) fail('email_not_sent', undefined, result.error);
    res.json({ ok: true });
  });
  r.patch('/:id', requirePermission('admin:people'), async (req, res) => {
    const body = parse(personPatchBody, req.body);
    res.json(await work(req, (tx, a) => updatePerson(tx, a, pId(req), body)));
  });
  r.post('/:id/password', requirePermission('admin:people'), async (req, res) => {
    const body = parse(resetPasswordBody, req.body);
    await work(req, (tx, a) => resetPassword(tx, a, pId(req), body.password));
    res.json({ ok: true });
  });
  return r;
}

function rolesRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('admin:people'), async (req, res) => res.json(await work(req, listRoles)));
  r.post('/', requirePermission('admin:roles'), async (req, res) => {
    const body = parse(roleBody, req.body);
    res.status(201).json(await work(req, (tx, a) => createRole(tx, a, body)));
  });
  r.patch('/:id', requirePermission('admin:roles'), async (req, res) => {
    const body = parse(rolePatchBody, req.body);
    res.json(await work(req, (tx, a) => updateRole(tx, a, pId(req), body)));
  });
  r.delete('/:id', requirePermission('admin:roles'), async (req, res) => {
    res.json(await work(req, (tx, a) => deleteRole(tx, a, pId(req))));
  });
  return r;
}

function auditRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('admin:audit'), async (req, res) => {
    const before = query(req, 'before', z.string().datetime().optional());
    res.json(await work(req, (tx, a) => auditTrail(tx, a, before)));
  });
  return r;
}

/** What the company pays GuestsHouse: works even when the company is read-only until paid. */
function billingRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('admin:billing'), async (req, res) => res.json(await companyBilling(actorOf(req))));
  return r;
}

/** The owner lets GuestsHouse support look, read-only, for a few hours. */
function supportRouter(): Router {
  const r = Router();
  r.get('/', requirePermission('admin:settings'), async (req, res) => res.json(await work(req, supportAccess)));
  r.post('/', requirePermission('admin:settings'), async (req, res) => {
    const body = parse(supportGrantBody, req.body);
    res.json(await work(req, (tx, a) => grantSupport(tx, a, body)));
  });
  r.delete('/', requirePermission('admin:settings'), async (req, res) => res.json(await work(req, endSupport)));
  return r;
}

/** Messages from GuestsHouse shown at the top of the app. */
function announcementsRouter(): Router {
  const r = Router();
  r.get('/', anyCompanyUser(), async (req, res) => res.json(await work(req, (tx) => currentAnnouncements(tx))));
  return r;
}

export function companyRouters(): [string, Router][] {
  return [
    ['settings', settingsRouter()],
    ['billing', billingRouter()],
    ['support', supportRouter()],
    ['announcements', announcementsRouter()],
    ['properties', propertiesRouter()],
    ['frontdesk', frontdeskRouter()],
    ['stays', staysRouter()],
    ['charges', chargesRouter()],
    ['payments', paymentsRouter()],
    ['guests', guestsRouter()],
    ['search', searchRouter()],
    ['shifts', shiftsRouter()],
    ['expenses', expensesRouter()],
    ['reports', reportsRouter()],
    ['restaurant', restaurantRouter()],
    ['housekeeping', housekeepingRouter()],
    ['lost-found', lostFoundRouter()],
    ['people', peopleRouter()],
    ['roles', rolesRouter()],
    ['audit', auditRouter()],
    ['rates', ratesRouter()],
    ['bookings', bookingsRouter()],
    ['accounts', accountsRouter()],
    ['files', filesRouter()],
    ['today', todayRouter()],
    ['inbox', inboxRouter()],
    ['messages', messagesRouter()],
    ['devices', devicesRouter()],
    ['maintenance', maintenanceRouter()],
    ['laundry', laundryRouter()],
    ['stock', stockRouter()],
    ['momo', momoRouter()],
  ];
}
