import { inventoryFamilyFromListing, type InventoryListingSlice } from './inventory';
import { catalogHeadlineAmount } from './discount-display';
import { pickHeadlineOption } from './headline-price';
import {
  emptyRentalDetails,
  normalizeRentalDetails,
  rentalListingOffersUnit,
  rentalLowestDayPriceMinor,
  rentalLowestHourPriceMinor,
} from './rental-details';
import { partnerListingInternalReferences } from './partner-listing-publication';
import { materializedBookingOptions, parseListingExtras } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';

/** Publication status filter (URL `filter` when status-only). */
export type PartnerListingsStatusFilter = 'all' | 'draft' | 'published';

/**
 * Legacy workspace filter — status + family mixed.
 * Prefer statusFilter + familyFilter for new UI; keep for URL compatibility.
 */
export type PartnerListingsWorkspaceFilter =
  | PartnerListingsStatusFilter
  | 'tour'
  | 'stay'
  | 'rental';

/** Quick category chips: All / Tours / Stays / Rentals. */
export type PartnerListingsFamilyFilter = 'all' | 'tour' | 'stay' | 'rental';

/** Experience / inventory type chips — only show when supported by data. */
export type PartnerListingsTypeFilter = 'all' | 'tour' | 'ticket' | 'transportation' | 'stay' | 'rental';

export function parsePartnerListingsWorkspaceFilter(raw: string | null | undefined): PartnerListingsWorkspaceFilter {
  if (
    raw === 'tour' ||
    raw === 'stay' ||
    raw === 'rental' ||
    raw === 'draft' ||
    raw === 'published'
  ) {
    return raw;
  }
  return 'all';
}

export function parsePartnerListingsFamilyFilter(
  raw: string | null | undefined
): PartnerListingsFamilyFilter {
  if (raw === 'tour' || raw === 'stay' || raw === 'rental') return raw;
  return 'all';
}

export function parsePartnerListingsStatusFilter(
  raw: string | null | undefined
): PartnerListingsStatusFilter {
  if (raw === 'draft' || raw === 'published') return raw;
  return 'all';
}

/** Split a legacy workspace `filter` value into status + family. */
export function partnerListingsFiltersFromWorkspace(
  workspace: PartnerListingsWorkspaceFilter
): { status: PartnerListingsStatusFilter; family: PartnerListingsFamilyFilter } {
  if (workspace === 'tour' || workspace === 'stay' || workspace === 'rental') {
    return { status: 'all', family: workspace };
  }
  if (workspace === 'draft' || workspace === 'published') {
    return { status: workspace, family: 'all' };
  }
  return { status: 'all', family: 'all' };
}

export function parsePartnerListingsTypeFilter(raw: string | null | undefined): PartnerListingsTypeFilter {
  if (
    raw === 'tour' ||
    raw === 'ticket' ||
    raw === 'transportation' ||
    raw === 'stay' ||
    raw === 'rental'
  ) {
    return raw;
  }
  return 'all';
}

export function partnerListingExperienceKind(
  listing: InventoryListingSlice & { experienceKind?: string | null }
): 'tour' | 'ticket' | 'transportation' | 'stay' | 'rental' {
  const family = inventoryFamilyFromListing(listing);
  if (family === 'stay') return 'stay';
  if (family === 'rental') return 'rental';
  const kind = (listing.experienceKind ?? 'tour').toString().trim().toLowerCase();
  if (kind === 'ticket') return 'ticket';
  if (kind === 'transportation' || kind === 'transport') return 'transportation';
  return 'tour';
}

export function partnerListingMatchesQuery(
  listing: InventoryListingSlice & {
    id?: string | null;
    title?: string | null;
    city?: string | null;
    country?: string | null;
    destination?: string | null;
    status?: string | null;
    listingExtras?: unknown;
  },
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    listing.title,
    listing.city,
    listing.country,
    listing.destination,
    listing.id,
    ...partnerListingInternalReferences(listing),
  ]
    .map((v) => (v ?? '').toString().toLowerCase())
    .join(' ');
  return hay.includes(q);
}

export function filterPartnerListings<
  T extends InventoryListingSlice & {
    id?: string | null;
    title?: string | null;
    city?: string | null;
    country?: string | null;
    destination?: string | null;
    status?: string | null;
    experienceKind?: string | null;
  },
