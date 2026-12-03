/**
 * Every status and kind used by both sides. No other file writes these strings.
 */

export const CURRENCIES = ['RWF'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = 'RWF';
export const DEFAULT_TIMEZONE = 'Africa/Kigali';

export const COMPANY_STATUSES = ['trial', 'active', 'suspended'] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];
export const TRIAL_DAYS = 30;

export const USER_STATUSES = ['active', 'suspended'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Housekeeping state of a room, separate from whether someone is staying in it. */
/** What a room offers, shown on its card and later on the booking page. */
export const AMENITIES = [
  'wifi',
  'tv',
  'private_bathroom',
  'shared_bathroom',
  'hot_water',
  'air_conditioning',
  'fan',
  'balcony',
  'lake_view',
  'garden_view',
  'desk',
  'wardrobe',
  'mosquito_net',
  'kettle',
  'minibar',
  'safe',
  'parking',
  'breakfast',
] as const;
export type Amenity = (typeof AMENITIES)[number];
export const AMENITY_LABEL: Record<Amenity, string> = {
  wifi: 'Wi-Fi',
  tv: 'TV',
  private_bathroom: 'Private bathroom',
  shared_bathroom: 'Shared bathroom',
  hot_water: 'Hot water',
  air_conditioning: 'Air conditioning',
  fan: 'Fan',
  balcony: 'Balcony',
  lake_view: 'Lake view',
  garden_view: 'Garden view',
  desk: 'Desk',
  wardrobe: 'Wardrobe',
  mosquito_net: 'Mosquito net',
  kettle: 'Kettle',
  minibar: 'Minibar',
  safe: 'Safe',
  parking: 'Parking',
  breakfast: 'Breakfast included',
};
export const isAmenity = (v: string): v is Amenity => (AMENITIES as readonly string[]).includes(v);

export const ROOM_STATUSES = ['clean', 'dirty', 'cleaning', 'inspected', 'out_of_order'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];
export const ROOM_STATUS_LABEL: Record<RoomStatus, string> = {
  clean: 'Clean',
  dirty: 'Needs cleaning',
  cleaning: 'Being cleaned',
  inspected: 'Inspected',
  out_of_order: 'Out of order',
};
/** Rooms that can be given to a new guest. */
export const SELLABLE_ROOM_STATUSES: readonly RoomStatus[] = ['clean', 'inspected', 'dirty', 'cleaning'];

export const STAY_STATUSES = ['reserved', 'in_house', 'checked_out', 'cancelled', 'no_show'] as const;
export type StayStatus = (typeof STAY_STATUSES)[number];
export const STAY_STATUS_LABEL: Record<StayStatus, string> = {
  reserved: 'Reserved',
  in_house: 'In house',
  checked_out: 'Checked out',
  cancelled: 'Cancelled',
  no_show: 'No show',
};
/** Stays that hold a room on their dates. */
export const ROOM_HOLDING_STAY_STATUSES: readonly StayStatus[] = ['reserved', 'in_house'];

export const STAY_SOURCES = ['walk_in', 'phone', 'whatsapp', 'agent', 'online', 'other'] as const;
export type StaySource = (typeof STAY_SOURCES)[number];
export const STAY_SOURCE_LABEL: Record<StaySource, string> = {
  walk_in: 'Walk-in',
  phone: 'Phone call',
  whatsapp: 'WhatsApp',
  agent: 'Agent',
  online: 'Online',
  other: 'Other',
};

export const ID_TYPES = ['national_id', 'passport', 'driving_licence', 'other'] as const;
export type IdType = (typeof ID_TYPES)[number];
export const ID_TYPE_LABEL: Record<IdType, string> = {
  national_id: 'National ID',
  passport: 'Passport',
  driving_licence: 'Driving licence',
  other: 'Other',
};

/** What a line on a bill is for. Each kind goes to its own income account. */
export const CHARGE_KINDS = [
  'room',
  'food',
  'drink',
  'laundry',
  'late_checkout',
  'room_service',
  'cancellation',
  'other',
] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];
export const CHARGE_KIND_LABEL: Record<ChargeKind, string> = {
  room: 'Room',
  food: 'Food',
  drink: 'Drinks',
  laundry: 'Laundry',
  late_checkout: 'Late check-out',
  room_service: 'Room service fee',
  cancellation: 'Cancellation fee',
  other: 'Other',
};
/** Kinds a person may add by hand. Room nights and fees are added by the system. */
export const MANUAL_CHARGE_KINDS: readonly ChargeKind[] = ['food', 'drink', 'laundry', 'other'];

