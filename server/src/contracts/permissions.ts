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
    'housekeeping:assign', // give rooms to housekeepers, edit checklists
    'housekeeping:inspect', // inspect a cleaned room and pass or send it back
    'housekeeping:lost_found', // record and return lost and found items
  ],
  maintenance: [
    'maintenance:report', // report something broken, with a photo
    'maintenance:work', // see repair jobs and update the ones given to you
    'maintenance:manage', // set priority, give jobs to people, close or cancel jobs
  ],
  laundry: [
    'laundry:take', // take a guest's laundry and charge it to the room
    'laundry:work', // move laundry through washing, ready and returned
    'laundry:prices', // edit the laundry price list
    'laundry:linen', // count and move hotel linen
  ],
  stock: [
    'stock:view', // see stock levels and movements
    'stock:receive', // record deliveries from suppliers
    'stock:use', // record stock used or moved to the kitchen or bar
    'stock:count', // record stock counts
    'stock:manage', // edit items, suppliers, prices and low-stock levels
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
    'admin:billing', // see the plan, invoices and how to pay GuestsHouse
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
  'housekeeping:assign': 'Give rooms to housekeepers, edit checklists',
  'housekeeping:inspect': 'Inspect cleaned rooms',
  'housekeeping:lost_found': 'Record and return lost and found items',
  'maintenance:report': 'Report something broken',
  'maintenance:work': 'Work on repair jobs',
  'maintenance:manage': 'Manage repair jobs and who does them',
  'laundry:take': 'Take guest laundry and charge it to the room',
  'laundry:work': 'Wash and return laundry',
  'laundry:prices': 'Edit the laundry price list',
  'laundry:linen': 'Count and move hotel linen',
  'stock:view': 'See stock',
  'stock:receive': 'Record deliveries',
  'stock:use': 'Record stock used',
  'stock:count': 'Count stock',
  'stock:manage': 'Edit stock items, suppliers and prices',
  'tax:settings': 'Change VAT settings',
  'tax:reports': 'See the VAT report',
  'admin:settings': 'Change company settings and modules',
  'admin:properties': 'Manage properties, rooms and prices',
  'admin:people': 'Manage staff',
  'admin:roles': 'Manage roles',
  'admin:audit': 'Read the audit log',
  'admin:billing': 'See the plan and pay GuestsHouse',
};
