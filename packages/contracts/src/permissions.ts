import type { Module } from './modules';

/**
 * A permission is "module:action". Each one belongs to exactly one module, so switching a
 * module off switches off all of its permissions at once.
 */
export const PERMISSIONS = {
  frontdesk: [
    'frontdesk:view', // see the room board, stays and guest bills
    'frontdesk:checkin', // check guests in, move rooms, extend stays
    'frontdesk:checkout', // check guests out
    'frontdesk:charge', // add charges to a guest bill
    'frontdesk:void_charge', // cancel a charge (online only, audited)
    'frontdesk:discount', // change the nightly rate or give a discount (audited)
    'frontdesk:reserve', // make and cancel reservations
    'frontdesk:guests', // see and edit guest records
    'frontdesk:guest_id', // see a guest's ID number
  ],
  money: [
    'money:take_payment', // record a payment on a bill or an order
    'money:refund', // void a payment (online only, audited)
    'money:shift', // open and close one's own cash shift
    'money:shifts_all', // see and close every cash shift, confirm handovers
    'money:expenses', // record expenses
    'money:reports', // see money reports and the accounts
    'money:close_day', // close the business day
  ],
  restaurant: [
    'restaurant:order', // take orders and send them to the kitchen
    'restaurant:kitchen', // see and update kitchen tickets
    'restaurant:menu', // edit the menu and prices
    'restaurant:void', // cancel an order line after it went to the kitchen
  ],
  housekeeping: [
    'housekeeping:view', // see which rooms need cleaning
    'housekeeping:update', // mark rooms cleaning, clean, inspected, out of order
  ],
  tax: [
    'tax:settings', // change VAT settings
    'tax:reports', // see the VAT report
  ],
  admin: [
    'admin:settings', // change company settings and switch modules
    'admin:properties', // add and change properties, buildings, wings, rooms and prices
    'admin:people', // invite staff, give roles, suspend people
    'admin:roles', // create and change roles
    'admin:audit', // read the audit log
  ],
} as const satisfies Record<Module, readonly string[]>;

export type Permission = (typeof PERMISSIONS)[Module][number];

export const ALL_PERMISSIONS: readonly Permission[] = Object.values(PERMISSIONS).flat();

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (ALL_PERMISSIONS as readonly string[]).includes(value);
}

export function moduleOf(permission: Permission): Module {
  return permission.slice(0, permission.indexOf(':')) as Module;
}

export const PERMISSION_LABEL: Record<Permission, string> = {
  'frontdesk:view': 'See rooms, stays and guest bills',
  'frontdesk:checkin': 'Check guests in, move rooms, extend stays',
  'frontdesk:checkout': 'Check guests out',
  'frontdesk:charge': 'Add charges to a guest bill',
  'frontdesk:void_charge': 'Cancel a charge',
  'frontdesk:discount': 'Change rates and give discounts',
  'frontdesk:reserve': 'Make and cancel reservations',
  'frontdesk:guests': 'See and edit guest records',
  'frontdesk:guest_id': "See guests' ID numbers",
  'money:take_payment': 'Take payments',
  'money:refund': 'Cancel payments',
  'money:shift': 'Open and close own cash shift',
  'money:shifts_all': 'See and close all cash shifts',
  'money:expenses': 'Record expenses',
  'money:reports': 'See reports and accounts',
  'money:close_day': 'Close the business day',
  'restaurant:order': 'Take orders',
  'restaurant:kitchen': 'Work the kitchen screen',
  'restaurant:menu': 'Edit the menu and prices',
  'restaurant:void': 'Cancel order lines sent to the kitchen',
  'housekeeping:view': 'See rooms to clean',
  'housekeeping:update': 'Update room cleaning status',
  'tax:settings': 'Change VAT settings',
  'tax:reports': 'See the VAT report',
  'admin:settings': 'Change company settings and modules',
  'admin:properties': 'Manage properties, rooms and prices',
  'admin:people': 'Manage staff',
  'admin:roles': 'Manage roles',
  'admin:audit': 'Read the audit log',
};
