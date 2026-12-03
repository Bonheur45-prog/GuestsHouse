import { z } from 'zod';

/**
 * Company settings. Every company has its own, and every value has a default, so a new
 * company works on its first day. A property may override the values in
 * PROPERTY_OVERRIDABLE (for example a different check-out time in another town).
 *
 * Settings are read through `effectiveSettings(company, property)`; never read the raw
 * JSON in a screen or a service.
 */

export const PAYMENT_METHODS = ['cash', 'mtn_momo', 'airtel_money', 'card', 'bank'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod | 'account', string> = {
  account: 'Company account',
  cash: 'Cash',
  mtn_momo: 'MTN MoMo',
  airtel_money: 'Airtel Money',
  card: 'Card',
  bank: 'Bank transfer',
};

export const CANCELLATION_CHARGES = ['none', 'first_night', 'whole_stay'] as const;
export type CancellationCharge = (typeof CANCELLATION_CHARGES)[number];
export const CANCELLATION_CHARGE_LABEL: Record<CancellationCharge, string> = {
  none: 'Nothing',
  first_night: 'The first night',
  whole_stay: 'The whole stay',
};

export const ROOM_SERVICE_FEE_KINDS = ['none', 'fixed', 'percent'] as const;
export type RoomServiceFeeKind = (typeof ROOM_SERVICE_FEE_KINDS)[number];

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 11:00');
const money = z.number().int().min(0).max(100_000_000);

export const settingsSchema = z.object({
  // Stays
  checkInTime: timeOfDay.default('14:00'),
  checkOutTime: timeOfDay.default('11:00'),
  /** Minutes after check-out time before the late check-out fee applies. */
  lateCheckoutGraceMinutes: z.number().int().min(0).max(720).default(60),
  /** Fee for a late check-out, in whole currency units. 0 means no fee. */
  lateCheckoutFee: money.default(0),
  /** Whether a guest must give an ID document number to check in. */
  requireGuestId: z.boolean().default(true),
  /** Whether a deposit must be paid before check-in, and how much of the first night. */
  depositRequired: z.boolean().default(false),
  depositPercent: z.number().int().min(1).max(100).default(100),
  /** A reservation cancelled this many hours or more before check-in time costs nothing. */
  freeCancellationHours: z.number().int().min(0).max(720).default(24),
  /** What a later cancellation costs: nothing, the first night, or the whole stay. */
  cancellationCharge: z.enum(CANCELLATION_CHARGES).default('first_night'),
  /** What a guest who never comes is charged. */
  noShowCharge: z.enum(CANCELLATION_CHARGES).default('first_night'),
  /** The house rules a guest accepts at check-in (shown, signed or emailed). Empty: none. */
  houseRules: z.string().max(4000).default(''),
  /** Whether check-in waits until the guest has accepted the house rules. */
  houseRulesRequired: z.boolean().default(false),

  // Meals
  /** Whether the room price includes breakfast unless the stay says otherwise. */
  breakfastIncluded: z.boolean().default(true),
  /** Whether guests may order meals to be served in their room. */
  mealsInRooms: z.boolean().default(true),
  roomServiceFeeKind: z.enum(ROOM_SERVICE_FEE_KINDS).default('none'),
  /** A fixed amount, or a percent when the kind is "percent". */
  roomServiceFee: z.number().int().min(0).max(10_000_000).default(0),
  /** Whether a meal may be charged to a guest's room bill instead of paid at once. */
  chargeMealsToRoom: z.boolean().default(true),

  // Laundry (only used when the Laundry module is on)
  /** Extra for same-day laundry, as a percent of the price list. */
  laundryExpressPercent: z.number().int().min(0).max(200).default(50),

  // Money
  paymentMethods: z.array(z.enum(PAYMENT_METHODS)).min(1).default(['cash', 'mtn_momo', 'airtel_money']),
  /** Whether each cashier opens and closes a cash shift and hands the cash over. */
  cashShifts: z.boolean().default(true),
  /** A difference in counted cash above this is flagged for the owner. */
  cashDifferenceAlert: money.default(1000),

  // Devices
  /** How long a device may keep working with no connection before it must reconnect. */
  offlineMaxHours: z.number().int().min(1).max(168).default(72),

  // Emails to guests (sent only to guests with an email address)
  /** Email a booking confirmation when a reservation is made. */
  guestEmails: z.boolean().default(true),

  // Branding: the company's own colour in the app, on bills and in emails (null: GuestsHouse's)
  brandColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'A colour like #0b3a8f')
    .nullable()
    .default(null),

  // Receipts
  receiptHeader: z.string().max(300).default(''),
  receiptFooter: z.string().max(300).default('Thank you for staying with us.'),

  // Tax (only used when the Tax module is on)
  vatRatePercent: z.number().min(0).max(50).default(18),
  pricesIncludeVat: z.boolean().default(true),
  taxNumber: z.string().max(40).default(''),
});