>(
  listings: T[],
  workspaceFilter: PartnerListingsWorkspaceFilter,
  query: string,
  typeFilter: PartnerListingsTypeFilter = 'all',
  familyFilter: PartnerListingsFamilyFilter = 'all',
  statusFilter: PartnerListingsStatusFilter = 'all'
): T[] {
  const legacy = partnerListingsFiltersFromWorkspace(workspaceFilter);
  const family = familyFilter !== 'all' ? familyFilter : legacy.family;
  const status = statusFilter !== 'all' ? statusFilter : legacy.status;

  return listings.filter((listing) => {
    if (!partnerListingMatchesQuery(listing, query)) return false;
    const invFamily = inventoryFamilyFromListing(listing);
    const isLive = listing.status !== 'draft';
    if (family === 'tour' && invFamily !== 'tour') return false;
    if (family === 'stay' && invFamily !== 'stay') return false;
    if (family === 'rental' && invFamily !== 'rental') return false;
    if (status === 'draft' && isLive) return false;
    if (status === 'published' && !isLive) return false;
    if (typeFilter !== 'all' && partnerListingExperienceKind(listing) !== typeFilter) return false;
    return true;
  });
}

export function partnerListingsFamilyCounts(
  listings: Array<InventoryListingSlice & { status?: string | null }>
): Record<PartnerListingsFamilyFilter, number> {
  let tour = 0;
  let stay = 0;
  let rental = 0;
  for (const listing of listings) {
    const family = inventoryFamilyFromListing(listing);
    if (family === 'tour') tour += 1;
    else if (family === 'stay') stay += 1;
    else if (family === 'rental') rental += 1;
  }
  return { all: listings.length, tour, stay, rental };
}

export function partnerListingsStatusCounts(
  listings: Array<{ status?: string | null }>
): Record<PartnerListingsStatusFilter, number> {
  let draft = 0;
  let published = 0;
  for (const listing of listings) {
    if (listing.status !== 'draft') published += 1;
    else draft += 1;
  }
  return { all: listings.length, draft, published };
}

export function partnerListingsWorkspaceCounts(
  listings: Array<InventoryListingSlice & { status?: string | null }>
): Record<PartnerListingsWorkspaceFilter, number> {
  const family = partnerListingsFamilyCounts(listings);
  const status = partnerListingsStatusCounts(listings);
  return {
    all: listings.length,
    tour: family.tour,
    stay: family.stay,
    rental: family.rental,
    draft: status.draft,
    published: status.published,
  };
}

export function partnerListingsTypeCounts(
  listings: Array<InventoryListingSlice & { experienceKind?: string | null; status?: string | null }>
): Record<PartnerListingsTypeFilter, number> {
  const counts: Record<PartnerListingsTypeFilter, number> = {
    all: listings.length,
    tour: 0,
    ticket: 0,
    transportation: 0,
    stay: 0,
    rental: 0,
  };
  for (const listing of listings) {
    counts[partnerListingExperienceKind(listing)] += 1;
  }
  return counts;
}

const WORKSPACE_FILTER_ORDER: PartnerListingsWorkspaceFilter[] = [
  'all',
  'published',
  'draft',
  'tour',
  'stay',
  'rental',
];

/** Hide empty family/status tabs unless that tab is currently selected. */
export function partnerListingsVisibleWorkspaceFilters(
  counts: Record<PartnerListingsWorkspaceFilter, number>,
  current: PartnerListingsWorkspaceFilter
): PartnerListingsWorkspaceFilter[] {
  return WORKSPACE_FILTER_ORDER.filter((id) => id === 'all' || counts[id] > 0 || current === id);
}

export function partnerListingsVisibleFamilyFilters(
  counts: Record<PartnerListingsFamilyFilter, number>,
  current: PartnerListingsFamilyFilter
): PartnerListingsFamilyFilter[] {
  return (['all', 'tour', 'stay', 'rental'] as const).filter(
    (id) => id === 'all' || counts[id] > 0 || current === id
  );
}

const TYPE_FILTER_ORDER: PartnerListingsTypeFilter[] = [
  'all',
  'tour',
  'ticket',
  'transportation',
  'stay',
  'rental',
];

export function partnerListingsVisibleTypeFilters(
  counts: Record<PartnerListingsTypeFilter, number>,
  current: PartnerListingsTypeFilter
): PartnerListingsTypeFilter[] {
  return TYPE_FILTER_ORDER.filter((id) => id === 'all' || counts[id] > 0 || current === id);
}

/** Commercial column for partner listing cards — family-aware (tour options vs rental variants). */
export type PartnerListingCommerceSummary = {
  typeLabel: string;
  amount: number | null;
  /** Unit label after the price: day / hour / night / tour qualifier. */
  qualifier: string | null;
  /** Second line under the price (options, units, stay nightly). */
  optionsLine: string;
};

