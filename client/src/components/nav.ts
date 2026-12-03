import type { Permission } from '../contracts';
import {
  Bed,
  BookOpenText,
  Broom,
  CalendarCheck,
  CalendarDots,
  CalendarPlus,
  ChartBar,
  ChartLineUp,
  ForkKnife,
  GearSix,
  Package,
  SunHorizon,
  Tag,
  TShirt,
  UserPlus,
  UsersThree,
  Wrench,
  type Icon,
} from '@phosphor-icons/react';

export interface NavItem {
  to: string;
  label: string;
  icon: Icon;
  any: Permission[];
  /** Shown to everyone. */
  always?: boolean;
  /** Other words the search box matches this page by. */
  words?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** The menu, in the groups a guesthouse thinks in: the day's work, the services, the business, the setup. */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { to: '/', label: 'Today', icon: SunHorizon, any: [], always: true, words: 'home dashboard' },
      {
        to: '/frontdesk',
        label: 'Front desk',
        icon: Bed,
        any: ['frontdesk:view'],
        words: 'rooms reception check in out bookings reservations calendar guests',
      },
      {
        to: '/reservations',
        label: 'Reservations',
        icon: CalendarCheck,
        any: ['frontdesk:view'],
        words: 'bookings stays coming arrivals list',
      },
      {
        to: '/calendar',
        label: 'Calendar',
        icon: CalendarDots,
        any: ['frontdesk:view'],
        words: 'tape chart availability move extend',
      },
      { to: '/housekeeping', label: 'Housekeeping', icon: Broom, any: ['housekeeping:view'], words: 'cleaning' },
      {
        to: '/maintenance',
        label: 'Maintenance',
        icon: Wrench,
        any: ['maintenance:report', 'maintenance:work', 'maintenance:manage'],
        words: 'repairs faults problems',
      },
    ],
  },
  {
    label: 'Services',
    items: [
      {
        to: '/restaurant',
        label: 'Restaurant',
        icon: ForkKnife,
        any: ['restaurant:order', 'restaurant:kitchen', 'restaurant:menu'],
        words: 'bar kitchen orders menu food drinks',
      },
      {
        to: '/laundry',
        label: 'Laundry',
        icon: TShirt,
        any: ['laundry:take', 'laundry:work', 'laundry:prices', 'laundry:linen'],
        words: 'linen washing',
      },
      { to: '/stock', label: 'Stock', icon: Package, any: ['stock:view'], words: 'store inventory suppliers' },
    ],
  },
  {
    label: 'Business',
    items: [
      {
        to: '/money',
        label: 'Money',
        icon: ChartLineUp,
        any: ['money:take_payment', 'money:shift', 'money:shifts_all', 'money:expenses', 'money:reports'],
        words: 'cash shift expenses payments',
      },
      {
        to: '/reports',
        label: 'Reports',
        icon: ChartBar,
        any: ['money:reports', 'money:shifts_all', 'tax:reports'],
        words: 'occupancy revenue tax',
      },
      {
        to: '/register',
        label: 'Guest register',
        icon: BookOpenText,
        any: ['frontdesk:view'],
        words: 'police immigration list print guests nationality id',
      },
    ],
  },
  {
    label: 'Admin',
    items: [
      {
        to: '/rooms',
        label: 'Rooms and prices',
        icon: Tag,
        any: ['admin:properties'],
        words: 'rates rate plans seasons weekend long stay non-refundable room types',
      },
      {
        to: '/staff',
        label: 'Staff',
        icon: UsersThree,
        any: ['admin:people', 'admin:roles'],
        words: 'people roles permissions invite team employees pin',
      },
      {
        to: '/settings',
        label: 'Settings',
        icon: GearSix,
        any: ['admin:settings', 'admin:audit', 'admin:billing'],
        words: 'modules branding billing house rules cancellation momo devices activity',
      },
    ],
  },
];

/** Every page, in menu order. */
export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export interface NewAction {
  label: string;
  hint: string;
  to: string;
  icon: Icon;
  /** The one permission the form needs at the current property. */
  permission: Permission;
}

/** What the "+ New" button starts. Each link opens the real form on its screen. */
export const NEW_ACTIONS: NewAction[] = [
  {
    label: 'Check in a guest',
    hint: 'A guest who is here now',
    to: '/frontdesk?new=walkin',
    icon: UserPlus,
    permission: 'frontdesk:checkin',
  },
  {
    label: 'New reservation',
    hint: 'A guest who comes later',
    to: '/frontdesk?new=booking',
    icon: CalendarPlus,
    permission: 'frontdesk:reserve',
  },
  {
    label: 'Report a problem',
    hint: 'Something broken in a room',
    to: '/maintenance?new=problem',
    icon: Wrench,
    permission: 'maintenance:report',
  },
];
