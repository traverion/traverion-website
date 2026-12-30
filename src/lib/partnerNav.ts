/**
 * Partner information architecture — single source for sidebar / More sheet labels.
 *
 * Flat workspace nav (unified Bookings):
 *   Home · Calendar · Bookings · Listings · Inbox · Reviews · Income · Analytics · Support · Settings
 *
 * Category-specific booking desks remain as deep-link routes only.
 */
import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  CalendarDays,
  Calendar,
  MessageSquare,
  MapPin,
  Car,
  Star,
  Percent,
  TrendingUp,
  Wallet,
  Building2,
  Settings,
  Info,
  BedDouble,
} from 'lucide-react';

export type PartnerNavSectionId =
  | 'dashboard'
  | 'create'
  | 'calendar'
  | 'availability'
  | 'bookings'
  | 'reservations'
  | 'stay-calendar'
  | 'rental-calendar'
  | 'rental-bookings'
  | 'inbox'
  | 'listings'
  | 'pickup'
  | 'reviews'
  | 'discounts'
  | 'performance'
  | 'earnings'
  | 'verification'
  | 'business-setup'
  | 'business-profile'
  | 'account-settings'
  | 'onboarding'
  | 'change-password'
  | 'support'
  | 'help';

export type PartnerNavItem = {
  id: PartnerNavSectionId;
  label: string;
  icon: LucideIcon;
};

/** @deprecated Prefer real PartnerNavItem — Stay Calendar is live. */
export type PartnerNavSoonItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  comingSoon: true;
};

export type PartnerSidebarChild = PartnerNavItem | PartnerNavSoonItem;

export function isPartnerNavSoonItem(item: PartnerSidebarChild): item is PartnerNavSoonItem {
  return 'comingSoon' in item && item.comingSoon === true;
}

export type PartnerNavGroup = {
  id: string;
  label: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  items: PartnerNavItem[];
};

export type PartnerSidebarLeaf = {
  kind: 'item';
  id: PartnerNavSectionId;
  label: string;
  icon: LucideIcon;
};

export type PartnerSidebarGroup = {
  kind: 'group';
  id: string;
  label: string;
  icon: LucideIcon;
  defaultOpen?: boolean;
  children: PartnerSidebarChild[];
};

export type PartnerSidebarAction = {
  kind: 'action';
  id: 'create';
  label: string;
};

export type PartnerSidebarSection = {
  kind: 'section';
  id: string;
  label: string;
};

export type PartnerSidebarEntry =
  | PartnerSidebarLeaf
  | PartnerSidebarGroup
  | PartnerSidebarAction
  | PartnerSidebarSection;

export const PARTNER_NAV_HOME: PartnerNavItem = {
  id: 'dashboard',
  label: 'Home',
  icon: LayoutDashboard,
};

/** Unified Partner Calendar (Mission 05.1–05.2) — Tours + Stays + Rentals. */
export const PARTNER_NAV_UNIFIED_CALENDAR: PartnerNavItem = {
  id: 'calendar',
  label: 'Calendar',
  icon: CalendarDays,
};

/**
 * @deprecated Family tour calendar — legacy route `/partner/availability` still works;
 * sidebar uses {@link PARTNER_NAV_UNIFIED_CALENDAR} instead (Mission 05.2).
 */
export const PARTNER_NAV_CALENDAR: PartnerNavItem = {
  id: 'availability',
  label: 'Departures & availability',
  icon: CalendarDays,
};

/** @deprecated Deep-link only — Pickups remain via booking/calendar workflows. */
export const PARTNER_NAV_TOURS_CHILDREN: PartnerSidebarChild[] = [
  { id: 'bookings', label: 'Bookings', icon: Calendar },
  { id: 'pickup', label: 'Pickups', icon: Car },
];

/** @deprecated Use PARTNER_NAV_TOURS_CHILDREN */
export const PARTNER_NAV_BOOKINGS_CHILDREN: PartnerNavItem[] = [
  { id: 'bookings', label: 'Bookings', icon: Calendar },
  { id: 'pickup', label: 'Pickups', icon: Car },
];