export const SHIFT_STATUSES = ['open', 'closed', 'confirmed'] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export const EXPENSE_CATEGORIES = [
  'food_supplies',
  'drinks_supplies',
  'cleaning',
  'utilities',
  'salaries',
  'repairs',
  'transport',
  'rent',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  food_supplies: 'Food supplies',
  drinks_supplies: 'Drinks supplies',
  cleaning: 'Cleaning supplies',
  utilities: 'Water and electricity',
  salaries: 'Salaries and wages',
  repairs: 'Repairs',
  transport: 'Transport',
  rent: 'Rent',
  other: 'Other',
};

export const ORDER_STATUSES = ['open', 'paid', 'charged', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  open: 'Open',
  paid: 'Paid',
  charged: 'On room bill',
  cancelled: 'Cancelled',
};

export const ORDER_SERVICES = ['dine_in', 'room', 'takeaway'] as const;
export type OrderService = (typeof ORDER_SERVICES)[number];
export const ORDER_SERVICE_LABEL: Record<OrderService, string> = {
  dine_in: 'Dine in',
  room: 'To room',
  takeaway: 'Takeaway',
};

/** A kitchen ticket line moves new → sent → ready → served; or is voided. */
export const ORDER_LINE_STATUSES = ['new', 'sent', 'ready', 'served', 'void'] as const;
export type OrderLineStatus = (typeof ORDER_LINE_STATUSES)[number];
export const ORDER_LINE_STATUS_LABEL: Record<OrderLineStatus, string> = {
  new: 'Not sent',
  sent: 'In kitchen',
  ready: 'Ready',
  served: 'Served',
  void: 'Cancelled',
};

export const MENU_STATIONS = ['kitchen', 'bar'] as const;
export type MenuStation = (typeof MENU_STATIONS)[number];

/** The chart of accounts. Codes are fixed so reports and exports stay stable. */
export const ACCOUNTS = {
  cash: { code: '1010', name: 'Cash', type: 'asset' },
  mobile: { code: '1020', name: 'Mobile money', type: 'asset' },
  card: { code: '1030', name: 'Card payments', type: 'asset' },
  bank: { code: '1040', name: 'Bank', type: 'asset' },
  guests: { code: '1100', name: 'Guests owe (unpaid bills)', type: 'asset' },
  accounts: { code: '1150', name: 'Company accounts owe', type: 'asset' },
  deposits: { code: '2050', name: 'Guest deposits and prepayments', type: 'liability' },
  vat: { code: '2200', name: 'VAT owed', type: 'liability' },
  roomIncome: { code: '4000', name: 'Room income', type: 'income' },
  foodIncome: { code: '4100', name: 'Food income', type: 'income' },
  drinkIncome: { code: '4110', name: 'Drinks income', type: 'income' },
  otherIncome: { code: '4200', name: 'Other income', type: 'income' },
  inventory: { code: '1300', name: 'Stock (kitchen and bar)', type: 'asset' },
  suppliers: { code: '2100', name: 'Suppliers owed', type: 'liability' },
  expenses: { code: '5000', name: 'Expenses', type: 'expense' },
  costOfSales: { code: '5100', name: 'Cost of food and drinks sold', type: 'expense' },
  stockLoss: { code: '5120', name: 'Stock spoilt, lost or missing', type: 'expense' },
  cashOverShort: { code: '5900', name: 'Cash over or short', type: 'expense' },
} as const;
export type AccountKey = keyof typeof ACCOUNTS;
export type AccountType = 'asset' | 'liability' | 'income' | 'expense' | 'equity';

/** The actions that keep working with no connection; everything else needs the server. */
export const OFFLINE_ACTIONS = [
  'stay.create',
  'stay.checkin',
  'stay.checkout',
  'charge.create',
  'payment.create',
  'order.create',
  'order.update',
  'room.housekeeping',
] as const;
export type OfflineAction = (typeof OFFLINE_ACTIONS)[number];

export const RATE_ADJUSTMENTS = ['none', 'percent', 'fixed'] as const;
export type RateAdjustment = (typeof RATE_ADJUSTMENTS)[number];

