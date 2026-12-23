import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { Compass, Search, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { usePublishedSupplierListings } from '../hooks/usePublishedSupplierListings';
import { useTravelerWishlist } from '../hooks/useTravelerWishlist';
import { isSupabaseConfigured } from '../lib/supabase';
import { getAllListings } from '../data/listings';
import { getDestinationsFromListings } from '../data/catalogMeta';
import { filterCatalogByFamily } from '../lib/inventory';
import { parseListingExtras } from '../types/listingExtras';
import { PublicListingBrowseCard } from '../components/PublicListingBrowseCard';
import { quoteStayNights, experienceTodayIsoForListing } from '../lib/booking-quote';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import NoticeCallout from '../components/NoticeCallout';
import { SkeletonCardGrid } from '../components/ui/Skeleton';
import { USER_ERROR, userFacingError } from '../lib/userFacingError';
import { STRIPE_CHECKOUT_CANCELLED_STAY_COPY, readStripeCheckoutReturnBanner } from '../lib/booking-confirmation-copy';
import { addCalendarDays, stayAvailableForRequestedNights, nightsOccupiedByStay } from '../lib/stayOccupancy';
import { fetchPublishedStayOccupiedRanges, fetchPublishedStayBlockedNights } from '../data/supabase-bookings';
import type { TourPackage } from '../types/tour';
import { formatStayNightHuman } from '../lib/stay-calendar';
import { isSupabaseListingId } from '../lib/discount-display';
import { fetchDiscountsByListingIds } from '../data/supabase-discounts';
import { getReviewAggregatesForListingIds } from '../data/supabase-reviews';
import { formatMoney, normalizeCurrency } from '../lib/money';
import { recordTravelerInterest } from '../lib/traveler-interest';
import { MarketplaceBrowseShell, MarketplaceSortSelect } from '../components/marketplace/MarketplaceBrowseShell';
import {
  MarketplaceActiveChip,
  MarketplaceFilterChip,
  MarketplaceFilterChipRow,
  MarketplaceFilterSection,
} from '../components/marketplace/MarketplaceFilterPanel';
import {
  MarketplaceFilterMenu,
  MarketplaceSecondaryFilterRow,
} from '../components/marketplace/MarketplaceFilterMenu';
import {
  MarketplaceMobileSearchTrigger,
  MarketplaceSearchFields,
  MarketplaceSearchPill,
} from '../components/marketplace/MarketplaceSearchBar';
import {
  buildPriceChips,
  catalogSharedCurrency,
  collectStayAmenities,
  collectStayPropertyTypes,
  listingBrowseAmount,
  marketplaceResultsGridClass,
  parseMarketplaceSort,
  parsePriceChipId,
  parseRatingFilterId,
  marketplaceWhereDisplay,
  parseCalendarDateParam,
  RATING_FILTER_CHIPS,
  stayMatchesCatalogFilters,
  type MarketplaceSearchValues,
  type MarketplaceSortOption,
  type PriceChipId,
  type RatingFilterId,
} from '../lib/marketplaceBrowse';
import {
  browseEmptyDestinationBody,
  browseFilteredEmptyBody,
  browseFilteredEmptyTitle,
  browseResultsCountLabel,
  browseResultsHeading,
} from '../lib/browseResultsCopy';
import { buildSearchPreviewStays, readSearchPreviewCount } from '../lib/searchPreviewCatalog';

type Props = {
  onStaySelect: (stay: TourPackage) => void;
  onNavigate?: (page: string) => void;
};

const STAY_SORT_OPTIONS = [
  // Phase 1599: traveler-facing sort label (id stays recommended).
  { id: 'recommended', label: 'Recommended' },
  { id: 'price-asc', label: 'Price: low to high' },
  { id: 'price-desc', label: 'Price: high to low' },
  { id: 'rating', label: 'Highest rated' },
];

function parseStaysSearch(search: string) {
  const p = new URLSearchParams(search);
  const amenities = (p.get('amenities') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const checkIn = parseCalendarDateParam(p.get('date'));
  const checkOutRaw = parseCalendarDateParam(p.get('checkout'));
  const checkOut = checkIn && checkOutRaw ? checkOutRaw : '';
  return {
    q: p.get('q') ?? '',
    destination: p.get('destination') ?? 'all',
    checkIn,
    checkOut,
    guests: p.get('guests') ?? '',
    propertyType: p.get('type') ?? 'all',
    price: parsePriceChipId(p.get('price')),
    amenities,
    sort: parseMarketplaceSort(p.get('sort')),
    rating: parseRatingFilterId(p.get('rating')),
  };
}

export default function Stays({ onStaySelect, onNavigate }: Props) {
  const { listings: supplierListings, error, reload } = usePublishedSupplierListings({
    emptyOnFirstError: false,
  });
  const wishlist = useTravelerWishlist();
  const initial = parseStaysSearch(typeof window === 'undefined' ? '' : window.location.search);
  const [paymentBanner] = useState<'cancelled' | null>(() =>
    typeof window === 'undefined'
      ? null
      : readStripeCheckoutReturnBanner(window.location.search) === 'cancelled'
        ? 'cancelled'
        : null
  );

  useEffect(() => {
    if (readStripeCheckoutReturnBanner(window.location.search) !== 'cancelled') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('payment');
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  }, []);
  const [searchPreview] = useState(() => readSearchPreviewCount());
  const catalogLoading =
    !searchPreview && isSupabaseConfigured() && supplierListings === null && !error;
  const [q, setQ] = useState(initial.q);
  const [selectedDestination, setSelectedDestination] = useState(initial.destination);
  const [checkIn, setCheckIn] = useState(initial.checkIn);
  const [checkOut, setCheckOut] = useState(initial.checkOut);
  const [guests, setGuests] = useState(initial.guests);
  /** Draft Where debounced into q; dates/guests apply when the selection is valid. */
  const [draftWhere, setDraftWhere] = useState(initial.q);
  const [draftCheckIn, setDraftCheckIn] = useState(initial.checkIn);
  const [draftCheckOut, setDraftCheckOut] = useState(initial.checkOut);
  const [draftGuests, setDraftGuests] = useState(initial.guests);
  const [propertyType, setPropertyType] = useState(initial.propertyType);
  const [priceRange, setPriceRange] = useState<PriceChipId>(initial.price);
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>(initial.amenities);
  const [sortBy, setSortBy] = useState<MarketplaceSortOption>(
    initial.sort === 'duration' ? 'recommended' : initial.sort
  );
  const [ratingFilter, setRatingFilter] = useState<RatingFilterId>(initial.rating);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const mobileSearchSheetRef = useRef<HTMLDivElement>(null);
  const closeMobileSearch = useCallback(() => setMobileSearchOpen(false), []);
  useDialogFocus(mobileSearchOpen, mobileSearchSheetRef, closeMobileSearch);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const filterSheetRef = useRef<HTMLDivElement>(null);
  const closeMobileFilters = useCallback(() => setMobileFiltersOpen(false), []);
  useDialogFocus(mobileFiltersOpen, filterSheetRef, closeMobileFilters);
  const [occupiedByListing, setOccupiedByListing] = useState<Record<
    string,
    { ranges: { checkIn: string; checkOut: string }[]; blockedNights: string[] }
  > | null>(null);
  const [occupancyLoading, setOccupancyLoading] = useState(false);
  const [occupancyError, setOccupancyError] = useState<string | null>(null);
  /** Occupancy snapshot is for one browse night range + catalog — not a prior range after reload fails (Packages 1432 parity). */
  const [occupancyLoadedForBrowseKey, setOccupancyLoadedForBrowseKey] = useState<string | null>(null);
  const occupancyReloadGenRef = useRef(0);
  const [discountsByListing, setDiscountsByListing] = useState<Map<
    string,
    import('../data/supabase-discounts').ListingDiscount[]
  > | null>(null);
  /** Offers map is only for this catalog id key — not a prior fetch while ids change (Packages 1472 parity). */
  const [discountsLoadedForKey, setDiscountsLoadedForKey] = useState<string | null>(null);
  const discountsLoadGenRef = useRef(0);
  const [reviewAggregates, setReviewAggregates] = useState<Map<string, { rating: number; count: number }>>(
    () => new Map()
  );

  const syncStateFromUrl = useCallback(() => {
    const parsed = parseStaysSearch(window.location.search);
    setQ(parsed.q);
    setDraftWhere(parsed.q);
    setSelectedDestination(parsed.destination);
    setCheckIn(parsed.checkIn);
    setDraftCheckIn(parsed.checkIn);
    setCheckOut(parsed.checkOut);
    setDraftCheckOut(parsed.checkOut);
    setGuests(parsed.guests);
    setDraftGuests(parsed.guests);
    setPropertyType(parsed.propertyType);
    setPriceRange(parsed.price);
    setSelectedAmenities(parsed.amenities);
    setSortBy(parsed.sort === 'duration' ? 'recommended' : parsed.sort);
    setRatingFilter(parsed.rating);
  }, []);

  useEffect(() => {
    const onPopState = () => syncStateFromUrl();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [syncStateFromUrl]);

  useEffect(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (selectedDestination !== 'all') p.set('destination', selectedDestination);
    if (checkIn) p.set('date', checkIn);
    if (checkOut && checkIn) p.set('checkout', checkOut);
    if (guests) p.set('guests', guests);
    if (propertyType && propertyType !== 'all') p.set('type', propertyType);
    if (priceRange !== 'all') p.set('price', priceRange);
    if (selectedAmenities.length) p.set('amenities', selectedAmenities.join(','));
    if (sortBy !== 'recommended') p.set('sort', sortBy);
    if (ratingFilter !== 'all') p.set('rating', ratingFilter);
    if (searchPreview) p.set('searchPreview', searchPreview);
    const next = p.toString() ? `/stays?${p.toString()}` : '/stays';
    if (window.location.pathname + window.location.search !== next) {
      window.history.replaceState({}, '', next);
    }
  }, [q, selectedDestination, checkIn, checkOut, guests, propertyType, priceRange, selectedAmenities, sortBy, ratingFilter, searchPreview]);

  const stays = useMemo(() => {
    if (searchPreview) return filterCatalogByFamily(buildSearchPreviewStays(searchPreview), 'stay');
    if (isSupabaseConfigured()) {
      // Phase 1356 / Stays parity: never invent browse catalog from localStorage while live fetch is pending or failed.
      if (supplierListings !== null) return filterCatalogByFamily(supplierListings, 'stay');
      return [];
    }
    return filterCatalogByFamily(
      getAllListings({ includeSeed: false, includeHolidayPackages: false }),
      'stay'
    );
  }, [searchPreview, supplierListings]);

  const dateFilterActive = Boolean(checkIn && checkOut && checkOut > checkIn);

  // Invalid ranges from shared URLs must not silently ignore dates.
  useEffect(() => {
    if (checkIn && checkOut && checkOut <= checkIn) {
      setCheckOut(addCalendarDays(checkIn, 1));
    }
  }, [checkIn, checkOut]);

  /**
   * Commit stay dates to applied browse state only when the range is complete
   * (or fully cleared). Incomplete check-in alone must not fire occupancy queries.
   */
  const commitStayDateRange = useCallback((nextIn: string, nextOut: string) => {
    let inIso = nextIn;
    let outIso = nextOut;
    if (!inIso) {
      outIso = '';
    } else if (outIso && outIso <= inIso) {
      outIso = addCalendarDays(inIso, 1);
    }
    setDraftCheckIn(inIso);
    setDraftCheckOut(outIso);
    const cleared = !inIso && !outIso;
    const complete = Boolean(inIso && outIso && outIso > inIso);
    if (cleared || complete) {
      setCheckIn(inIso);
      setCheckOut(outIso);
    } else {
      // Incomplete selection: update the bar only; clear applied dates so results
      // do not query against a half-finished stay.
      setCheckIn('');
      setCheckOut('');
    }
  }, []);

  const patchDraftSearch = useCallback(
    (patch: Partial<MarketplaceSearchValues>) => {
      if (patch.where !== undefined) {
        const destOnly = !draftWhere.trim() && selectedDestination !== 'all';
        setDraftWhere(patch.where);
        if (!patch.where.trim() || destOnly) setSelectedDestination('all');
      }
      if (patch.date !== undefined || patch.checkout !== undefined) {
        let nextIn = draftCheckIn;
        let nextOutRaw = draftCheckOut;
        if (patch.date !== undefined) {
          if (patch.date.trim() === '') nextIn = '';
          else {
            const parsedIn = parseCalendarDateParam(patch.date);
            if (parsedIn) nextIn = parsedIn;
          }
        }
        if (patch.checkout !== undefined) {
          if (patch.checkout.trim() === '') nextOutRaw = '';
          else {
            const parsedOut = parseCalendarDateParam(patch.checkout);
            if (parsedOut) nextOutRaw = parsedOut;
          }
        }
        commitStayDateRange(nextIn, nextOutRaw);
      }
      if (patch.guests !== undefined) {
        setDraftGuests(patch.guests);
        setGuests(patch.guests);
      }
    },
    [draftWhere, draftCheckIn, draftCheckOut, selectedDestination, commitStayDateRange]
  );

  const applyPrimarySearch = useCallback(() => {
    // Explicit Search/Done: if only check-in is set, complete a 1-night range.
    let inIso = draftCheckIn;
    let outIso = draftCheckOut;
    if (inIso && !outIso) outIso = addCalendarDays(inIso, 1);
    commitStayDateRange(inIso, outIso);
    setQ(draftWhere);
    setGuests(draftGuests);
    setMobileSearchOpen(false);
    const query = draftWhere.trim();
    if (query) {
      recordTravelerInterest({ kind: 'search', key: query, family: 'stay' });
    }
  }, [draftWhere, draftCheckIn, draftCheckOut, draftGuests, commitStayDateRange]);

  /** Debounce free-text Where so stay results update without Search. */
  useEffect(() => {
    if (draftWhere === q) return;
    const t = window.setTimeout(() => {
      setQ(draftWhere);
      const query = draftWhere.trim();
      if (query) recordTravelerInterest({ kind: 'search', key: query, family: 'stay' });
    }, 280);
    return () => window.clearTimeout(t);
  }, [draftWhere, q]);

  const stayIdsKey = useMemo(() => stays.map((s) => s.id).filter(isSupabaseListingId).join(','), [stays]);
  const discountsForDisplayedCatalog =
    discountsLoadedForKey === stayIdsKey ? discountsByListing : null;

  const occupancyBrowseKey = useMemo(() => {
    if (!dateFilterActive || !checkIn || !checkOut || !stayIdsKey) return '';
    return `${stayIdsKey}|${checkIn}|${checkOut}`;
  }, [dateFilterActive, stayIdsKey, checkIn, checkOut]);

  const reloadStayBrowseOccupancy = useCallback(() => {
    if (!dateFilterActive || stays.length === 0 || !isSupabaseConfigured()) {
      setOccupiedByListing(null);
      setOccupancyLoadedForBrowseKey(null);
      setOccupancyLoading(false);
      setOccupancyError(null);
      return () => {};
    }
    const browseKeyAtStart = `${stayIdsKey}|${checkIn}|${checkOut}`;
    const reloadGen = ++occupancyReloadGenRef.current;
    let cancelled = false;
    setOccupancyLoading(true);
    setOccupancyError(null);
    // Phase 1350: keep prior map while reloading — clearing to null made a failed
    // reload treat every stay as open under the Capacity unavailable banner (1341/1344).
    void Promise.all(
      stays.map(async (s) => {
        try {
          const [ranges, blockedNights] = await Promise.all([
            fetchPublishedStayOccupiedRanges(s.id),
            fetchPublishedStayBlockedNights(s.id, {
              fromDate: experienceTodayIsoForListing(parseListingExtras(s.listingExtras).departureTimezone),
            }),
          ]);
          return [s.id, { ranges, blockedNights }] as const;
        } catch {
          // Phase 1192: one failed stay must not fail the whole night browse (Packages parity).
          return null;
        }
      })
    )
      .then((entries) => {
        if (cancelled || reloadGen !== occupancyReloadGenRef.current) return;
        const ok = entries.filter((e): e is NonNullable<typeof e> => e != null);
        // Phase 1192 allows partial maps; zero successes must not mark browse loaded (invent “fully booked”).
        if (ok.length === 0 && stays.length > 0) {
          setOccupancyError(
            'We could not check stay availability. Check your connection and try again.'
          );
          setOccupancyLoading(false);
          return;
        }
        setOccupiedByListing(Object.fromEntries(ok));
        setOccupancyLoadedForBrowseKey(browseKeyAtStart);
        setOccupancyLoading(false);
      })
      .catch((e) => {
        if (cancelled || reloadGen !== occupancyReloadGenRef.current) return;
        // Phase 1188/1350: keep prior occupancy map — null would make every stay look open.
        setOccupancyError(
          userFacingError(e, 'We could not check stay availability. Check your connection and try again.')
        );
        setOccupancyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dateFilterActive, stays, stayIdsKey, checkIn, checkOut]);

  const occupancyForActiveBrowse = useMemo(() => {
    if (!dateFilterActive || !occupancyBrowseKey) return null;
    if (occupancyLoadedForBrowseKey !== occupancyBrowseKey) return null;
    return occupiedByListing;
  }, [dateFilterActive, occupancyBrowseKey, occupancyLoadedForBrowseKey, occupiedByListing]);

  useEffect(() => {
    return reloadStayBrowseOccupancy();
  }, [reloadStayBrowseOccupancy]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') reloadStayBrowseOccupancy();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [reloadStayBrowseOccupancy]);

  useEffect(() => {
    if (!isSupabaseConfigured() || !stayIdsKey) {
      setReviewAggregates(new Map());
      setDiscountsByListing(null);
      setDiscountsLoadedForKey(null);
      return;
    }
    const ids = stayIdsKey.split(',');
    const keyAtStart = stayIdsKey;
    const gen = ++discountsLoadGenRef.current;
    setDiscountsByListing(null);
    setDiscountsLoadedForKey(null);
    let cancelled = false;
    // Phase 1194: decouple offers vs reviews (Home/Destination 1193 parity).
    void fetchDiscountsByListingIds(ids)
      .then((discounts) => {
        if (cancelled || gen !== discountsLoadGenRef.current) return;
        setDiscountsByListing(discounts);
        setDiscountsLoadedForKey(keyAtStart);
      })
      .catch(() => {
        // Phase 1151/1166: empty map → honest list From (not endless "Checking offers…").
        if (cancelled || gen !== discountsLoadGenRef.current) return;
        setDiscountsByListing(new Map());
        setDiscountsLoadedForKey(keyAtStart);
      });
    void getReviewAggregatesForListingIds(ids)
      .then((reviews) => {
        if (!cancelled) setReviewAggregates(reviews);
      })
      .catch(() => {
        if (!cancelled) setReviewAggregates(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [stayIdsKey]);

  const catalogCurrency = useMemo(() => catalogSharedCurrency(stays, normalizeCurrency), [stays]);
  const priceChips = useMemo(() => buildPriceChips(catalogCurrency, formatMoney), [catalogCurrency]);
  const propertyTypes = useMemo(() => collectStayPropertyTypes(stays), [stays]);
  const amenityOptions = useMemo(() => collectStayAmenities(stays), [stays]);
  const destinationOptions = useMemo(() => getDestinationsFromListings(stays), [stays]);

  // Phase 1363: orphan destination URL must not keep filtering (Packages parity).
  useEffect(() => {
    if (
      selectedDestination !== 'all' &&
      !destinationOptions.some((c) => c.id === selectedDestination)
    ) {
      setSelectedDestination('all');
    }
  }, [destinationOptions, selectedDestination]);

  // Phase 1366: orphan type/amenity URL params must not keep filtering (Packages 1363 parity).
  useEffect(() => {
    if (!propertyType || propertyType === 'all') return;
    if (
      propertyTypes.length === 0 ||
      !propertyTypes.some((t) => t.toLowerCase() === propertyType.toLowerCase())
    ) {
      setPropertyType('all');
    }
  }, [propertyTypes, propertyType]);

  useEffect(() => {
    if (selectedAmenities.length === 0) return;
    if (amenityOptions.length === 0) {
      setSelectedAmenities([]);
      return;
    }
    const known = new Set(amenityOptions.map((a) => a.toLowerCase()));
    const pruned = selectedAmenities.filter((a) => known.has(a.toLowerCase()));
    if (pruned.length !== selectedAmenities.length) setSelectedAmenities(pruned);
  }, [amenityOptions, selectedAmenities]);

  const { filtered, knownOccupiedForNights } = useMemo(() => {
    let knownOccupied = 0;
    let list = stays.filter((s) => {
      const agg = reviewAggregates.get(s.id);
      if (
        !stayMatchesCatalogFilters(s, {
          q,
          destinationId: selectedDestination,
          destinationOptions,
          guests,
          propertyType,
          price: priceRange,
          amenities: selectedAmenities,
          rating: ratingFilter,
          ratingScore: agg && agg.count > 0 ? agg.rating : null,
        })
      ) {
        return false;
      }
      const extras = parseListingExtras(s.listingExtras);
      if (dateFilterActive) {
        const requestedNights = nightsOccupiedByStay(checkIn, checkOut).length;
        const minN = extras.stay?.minNights ?? 1;
        if (requestedNights < minN) return false;
      }
      if (dateFilterActive) {
        // While occupancy for the new range loads, keep catalog matches visible so
        // auto-apply does not blank the grid (Search-click illusion).
        if (occupancyForActiveBrowse == null) return true;
        const pack = occupancyForActiveBrowse[s.id];
        // Phase 1193: missing occupancy row → exclude (do not invent open nights).
        if (!pack) return false;
        if (!stayAvailableForRequestedNights(checkIn, checkOut, pack.ranges)) {
          knownOccupied += 1;
          return false;
        }
        const blocked = new Set(pack.blockedNights);
        if (nightsOccupiedByStay(checkIn, checkOut).some((n) => blocked.has(n))) {
          knownOccupied += 1;
          return false;
        }
      }
      return true;
    });
    if (sortBy === 'price-asc') list = [...list].sort((a, b) => listingBrowseAmount(a) - listingBrowseAmount(b));
    else if (sortBy === 'price-desc') list = [...list].sort((a, b) => listingBrowseAmount(b) - listingBrowseAmount(a));
    else if (sortBy === 'rating') {
      list = [...list].sort((a, b) => {
        const ar = reviewAggregates.get(a.id);
        const br = reviewAggregates.get(b.id);
        const as = ar && ar.count > 0 ? ar.rating : -1;
        const bs = br && br.count > 0 ? br.rating : -1;
        return bs - as;
      });
    }
    return { filtered: list, knownOccupiedForNights: knownOccupied };
  }, [
    stays,
    q,
    selectedDestination,
    destinationOptions,
    guests,
    propertyType,
    priceRange,
    selectedAmenities,
    ratingFilter,
    dateFilterActive,
    occupancyForActiveBrowse,
    checkIn,
    checkOut,
    sortBy,
    reviewAggregates,
  ]);

  const matchingExceptOccupancyCount = useMemo(() => {
    if (!dateFilterActive) return 0;
    return stays.filter((s) => {
      const agg = reviewAggregates.get(s.id);
      if (
        !stayMatchesCatalogFilters(s, {
          q,
          destinationId: selectedDestination,
          destinationOptions,
          guests,
          propertyType,
          price: priceRange,
          amenities: selectedAmenities,
          rating: ratingFilter,
          ratingScore: agg && agg.count > 0 ? agg.rating : null,
        })
      ) {
        return false;
      }
      const extras = parseListingExtras(s.listingExtras);
      const requestedNights = nightsOccupiedByStay(checkIn, checkOut).length;
      const minN = extras.stay?.minNights ?? 1;
      if (requestedNights < minN) return false;
      return true;
    }).length;
  }, [
    stays,
    q,
    selectedDestination,
    destinationOptions,
    guests,
    propertyType,
    priceRange,
    selectedAmenities,
    ratingFilter,
    dateFilterActive,
    checkIn,
    checkOut,
    reviewAggregates,
  ]);

  // Phase 1194: “Fully booked” only when known night conflicts — not all-unknown excludes (1193).
  const emptyDueToOccupiedNights =
    filtered.length === 0 &&
    dateFilterActive &&
    occupancyForActiveBrowse != null &&
    matchingExceptOccupancyCount > 0 &&
    knownOccupiedForNights > 0;

  const waitingOnOccupancy =
    dateFilterActive &&
    isSupabaseConfigured() &&
    stays.length > 0 &&
    Boolean(occupancyBrowseKey) &&
    !occupancyError &&
    (occupancyLoading ||
      occupiedByListing === null ||
      occupancyLoadedForBrowseKey !== occupancyBrowseKey);

  const searchValues: MarketplaceSearchValues = useMemo(
    () => ({
      where: marketplaceWhereDisplay(draftWhere, selectedDestination, destinationOptions),
      date: draftCheckIn,
      checkout: draftCheckOut,
      guests: draftGuests,
    }),
    [draftWhere, selectedDestination, destinationOptions, draftCheckIn, draftCheckOut, draftGuests]
  );

  const mobileSearchSummary = useMemo(() => {
    const where =
      marketplaceWhereDisplay(draftWhere, selectedDestination, destinationOptions).trim() || 'Anywhere';
    let whenLabel = 'Any dates';
    if (draftCheckIn && draftCheckOut) whenLabel = `${formatStayNightHuman(draftCheckIn)} → ${formatStayNightHuman(draftCheckOut)}`;
    else if (draftCheckIn) whenLabel = formatStayNightHuman(draftCheckIn);
    const guestN = Number.parseInt(draftGuests, 10);
    const whoLabel = draftGuests.trim() ? `${draftGuests} ${guestN === 1 ? 'guest' : 'guests'}` : 'Add guests';
    return { where, whenLabel, whoLabel };
  }, [draftWhere, selectedDestination, destinationOptions, draftCheckIn, draftCheckOut, draftGuests]);

  const extraFilterCount =
    (selectedDestination !== 'all' ? 1 : 0) +
    (propertyType !== 'all' && propertyType ? 1 : 0) +
    (priceRange !== 'all' ? 1 : 0) +
    selectedAmenities.length +
    (ratingFilter !== 'all' ? 1 : 0);

  const hasActiveFilters = Boolean(q.trim() || checkIn || checkOut || guests) || extraFilterCount > 0;

  const clearAllFilters = () => {
    setQ('');
    setDraftWhere('');
    setSelectedDestination('all');
    setCheckIn('');
    setDraftCheckIn('');
    setCheckOut('');
    setDraftCheckOut('');
    setGuests('');
    setDraftGuests('');
    setPropertyType('all');
    setPriceRange('all');
    setSelectedAmenities([]);
    setRatingFilter('all');
    setSortBy('recommended');
  };

  const toggleAmenity = (label: string) => {
    setSelectedAmenities((prev) => (prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]));
  };

  const destLabel =
    selectedDestination !== 'all'
      ? destinationOptions.find((c) => c.id === selectedDestination)?.label ?? selectedDestination
      : q.trim() || null;
  const resultTitle = catalogLoading ? (
    <span aria-live="polite">Loading stays</span>
  ) : (
    browseResultsHeading('stays', destLabel)
  );
  const resultCount = catalogLoading
    ? null
    : `${browseResultsCountLabel('stays', filtered.length)}${waitingOnOccupancy ? ' · Updating…' : ''}`;
  const showSort = filtered.length > 1;
  const showRatingFilter = stays.some((stay) => {
    if (isSupabaseListingId(stay.id)) {
      const agg = reviewAggregates.get(stay.id);
      return Boolean(agg && agg.count > 0);
    }
    return stay.reviews > 0 && stay.rating > 0;
  });

  useEffect(() => {
    if (!showRatingFilter && ratingFilter !== 'all') setRatingFilter('all');
  }, [showRatingFilter, ratingFilter]);

  const filterPanel = (
    <>
      {propertyTypes.length > 0 ? (
        <MarketplaceFilterSection title="Property type">
          <MarketplaceFilterChipRow>
            <MarketplaceFilterChip pressed={propertyType === 'all'} onClick={() => setPropertyType('all')}>
              All
            </MarketplaceFilterChip>
            {propertyTypes.map((type) => (
              <MarketplaceFilterChip
                key={type}
                pressed={propertyType.toLowerCase() === type.toLowerCase()}
                onClick={() => setPropertyType(type)}
              >
                {type}
              </MarketplaceFilterChip>
            ))}
          </MarketplaceFilterChipRow>
        </MarketplaceFilterSection>
      ) : null}
      <MarketplaceFilterSection
        title="Price"
        hint={!catalogCurrency ? 'Nightly amounts in each stay’s own currency' : 'Per night'}
      >
        <MarketplaceFilterChipRow>
          {priceChips.map((chip) => (
            <MarketplaceFilterChip
              key={chip.id}
              pressed={priceRange === chip.id}
              onClick={() => setPriceRange(chip.id)}
            >
              {chip.label}
            </MarketplaceFilterChip>
          ))}
        </MarketplaceFilterChipRow>
      </MarketplaceFilterSection>
      {showRatingFilter ? (
      <MarketplaceFilterSection title="Rating">
        <MarketplaceFilterChipRow>
          {RATING_FILTER_CHIPS.map((chip) => (
            <MarketplaceFilterChip
              key={chip.id}
              pressed={ratingFilter === chip.id}
              onClick={() => setRatingFilter(chip.id)}
            >
              {chip.label}
            </MarketplaceFilterChip>
          ))}
        </MarketplaceFilterChipRow>
      </MarketplaceFilterSection>
      ) : null}
      {amenityOptions.length > 0 ? (
        <MarketplaceFilterSection title="Amenities">
          <MarketplaceFilterChipRow>
            {amenityOptions.map((amenity) => (
              <MarketplaceFilterChip
                key={amenity}
                pressed={selectedAmenities.includes(amenity)}
                onClick={() => toggleAmenity(amenity)}
              >
                {amenity}
              </MarketplaceFilterChip>
            ))}
          </MarketplaceFilterChipRow>
        </MarketplaceFilterSection>
      ) : null}
    </>
  );

  const sortControl = showSort ? (
    <MarketplaceSortSelect
      value={sortBy}
      onChange={(v) => setSortBy(parseMarketplaceSort(v) === 'duration' ? 'recommended' : parseMarketplaceSort(v))}
      options={STAY_SORT_OPTIONS.filter((opt) => opt.id !== 'rating' || showRatingFilter)}
    />
  ) : null;

  const typeSummary = propertyType !== 'all' && propertyType ? propertyType : null;
  const priceSummary = priceRange !== 'all' ? priceChips.find((c) => c.id === priceRange)?.label ?? priceRange : null;
  const ratingSummary =
    ratingFilter !== 'all' ? RATING_FILTER_CHIPS.find((c) => c.id === ratingFilter)?.label ?? ratingFilter : null;
  const amenitiesSummary =
    selectedAmenities.length > 0
      ? selectedAmenities.length === 1
        ? selectedAmenities[0]
        : `${selectedAmenities.length} selected`
      : null;

  const desktopFilters = (
    <MarketplaceSecondaryFilterRow sortControl={sortControl}>
      {propertyTypes.length > 0 ? (
        <MarketplaceFilterMenu label="Type" closeOnSelect summary={typeSummary} active={Boolean(typeSummary)}>
          <MarketplaceFilterChipRow>
            <MarketplaceFilterChip pressed={propertyType === 'all'} onClick={() => setPropertyType('all')}>
              All
            </MarketplaceFilterChip>
            {propertyTypes.map((type) => (
              <MarketplaceFilterChip
                key={type}
                pressed={propertyType.toLowerCase() === type.toLowerCase()}
                onClick={() => setPropertyType(type)}
              >
                {type}
              </MarketplaceFilterChip>
            ))}
          </MarketplaceFilterChipRow>
        </MarketplaceFilterMenu>
      ) : null}
      <MarketplaceFilterMenu label="Price" closeOnSelect summary={priceSummary} active={priceRange !== 'all'}>
        <MarketplaceFilterChipRow>
          {priceChips.map((chip) => (
            <MarketplaceFilterChip
              key={chip.id}
              pressed={priceRange === chip.id}
              onClick={() => setPriceRange(chip.id)}
            >
              {chip.label}
            </MarketplaceFilterChip>
          ))}
        </MarketplaceFilterChipRow>
      </MarketplaceFilterMenu>
      {showRatingFilter ? (
      <MarketplaceFilterMenu label="Rating" closeOnSelect summary={ratingSummary} active={ratingFilter !== 'all'}>
        <MarketplaceFilterChipRow>
          {RATING_FILTER_CHIPS.map((chip) => (
            <MarketplaceFilterChip
              key={chip.id}
              pressed={ratingFilter === chip.id}
              onClick={() => setRatingFilter(chip.id)}
            >
              {chip.label}
            </MarketplaceFilterChip>
          ))}
        </MarketplaceFilterChipRow>
      </MarketplaceFilterMenu>
      ) : null}
      {amenityOptions.length > 0 ? (
        <MarketplaceFilterMenu
          label="Amenities"
          summary={amenitiesSummary}
          active={selectedAmenities.length > 0}
        >
          <MarketplaceFilterChipRow>
            {amenityOptions.map((amenity) => (
              <MarketplaceFilterChip
                key={amenity}
                pressed={selectedAmenities.includes(amenity)}
                onClick={() => toggleAmenity(amenity)}
              >
                {amenity}
              </MarketplaceFilterChip>
            ))}
          </MarketplaceFilterChipRow>
        </MarketplaceFilterMenu>
      ) : null}
    </MarketplaceSecondaryFilterRow>
  );

  return (
    <>
      <MarketplaceBrowseShell
        headingId="stays-heading"
        resultTitle={resultTitle}
        resultCount={resultCount}
        search={
          <MarketplaceSearchPill
            family="stays"
            compact
            values={searchValues}
            onChange={patchDraftSearch}
            onSubmit={(e) => {
              e.preventDefault();
              applyPrimarySearch();
            }}
            idPrefix="stays"
            trailing={
              <button
                type="submit"
                className="tv-browse-search-btn"
              >
                <Search className="h-4 w-4" aria-hidden />
                Search
              </button>
            }
          />
        }
        mobileSearch={
          <MarketplaceMobileSearchTrigger
            where={mobileSearchSummary.where}
            whenLabel={mobileSearchSummary.whenLabel}
            whoLabel={mobileSearchSummary.whoLabel}
            onClick={() => setMobileSearchOpen(true)}
            expanded={mobileSearchOpen}
            controlsId="stays-mobile-search-dialog"
          />
        }
        filterCount={extraFilterCount}
        filtersOpen={mobileFiltersOpen}
        onOpenFilters={() => setMobileFiltersOpen(true)}
        onCloseFilters={closeMobileFilters}
        filterSheetRef={filterSheetRef}
        filterPanel={filterPanel}
        desktopFilters={desktopFilters}
        filterFooter={
          <>
            {extraFilterCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setPropertyType('all');
                  setPriceRange('all');
                  setSelectedAmenities([]);
                  setRatingFilter('all');
                  setMobileFiltersOpen(false);
                }}
                className="tv-btn-secondary flex-1"
              >
                Clear
              </button>
            ) : null}
            <button type="button" onClick={closeMobileFilters} className="tv-btn-primary flex-1">
              Show results
            </button>
          </>
        }
        sortControl={sortControl}
        activeChips={
          hasActiveFilters ? (
            <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Active filters">
              {q.trim() ? (
                <MarketplaceActiveChip
                  label={`“${q.trim().slice(0, 36)}${q.trim().length > 36 ? '…' : ''}”`}
                  onRemove={() => {
                    setQ('');
                    setDraftWhere('');
                  }}
                />
              ) : null}
              {checkIn ? (
                <MarketplaceActiveChip
                  label={`In ${formatStayNightHuman(checkIn)}`}
                  onRemove={() => {
                    setCheckIn('');
                    setDraftCheckIn('');
                    setCheckOut('');
                    setDraftCheckOut('');
                  }}
                />
              ) : null}
              {checkOut ? (
                <MarketplaceActiveChip
                  label={`Out ${formatStayNightHuman(checkOut)}`}
                  onRemove={() => {
                    setCheckOut('');
                    setDraftCheckOut('');
                  }}
                />
              ) : null}
              {guests ? (
                <MarketplaceActiveChip
                  label={`${guests} ${guests === '1' ? 'guest' : 'guests'}`}
                  onRemove={() => {
                    setGuests('');
                    setDraftGuests('');
                  }}
                />
              ) : null}
              {propertyType !== 'all' && propertyType ? (
                <MarketplaceActiveChip label={propertyType} onRemove={() => setPropertyType('all')} />
              ) : null}
              {priceRange !== 'all' ? (
                <MarketplaceActiveChip
                  label={priceChips.find((c) => c.id === priceRange)?.label ?? priceRange}
                  onRemove={() => setPriceRange('all')}
                />
              ) : null}
              {selectedAmenities.map((amenity) => (
                <MarketplaceActiveChip key={amenity} label={amenity} onRemove={() => toggleAmenity(amenity)} />
              ))}
              {ratingFilter !== 'all' ? (
                <MarketplaceActiveChip
                  label={RATING_FILTER_CHIPS.find((c) => c.id === ratingFilter)?.label ?? ratingFilter}
                  onRemove={() => setRatingFilter('all')}
                />
              ) : null}
              <button
                type="button"
                onClick={clearAllFilters}
                className="lux-flat rounded-full bg-finland px-3 py-1.5 text-xs font-semibold text-white shadow-sm ring-1 ring-finland/30"
              >
                Clear all
              </button>
            </div>
          ) : null
        }
      >
        {paymentBanner === 'cancelled' ? (
          <div className="mb-5 max-w-xl">
            <NoticeCallout title="Checkout cancelled" tone="warn">
              {STRIPE_CHECKOUT_CANCELLED_STAY_COPY}
            </NoticeCallout>
          </div>
        ) : null}
        {error && !searchPreview ? (
          <ErrorState
            className="mb-6"
            title="Stays unavailable"
            body={userFacingError(error, USER_ERROR.stays)}
            retry={{ onClick: () => reload() }}
            extra={
              <a href="/contact" className="tv-btn-ghost inline-flex">
                Contact support
              </a>
            }
          />
        ) : null}
        {occupancyError && dateFilterActive ? (
          <ErrorState
            className="mb-6"
            title="Capacity unavailable"
            body={occupancyError}
            retry={{ onClick: () => reloadStayBrowseOccupancy() }}
            extra={
              <a href="/contact" className="tv-btn-ghost inline-flex">
                Contact support
              </a>
            }
          />
        ) : null}
        {catalogLoading ? (
          <SkeletonCardGrid count={6} />
        ) : occupancyError && dateFilterActive && occupancyLoadedForBrowseKey !== occupancyBrowseKey ? null : filtered.length > 0 ? (
          <div className={marketplaceResultsGridClass(filtered.length)}>
            {filtered.map((item, index) => {
              const guestN = Number.parseInt(guests, 10) || 1;
              const stayQuote =
                checkIn && checkOut
                  ? quoteStayNights({ tour: item, checkIn, checkOut, guests: guestN })
                  : null;
              return (
                <PublicListingBrowseCard
                  key={item.id}
                  tour={item}
                  index={index}
                  onSelect={() => onStaySelect(item)}
                  discountsByListing={discountsForDisplayedCatalog}
                  reviewAggregate={reviewAggregates.get(item.id)}
                  tagLabels={{}}
                  showTagPills={false}
                  size="compact"
                  layout={filtered.length === 1 ? 'featured' : 'grid'}
                  stayDatesSelected={dateFilterActive}
                  stayStayTotal={
                    stayQuote?.ok
                      ? { nights: stayQuote.nights, total: stayQuote.totalAmount, currency: stayQuote.currency }
                      : null
                  }
                  wishlist={
                    wishlist.enabled && wishlist.heartsKnown
                      ? {
                          saved: wishlist.isSaved(item.id),
                          busy: wishlist.busyId === item.id,
                          onToggle: () => wishlist.toggle(item.id),
                        }
                      : null
                  }
                />
              );
            })}
          </div>
        ) : error || (occupancyError && dateFilterActive) ? null : (
          <div className="rounded-2xl bg-paper-raised px-6 py-2 shadow-soft ring-1 ring-black/[0.06] sm:px-8">
            {stays.length === 0 ? (
              <EmptyState
                className="py-8 sm:py-10 max-w-lg"
                icon={Compass}
                title="No stays published yet"
                body="Stays will appear here when operators publish them."
                action={
                  <div className="flex flex-wrap gap-2">
                    {/* Phase 1694: traveler escapes when the catalog is empty. */}
                    <button type="button" onClick={() => onNavigate?.('home')} className="tv-btn-primary">
                      Explore other destinations
                    </button>
                    <button type="button" onClick={() => onNavigate?.('packages')} className="tv-btn-ghost">
                      Browse tours
                    </button>
                  </div>
                }
              />
            ) : (
              <EmptyState
                className="py-8 sm:py-10 max-w-lg"
                icon={Search}
                title={emptyDueToOccupiedNights ? 'Fully booked for those nights' : browseFilteredEmptyTitle('stays')}
                body={
                  emptyDueToOccupiedNights
                    ? 'Stays that match your other filters are occupied or blocked for those nights. Try other dates or clear filters.'
                    : dateFilterActive
                      ? 'No stays are free for those nights — or the stay has a longer minimum. Try other dates or clear filters.'
                      : destLabel &&
                          propertyType === 'all' &&
                          priceRange === 'all' &&
                          selectedAmenities.length === 0 &&
                          ratingFilter === 'all' &&
                          !dateFilterActive &&
                          !guests
                        ? browseEmptyDestinationBody(destLabel)
                        : browseFilteredEmptyBody()
                }
                action={
                  emptyDueToOccupiedNights || dateFilterActive ? (
                    <div className="flex flex-wrap gap-2">
                      {/* Phase 1614: date-first recovery (Tours 1608 parity). */}
                      <button
                        type="button"
                        onClick={() => {
                          setCheckIn('');
                          setCheckOut('');
                          setDraftCheckIn('');
                          setDraftCheckOut('');
                        }}
                        className="tv-btn-primary"
                      >
                        Change dates
                      </button>
                      {hasActiveFilters ? (
                        <button type="button" onClick={clearAllFilters} className="tv-btn-ghost">
                          Clear filters
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {hasActiveFilters ? (
                        <button type="button" onClick={clearAllFilters} className="tv-btn-primary">
                          Clear filters
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="tv-btn-secondary"
                        onClick={() => {
                          if (window.matchMedia('(max-width: 1023px)').matches) setMobileSearchOpen(true);
                          else document.getElementById('stays-date')?.focus();
                        }}
                      >
                        Change dates
                      </button>
                      <button type="button" className="tv-btn-ghost" onClick={() => onNavigate?.('home')}>
                        Explore other destinations
                      </button>
                    </div>
                  )
                }
              />
            )}
          </div>
        )}
      </MarketplaceBrowseShell>

      {mobileSearchOpen ? (
        <div ref={mobileSearchSheetRef} className="tv-sheet-overlay lg:hidden">
          <button type="button" tabIndex={-1} className="absolute inset-0" aria-label="Close search" onClick={closeMobileSearch} />
          <aside
            id="stays-mobile-search-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="stays-mobile-search-title"
            className="tv-sheet-panel relative flex max-h-[min(92dvh,40rem)] flex-col overflow-hidden motion-safe:animate-slide-up"
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <p className="tv-eyebrow">Search</p>
                {/* Phase 1639: match Tours mobile search sheet title scale. */}
                <h2 id="stays-mobile-search-title" className="tv-page-title mt-1">
                  Find a stay
                </h2>
              </div>
              <button
                type="button"
                onClick={closeMobileSearch}
                className="lux-tap-target inline-flex min-h-11 min-w-11 items-center justify-center p-2 -mr-1"
                aria-label="Close"
              >
                <X className="w-5 h-5" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto space-y-1 rounded-2xl bg-black/[0.02] p-1 ring-1 ring-black/[0.04]">
              <MarketplaceSearchFields
                family="stays"
                values={searchValues}
                onChange={patchDraftSearch}
                idPrefix="stays-sheet"
                stacked
              />
            </div>
            <div className="mt-5 flex gap-2 shrink-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              {/* Phase 1693: Home sheet safe-area parity on Stays mobile search actions. */}
              {draftWhere.trim() ||
              draftCheckIn ||
              draftCheckOut ||
              draftGuests ||
              selectedDestination !== 'all' ||
              q.trim() ||
              checkIn ||
              checkOut ||
              guests ? (
                <button
                  type="button"
                  onClick={() => {
                    setDraftWhere('');
                    setDraftCheckIn('');
                    setDraftCheckOut('');
                    setDraftGuests('');
                    setSelectedDestination('all');
                    setQ('');
                    setCheckIn('');
                    setCheckOut('');
                    setGuests('');
                  }}
                  className="tv-btn-secondary flex-1"
                >
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  applyPrimarySearch();
                  closeMobileSearch();
                }}
                className="tv-btn-primary flex-1"
              >
                Done
              </button>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