/** @deprecated Deep-link only — stay desk remains at `/partner/reservations`. */
export const PARTNER_NAV_STAYS_CHILDREN: PartnerSidebarChild[] = [
  { id: 'reservations', label: 'Reservations', icon: BedDouble },
];

/** @deprecated Deep-link only — rental desk remains at `/partner/rental-bookings`. */
export const PARTNER_NAV_RENTALS_CHILDREN: PartnerSidebarChild[] = [
  { id: 'rental-bookings', label: 'Rental bookings', icon: Calendar },
];

/** @deprecated Use PARTNER_NAV_STAYS_CHILDREN navigable items */
export const PARTNER_NAV_RESERVATIONS_CHILDREN: PartnerNavItem[] = [
  { id: 'reservations', label: 'Reservations', icon: BedDouble },
];

/**
 * Desktop sidebar — flat partner workspace. No category groups.
 */
export const PARTNER_SIDEBAR_PRIMARY: PartnerSidebarEntry[] = [
  { kind: 'item', id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { kind: 'item', id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { kind: 'item', id: 'bookings', label: 'Bookings', icon: Calendar },
  { kind: 'item', id: 'listings', label: 'Listings', icon: MapPin },
  { kind: 'item', id: 'inbox', label: 'Inbox', icon: MessageSquare },
  { kind: 'item', id: 'reviews', label: 'Reviews', icon: Star },
  { kind: 'item', id: 'earnings', label: 'Income & Payouts', icon: Wallet },
  { kind: 'item', id: 'performance', label: 'Analytics', icon: TrendingUp },
];

export const PARTNER_SIDEBAR_FOOTER: PartnerNavItem[] = [
  { id: 'support', label: 'Support', icon: Info },
  { id: 'business-profile', label: 'Settings', icon: Settings },
];

/** Shared Offers leaf — reachable via More / deep links. */
export const PARTNER_NAV_OFFERS: PartnerNavItem = {
  id: 'discounts',
  label: 'Offers',
  icon: Percent,
};

/** Canonical screen titles — keep heroes / document.title aligned with nav labels. */
export const PARTNER_SECTION_TITLES: Record<PartnerNavSectionId, string> = {
  dashboard: 'Home',
  create: 'Create listing',
  calendar: 'Calendar',
  listings: 'Listings',
  bookings: 'Bookings',
  pickup: 'Pickups',
  availability: 'Departures & Availability',
  reservations: 'Reservations',
  'stay-calendar': 'Stay Calendar',
  'rental-calendar': 'Rental calendar',
  'rental-bookings': 'Rental bookings',
  inbox: 'Inbox',
  reviews: 'Reviews',
  discounts: 'Offers',
  earnings: 'Income & Payouts',
  verification: 'Verification',
  'business-setup': 'Business setup',
  performance: 'Analytics',
  support: 'Support',
  help: 'Support',
  'business-profile': 'Settings',
  'account-settings': 'Account',
  onboarding: 'Get ready',
  'change-password': 'Password',
};

export function partnerSectionTitle(sectionId: string): string {
  return PARTNER_SECTION_TITLES[sectionId as PartnerNavSectionId] ?? 'Partner';
}

export function partnerSidebarGroupContaining(
  sectionId: string,
  entries: readonly PartnerSidebarEntry[] = PARTNER_SIDEBAR_PRIMARY
): PartnerSidebarGroup | null {
  for (const entry of entries) {
    if (
      entry.kind === 'group' &&
      entry.children.some((c) => !isPartnerNavSoonItem(c) && c.id === sectionId)
    ) {
      return entry;
    }
  }
  return null;
}

export function partnerSidebarDefaultChild(group: PartnerSidebarGroup): PartnerNavSectionId {
  const first = group.children.find((c) => !isPartnerNavSoonItem(c));
  return (first as PartnerNavItem | undefined)?.id ?? 'dashboard';
}

export function partnerSidebarNavigableIds(
  entries: readonly PartnerSidebarEntry[] = PARTNER_SIDEBAR_PRIMARY
): PartnerNavSectionId[] {
  const ids: PartnerNavSectionId[] = [];
  for (const entry of entries) {
    if (entry.kind === 'item') ids.push(entry.id);
    if (entry.kind === 'action') ids.push(entry.id);
    if (entry.kind === 'group') {
      for (const child of entry.children) {
        if (!isPartnerNavSoonItem(child)) ids.push(child.id);
      }
    }
  }
  return ids;
}

/** localStorage key for expanded sidebar groups (comma-separated ids). */
export const PARTNER_NAV_OPEN_GROUPS_KEY = 'traverion_partner_nav_groups_v1';

export function readPartnerNavOpenGroups(
  entries: readonly PartnerSidebarEntry[] = PARTNER_SIDEBAR_PRIMARY
): string[] {
  const known = new Set(
    entries.filter((e): e is PartnerSidebarGroup => e.kind === 'group').map((e) => e.id)
  );
  try {
    const raw = localStorage.getItem(PARTNER_NAV_OPEN_GROUPS_KEY);
    if (raw != null) {
      const parsed = raw
        .split(',')
        .map((s) => s.trim())
        .filter((id) => known.has(id));
      return parsed;
    }
  } catch {
    /* private mode */
  }
  return entries
    .filter((e): e is PartnerSidebarGroup => e.kind === 'group' && e.defaultOpen !== false)
    .map((e) => e.id);
}

export function writePartnerNavOpenGroups(ids: readonly string[]): void {
  try {
    localStorage.setItem(PARTNER_NAV_OPEN_GROUPS_KEY, ids.join(','));
  } catch {
    /* ignore */
  }
}

/**
 * Mobile More sheet — account/business destinations not on the bottom strip.
 * Category booking desks and Pickups stay as deep links only.
 */
export const PARTNER_MORE_GROUPS: PartnerNavGroup[] = [
  {
    id: 'operate',
    label: 'Overview',
    items: [
      { id: 'inbox', label: 'Inbox', icon: MessageSquare },
      { id: 'reviews', label: 'Reviews', icon: Star },
    ],
  },
  {
    id: 'business',
    label: 'Business',
    items: [
      { id: 'earnings', label: 'Income & Payouts', icon: Wallet },
      { id: 'performance', label: 'Analytics', icon: TrendingUp },
      PARTNER_NAV_OFFERS,
    ],
  },
  {
    id: 'account',
    label: 'Account',
    items: [
      { id: 'support', label: 'Support', icon: Info },
      { id: 'business-profile', label: 'Settings', icon: Settings },
      { id: 'account-settings', label: 'Account settings', icon: Settings },
      { id: 'onboarding', label: 'Get ready', icon: Building2 },
    ],
  },
];

/** @deprecated Use PARTNER_NAV_HOME */
export const PARTNER_NAV_TODAY = PARTNER_NAV_HOME;

/** @deprecated Use PARTNER_NAV_BOOKINGS_CHILDREN */
export const PARTNER_NAV_MANAGE = PARTNER_NAV_BOOKINGS_CHILDREN;

/** @deprecated */
export const PARTNER_NAV_LISTINGS: PartnerNavItem[] = [
  { id: 'listings', label: 'Listings', icon: MapPin },
  PARTNER_NAV_CALENDAR,
];

/** @deprecated */
export const PARTNER_NAV_GROW: PartnerNavItem[] = [
  { id: 'performance', label: 'Analytics', icon: TrendingUp },
  { id: 'reviews', label: 'Reviews', icon: Star },
  PARTNER_NAV_OFFERS,
];

/** @deprecated */
export const PARTNER_NAV_FINANCE: PartnerNavItem[] = [
  { id: 'earnings', label: 'Income & Payouts', icon: Wallet },
];

/** @deprecated */
export const PARTNER_NAV_BUSINESS: PartnerNavItem[] = [
  { id: 'business-profile', label: 'Settings', icon: Building2 },
  { id: 'account-settings', label: 'Account settings', icon: Settings },
];

/** @deprecated Prefer PARTNER_SIDEBAR_PRIMARY */
export const PARTNER_SIDEBAR_GROUPS: PartnerNavGroup[] = PARTNER_MORE_GROUPS;