export const BOOKING_PAYERS = ['each', 'group'] as const;
export type BookingPayer = (typeof BOOKING_PAYERS)[number];
export const BOOKING_PAYER_LABEL: Record<BookingPayer, string> = {
  each: 'Each room pays its own bill',
  group: 'One bill for the whole group',
};

/** The payment "method" used when a guest's bill is moved to a company account. */
export const ACCOUNT_METHOD = 'account';

/* ---------- Maintenance ---------- */

export const JOB_PRIORITIES = ['low', 'normal', 'urgent'] as const;
export type JobPriority = (typeof JOB_PRIORITIES)[number];
export const JOB_PRIORITY_LABEL: Record<JobPriority, string> = { low: 'Low', normal: 'Normal', urgent: 'Urgent' };

export const JOB_STATUSES = ['open', 'in_progress', 'waiting', 'done', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  open: 'To do',
  in_progress: 'Being fixed',
  waiting: 'Waiting for parts',
  done: 'Fixed',
  cancelled: 'Cancelled',
};
/** Jobs still to be dealt with. */
export const OPEN_JOB_STATUSES: readonly JobStatus[] = ['open', 'in_progress', 'waiting'];

/* ---------- Laundry ---------- */

export const LAUNDRY_STATUSES = ['received', 'washing', 'ready', 'returned', 'cancelled'] as const;
export type LaundryStatus = (typeof LAUNDRY_STATUSES)[number];
export const LAUNDRY_STATUS_LABEL: Record<LaundryStatus, string> = {
  received: 'Received',
  washing: 'Washing',
  ready: 'Ready',
  returned: 'Returned',
  cancelled: 'Cancelled',
};
/** The next step of a ticket, in order. */
export const LAUNDRY_NEXT: Partial<Record<LaundryStatus, LaundryStatus>> = {
  received: 'washing',
  washing: 'ready',
  ready: 'returned',
};

/** Where a piece of hotel linen is: on the shelf, at the laundry, or gone for good. */
export const LINEN_MOVES = ['bought', 'to_laundry', 'from_laundry', 'discarded', 'count'] as const;
export type LinenMove = (typeof LINEN_MOVES)[number];
export const LINEN_MOVE_LABEL: Record<LinenMove, string> = {
  bought: 'Bought',
  to_laundry: 'Sent to the laundry',
  from_laundry: 'Back from the laundry',
  discarded: 'Thrown away',
  count: 'Counted on the shelf',
};

/* ---------- Stock ---------- */

export const STOCK_CATEGORIES = ['food', 'drink', 'cleaning', 'other'] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];
export const STOCK_CATEGORY_LABEL: Record<StockCategory, string> = {
  food: 'Food',
  drink: 'Drinks',
  cleaning: 'Cleaning',
  other: 'Other',
};
export const STOCK_MOVE_KINDS = ['receive', 'use', 'waste', 'count'] as const;
export type StockMoveKind = (typeof STOCK_MOVE_KINDS)[number];
export const STOCK_MOVE_LABEL: Record<StockMoveKind, string> = {
  receive: 'Received',
  use: 'Used',
  waste: 'Spoilt or thrown away',
  count: 'Count difference',
};

/** A purchase order to a supplier (StockPro's flow). */
export const PURCHASE_ORDER_STATUSES = ['ordered', 'partly_received', 'received', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];
export const PURCHASE_ORDER_STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  ordered: 'Ordered',
  partly_received: 'Partly received',
  received: 'Received',
  cancelled: 'Cancelled',
};

/** How a guest accepted the house rules: their name typed, a signature drawn, or a copy emailed. */
export const RULES_METHODS = ['typed', 'drawn', 'email'] as const;
export type RulesMethod = (typeof RULES_METHODS)[number];
export const RULES_METHOD_LABEL: Record<RulesMethod, string> = {
  typed: 'Name typed',
  drawn: 'Signed on the screen',
  email: 'Sent by email',
};

/** Where a request to pay sent to a guest's MoMo phone stands. */
export const MOMO_STATUSES = ['pending', 'successful', 'failed'] as const;
export type MomoStatus = (typeof MOMO_STATUSES)[number];
export const MOMO_ENVIRONMENTS = ['sandbox', 'production'] as const;
export type MomoEnvironment = (typeof MOMO_ENVIRONMENTS)[number];
