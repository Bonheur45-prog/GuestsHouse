import type { Module } from './modules';
import type { Permission } from './permissions';
import type { Settings } from './settings';
import type {
  ChargeKind,
  CompanyStatus,
  ExpenseCategory,
  IdType,
  MenuStation,
  OrderLineStatus,
  OrderService,
  OrderStatus,
  RoomStatus,
  RulesMethod,
  ShiftStatus,
  StaySource,
  StayStatus,
} from './domain';
import type { PaymentMethod, PropertySettings, UserPreferences } from './settings';

/** The shapes the server answers with. Dates are ISO strings; days are "YYYY-MM-DD". */

export interface HeldRoleView {
  roleId: string;
  roleName: string;
  /** null: the role applies to every property. */
  propertyId: string | null;
}

export interface AccessView {
  isOwner: boolean;
  modules: Module[];
  /** Permissions held on every property. */
  everywhere: Permission[];
  /** Permissions held on one property only, by property id. */
  byProperty: Record<string, Permission[]>;
}

export interface SessionView {
  accessToken: string;
  user: {
    id: string;
    name: string;
    email: string;
    isPlatformAdmin: boolean;
    mustChangePassword: boolean;
    preferences: UserPreferences;
    hasPhoto: boolean;
    /** Has a PIN for quick switching on a shared device. */
    hasPin: boolean;
  };
  company: {
    id: string;
    name: string;
    status: CompanyStatus;
    currency: string;
    timezone: string;
    trialEndsAt: string | null;
    settings: Settings;
    planModules: Module[];
    disabledModules: Module[];
    billing: import('./billing').BillingStatus;
    /** The logo's picture token (read from /api/files/logo/<company id>); null: none. */
    logo: string | null;
  } | null;
  access: AccessView | null;
  /** GuestsHouse support looking at this company, read-only, until then. */
  support?: { until: string } | null;
  properties: { id: string; name: string; settings: PropertySettings }[];
  /** The server's clock, so a device can see if its own clock is wrong. */
  serverTime: string;
}

export interface RoomTypeView {
  id: string;
  propertyId: string;
  name: string;
  nightlyRate: number;
  maxGuests: number;
  description: string | null;
  photo: string | null;
  /** What every room of this type offers. */
  amenities: import('./domain').Amenity[];
  archivedAt: string | null;
}

export interface RoomView {
  id: string;
  propertyId: string;
  buildingId: string;
  wingId: string | null;
  roomTypeId: string;
  number: string;
  floor: number | null;
  status: RoomStatus;
  notes: string | null;
  /** A token that changes with the picture; null when there is none. */
  photo: string | null;
  /** What this room offers beyond its type (a balcony, a view). */
  amenities: import('./domain').Amenity[];
  archivedAt: string | null;
}

export interface WingView {
  id: string;
  buildingId: string;
  name: string;
  archivedAt: string | null;
}
export interface BuildingView {
  id: string;
  propertyId: string;
  name: string;
  sortOrder: number;
  archivedAt: string | null;
}

export interface PropertyView {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  settings: PropertySettings;
  archivedAt: string | null;
  buildings: BuildingView[];
  wings: WingView[];
  roomTypes: RoomTypeView[];
  rooms: RoomView[];
}

export interface GuestView {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  idType: IdType | null;
  /** Hidden (null) unless the caller may see ID numbers. */
  idNumber: string | null;
  idNumberHidden: boolean;
  nationality: string | null;
  notes: string | null;
  dateOfBirth: string | null;
  address: string | null;
  vip: boolean;
  blocked: boolean;
  blockedReason: string | null;
  photo: string | null;
  /** Null when there is none, or the caller may not see ID documents. */
  idPhoto: string | null;
  stays?: number;
  lastStay?: string | null;
  nights?: number;
  spent?: number;
  balance?: number;
}

