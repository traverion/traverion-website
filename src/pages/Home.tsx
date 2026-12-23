import { ArrowRight, MapPin, Receipt, Search, ShieldCheck } from 'lucide-react';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { getAllListings } from '../data/listings';
import { filterCatalogByFamily, listingIsFamily } from '../lib/inventory';
import { DestinationCoverImage } from '../components/DestinationCoverImage';
import { useDestinationProfiles } from '../hooks/useDestinationProfiles';
import { destinationProfileBySlug } from '../lib/destination-profiles';
import { getDestinationPlacesFromListings } from '../lib/destination-discovery';
import { homepageDestinationPlaces, sharedListingCity } from '../lib/homeDestinationDiscovery';
import { buildHomePreviewCatalog, readHomePreviewMode } from '../lib/homePreviewCatalog';
import {
  buildCardPreviewCatalog,
  buildCardPreviewDiscounts,
  buildCardPreviewReviews,
  readCardPreviewMode,
} from '../lib/cardPreviewCatalog';
import { isSupabaseConfigured } from '../lib/supabase';
import { usePublishedSupplierListings } from '../hooks/usePublishedSupplierListings';
import { TourPackage } from '../types/tour';
import { fetchDiscountsByListingIds } from '../data/supabase-discounts';
import { getReviewAggregatesForListingIds } from '../data/supabase-reviews';
import { isSupabaseListingId } from '../lib/discount-display';
import { PublicListingBrowseCard } from '../components/PublicListingBrowseCard';
import { normalizeRentalDetails, rentalListingOffersUnit } from '../lib/rental-details';
import { rentalCategoryTitle, rentalFromPrice } from '../lib/rental-presentation';
import type { RentalDetails } from '../types/rental';
import {
  MarketplaceSearchFields,
  MarketplaceSearchStack,
} from '../components/marketplace/MarketplaceSearchBar';
import {
  failCloseOrphanStayCheckout,
  HOME_DISCOVERY_GRID_CLASS,
} from '../lib/marketplaceBrowse';
import { listingHasUpcomingBookableSeason } from '../lib/booking-quote';
import { useTravelerWishlist } from '../hooks/useTravelerWishlist';
import ErrorState from '../components/ErrorState';
import { SkeletonCard, SkeletonPlaceGrid } from '../components/ui/Skeleton';
import { USER_ERROR, userFacingError } from '../lib/userFacingError';
import { HERO_IMG } from '../lib/heroImages';
import { assignUniqueDestinationCovers } from '../lib/destinationCover';
import { prefetchDestinationPage, prefetchPackagesPage, prefetchRentalsPage, prefetchStaysPage } from '../lib/routePrefetch';
import { addCalendarDays } from '../lib/stayOccupancy';
import {
  recordTravelerInterest,
  readTravelerInterestSignals,
  scoreListingFromInterest,
  sortListingsByInterest,
  type TravelerInterestSignal,
} from '../lib/traveler-interest';

const TAG_LABELS: Record<string, string> = {
  'free-cancellation': 'Free cancellation',
  'small-group': 'Small group',
  'pickup-available': 'Pickup',
  'mobile-ticket': 'Mobile ticket',
};

const MAX_RESULTS_HOME = 12;
const MAX_RENTALS_HOME = 8;

function rentalDurationBrowseMeta(rental: RentalDetails): string {
  const hour = rentalListingOffersUnit(rental, 'hour');
  const day = rentalListingOffersUnit(rental, 'day');
  if (hour && day) return 'Daily or hourly';
  if (hour) return 'Hourly';
  return 'Daily';
}

interface HomeProps {
  onTourSelect: (tour: TourPackage) => void;
  onNavigate?: (page: string) => void;
}

