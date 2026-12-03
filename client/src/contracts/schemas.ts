import { z } from 'zod';
import { UUID_PATTERN } from './ids';
import {
  AMENITIES,
  CHARGE_KINDS,
  EXPENSE_CATEGORIES,
  ID_TYPES,
  MANUAL_CHARGE_KINDS,
  MENU_STATIONS,
  ORDER_SERVICES,
  ROOM_STATUSES,
  RULES_METHODS,
  MOMO_ENVIRONMENTS,
  STAY_SOURCES,
  JOB_PRIORITIES,
  JOB_STATUSES,
  LAUNDRY_STATUSES,
  LINEN_MOVES,
  STOCK_CATEGORIES,
} from './domain';
import { MODULES } from './modules';
import { ALL_PERMISSIONS, type Permission } from './permissions';
import { PAYMENT_METHODS, propertySettingsSchema, settingsPatchSchema } from './settings';

/**
 * The shape of every request body. The server checks each body with these before using
 * it; screens use the same ones to check forms before sending. Unknown fields are refused.
 */

export const id = z.string().regex(UUID_PATTERN, 'Not a valid id');
export const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-01');
export const amount = z.number().int('Use a whole number').min(1, 'Must be more than 0').max(1_000_000_000);
export const amountOrZero = z.number().int('Use a whole number').min(0).max(1_000_000_000);
const name = (max = 120) => z.string().trim().min(1, 'Required').max(max);
const optionalText = (max = 300) => z.string().trim().max(max).optional();
/** The code on a pack (EAN, UPC, a shop's own): letters, digits and a few signs. */
const barcode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{3,40}$/, 'Not a barcode');
const reason = z.string().trim().min(3, 'Say why, in a few words').max(300);
export const email = z.string().trim().toLowerCase().email('Not a valid email').max(200);
export const password = z.string().min(8, 'At least 8 characters').max(200);
const phone = z
  .string()
  .trim()
  .max(30)
  .regex(/^[+0-9 ()-]*$/, 'Use only digits, spaces and +')
  .optional();

// ---------------------------------------------------------------- auth

export const registerBody = z.strictObject({
  companyName: name(),
  propertyName: name(),
  ownerName: name(),
  email,
  phone,
  password,
});

export const loginBody = z.strictObject({ email, password: z.string().min(1).max(200) });

export const changePasswordBody = z.strictObject({
  currentPassword: z.string().min(1).max(200),
  newPassword: password,
});

// ---------------------------------------------------------------- settings and modules

export const settingsBody = z.strictObject({
  name: name().optional(),
  settings: settingsPatchSchema.optional(),
});

export const moduleSwitchBody = z.strictObject({ module: z.enum(MODULES), on: z.boolean() });

// ---------------------------------------------------------------- properties and rooms

export const propertyBody = z.strictObject({
  id: id.optional(),
  name: name(),
  address: optionalText(),
  phone,
  settings: propertySettingsSchema.optional(),
});
export const propertyPatchBody = propertyBody.omit({ id: true }).partial().strict();