export function partnerListingCommerceSummary(
  listing: InventoryListingSlice & {
    experienceKind?: string | null;
    price?: { startingFrom?: number; currency?: string } | null;
    listingExtras?: unknown;
  }
): PartnerListingCommerceSummary {
  const family = inventoryFamilyFromListing(listing);
  const typeLabel = partnerListingTypeLabel(partnerListingExperienceKind(listing));

  if (family === 'rental') {
    const extras = parseListingExtras(listing.listingExtras);
    const rental = normalizeRentalDetails(extras.rental) ?? emptyRentalDetails();
    const variants = (rental.variants ?? []).filter((v) => (v.name ?? '').trim());
    const units = variants.reduce(
      (sum, v) => sum + (Number.isFinite(v.quantity) ? Math.max(0, v.quantity) : 0),
      0
    );
    const hourlyOnly = rentalListingOffersUnit(rental, 'hour') && !rentalListingOffersUnit(rental, 'day');
    const minor = hourlyOnly ? rentalLowestHourPriceMinor(rental) : rentalLowestDayPriceMinor(rental);
    const fromMinor = minor != null && minor > 0 ? minor / 100 : null;
    const fromStored =
      typeof listing.price?.startingFrom === 'number' && listing.price.startingFrom > 0
        ? listing.price.startingFrom
        : null;
    const amount = fromMinor ?? fromStored;
    const optionPart =
      variants.length > 0
        ? `${variants.length} rental option${variants.length === 1 ? '' : 's'}`
        : 'No rental options';
    const unitsPart =
      variants.length > 0 && units > 0 ? ` · ${units} unit${units === 1 ? '' : 's'}` : '';
    return {
      typeLabel,
      amount,
      qualifier: hourlyOnly ? 'hour' : 'day',
      optionsLine: `${optionPart}${unitsPart}`,
    };
  }

  if (family === 'stay') {
    const amount =
      typeof listing.price?.startingFrom === 'number' && listing.price.startingFrom > 0
        ? listing.price.startingFrom
        : null;
    return {
      typeLabel,
      amount,
      qualifier: 'night',
      optionsLine: '',
    };
  }

  const tour = listing as TourPackage;
  const from = catalogHeadlineAmount(tour);
  const amount = from > 0 ? from : null;
  const opts = materializedBookingOptions(parseListingExtras(listing.listingExtras).bookingOptions);
  const qualifier = pickHeadlineOption(opts).qualifier ?? null;
  return {
    typeLabel,
    amount,
    qualifier,
    optionsLine:
      opts.length > 0
        ? `${opts.length} booking option${opts.length === 1 ? '' : 's'}`
        : 'No booking options',
  };
}

/** Display unit after starting price — never invents a price. */
export function partnerListingPriceUnitLabel(
  family: 'tour' | 'stay' | 'rental' | 'experience' | 'package',
  qualifier: string | null
): string | null {
  if (family === 'stay') return 'per night';
  if (family === 'rental') {
    return qualifier === 'hour' ? 'per hour' : 'per day';
  }
  const q = (qualifier ?? '').trim().toLowerCase();
  if (!q) return 'per person';
  if (q === 'group') return 'per group';
  if (q === 'person' || q === 'guest') return 'per person';
  return `per ${q}`;
}

export type PartnerListingsSort =
  | 'updated'
  | 'title'
  | 'title_desc'
  | 'created'
  | 'price'
  | 'status'
  | 'family';

function listingTimeMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : 0;
}

function listingPriceValue(listing: { price?: { startingFrom?: number } | null }): number {
  const amount = listing.price?.startingFrom;
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0
    ? amount
    : Number.POSITIVE_INFINITY;
}

/** Stable operator sorts for the partner listings hub. */
export function sortPartnerListings<
  T extends InventoryListingSlice & {
    title?: string | null;
    status?: string | null;
    createdAt?: string | null;
    updatedAt?: string | null;
    price?: { startingFrom?: number } | null;
    listingExtras?: unknown;
  },
>(listings: T[], sort: PartnerListingsSort): T[] {
  const copy = [...listings];
  copy.sort((a, b) => {
    if (sort === 'updated') {
      const diff = listingTimeMs(b.updatedAt) - listingTimeMs(a.updatedAt);
      if (diff !== 0) return diff;
    }
    if (sort === 'created') {
      const diff = listingTimeMs(b.createdAt) - listingTimeMs(a.createdAt);
      if (diff !== 0) return diff;
    }
    if (sort === 'price') {
      const diff = listingPriceValue(a) - listingPriceValue(b);
      if (diff !== 0) return diff;
    }
    if (sort === 'status') {
      const aLive = a.status !== 'draft' ? 0 : 1;
      const bLive = b.status !== 'draft' ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
    }
    if (sort === 'family') {
      const aFam = inventoryFamilyFromListing(a) === 'tour' ? 0 : 1;
      const bFam = inventoryFamilyFromListing(b) === 'tour' ? 0 : 1;
      if (aFam !== bFam) return aFam - bFam;
    }
    const titleCmp = (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base' });
    if (sort === 'title_desc') return -titleCmp;
    return titleCmp;
  });
  return copy;
}

export function partnerListingTypeLabel(kind: PartnerListingsTypeFilter): string {
  if (kind === 'ticket') return 'Ticket';
  if (kind === 'transportation') return 'Transport';
  if (kind === 'stay') return 'Stay';
  if (kind === 'rental') return 'Rental';
  if (kind === 'tour') return 'Tour';
  return 'All types';
}