export default function Home({ onTourSelect, onNavigate }: HomeProps) {
  const previewMode = readHomePreviewMode();
  const cardPreview = readCardPreviewMode();
  const previewCatalog = cardPreview
    ? buildCardPreviewCatalog()
    : previewMode
      ? buildHomePreviewCatalog(previewMode)
      : null;
  const previewDiscounts = cardPreview ? buildCardPreviewDiscounts() : null;
  const previewReviews = cardPreview ? buildCardPreviewReviews() : null;
  const { listings: supplierListings, error: liveListingsError, reload: reloadCatalog } = usePublishedSupplierListings({
    emptyOnFirstError: false,
  });
  const listingsError = previewCatalog ? null : liveListingsError;
  const catalogLoading =
    !previewCatalog && isSupabaseConfigured() && supplierListings === null && !listingsError;
  const [searchTerm, setSearchTerm] = useState('');
  const [when, setWhen] = useState('');
  const [checkout, setCheckout] = useState('');
  const [who, setWho] = useState('');
  const [discountsByListing, setDiscountsByListing] = useState<Map<
    string,
    import('../data/supabase-discounts').ListingDiscount[]
  > | null>(null);
  const [discountsLoadedForKey, setDiscountsLoadedForKey] = useState<string | null>(null);
  const discountsLoadGenRef = useRef(0);
  const [reviewAggregates, setReviewAggregates] = useState<Map<string, { rating: number; count: number }>>(
    () => new Map()
  );

  const catalogBase = useMemo(() => {
    if (previewCatalog) return [...previewCatalog];
    if (isSupabaseConfigured()) {
      // Phase 1356: never invent Home catalog from localStorage when live fetch is null/failed.
      if (supplierListings !== null) return [...supplierListings];
      return [];
    }
    return getAllListings({ includeSeed: false, includeHolidayPackages: false });
  }, [previewCatalog, supplierListings]);

  const allListings = useMemo(
    () =>
      filterCatalogByFamily(catalogBase, 'tour').filter((t) =>
        // Phase 1264: hide season-ended tours (Packages/destination 1260/1263 parity).
        listingHasUpcomingBookableSeason(t)
      ),
    [catalogBase]
  );
  const stayListings = useMemo(() => filterCatalogByFamily(catalogBase, 'stay'), [catalogBase]);
  /** Published rentals with a valid option starting price — never drafts or unpriced options. */
  const homeRentalRows = useMemo(() => {
    const rows: { listing: TourPackage; rental: RentalDetails }[] = [];
    for (const listing of filterCatalogByFamily(catalogBase, 'rental')) {
      const rental =
        normalizeRentalDetails(listing.listingExtras?.rental) ??
        normalizeRentalDetails(listing.listingExtras);
      if (!rental || !rentalFromPrice(rental)) continue;
      rows.push({ listing, rental });
    }
    return rows;
  }, [catalogBase]);
  const [searchFamily, setSearchFamily] = useState<'tours' | 'stays' | 'rentals'>('tours');
  const wishlist = useTravelerWishlist();

  const destinationProfiles = useDestinationProfiles();
  const placeChips = useMemo(() => {
    return homepageDestinationPlaces(
      getDestinationPlacesFromListings([
        ...allListings,
        ...stayListings,
        ...homeRentalRows.map((row) => row.listing),
      ])
    );
  }, [allListings, stayListings, homeRentalRows]);
  const destinationCovers = useMemo(
    () =>
      assignUniqueDestinationCovers(
        placeChips.map((place) => ({
          id: place.id,
          candidates: place.listingImages,
          managedCover: destinationProfileBySlug(destinationProfiles, place.id)?.coverImageUrl,
        }))
      ),
    [placeChips, destinationProfiles]
  );

  const [interestSignals, setInterestSignals] = useState<TravelerInterestSignal[]>([]);
  useEffect(() => {
    setInterestSignals(readTravelerInterestSignals());
  }, []);

  const openListing = useCallback(
    (tour: TourPackage) => {
      const family = listingIsFamily(tour, 'stay')
        ? 'stay'
        : listingIsFamily(tour, 'rental')
          ? 'rental'
          : 'tour';
      recordTravelerInterest({ kind: 'listing_view', key: tour.id, family });
      if (tour.city) {
        recordTravelerInterest({ kind: 'destination_view', key: tour.city, family: 'destination' });
      }
      void import('../lib/listing-traffic').then(({ trackListingTraffic }) => {
        trackListingTraffic(tour.id, 'impression');
      });
      setInterestSignals(readTravelerInterestSignals());
      onTourSelect(tour);
    },
    [onTourSelect]
  );

  const displayedListings = useMemo(() => {
    const ranked = sortListingsByInterest(allListings, (item) =>
      scoreListingFromInterest({
        listingId: item.id,
        city: item.city,
        country: item.country,
        destination: item.destination,
        family: 'tour',
        signals: interestSignals,
      })
    );
    return ranked.slice(0, MAX_RESULTS_HOME);
  }, [allListings, interestSignals]);
  const toursCity = sharedListingCity(allListings);
  const toursSectionTitle = toursCity ? `Experiences in ${toursCity}` : 'Experiences';
  const showAllTours = allListings.length > displayedListings.length;
  const displayedStayListings = useMemo(() => {
    const ranked = sortListingsByInterest(stayListings, (item) =>
      scoreListingFromInterest({
        listingId: item.id,
        city: item.city,
        country: item.country,
        destination: item.destination,
        family: 'stay',
        signals: interestSignals,
      })
    );
    const seen = new Set(displayedListings.map((item) => item.id));
    return ranked.filter((item) => !seen.has(item.id)).slice(0, 8);
  }, [stayListings, interestSignals, displayedListings]);
  const staysCity = sharedListingCity(stayListings);
  const staysSectionTitle = staysCity ? `Stays in ${staysCity}` : 'Stays';
  const showAllStays = stayListings.length > displayedStayListings.length;
  const displayedRentalRows = useMemo(() => {
    const byId = new Map(homeRentalRows.map((row) => [row.listing.id, row]));
    const ranked = sortListingsByInterest(
      homeRentalRows.map((row) => row.listing),
      (item) =>
        scoreListingFromInterest({
          listingId: item.id,
          city: item.city,
          country: item.country,
          destination: item.destination,
          family: 'rental',
          signals: interestSignals,
        })
    );
    const seen = new Set([
      ...displayedListings.map((item) => item.id),
      ...displayedStayListings.map((item) => item.id),
    ]);
    return ranked
      .filter((listing) => !seen.has(listing.id))
      .slice(0, MAX_RENTALS_HOME)
      .map((listing) => byId.get(listing.id))
      .filter((row): row is { listing: TourPackage; rental: RentalDetails } => Boolean(row));
  }, [homeRentalRows, interestSignals, displayedListings, displayedStayListings]);
  const rentalsCity = sharedListingCity(homeRentalRows.map((row) => row.listing));
  const rentalsSectionTitle = rentalsCity ? `Rentals in ${rentalsCity}` : 'Rentals';
  const showAllRentals = homeRentalRows.length > displayedRentalRows.length;

  const displayedIds = useMemo(() => {
    const tourIds = displayedListings.map((t) => t.id).filter(isSupabaseListingId);
    const stayIds = displayedStayListings.map((t) => t.id).filter(isSupabaseListingId);
    const rentalIds = displayedRentalRows.map((row) => row.listing.id).filter(isSupabaseListingId);
    return [...new Set([...tourIds, ...stayIds, ...rentalIds])];
  }, [displayedListings, displayedStayListings, displayedRentalRows]);
  const displayedIdsKey = useMemo(() => displayedIds.join(','), [displayedIds]);
  const discountsForDisplayedCatalog = previewDiscounts
    ? previewDiscounts
    : discountsLoadedForKey === displayedIdsKey
      ? discountsByListing
      : null;

  useEffect(() => {
    if (!isSupabaseConfigured() || !displayedIdsKey) {
      setDiscountsByListing(null);
      setDiscountsLoadedForKey(null);
      setReviewAggregates(new Map());
      return;
    }
    const ids = displayedIdsKey.split(',');
    const keyAtStart = displayedIdsKey;
    const gen = ++discountsLoadGenRef.current;
    setDiscountsByListing(null);
    setDiscountsLoadedForKey(null);
    let cancelled = false;
    // Phase 1193: decouple offers vs reviews — one RPC failure must not block the other.
    void fetchDiscountsByListingIds(ids)
      .then((discounts) => {
        if (cancelled || gen !== discountsLoadGenRef.current) return;
        setDiscountsByListing(discounts);
        setDiscountsLoadedForKey(keyAtStart);
      })
      .catch(() => {
        // Phase 1151: empty map → honest list From (not endless "Checking offers…").
        if (cancelled || gen !== discountsLoadGenRef.current) return;
        setDiscountsByListing(new Map());
        setDiscountsLoadedForKey(keyAtStart);
      });
    void getReviewAggregatesForListingIds(ids)
      .then((reviews) => {
        if (!cancelled) setReviewAggregates(reviews);
      })
      .catch(() => {
        // Clear stale stars for this id set — do not invent empty ratings per listing.
        if (!cancelled) setReviewAggregates(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [displayedIdsKey]);

  const goToPackages = (extra?: { q?: string; destination?: string; date?: string; guests?: string }) => {
    if (!onNavigate) return;
    const params = new URLSearchParams();
    const q = (extra?.q ?? searchTerm).trim();
    const destText = extra?.destination?.trim();
    const date = (extra?.date ?? when).trim();
    const guests = (extra?.guests ?? who).trim();
    if (destText) {
      const match = placeChips.find(
        (p) => p.id === destText || p.label.toLowerCase() === destText.toLowerCase()
      );
      if (match) params.set('destination', match.id);
      else params.set('q', destText);
    } else if (q) {
      params.set('q', q);
    }
    if (date) params.set('date', date);
    if (guests) params.set('guests', guests);
    const query = params.toString();
    window.history.pushState({}, '', query ? `/packages?${query}` : '/packages');
    onNavigate('packages');
  };

  const goToStays = (extra?: { q?: string; date?: string; checkout?: string; guests?: string }) => {
    if (!onNavigate) return;
    const params = new URLSearchParams();
    const q = (extra?.q ?? searchTerm).trim();
    const normalized = failCloseOrphanStayCheckout(extra?.date ?? when, extra?.checkout ?? checkout);
    const date = normalized.checkIn;
    const out = normalized.checkOut;
    const guests = (extra?.guests ?? who).trim();
    if (!date && checkout.trim()) setCheckout('');
    if (q) params.set('q', q);
    if (date) {
      params.set('date', date);
      const nightOut = out && out > date ? out : addCalendarDays(date, 1);
      params.set('checkout', nightOut);
    }
    if (guests) params.set('guests', guests);
    const query = params.toString();
    window.history.pushState({}, '', query ? `/stays?${query}` : '/stays');
    onNavigate('stays');
  };

  const goToRentals = () => {
    if (!onNavigate) return;
    const params = new URLSearchParams();
    const q = searchTerm.trim();
    const date = when.trim();
    const out = checkout.trim();
    if (q) {
      params.set('q', q);
      params.set('destination', q);
    }
    if (date) params.set('date', date);
    if (date && out && out >= date) params.set('checkout', out);
    const query = params.toString();
    window.history.pushState({}, '', query ? `/rentals?${query}` : '/rentals');
    onNavigate('rentals');
  };

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchTerm.trim();
    if (q) {
      recordTravelerInterest({
        kind: 'search',
        key: q,
        family: searchFamily === 'stays' ? 'stay' : searchFamily === 'rentals' ? 'rental' : 'tour',
      });
      setInterestSignals(readTravelerInterestSignals());
    }
    if (searchFamily === 'stays') goToStays();
    else if (searchFamily === 'rentals') goToRentals();
    else goToPackages();
  };

  const familyTabs = (
    <div className="tv-hero-family-tabs" role="tablist" aria-label="What to search">
      <button
        type="button"
        role="tab"
        aria-selected={searchFamily === 'tours'}
        onClick={() => setSearchFamily('tours')}
        className="tv-hero-family-tabs__btn lux-flat"
      >
        Tours
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={searchFamily === 'stays'}
        onClick={() => setSearchFamily('stays')}
        className="tv-hero-family-tabs__btn lux-flat"
      >
        Stays
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={searchFamily === 'rentals'}
        onClick={() => setSearchFamily('rentals')}
        className="tv-hero-family-tabs__btn lux-flat"
      >
        Rentals
      </button>
    </div>
  );

  const searchValues = useMemo(
    () => ({ where: searchTerm, date: when, checkout, guests: who }),
    [searchTerm, when, checkout, who]
  );

  const searchFields = (idPrefix: string, stacked = false) => (
    <MarketplaceSearchFields
      family={searchFamily}
      values={searchValues}
      onChange={(patch) => {
        if (patch.where !== undefined) setSearchTerm(patch.where);
        if (patch.date !== undefined) setWhen(patch.date);
        if (patch.checkout !== undefined) setCheckout(patch.checkout);
        if (patch.guests !== undefined) setWho(patch.guests);
      }}
      idPrefix={idPrefix}
      stacked={stacked}
    />
  );

  return (
    <div className="min-h-screen bg-paper">
      <section className="tv-home-hero tv-page">
        <div className="page-hero-media" aria-hidden>
          <img
            src={HERO_IMG.vacation}
            alt=""
            fetchPriority="high"
            decoding="async"
            loading="eager"
            width={1600}
            height={1067}
          />
        </div>
        <div className="tv-home-hero__veil" aria-hidden />
        <div className="tv-home-hero__content tv-rise tv-content page-hero-content">
          <h1 className="page-hero-title text-white">
            Where to next?
          </h1>
          <p className="page-hero-subtitle">
            Discover and book experiences with local operators.
          </p>

          {/* Mobile: vertical floating search card on the hero */}
          <div className="mx-auto w-full max-w-lg sm:hidden">
            <div className="mb-3 flex justify-center">{familyTabs}</div>
            <div id="home-mobile-search-dialog">
              <MarketplaceSearchStack
                family={searchFamily}
                values={searchValues}
                onChange={(patch) => {
                  if (patch.where !== undefined) setSearchTerm(patch.where);
                  if (patch.date !== undefined) setWhen(patch.date);
                  if (patch.checkout !== undefined) setCheckout(patch.checkout);
                  if (patch.guests !== undefined) setWho(patch.guests);
                }}
                idPrefix="home-mobile"
                onSubmit={submitSearch}
                submitLabel="Search"
                ariaLabel={
                  searchFamily === 'stays' ? 'Search stays' : searchFamily === 'rentals' ? 'Search rentals' : 'Search tours'
                }
                className="text-ink"
              />
            </div>
          </div>

          {/* Desktop: floating pill across the lower hero */}
          <div
            className="mx-auto hidden w-full max-w-5xl space-y-2.5 sm:block"
            onPointerEnter={() =>
              searchFamily === 'stays'
                ? prefetchStaysPage()
                : searchFamily === 'rentals'
                  ? prefetchRentalsPage()
                  : prefetchPackagesPage()
            }
          >
            {familyTabs}
            <form
              onSubmit={submitSearch}
              className={`tv-hero-search grid items-center gap-0 overflow-visible rounded-[1.15rem] bg-white p-1.5 text-ink ${
                searchFamily === 'stays'
                  ? 'grid-cols-[minmax(0,1.2fr)_auto_minmax(0,0.95fr)_auto_minmax(0,0.95fr)_auto_minmax(0,0.85fr)_auto]'
                  : 'grid-cols-[minmax(0,1.4fr)_auto_minmax(0,1.05fr)_auto_minmax(0,0.95fr)_auto]'
              }`}
              aria-label={
                searchFamily === 'stays' ? 'Search stays' : searchFamily === 'rentals' ? 'Search rentals' : 'Search tours'
              }
            >
              {searchFields('home')}
              <button type="submit" className="tv-hero-search-btn lux-flat">
                <Search className="h-4 w-4" aria-hidden />
                Search
              </button>
            </form>
          </div>
        </div>
      </section>

      <section className="tv-section tv-home-destinations">
        <div className="tv-content">
          <div className="tv-home-destinations__intro">
            <h2 className="tv-section-heading">Explore destinations</h2>
          </div>
          {catalogLoading ? (
            <SkeletonPlaceGrid count={6} />
          ) : listingsError ? (
            <ErrorState
              className="py-6"
              title="Destinations unavailable"
              body={userFacingError(listingsError, USER_ERROR.tours)}
              retry={{ onClick: () => reloadCatalog() }}
            />
          ) : placeChips.length === 1 ? (
            (() => {
              const p = placeChips[0];
              const img = destinationCovers.get(p.id) ?? '';
              const fallbacks = p.listingImages;
              return (
                <button
                  type="button"
                  aria-label={p.label}
                  onPointerEnter={prefetchDestinationPage}
                  onClick={() => {
                    recordTravelerInterest({
                      kind: 'destination_view',
                      key: p.label,
                      family: 'destination',
                    });
                    setInterestSignals(readTravelerInterestSignals());
                    if (onNavigate) onNavigate(`destinations/${p.id}`);
                    else goToPackages({ destination: p.id });
                  }}
                  className="tv-dest-editorial lux-flat focus-visible:ring-2 focus-visible:ring-finland focus-visible:ring-offset-2"
                >
                  <DestinationCoverImage src={img} fallbacks={fallbacks} label={p.label} />
                  <span className="tv-dest-editorial__copy">
                    <span className="tv-dest-editorial__name">{p.label}</span>
                    {p.country && p.country !== p.label ? (
                      <span className="tv-dest-editorial__meta">{p.country}</span>
                    ) : null}
                  </span>
                </button>
              );
            })()
          ) : placeChips.length > 1 ? (
            <div className="tv-dest-grid" data-count={placeChips.length}>
              {placeChips.map((p) => {
                const img = destinationCovers.get(p.id) ?? '';
                const usedElsewhere = new Set(
                  [...destinationCovers.entries()]
                    .filter(([id, src]) => id !== p.id && src)
                    .map(([, src]) => src)
                );
                const fallbacks = p.listingImages.filter((url) => url === img || !usedElsewhere.has(url));
                return (
                  <button
                    key={`${p.kind}-${p.id}`}
                    type="button"
                    aria-label={p.label}
                    onPointerEnter={prefetchDestinationPage}
                    onClick={() => {
                      recordTravelerInterest({
                        kind: 'destination_view',
                        key: p.label,
                        family: 'destination',
                      });
                      setInterestSignals(readTravelerInterestSignals());
                      if (onNavigate) onNavigate(`destinations/${p.id}`);
                      else goToPackages({ destination: p.id });
                    }}
                    className="tv-dest-tile lux-flat focus-visible:ring-2 focus-visible:ring-finland focus-visible:ring-offset-2"
                  >
                    <DestinationCoverImage src={img} fallbacks={fallbacks} label={p.label} />
                    <span className="tv-dest-tile-label">
                      <span className="tv-dest-tile-label__name">{p.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="tv-meta">Destinations appear here when experiences are published.</p>
          )}
        </div>
      </section>

      {catalogLoading || listingsError || allListings.length > 0 ? (
      <section className="tv-section">
        <div className="tv-content">
          <div className="mb-4 flex items-end justify-between gap-3 sm:mb-5">
            <div>
              <h2 className="tv-section-heading">{toursSectionTitle}</h2>
            </div>
            {!catalogLoading && showAllTours ? (
              <button
                type="button"
                onClick={() => goToPackages()}
                onPointerEnter={prefetchPackagesPage}
                className="tv-section-cta lux-flat"
              >
                All tours <ArrowRight className="w-4 h-4" aria-hidden />
              </button>
            ) : null}
          </div>
          {listingsError ? (
            <ErrorState
              className="mb-6 py-6"
              title="Tours unavailable"
              body={userFacingError(listingsError, USER_ERROR.tours)}
              retry={{ onClick: () => reloadCatalog() }}
              extra={
                <a href="/contact" className="tv-btn-ghost inline-flex">
                  Contact support
                </a>
              }
            />
          ) : null}
          {catalogLoading && allListings.length === 0 ? (
            <div className={`${HOME_DISCOVERY_GRID_CLASS} tv-home-discovery-grid--rail`} aria-busy="true" aria-label="Loading tours">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i}>
                  <SkeletonCard />
                </div>
              ))}
            </div>
          ) : allListings.length > 0 ? (
            <div
              className={`${HOME_DISCOVERY_GRID_CLASS} tv-home-discovery-grid--rail${
                displayedListings.length === 1 ? ' tv-home-discovery-grid--single' : ''
              }`}
            >
              {displayedListings.map((item, index) => (
                <PublicListingBrowseCard
                  key={item.id}
                  tour={item}
                  index={index}
                  onSelect={() => openListing(item)}
                  discountsByListing={discountsForDisplayedCatalog}
                  reviewAggregate={previewReviews?.get(item.id) ?? reviewAggregates.get(item.id)}
                  tagLabels={TAG_LABELS}
                  size="compact"
                  showTagPills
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
              ))}
            </div>
          ) : null}
        </div>
      </section>
      ) : null}

      {catalogLoading || listingsError || stayListings.length > 0 ? (
      <section className="tv-section">
        <div className="tv-content">
          <div className="mb-4 flex items-end justify-between gap-3 sm:mb-5">
            <div>
              <h2 className="tv-section-heading">{staysSectionTitle}</h2>
            </div>
            {!catalogLoading && showAllStays ? (
              <button type="button" onClick={() => goToStays()} className="tv-section-cta lux-flat">
                All stays <ArrowRight className="w-4 h-4" aria-hidden />
              </button>
            ) : null}
          </div>
          {listingsError ? (
            <ErrorState
              className="mb-6 py-6"
              title="Stays unavailable"
              body={userFacingError(listingsError, USER_ERROR.stays)}
              retry={{ onClick: () => reloadCatalog() }}
              extra={
                <a href="/contact" className="tv-btn-ghost inline-flex">
                  Contact support
                </a>
              }
            />
          ) : null}
          {catalogLoading && stayListings.length === 0 ? (
            <div className={`${HOME_DISCOVERY_GRID_CLASS} tv-home-discovery-grid--rail`} aria-busy="true" aria-label="Loading stays">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i}>
                  <SkeletonCard />
                </div>
              ))}
            </div>
          ) : stayListings.length > 0 ? (
            <div
              className={`${HOME_DISCOVERY_GRID_CLASS} tv-home-discovery-grid--rail${
                displayedStayListings.length === 1 ? ' tv-home-discovery-grid--single' : ''
              }`}
            >
              {displayedStayListings.map((item, index) => (
                <PublicListingBrowseCard
                  key={item.id}
                  tour={item}
                  index={index}
                  onSelect={() => openListing(item)}
                  discountsByListing={discountsForDisplayedCatalog}
                  reviewAggregate={previewReviews?.get(item.id) ?? reviewAggregates.get(item.id)}
                  tagLabels={{}}
                  size="compact"
                  showTagPills={false}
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
              ))}
            </div>
          ) : null}
        </div>
      </section>
      ) : null}

      {!catalogLoading && displayedRentalRows.length > 0 ? (
        <section className="tv-section" aria-labelledby="home-rentals-heading">
          <div className="tv-content">
            <div className="mb-4 flex items-end justify-between gap-3 sm:mb-5">
              <div>
                <h2 id="home-rentals-heading" className="tv-section-heading">
                  {rentalsSectionTitle}
                </h2>
              </div>
              {showAllRentals ? (
              <button
                type="button"
                onClick={() => goToRentals()}
                onPointerEnter={prefetchRentalsPage}
                className="tv-section-cta lux-flat"
              >
                Explore all rentals <ArrowRight className="w-4 h-4" aria-hidden />
              </button>
              ) : null}
            </div>
            <div
              className={`${HOME_DISCOVERY_GRID_CLASS} tv-home-discovery-grid--rail${
                displayedRentalRows.length === 1 ? ' tv-home-discovery-grid--single' : ''
              }`}
            >
              {displayedRentalRows.map((row, index) => {
                const from = rentalFromPrice(row.rental);
                return (
                  <PublicListingBrowseCard
                    key={row.listing.id}
                    tour={row.listing}
                    index={index}
                    onSelect={() => openListing(row.listing)}
                    discountsByListing={null}
                    reviewAggregate={previewReviews?.get(row.listing.id) ?? reviewAggregates.get(row.listing.id)}
                    tagLabels={{}}
                    size="compact"
                    showTagPills={false}
                    rentalBrowse={{
                      badge: rentalCategoryTitle(row.rental),
                      meta: rentalDurationBrowseMeta(row.rental),
                      priceLabel: from?.label ?? null,
                    }}
                    wishlist={
                      wishlist.enabled && wishlist.heartsKnown
                        ? {
                            saved: wishlist.isSaved(row.listing.id),
                            busy: wishlist.busyId === row.listing.id,
                            onToggle: () => wishlist.toggle(row.listing.id),
                          }
                        : null
                    }
                  />
                );
              })}
            </div>
          </div>
        </section>
      ) : null}

      <section className="tv-section tv-home-why">
        <div className="tv-content">
          <ul className="tv-home-why__list">
            {[
              {
                icon: MapPin,
                title: 'Local operators',
                body: 'Discover experiences hosted by local experts.',
              },
              {
                icon: Receipt,
                title: 'Transparent pricing',
                body: 'See the total cost before checkout.',
              },
              {
                icon: ShieldCheck,
                title: 'Secure booking',
                body: 'Manage your reservations in one place.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="tv-home-why__item">
                  <span className="tv-home-why__icon">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <div>
                    <p className="tv-home-why__title">{item.title}</p>
                    <p className="tv-home-why__body">{item.body}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </div>
  );
}
