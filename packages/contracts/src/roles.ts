import { ALL_PERMISSIONS, type Permission } from './permissions';

/**
 * The roles every new company starts with. The owner can change them or add their own.
 * The Owner role is special: it always holds every permission and can not be edited, so
 * a company can never lock itself out.
 */
export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  permissions: readonly Permission[];
}

export const OWNER_ROLE_KEY = 'owner';

export const DEFAULT_ROLES: readonly RoleTemplate[] = [
  {
    key: OWNER_ROLE_KEY,
    name: 'Owner',
    description: 'Everything, everywhere. Can not be changed.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'manager',
    name: 'Manager',
    description: 'Runs the guesthouse day to day, including money and staff.',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'admin:roles' && p !== 'tax:settings'),
  },
  {
    key: 'receptionist',
    name: 'Receptionist',
    description: 'Front desk: check-in, check-out, bills and payments.',
    permissions: [
      'frontdesk:view',
      'frontdesk:checkin',
      'frontdesk:checkout',
      'frontdesk:charge',
      'frontdesk:reserve',
      'frontdesk:guests',
      'frontdesk:guest_id',
      'money:take_payment',
      'money:shift',
      'money:expenses',
      'restaurant:order',
      'housekeeping:view',
      'housekeeping:update',
      'housekeeping:lost_found',
      'maintenance:report',
      'laundry:take',
    ],
  },
  {
    key: 'accountant',
    name: 'Accountant',
    description: 'Sees all money and reports. Changes nothing at the front desk.',
    permissions: [
      'frontdesk:view',
      'money:shifts_all',
      'money:expenses',
      'money:reports',
      'money:close_day',
      'tax:reports',
      'admin:audit',
      'stock:view',
    ],
  },
  {
    key: 'housekeeper',
    name: 'Housekeeper',
    description: 'Sees rooms to clean and marks them clean.',
    permissions: [
      'housekeeping:view',
      'housekeeping:update',
      'housekeeping:lost_found',
      'maintenance:report',
      'laundry:linen',
    ],
  },
  {
    key: 'waiter',
    name: 'Waiter / cashier',
    description: 'Takes restaurant orders and payments for them.',
    permissions: ['restaurant:order', 'money:take_payment', 'money:shift'],
  },
  {
    key: 'kitchen',
    name: 'Kitchen',
    description: 'Sees kitchen tickets and marks them ready.',
    permissions: ['restaurant:kitchen', 'stock:view', 'stock:use', 'maintenance:report'],
  },
  {
    key: 'supervisor',
    name: 'Housekeeping supervisor',
    description: 'Gives rooms to housekeepers, inspects them, looks after linen.',
    permissions: [
      'housekeeping:view',
      'housekeeping:update',
      'housekeeping:assign',
      'housekeeping:inspect',
      'housekeeping:lost_found',
      'maintenance:report',
      'laundry:linen',
    ],
  },
  {
    key: 'laundry',
    name: 'Laundry',
    description: 'Washes guest laundry and hotel linen.',
    permissions: ['laundry:take', 'laundry:work', 'laundry:linen', 'maintenance:report'],
  },
  {
    key: 'maintenance',
    name: 'Maintenance',
    description: 'Fixes what is broken.',
    permissions: ['maintenance:report', 'maintenance:work', 'housekeeping:view'],
  },
  {
    key: 'storekeeper',
    name: 'Storekeeper',
    description: 'Receives deliveries, gives out stock and counts it.',
    permissions: ['stock:view', 'stock:receive', 'stock:use', 'stock:count', 'maintenance:report'],
  },
];