export type Settings = z.infer<typeof settingsSchema>;

/**
 * The same fields with no defaults, each optional. (A partial of the schema above would
 * fill in every default, and a change of one setting would reset all the others.)
 */
const bareShape = Object.fromEntries(
  Object.entries(settingsSchema.shape).map(([key, field]) => [
    key,
    (field as unknown as { unwrap(): z.ZodType }).unwrap().optional(),
  ]),
) as {
  [K in keyof typeof settingsSchema.shape]: z.ZodOptional<ReturnType<(typeof settingsSchema.shape)[K]['unwrap']>>;
};

/** What an owner sends to change settings: any subset of them. */
export const settingsPatchSchema = z.strictObject(bareShape);
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

export const PROPERTY_OVERRIDABLE = [
  'checkInTime',
  'checkOutTime',
  'lateCheckoutGraceMinutes',
  'lateCheckoutFee',
  'laundryExpressPercent',
  'breakfastIncluded',
  'mealsInRooms',
  'roomServiceFeeKind',
  'roomServiceFee',
  'receiptHeader',
  'receiptFooter',
  'houseRules',
] as const satisfies readonly (keyof Settings)[];

export type PropertyOverridable = (typeof PROPERTY_OVERRIDABLE)[number];

export const propertySettingsSchema = settingsPatchSchema.pick(
  Object.fromEntries(PROPERTY_OVERRIDABLE.map((k) => [k, true])) as { [K in PropertyOverridable]: true },
);
export type PropertySettings = z.infer<typeof propertySettingsSchema>;

/** Fills in every default. Unknown or broken stored values fall back to the default. */
export function readSettings(stored: unknown): Settings {
  const parsed = settingsSchema.safeParse(stored ?? {});
  if (parsed.success) return parsed.data;
  // Keep every stored value that is still valid; default the rest.
  const base = settingsSchema.parse({});
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(base) as (keyof Settings)[]) {
    const one = settingsSchema.shape[key].safeParse(raw[key]);
    if (one.success && raw[key] !== undefined) out[key] = one.data;
  }
  return out as Settings;
}

/** The settings that apply at one property: the company's, with the property's overrides. */
export function effectiveSettings(companyStored: unknown, propertyStored: unknown): Settings {
  const company = readSettings(companyStored);
  const overrides = propertySettingsSchema.safeParse(propertyStored ?? {});
  return overrides.success ? { ...company, ...overrides.data } : company;
}

/** Each person's own choices for the app. Saved with the account, so they follow the person. */
export const NAV_LAYOUTS = ['auto', 'side', 'bottom'] as const;
export type NavLayout = (typeof NAV_LAYOUTS)[number];

export const EMAIL_REPORTS = ['auto', 'daily', 'weekly', 'none'] as const;
export type EmailReports = (typeof EMAIL_REPORTS)[number];
export const EMAIL_REPORTS_LABEL: Record<EmailReports, string> = {
  auto: 'Daily for owners, none for others',
  daily: 'Every morning',
  weekly: 'Every Monday',
  none: 'Never',
};

export const userPreferencesSchema = z.object({
  /** On phones: a bottom bar, or a side menu opened from the top bar. "auto": the bottom bar for up to five screens, the side menu for more. */
  navLayout: z.enum(NAV_LAYOUTS).default('auto'),
  /** The report by email. "auto": daily for owners, none for everyone else. */
  emailReports: z.enum(EMAIL_REPORTS).default('auto'),
});
export type UserPreferences = z.infer<typeof userPreferencesSchema>;
export const userPreferencesPatchSchema = z.strictObject({
  navLayout: z.enum(NAV_LAYOUTS).optional(),
  emailReports: z.enum(EMAIL_REPORTS).optional(),
});

export function readPreferences(stored: unknown): UserPreferences {
  const parsed = userPreferencesSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : userPreferencesSchema.parse({});
}

/** The four brand tokens worked out from one colour, readable whatever colour is chosen. */
export interface BrandPalette {
  brand: string;
  strong: string;
  soft: string;
  contrast: string;
}

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
const toHex = (rgb: number[]) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const lum = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/**
 * A colour too light for white text (a pale yellow) is darkened until white text on it reads
 * at 4.5:1, so buttons stay legible whatever the owner picks.
 */
export function brandPalette(hex: string): BrandPalette {
  let rgb = [0, 1, 2].map((i) => channel(hex, i));
  for (let i = 0; i < 20 && 1.05 / (lum(rgb) + 0.05) < 4.5; i += 1) rgb = rgb.map((v) => v * 0.9);
  return {
    brand: toHex(rgb),
    strong: toHex(rgb.map((v) => v * 0.75)),
    soft: toHex(rgb.map((v) => v + (255 - v) * 0.9)),
    contrast: '#ffffff',
  };
}
