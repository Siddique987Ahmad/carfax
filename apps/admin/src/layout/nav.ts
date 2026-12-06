import type { AdminPermission } from '@carfax/shared';
import {
  Car,
  ClipboardList,
  FilePen,
  Handshake,
  Flag,
  LayoutDashboard,
  MessageSquareWarning,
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
  /** A count shown next to it, e.g. flagged jobs waiting (admin/09). */
  badge?: 'flagged' | 'corrections' | 'disputes';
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
    badge: 'flagged',
  },
  { to: '/cars', label: 'Cars', icon: Car, plan: 'admin/11', permission: 'cars.view' },
  {
    to: '/jobs/corrections',
    label: 'Correction requests',
    shortLabel: 'Fixes',
    icon: FilePen,
    plan: 'admin/12',
    permission: 'jobs.view',
    badge: 'corrections',
  },
  {
    to: '/disputes',
    label: 'Owner disputes',
    shortLabel: 'Disputes',
    icon: MessageSquareWarning,
    plan: 'admin/19',
    permission: 'disputes.manage',
    badge: 'disputes',
  },
  { to: '/orders', label: 'Orders', icon: Receipt, plan: 'admin/17', permission: 'orders.view' },
  {
    to: '/dealers',
    label: 'Dealers',
    icon: Handshake,
    plan: 'admin/18',
    permission: 'dealers.manage',
  },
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