export interface StaySummary {
  id: string;
  propertyId: string;
  roomId: string;
  roomNumber: string;
  guestId: string;
  guestName: string;
  guestPhone: string | null;
  status: StayStatus;
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  nightlyRate: number;
  breakfastIncluded: boolean;
  source: StaySource;
  balance: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  bookingId: string | null;
  bookingName: string | null;
  accountId: string | null;
  accountName: string | null;
  ratePlanId: string | null;
  ratePlanName: string | null;
  manualRate: boolean;
  guestPhoto: string | null;
  vip: boolean;
}

export interface ChargeView {
  id: string;
  kind: ChargeKind;
  description: string;
  quantity: number;
  unitAmount: number;
  amount: number;
  vatAmount: number;
  night: string | null;
  day: string;
  createdAt: string;
  createdByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface PaymentView {
  id: string;
  method: PaymentMethod | 'account';
  amount: number;
  reference: string | null;
  day: string;
  createdAt: string;
  createdByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  stayId: string | null;
  orderId: string | null;
}

export interface FolioView {
  charges: ChargeView[];
  payments: PaymentView[];
  totalCharges: number;
  totalPaid: number;
  balance: number;
  /** Room nights still to come, at the current rate: what the guest will owe in total. */
  expectedRoomTotal: number;
}

export interface StayDetail extends StaySummary {
  guest: GuestView;
  notes: string | null;
  folio: FolioView;
  movedFrom: { roomNumber: string; at: string; reason: string }[];
  currency: string;
  nightPrices: { night: string; amount: number }[];
  roomTypeName: string;
  roomPhoto: string | null;
  /** How and when the guest accepted the house rules; null until they have. */
  rules: {
    method: RulesMethod;
    signedName: string | null;
    acceptedAt: string;
    /** A token for the drawn signature picture, or null. */
    signature: string | null;
  } | null;
}

export interface BoardRoom {
  room: RoomView;
  typeName: string;
  /** The type's price for a night: what the room sells for today. */
  typeRate: number;
  /** The type's picture, shown when the room has none of its own. */
  typePhoto: string | null;
  /** The type's amenities and the room's own, together. */
  amenities: import('./domain').Amenity[];
  maxGuests: number;
  buildingName: string;
  wingName: string | null;
  /** The stay in the room on the board's day, if any. */
  stay: StaySummary | null;
  /** A reservation arriving on the board's day, if the room is free. */
  arriving: StaySummary | null;
}

export interface BoardView {
  day: string;
  propertyId: string;
  rooms: BoardRoom[];
  arrivals: StaySummary[];
  departures: StaySummary[];
  inHouse: number;
  occupancyPercent: number;
  toClean: number;
  outOfOrder: number;
  upcoming: StaySummary[];
}

export interface ShiftView {
  id: string;
  propertyId: string;
  userId: string;
  userName: string;
  status: ShiftStatus;
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
  note: string | null;
  confirmedByName: string | null;
  byMethod: Record<string, number>;
}

export interface ExpenseView {
  id: string;
  propertyId: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  method: PaymentMethod;
  day: string;
  createdAt: string;
  createdByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface DayReport {
  propertyId: string;
  day: string;
  closed: boolean;
  closedAt: string | null;
  closedByName: string | null;
  income: { kind: ChargeKind; amount: number }[];
  incomeTotal: number;
  payments: { method: PaymentMethod; amount: number }[];
  paymentsTotal: number;
  expenses: { category: ExpenseCategory; amount: number }[];
  expensesTotal: number;
  roomsSold: number;
  roomsTotal: number;
  occupancyPercent: number;
  averageRate: number;
  arrivals: number;
  departures: number;
  unpaidInHouse: number;
  shifts: ShiftView[];
  voids: { what: 'charge' | 'payment'; description: string; amount: number; reason: string; byName: string | null }[];
}

export interface PeriodReport {
  from: string;
  to: string;
  propertyId: string | null;
  days: { day: string; income: number; payments: number; expenses: number; occupancyPercent: number }[];
  incomeByKind: { kind: ChargeKind; amount: number }[];
  paymentsByMethod: { method: PaymentMethod; amount: number }[];
  expensesByCategory: { category: ExpenseCategory; amount: number }[];
  incomeTotal: number;
  vatTotal: number;
  expensesTotal: number;
  profit: number;
  roomNightsSold: number;
  roomNightsAvailable: number;
  occupancyPercent: number;
  averageRate: number;
  revPar: number;
}

export interface AccountLine {
  code: string;
  name: string;
  type: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface AccountsView {
  from: string;
  to: string;
  lines: AccountLine[];
  totalDebit: number;
  totalCredit: number;
}

export interface MenuItemView {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  price: number;
  station: MenuStation;
  kind: 'food' | 'drink';
  available: boolean;
  photo: string | null;
  archivedAt: string | null;
}
export interface MenuView {
  categories: { id: string; name: string; sortOrder: number }[];
  items: MenuItemView[];
}

export interface OrderLineView {
  id: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  note: string | null;
  station: MenuStation;
  status: OrderLineStatus;
  sentAt: string | null;
}

export interface OrderView {
  id: string;
  number: number;
  propertyId: string;
  service: OrderService;
  stayId: string | null;
  roomNumber: string | null;
  guestName: string | null;
  tableLabel: string | null;
  status: OrderStatus;
  lines: OrderLineView[];
  serviceFee: number;
  total: number;
  paid: number;
  createdAt: string;
  createdByName: string | null;
}

export interface PersonView {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: 'active' | 'suspended';
  isOwner: boolean;
  roles: HeldRoleView[];
  lastLoginAt: string | null;
  photo: string | null;
}

export interface RoleView {
  id: string;
  key: string | null;
  name: string;
  description: string | null;
  permissions: Permission[];
  locked: boolean;
  holders: number;
}

export interface AuditView {
  id: string;
  at: string;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  summary: string;
}

export interface PlatformCompanyView {
  id: string;
  name: string;
  status: CompanyStatus;
  plan: string;
  planModules: Module[];
  trialEndsAt: string | null;
  createdAt: string;
  ownerEmail: string | null;
  properties: number;
  rooms: number;
  people: number;
  lastActivityAt: string | null;
  planId: string | null;
  planName: string | null;
  cycle: import('./billing').BillingCycle;
  paidUntil: string | null;
  billing: import('./billing').BillingStatus;
  /** Invoices still to pay. */
  owed: number;
  /** Stays made in the last 30 days: is the company really using it? */
  staysLast30: number;
  /** Support access the owner allowed, until when (null: none now). */
  supportUntil: string | null;
}

export interface RatePlanView {
  id: string;
  propertyId: string;
  name: string;
  description: string | null;
  breakfastIncluded: boolean;
  adjustmentKind: 'none' | 'percent' | 'fixed';
  adjustment: number;
  minNights: number;
  isDefault: boolean;
  /** Paid in full and not given back on cancellation. */
  nonRefundable: boolean;
  archivedAt: string | null;
}

export interface RatePeriodView {
  id: string;
  roomTypeId: string;
  name: string;
  startDay: string;
  endDay: string;
  nightlyRate: number;
  weekendRate: number | null;
  minNights: number | null;
}

export interface QuoteView {
  roomTypeId: string;
  ratePlanId: string | null;
  nights: { night: string; amount: number; periodName: string | null }[];
  total: number;
  minNights: number;
  /** Why this can not be booked as asked, in plain words; null when it can. */
  problem: string | null;
}

/** The guest register for a period: who stayed, with their ID, in the order they arrived. */
export interface GuestRegisterView {
  propertyName: string;
  propertyAddress: string | null;
  from: string;
  to: string;
  /** False when the reader may not see ID numbers: idNumber is then always null. */
  showsIdNumbers: boolean;
  rows: {
    stayId: string;
    room: string;
    arrival: string;
    departure: string;
    guests: number;
    checkedInAt: string;
    checkedOutAt: string | null;
    fullName: string;
    nationality: string | null;
    idType: IdType | null;
    idNumber: string | null;
    idGiven: boolean;
    phone: string | null;
    address: string | null;
  }[];
}

/** What cancelling a reservation costs now, under the property's rules. */
export interface CancellationTerms {
  fee: number;
  /** Why, in plain words: "Free until Fri 4 Dec, 14:00", "Non-refundable rate"... */
  why: string;
  /** Already paid towards the stay (deposits). */
  paid: number;
  currency: string;
}

export interface CalendarStay {
  id: string;
  roomId: string;
  guestName: string;
  status: StayStatus;
  arrival: string;
  departure: string;
  balance: number;
  bookingId: string | null;
  bookingName: string | null;
  vip: boolean;
}

export interface CalendarView {
  propertyId: string;
  from: string;
  to: string;
  today: string;
  rooms: {
    id: string;
    number: string;
    typeName: string;
    buildingName: string;
    wingName: string | null;
    status: RoomStatus;
    photo: string | null;
  }[];
  stays: CalendarStay[];
}

export interface BookingView {
  id: string;
  propertyId: string;
  reference: string;
  name: string;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  payer: 'each' | 'group';
  accountId: string | null;
  accountName: string | null;
  notes: string | null;
  stays: StaySummary[];
  total: number;
  paid: number;
  balance: number;
  createdAt: string;
}

export interface AccountView {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  taxNumber: string | null;
  address: string | null;
  creditLimit: number;
  paymentTermsDays: number;
  notes: string | null;
  archivedAt: string | null;
  /** Bills moved to the account, minus what the account paid. */
  owes: number;
  oldestUnpaidDay: string | null;
}

export interface AccountStatementLine {
  day: string;
  kind: 'bill' | 'payment';
  description: string;
  amount: number;
  balance: number;
  id: string;
  voided: boolean;
}

export interface AccountStatement {
  account: AccountView;
  lines: AccountStatementLine[];
}

/** What GET /api/rates answers: a property's rate plans and the price periods of its room types. */
export interface RatesView {
  plans: RatePlanView[];
  periods: RatePeriodView[];
}

/* ---------- Stage 2: Today, the first screen for every role ---------- */

export type AlertTone = 'danger' | 'warn' | 'info';
export type AlertKind =
  | 'cash_difference'
  | 'voids'
  | 'out_of_order'
  | 'leaving_unpaid'
  | 'account_overdue'
  | 'day_not_closed'
  | 'no_shift'
  | 'urgent_repairs'
  | 'low_stock';

/** Something the owner or a manager should look at. Built fresh on every read. */
export interface TodayAlert {
  id: string;
  kind: AlertKind;
  tone: AlertTone;
  title: string;
  detail: string;
  propertyId: string | null;
  /** Where in the app to deal with it. */
  link: string | null;
}

export interface TodayMoney {
  today: { income: number; payments: number; expenses: number };
  week: { income: number; expenses: number };
  month: { income: number; expenses: number; profit: number; occupancyPercent: number; averageRate: number };
  unpaidInHouse: number;
  dayClosed: boolean;
}

export interface TodayRooms {
  total: number;
  occupied: number;
  occupancyPercent: number;
  arrivals: StaySummary[];
  departures: StaySummary[];
  toClean: number;
  outOfOrder: number;
}

export interface TodayProperty {
  propertyId: string;
  name: string;
  day: string;
  /** Only for people who see the front desk of this property. */
  rooms: TodayRooms | null;
  /** Only for people who see money reports of this property. */
  money: TodayMoney | null;
  /** Only for housekeeping staff who do not see the front desk. */
  toClean: number | null;
}

export interface TodayView {
  day: string;
  currency: string;
  properties: TodayProperty[];
  /** Income and expenses per day for the last 30 days, all properties the person may see. */
  trend: { day: string; income: number; expenses: number }[] | null;
  alerts: TodayAlert[];
  /** The person's own work. */
  me: {
    shift: ShiftView | null;
    mayOpenShift: boolean;
    kitchenWaiting: number | null;
    openOrders: number | null;
    /** Repair jobs given to this person and not yet fixed. */
    myJobs: number | null;
    /** Rooms given to this person to clean today and not clean yet. */
    myRooms: number | null;
  };
}

/* ---------- Stage 2: inbox and staff messages ---------- */

export const NOTIFICATION_KINDS = [
  'cash_difference',
  'void',
  'out_of_order',
  'left_owing',
  'maintenance',
  'laundry',
  'low_stock',
  'inspection',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string | null;
  propertyId: string | null;
  createdAt: string;
  read: boolean;
}

export interface InboxView {
  items: NotificationView[];
  unread: number;
  /** Unread staff messages, for the badge. */
  unreadMessages: number;
}

export interface MessageView {
  id: string;
  fromUserId: string;
  fromName: string;
  body: string;
  createdAt: string;
  mine: boolean;
}

/** A conversation: a property's group ("p:<id>") or one person ("u:<id>"). */
export interface ThreadView {
  thread: string;
  name: string;
  isGroup: boolean;
  last: MessageView | null;
  unread: number;
}

export interface ThreadDetail {
  thread: string;
  name: string;
  isGroup: boolean;
  messages: MessageView[];
}

/* ---------- Stage 3: maintenance ---------- */

export interface JobEventView {
  id: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface JobView {
  id: string;
  propertyId: string;
  roomId: string | null;
  roomNumber: string | null;
  place: string | null;
  title: string;
  details: string | null;
  priority: import('./domain').JobPriority;
  status: import('./domain').JobStatus;
  holdsRoom: boolean;
  assigneeId: string | null;
  assigneeName: string | null;
  reportedByName: string;
  photo: string | null;
  createdAt: string;
  endedAt: string | null;
  events: JobEventView[];
}

export interface JobsView {
  jobs: JobView[];
  /** People who may be given jobs at this property. */
  workers: { id: string; name: string }[];
}

/* ---------- Stage 3: laundry ---------- */

export interface LaundryPriceView {
  id: string;
  name: string;
  price: number;
  archived: boolean;
}

export interface LaundryTicketView {
  id: string;
  number: string;
  propertyId: string;
  stayId: string;
  guestName: string;
  roomNumber: string;
  status: import('./domain').LaundryStatus;
  express: boolean;
  lines: { name: string; quantity: number; unitPrice: number; amount: number }[];
  total: number;
  currency: string;
  notes: string | null;
  createdByName: string;
  createdAt: string;
  returnedAt: string | null;
}

export interface LinenItemView {
  id: string;
  name: string;
  /** How many the property should own. */
  par: number;
  onShelf: number;
  atLaundry: number;
  /** On the shelf plus at the laundry. */
  owned: number;
  lastCountAt: string | null;
}

export interface LaundryView {
  tickets: LaundryTicketView[];
  prices: LaundryPriceView[];
  linen: LinenItemView[] | null;
  expressPercent: number;
}

/* ---------- Stage 3: stock ---------- */

export interface StockItemView {
  id: string;
  name: string;
  unit: string;
  category: import('./domain').StockCategory;
  quantity: number;
  lowLevel: number;
  low: boolean;
  averageCost: number;
  /** Quantity times average cost. */
  value: number;
  archived: boolean;
  barcode: string | null;
  /** Still coming on open orders. */
  onOrder: number;
}

export interface SupplierView {
  id: string;
  name: string;
  phone: string | null;
  /** Deliveries not yet paid. */
  owed: number;
  notes: string | null;
  /** Open orders (not fully received, not cancelled). */
  openOrders: number;
  /** Everything received from this supplier, at cost. */
  bought: number;
}

export interface PurchaseOrderLineView {
  itemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  unitCost: number;
  received: number;
}

export interface PurchaseOrderView {
  id: string;
  /** PO-0001 */
  reference: string;
  propertyId: string;
  supplierId: string;
  supplierName: string;
  supplierPhone: string | null;
  status: import('./domain').PurchaseOrderStatus;
  expectedDay: string | null;
  notes: string | null;
  lines: PurchaseOrderLineView[];
  /** What the order is worth at the agreed prices. */
  orderedValue: number;
  /** What the goods received so far cost (from the deliveries). */
  receivedValue: number;
  paid: number;
  /** receivedValue - paid, never below zero. */
  owed: number;
  /** Paid before the goods came. */
  prepaid: number;
  invoiceNumber: string | null;
  invoiceDay: string | null;
  dueDay: string | null;
  cancelReason: string | null;
  byName: string;
  createdAt: string;
  currency: string;
}

export interface StockMoveView {
  id: string;
  itemName: string;
  unit: string;
  kind: import('./domain').StockMoveKind;
  quantity: number;
  value: number;
  note: string | null;
  supplierName: string | null;
  byName: string;
  createdAt: string;
}

export interface StockView {
  items: StockItemView[];
  suppliers: SupplierView[];
  moves: StockMoveView[];
  /** This month, at average cost. */
  month: { received: number; used: number; lost: number };
  totalValue: number;
  /** Newest first: every open order, then the last 40 closed ones. */
  orders: PurchaseOrderView[];
}

/* ---------- Stage 3: housekeeping and lost and found ---------- */

export interface CleaningView {
  id: string;
  byName: string;
  at: string;
  checked: string[];
  linenChanged: boolean;
  /** null: not inspected yet. */
  passed: boolean | null;
  inspectedByName: string | null;
  inspectionNote: string | null;
}

export interface HousekeepingRoomView {
  roomId: string;
  number: string;
  buildingName: string;
  roomTypeId: string;
  status: import('./domain').RoomStatus;
  occupied: boolean;
  departingToday: boolean;
  assigneeId: string | null;
  assigneeName: string | null;
  checklist: string[];
  lastCleaning: CleaningView | null;
  lastChange: { at: string; byName: string | null; note: string | null } | null;
}

export interface HousekeepingView {
  day: string;
  rooms: HousekeepingRoomView[];
  /** People who clean, for giving out rooms (only for those who may). */
  housekeepers: { id: string; name: string }[] | null;
  roomTypes: { id: string; name: string; checklist: string[] }[];
}

export type LostStatus = 'kept' | 'returned' | 'disposed';

export interface LostItemView {
  id: string;
  description: string;
  roomNumber: string | null;
  place: string | null;
  status: LostStatus;
  foundByName: string;
  foundAt: string;
  photo: string | null;
  handedTo: string | null;
  handledByName: string | null;
  handledAt: string | null;
  note: string | null;
  /** The guest who last stayed in the room before it was found, to help find the owner. */
  lastGuest: string | null;
}

/** What the search box (Ctrl+K) finds. Each part is empty when the caller may not see it. */
export interface SearchView {
  guests: { id: string; name: string; phone: string | null; vip: boolean }[];
  stays: StaySummary[];
  rooms: { id: string; number: string; typeName: string; status: RoomStatus }[];
}

/** A company's MTN MoMo connection, as the owner sees it. The keys themselves never leave the server. */
export interface MomoAccountView {
  /** False when this server has no SECRETS_KEY: MoMo can not be set up here yet. */
  available: boolean;
  connected: boolean;
  environment: import('./domain').MomoEnvironment | null;
  targetEnvironment: string | null;
  apiUser: string | null;
  currency: string | null;
  updatedAt: string | null;
}

/** One request to pay sent to a guest's phone. */
export interface MomoRequestView {
  id: string;
  stayId: string | null;
  amount: number;
  currency: string;
  phone: string;
  status: import('./domain').MomoStatus;
  reason: string | null;
  /** True once the payment is on the bill. */
  recorded: boolean;
  sandbox: boolean;
  createdAt: string;
}
