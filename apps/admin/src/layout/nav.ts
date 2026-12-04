import type { AdminPermission } from '@carfax/shared';
import {
  Car,
  ClipboardList,
  Flag,
  LayoutDashboard,
  type LucideIcon,
  Receipt,
  ScrollText,
  Store,
  Users,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  /** For the phone's bottom bar, where there's room for about 10 characters. */
  shortLabel?: string;
  icon: LucideIcon;
  /** The plan that builds the screen; until then the route shows a placeholder. */
  plan: string;
  /** Needed to see it in the menu and open it (admin/06); none: every team member. */
  permission?: AdminPermission;
}

/**
 * The panel's sections, in menu order (admin/02). On phones the first four are in the bottom bar
 * and the rest under "More". Each role only sees the sections its permissions allow (admin/06).
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, plan: 'admin/16' },
  { to: '/garages', label: 'Garages', icon: Store, plan: 'admin/07', permission: 'garages.view' },
  {
    to: '/jobs/flagged',
    label: 'Flagged jobs',
    shortLabel: 'Flagged',
    icon: Flag,
    plan: 'admin/09',
    permission: 'jobs.view',
  },
  { to: '/cars', label: 'Cars', icon: Car, plan: 'admin/11', permission: 'cars.view' },
  { to: '/orders', label: 'Orders', icon: Receipt, plan: 'admin/17', permission: 'orders.view' },
  { to: '/team', label: 'Team', icon: Users, plan: 'admin/14', permission: 'team.manage' },
  {
    to: '/audit',
    label: 'Audit log',
    icon: ScrollText,
    plan: 'admin/20',
    permission: 'audit.view',
  },
  { to: '/demo', label: 'UI demo', icon: ClipboardList, plan: 'admin/02' },
];

/** How many items the phone's bottom bar shows before "More". */
export const BOTTOM_BAR_ITEMS = 4;
