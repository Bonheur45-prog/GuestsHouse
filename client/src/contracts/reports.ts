/**
 * Every report is one shape, a ReportDoc: a few headline figures, then tables. The server
 * builds it; the screen shows it; the same document becomes a PDF or an Excel file.
 */
import { z } from 'zod';
import type { Permission } from './permissions';

export const REPORT_KINDS = [
  'profit_loss',
  'balance_sheet',
  'cash_flow',
  'receivables',
  'vat',
  'sales_rooms',
  'sales_menu',
  'occupancy',
  'night_audit',
  'shifts',
  'voids',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export interface ReportInfo {
  title: string;
  /** What the person picks: a period, one day, or a date to stand on. */
  period: 'range' | 'day' | 'as_of';
  permission: Permission;
  group: 'Money' | 'Sales' | 'Control';
  about: string;
}

export const REPORTS: Record<ReportKind, ReportInfo> = {
  profit_loss: {
    title: 'Profit and loss',
    period: 'range',
    permission: 'money:reports',
    group: 'Money',
    about: 'Income and expenses by account, against the period before.',
  },
  balance_sheet: {
    title: 'Balance sheet',
    period: 'as_of',
    permission: 'money:reports',
    group: 'Money',
    about: 'What the business has and owes on a date.',
  },
  cash_flow: {
    title: 'Cash flow',
    period: 'range',
    permission: 'money:reports',
    group: 'Money',
    about: 'Money in and out by cash, mobile money, card and bank.',
  },
  receivables: {
    title: 'Who owes money',
    period: 'as_of',
    permission: 'money:reports',
    group: 'Money',
    about: 'Guests and companies that owe, and for how long.',
  },
  vat: {
    title: 'VAT',
    period: 'range',
    permission: 'tax:reports',
    group: 'Money',
    about: 'Taxable sales and VAT collected. Not an EBM report.',
  },
  sales_rooms: {
    title: 'Room sales',
    period: 'range',
    permission: 'money:reports',
    group: 'Sales',
    about: 'Nights and income by room type and by where guests came from.',
  },
  sales_menu: {
    title: 'Food and drink sales',
    period: 'range',
    permission: 'money:reports',
    group: 'Sales',
    about: 'What sold, how many, and for how much.',
  },
  occupancy: {
    title: 'Occupancy',
    period: 'range',
    permission: 'money:reports',
    group: 'Sales',
    about: 'Rooms sold, average rate and income per room, day by day.',
  },
  night_audit: {
    title: 'Night audit',
    period: 'day',
    permission: 'money:reports',
    group: 'Control',
    about: 'Everything about one business day.',
  },
  shifts: {
    title: 'Cash shifts',
    period: 'range',
    permission: 'money:shifts_all',
    group: 'Control',
    about: 'Every shift: expected, counted, difference.',
  },
  voids: {
    title: 'Cancellations and discounts',
    period: 'range',
    permission: 'money:reports',
    group: 'Control',
    about: 'Every cancelled charge or payment and every special price, with who and why.',
  },
};

export type ReportCellKind = 'text' | 'money' | 'number' | 'percent' | 'day';
export type ReportCell = string | number | null;

export interface ReportColumn {
  key: string;
  label: string;
  kind: ReportCellKind;
}

export interface ReportTable {
  title: string;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  /** A last row in bold. */
  total?: Record<string, ReportCell>;
  empty?: string;
}

export interface ReportDoc {
  kind: ReportKind;
  title: string;
  /** The period and the property, in words. */
  subtitle: string;
  companyName: string;
  currency: string;
  generatedAt: string;
  figures: { label: string; value: number; kind: ReportCellKind; tone?: 'good' | 'bad' }[];
  tables: ReportTable[];
  notes: string[];
}

export const REPORT_FORMATS = ['pdf', 'xlsx'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Not a date');
export const reportQuery = z.strictObject({
  from: dayString.optional(),
  to: dayString.optional(),
  day: dayString.optional(),
  propertyId: z.uuid().optional(),
  format: z.enum(REPORT_FORMATS).optional(),
});