export const buildingBody = z.strictObject({ id: id.optional(), propertyId: id, name: name(60) });
export const buildingPatchBody = z.strictObject({
  name: name(60).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

export const wingBody = z.strictObject({ id: id.optional(), buildingId: id, name: name(60) });
export const wingPatchBody = z.strictObject({ name: name(60) });

const amenityList = z
  .array(z.enum(AMENITIES))
  .max(AMENITIES.length)
  .transform((a) => [...new Set(a)]);

export const roomTypeBody = z.strictObject({
  id: id.optional(),
  propertyId: id,
  name: name(60),
  nightlyRate: amount,
  maxGuests: z.number().int().min(1).max(20).default(2),
  description: optionalText(),
  amenities: amenityList.optional(),
});
// Patch shapes are written out: a partial of a shape with defaults would fill them in.
export const roomTypePatchBody = z.strictObject({
  name: name(60).optional(),
  nightlyRate: amount.optional(),
  maxGuests: z.number().int().min(1).max(20).optional(),
  description: optionalText(),
  amenities: amenityList.optional(),
});

/** Adds one room, or a run of rooms such as 101 to 110. */
export const roomsBody = z
  .strictObject({
    buildingId: id,
    wingId: id.nullable().optional(),
    roomTypeId: id,
    floor: z.number().int().min(-5).max(200).optional(),
    number: z.string().trim().min(1).max(12).optional(),
    from: z.number().int().min(0).max(99999).optional(),
    to: z.number().int().min(0).max(99999).optional(),
  })
  .refine(
    (b) =>
      b.number !== undefined || (b.from !== undefined && b.to !== undefined && b.to >= b.from && b.to - b.from < 200),
    {
      message: 'Give a room number, or a range of at most 200 rooms',
    },
  );

export const roomPatchBody = z.strictObject({
  number: z.string().trim().min(1).max(12).optional(),
  roomTypeId: id.optional(),
  wingId: id.nullable().optional(),
  buildingId: id.optional(),
  floor: z.number().int().min(-5).max(200).nullable().optional(),
  notes: optionalText(),
  amenities: amenityList.optional(),
});

// ---------------------------------------------------------------- people and roles

export const personBody = z.strictObject({
  name: name(),
  email,
  phone,
  /** A first password the person changes after logging in. Leave it out to email an invitation instead. */
  password: password.optional(),
  roles: z
    .array(z.strictObject({ roleId: id, propertyId: id.nullable() }))
    .min(1, 'Give at least one role')
    .max(20),
});
export const personPatchBody = z.strictObject({
  name: name().optional(),
  phone,
  status: z.enum(['active', 'suspended']).optional(),
  roles: personBody.shape.roles.optional(),
});
export const resetPasswordBody = z.strictObject({ password });

export const roleBody = z.strictObject({
  name: name(60),
  description: optionalText(),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).max(ALL_PERMISSIONS.length),
});
export const rolePatchBody = z.strictObject({
  name: name(60).optional(),
  description: optionalText(),
  permissions: roleBody.shape.permissions.optional(),
});

// ---------------------------------------------------------------- guests and stays

export const guestBody = z.strictObject({
  id: id.optional(),
  fullName: name(),
  dateOfBirth: calendarDay.optional(),
  address: optionalText(200),
  vip: z.boolean().optional(),
  phone,
  email: email.optional().or(z.literal('').transform(() => undefined)),
  idType: z.enum(ID_TYPES).optional(),
  idNumber: z.string().trim().max(40).optional(),
  nationality: z.string().trim().max(60).optional(),
  notes: optionalText(500),
});
export const guestPatchBody = guestBody.omit({ id: true }).partial().strict();

export const paymentInline = z.strictObject({
  id,
  method: z.enum(PAYMENT_METHODS),
  amount,
  reference: optionalText(80),
});

/** A walk-in check-in or a reservation. The device makes the stay's id. */
/** The guest's acceptance of the house rules, sent with a check-in. */
export const rulesAcceptance = z
  .strictObject({
    method: z.enum(RULES_METHODS),
    /** The guest's name as they typed or signed it; not needed when the rules are emailed. */
    signedName: z.string().trim().min(2, 'Type the full name').max(120).optional(),
  })
  .refine((r) => r.method === 'email' || Boolean(r.signedName), {
    message: 'Type the full name',
    path: ['signedName'],
  });

export const checkInBody = z.strictObject({
  idNumber: z.string().trim().max(40).optional(),
  rules: rulesAcceptance.optional(),
});

export const stayBody = z.strictObject({
  id,
  roomId: id,
  /** An existing guest, or the details of a new one. */
  guestId: id.optional(),
  guest: guestBody.optional(),
  arrival: calendarDay,
  departure: calendarDay,
  adults: z.number().int().min(1).max(20).default(1),
  children: z.number().int().min(0).max(20).default(0),
  /** Only with the discount permission; otherwise the room type's rate is used. */
  nightlyRate: amount.optional(),
  breakfastIncluded: z.boolean().optional(),
  source: z.enum(STAY_SOURCES).default('walk_in'),
  ratePlanId: id.optional(),
  /** A company account the guest's bill goes to. */
  accountId: id.optional(),
  /** True for a guest arriving now; false for a reservation. */
  checkInNow: z.boolean(),
  notes: optionalText(500),
  payment: paymentInline.optional(),
  /** Only with checkInNow: how the guest accepted the house rules. */
  rules: rulesAcceptance.optional(),
});

export const extendBody = z.strictObject({ departure: calendarDay });
export const moveBody = z.strictObject({ roomId: id, reason, keepRate: z.boolean().default(true) });
export const rateBody = z.strictObject({ nightlyRate: amount, reason });
export const checkoutBody = z.strictObject({
  /** Add the late check-out fee from Settings. */
  lateFee: z.boolean().default(false),
  /** Let the guest leave owing money. Needs the discount permission. */
  allowBalance: z.boolean().default(false),
  /** Move what is still owed to the stay's company account. */
  toAccount: z.boolean().default(false),
  reason: reason.optional(),
});
export const cancelStayBody = z.strictObject({
  reason,
  noShow: z.boolean().default(false),
  /** Cancel without the fee the rules would charge. Needs the discount permission; recorded. */
  waiveFee: z.boolean().default(false),
});

export const chargeBody = z.strictObject({
  id,
  kind: z.enum(MANUAL_CHARGE_KINDS as [(typeof CHARGE_KINDS)[number], ...(typeof CHARGE_KINDS)[number][]]),
  description: name(120),
  quantity: z.number().int().min(1).max(1000).default(1),
  unitAmount: amount,
});

export const voidBody = z.strictObject({ reason });

export const paymentBody = z
  .strictObject({
    id,
    stayId: id.optional(),
    orderId: id.optional(),
    method: z.enum(PAYMENT_METHODS),
    amount,
    reference: optionalText(80),
  })
  .refine((b) => Boolean(b.stayId) !== Boolean(b.orderId), { message: 'Pay a stay or an order, not both' });

// ---------------------------------------------------------------- money

export const openShiftBody = z.strictObject({ id, propertyId: id, openingFloat: amountOrZero });
export const closeShiftBody = z.strictObject({ countedCash: amountOrZero, note: optionalText(300) });

export const expenseBody = z.strictObject({
  id,
  propertyId: id,
  category: z.enum(EXPENSE_CATEGORIES),
  description: name(200),
  amount,
  method: z.enum(PAYMENT_METHODS),
  day: calendarDay.optional(),
});

export const closeDayBody = z.strictObject({ propertyId: id, day: calendarDay, note: optionalText(300) });

// ---------------------------------------------------------------- restaurant

export const menuCategoryBody = z.strictObject({
  id: id.optional(),
  name: name(60),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
export const menuItemBody = z.strictObject({
  id: id.optional(),
  categoryId: id,
  name: name(80),
  description: optionalText(200),
  price: amount,
  station: z.enum(MENU_STATIONS).default('kitchen'),
  kind: z.enum(['food', 'drink']).default('food'),
  available: z.boolean().default(true),
});
export const menuItemPatchBody = z.strictObject({
  categoryId: id.optional(),
  name: name(80).optional(),
  description: optionalText(200),
  price: amount.optional(),
  station: z.enum(MENU_STATIONS).optional(),
  kind: z.enum(['food', 'drink']).optional(),
  available: z.boolean().optional(),
});

export const orderLineInput = z.strictObject({
  id,
  menuItemId: id,
  quantity: z.number().int().min(1).max(100),
  note: optionalText(120),
});

export const orderBody = z.strictObject({
  id,
  propertyId: id,
  service: z.enum(ORDER_SERVICES),
  stayId: id.optional(),
  tableLabel: z.string().trim().max(30).optional(),
  lines: z.array(orderLineInput).min(1).max(60),
  sendToKitchen: z.boolean().default(true),
});

export const orderAddBody = z.strictObject({
  lines: z.array(orderLineInput).min(1).max(60),
  sendToKitchen: z.boolean().default(true),
});
export const orderLineStatusBody = z.strictObject({ status: z.enum(['ready', 'served']) });
export const orderChargeBody = z.strictObject({ stayId: id });

// ---------------------------------------------------------------- housekeeping

export const housekeepingBody = z.strictObject({
  status: z.enum(ROOM_STATUSES),
  note: optionalText(200),
  /** When marking a room clean: the record of the cleaning (its id comes from the device). */
  cleaningId: id.optional(),
  checked: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  linenChanged: z.boolean().optional(),
});

// ---------------------------------------------------------------- platform

export const platformCompanyPatchBody = z.strictObject({
  status: z.enum(['trial', 'active', 'suspended']).optional(),
  planModules: z.array(z.enum(MODULES)).optional(),
  trialEndsAt: calendarDay.optional(),
  plan: z.string().trim().max(40).optional(),
});

// ---------------------------------------------------------------- stage 1: guests, calendar, rates, groups, accounts

export const guestFlagsBody = z.strictObject({
  vip: z.boolean().optional(),
  blocked: z.boolean().optional(),
  blockedReason: z.string().trim().max(300).optional(),
});

export const rescheduleBody = z.strictObject({
  roomId: id,
  arrival: calendarDay,
  departure: calendarDay,
  reason: z.string().trim().max(300).optional(),
});

export const stayGuestBody = z.strictObject({ guestId: id.optional(), guest: guestBody.optional() });

export const ratePlanBody = z.strictObject({
  id: id.optional(),
  propertyId: id,
  name: name(60),
  description: optionalText(200),
  breakfastIncluded: z.boolean(),
  adjustmentKind: z.enum(['none', 'percent', 'fixed']),
  adjustment: z.number().int().min(-1_000_000).max(1_000_000),
  minNights: z.number().int().min(1).max(60),
  isDefault: z.boolean().optional(),
  nonRefundable: z.boolean().optional(),
});
export const ratePlanPatchBody = z.strictObject({
  name: name(60).optional(),
  description: optionalText(200),
  breakfastIncluded: z.boolean().optional(),
  adjustmentKind: z.enum(['none', 'percent', 'fixed']).optional(),
  adjustment: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  minNights: z.number().int().min(1).max(60).optional(),
  isDefault: z.boolean().optional(),
  nonRefundable: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export const ratePeriodBody = z
  .strictObject({
    id: id.optional(),
    roomTypeId: id,
    name: name(60),
    startDay: calendarDay,
    endDay: calendarDay,
    nightlyRate: amount,
    weekendRate: amount.optional(),
    minNights: z.number().int().min(1).max(60).optional(),
  })
  .refine((b) => b.endDay >= b.startDay, { message: 'The last night must be on or after the first', path: ['endDay'] });

export const quoteQuery = z.strictObject({
  roomId: id.optional(),
  roomTypeId: id.optional(),
  ratePlanId: id.optional(),
  arrival: calendarDay,
  departure: calendarDay,
});

export const accountBody = z.strictObject({
  id: id.optional(),
  name: name(),
  contactName: optionalText(120),
  phone,
  email: email.optional().or(z.literal('').transform(() => undefined)),
  taxNumber: optionalText(40),
  address: optionalText(200),
  creditLimit: amountOrZero.default(0),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
  notes: optionalText(500),
});
export const accountPatchBody = z.strictObject({
  name: name().optional(),
  contactName: optionalText(120),
  phone,
  email: email.optional().or(z.literal('').transform(() => undefined)),
  taxNumber: optionalText(40),
  address: optionalText(200),
  creditLimit: amountOrZero.optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  notes: optionalText(500),
  archived: z.boolean().optional(),
});
export const accountPaymentBody = z.strictObject({
  id,
  propertyId: id,
  method: z.enum(PAYMENT_METHODS),
  amount,
  reference: optionalText(80),
});

export const bookingRoomInput = z.strictObject({
  stayId: id,
  roomId: id,
  adults: z.number().int().min(1).max(20).default(1),
  children: z.number().int().min(0).max(20).default(0),
  guest: guestBody.optional(),
});

export const bookingBody = z
  .strictObject({
    id,
    propertyId: id,
    name: name(),
    contactName: optionalText(120),
    contactPhone: phone,
    contactEmail: email.optional().or(z.literal('').transform(() => undefined)),
    payer: z.enum(['each', 'group']),
    accountId: id.optional(),
    ratePlanId: id.optional(),
    arrival: calendarDay,
    departure: calendarDay,
    source: z.enum(STAY_SOURCES).default('phone'),
    notes: optionalText(500),
    rooms: z.array(bookingRoomInput).min(1, 'Choose at least one room').max(100),
    payment: paymentInline.optional(),
  })
  .refine((b) => b.departure > b.arrival, { message: 'Leaving must be after arriving', path: ['departure'] })
  .refine((b) => new Set(b.rooms.map((r) => r.roomId)).size === b.rooms.length, {
    message: 'A room is chosen twice',
    path: ['rooms'],
  });

export const bookingPaymentBody = z.strictObject({
  id,
  method: z.enum(PAYMENT_METHODS),
  amount,
  reference: optionalText(80),
});
export const bookingCheckoutBody = z.strictObject({ toAccount: z.boolean().default(false) });

/* ---------- Stage 2 ---------- */

export const markReadBody = z.strictObject({ ids: z.array(id).max(200).optional() });

export const THREAD_PATTERN = /^[pu]:[0-9a-f-]{36}$/;
export const threadKey = z.string().regex(THREAD_PATTERN, 'Not a valid conversation');

export const messageBody = z.strictObject({
  id,
  thread: threadKey,
  body: z.string().trim().min(1, 'Write a message').max(2000, 'At most 2,000 characters'),
});

/** 4 to 6 digits, not all the same and not a simple run such as 1234. */
export const pin = z
  .string()
  .regex(/^[0-9]{4,6}$/, 'Use 4 to 6 digits')
  .refine((v) => !/^(\d)\1+$/.test(v), 'Do not use the same digit only')
  .refine((v) => !'0123456789'.includes(v) && !'9876543210'.includes(v), 'Do not use a simple run such as 1234');

export const setPinBody = z.strictObject({ currentPassword: z.string().min(1).max(200), pin: pin.nullable() });
export const pinLoginBody = z.strictObject({ userId: id, pin: z.string().regex(/^[0-9]{4,6}$/, 'Use 4 to 6 digits') });
export const deviceBody = z.strictObject({ name: z.string().trim().min(2).max(60) });

/* ---------- Stage 3: maintenance ---------- */

export const jobBody = z
  .strictObject({
    id,
    propertyId: id,
    roomId: id.optional(),
    place: z.string().trim().min(2).max(80).optional(),
    title: z.string().trim().min(3, 'Say what is wrong').max(120),
    details: optionalText(1000),
    priority: z.enum(JOB_PRIORITIES).default('normal'),
    holdRoom: z.boolean().default(false),
  })
  .refine((b) => b.roomId || b.place, { message: 'Choose a room or name the place', path: ['place'] });

export const jobPatchBody = z.strictObject({
  status: z.enum(JOB_STATUSES).optional(),
  priority: z.enum(JOB_PRIORITIES).optional(),
  assigneeId: id.nullable().optional(),
  holdRoom: z.boolean().optional(),
  note: optionalText(1000),
});

/* ---------- Stage 3: laundry ---------- */

export const laundryPriceBody = z.strictObject({
  propertyId: id,
  name: z.string().trim().min(2).max(60),
  price: amount,
});
export const laundryPricePatch = z.strictObject({
  name: z.string().trim().min(2).max(60).optional(),
  price: amount.optional(),
  archived: z.boolean().optional(),
});

export const laundryTicketBody = z.strictObject({
  id,
  stayId: id,
  express: z.boolean().default(false),
  notes: optionalText(300),
  /** The price list decides the prices; the device only says how many of each. */
  lines: z
    .array(z.strictObject({ priceId: id, quantity: z.number().int().min(1).max(200) }))
    .min(1, 'Add at least one item')
    .max(40),
});

export const laundryStatusBody = z.strictObject({
  status: z.enum(LAUNDRY_STATUSES),
  reason: optionalText(300),
});

export const linenItemBody = z.strictObject({
  propertyId: id,
  name: z.string().trim().min(2).max(60),
  par: z.number().int().min(0).max(100_000),
});

export const linenMoveBody = z.strictObject({
  id,
  itemId: id,
  kind: z.enum(LINEN_MOVES),
  quantity: z.number().int().min(0).max(100_000),
  /** For a piece thrown away: was it on the shelf or at the laundry. */
  from: z.enum(['shelf', 'laundry']).optional(),
  note: optionalText(300),
});

/* ---------- Stage 3: stock ---------- */

const quantity = z.number().min(0.001, 'Enter how much').max(1_000_000).multipleOf(0.001);

export const stockItemBody = z.strictObject({
  propertyId: id,
  name: z.string().trim().min(2).max(80),
  unit: z.string().trim().min(1).max(20),
  category: z.enum(STOCK_CATEGORIES),
  lowLevel: z.number().min(0).max(1_000_000).multipleOf(0.001),
  barcode: barcode.optional(),
});
export const stockItemPatch = z.strictObject({
  name: z.string().trim().min(2).max(80).optional(),
  unit: z.string().trim().min(1).max(20).optional(),
  category: z.enum(STOCK_CATEGORIES).optional(),
  lowLevel: z.number().min(0).max(1_000_000).multipleOf(0.001).optional(),
  archived: z.boolean().optional(),
  /** null takes the barcode away. */
  barcode: barcode.nullable().optional(),
});

export const supplierBody = z.strictObject({
  name: z.string().trim().min(2).max(80),
  phone: phone.optional(),
  notes: optionalText(300),
});

export const supplierPatch = z.strictObject({
  name: z.string().trim().min(2).max(80).optional(),
  phone: phone.nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
  archived: z.boolean().optional(),
});

export const deliveryBody = z.strictObject({
  id,
  propertyId: id,
  supplierId: id,
  /** The purchase order this delivery fills, if any. */
  orderId: id.optional(),
  reference: optionalText(60),
  /** What was received and what each line cost in all (from the supplier's invoice). */
  lines: z
    .array(z.strictObject({ itemId: id, quantity, cost: amountOrZero }))
    .min(1, 'Add at least one item')
    .max(60),
});

export const stockUseBody = z.strictObject({
  id,
  itemId: id,
  kind: z.enum(['use', 'waste']),
  quantity,
  note: optionalText(300),
});

export const stockCountBody = z.strictObject({
  id,
  propertyId: id,
  /** What is on the shelf now, item by item. */
  counts: z
    .array(z.strictObject({ itemId: id, quantity: z.number().min(0).max(1_000_000).multipleOf(0.001) }))
    .min(1)
    .max(300),
  note: optionalText(300),
});

export const supplierPaymentBody = z.strictObject({
  id,
  propertyId: id,
  supplierId: id,
  /** The purchase order this pays for, if any. */
  orderId: id.optional(),
  amount,
  method: z.enum(PAYMENT_METHODS),
  note: optionalText(300),
});

export const purchaseOrderBody = z.strictObject({
  id,
  propertyId: id,
  supplierId: id,
  expectedDay: calendarDay.optional(),
  notes: optionalText(300),
  lines: z
    .array(z.strictObject({ itemId: id, quantity, unitCost: amountOrZero }))
    .min(1, 'Add at least one item')
    .max(60)
    .refine((ls) => new Set(ls.map((l) => l.itemId)).size === ls.length, 'Each item only once'),
});

/** The supplier's invoice arrived: its number and when it is due. */
export const orderInvoiceBody = z.strictObject({
  invoiceNumber: z.string().trim().min(1, 'Type the invoice number').max(60),
  invoiceDay: calendarDay,
  dueDay: calendarDay.optional(),
});

export const orderCancelBody = z.strictObject({ reason: z.string().trim().min(3, 'Say why').max(300) });

/* ---------- Stage 3: housekeeping and lost and found ---------- */

export const hkAssignBody = z.strictObject({
  propertyId: id,
  assignments: z
    .array(z.strictObject({ roomId: id, userId: id.nullable() }))
    .min(1)
    .max(500),
});

export const checklistBody = z.strictObject({
  items: z.array(z.string().trim().min(2, 'Too short').max(80)).max(30),
});

export const inspectBody = z.strictObject({
  passed: z.boolean(),
  note: optionalText(300),
});

export const lostItemBody = z
  .strictObject({
    id,
    propertyId: id,
    roomId: id.optional(),
    place: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().min(3, 'Say what was found').max(300),
  })
  .refine((b) => b.roomId || b.place, { message: 'Choose a room or name the place', path: ['place'] });

export const lostHandleBody = z.strictObject({
  status: z.enum(['returned', 'disposed']),
  handedTo: z.string().trim().min(2).max(120).optional(),
  note: optionalText(300),
});

/* ---------- Stage 4: email ---------- */

export const forgotBody = z.strictObject({ email });
export const linkBody = z.strictObject({ token: z.string().min(20).max(200), password });
export const stayEmailBody = z.strictObject({
  kind: z.enum(['receipt', 'confirmation', 'rules']),
  /** Another address than the guest's, for example a company's. */
  to: email.optional(),
});

/** The owner connects their own MTN MoMo Collections account. Keys are write-only. */
export const momoAccountBody = z.strictObject({
  environment: z.enum(MOMO_ENVIRONMENTS),
  /** MTN's API user: a UUID. */
  apiUser: z.string().trim().regex(UUID_PATTERN, 'The API user from MTN looks like 8-4-4-4-12 letters and digits'),
  /** Leave out to keep the saved key. */
  apiKey: z.string().trim().min(8).max(200).optional(),
  subscriptionKey: z.string().trim().min(8).max(200).optional(),
  /** MTN's own name for the live environment, for example mtnrwanda. */
  targetEnvironment: z
    .string()
    .trim()
    .regex(/^[a-z0-9]{3,30}$/, 'Letters and digits, like mtnrwanda')
    .optional(),
});

/** Ask a guest's MoMo phone to pay part of their bill. The device makes the id (MTN's reference). */
export const momoRequestBody = z.strictObject({
  id,
  stayId: id,
  amount,
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9]/g, ''))
    .pipe(z.string().min(9, 'Type the MoMo number').max(15, 'That number is too long')),
});
