/**
 * Modules: the parts of the product. Two switches decide whether a module is on:
 *   1. the platform (the plan the company pays for) makes it available;
 *   2. the company's owner turns it on or off among those available.
 * A permission in a module that is not on does nothing, on the server and on screen.
 */
export const MODULES = ['frontdesk', 'money', 'restaurant', 'housekeeping', 'tax', 'admin'] as const;
export type Module = (typeof MODULES)[number];

/** Modules every company always has. They can not be switched off. */
export const CORE_MODULES: readonly Module[] = ['frontdesk', 'money', 'admin'];

/** Modules an owner may switch on or off, if their plan includes them. */
export const OPTIONAL_MODULES: readonly Module[] = ['restaurant', 'housekeeping', 'tax'];

export const MODULE_LABEL: Record<Module, string> = {
  frontdesk: 'Front desk',
  money: 'Money',
  restaurant: 'Restaurant',
  housekeeping: 'Housekeeping',
  tax: 'Tax (VAT)',
  admin: 'Settings and people',
};

export const MODULE_DESCRIPTION: Record<Module, string> = {
  frontdesk: 'Rooms, guests, check-in, check-out and guest bills.',
  money: 'Payments, cash shifts, expenses, day close and reports.',
  restaurant: 'Menu, orders, kitchen tickets, charging meals to rooms.',
  housekeeping: 'Room cleaning status and who cleaned what.',
  tax: 'VAT on bills and receipts, and the VAT report.',
  admin: 'Company settings, properties, rooms, staff and roles.',
};

export function isModule(value: unknown): value is Module {
  return typeof value === 'string' && (MODULES as readonly string[]).includes(value);
}

/** The modules that are actually on: core ones, plus optional ones both allowed and chosen. */
export function activeModules(planModules: readonly string[], ownerDisabled: readonly string[]): Module[] {
  return MODULES.filter((m) => CORE_MODULES.includes(m) || (planModules.includes(m) && !ownerDisabled.includes(m)));
}
