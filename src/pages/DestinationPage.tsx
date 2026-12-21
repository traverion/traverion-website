import { useMemo, useState, useEffect, useRef } from 'react';
import { MapPin } from 'lucide-react';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import { SkeletonCardGrid, Skeleton } from '../components/ui/Skeleton';
import { USER_ERROR, userFacingError } from '../lib/userFacingError';
import { getAllListings } from '../data/listings';
import { isSupabaseConfigured } from '../lib/supabase';
import { usePublishedSupplierListings } from '../hooks/usePublishedSupplierListings';
import { setPageMetaWithOg } from '../lib/seo';
import { TourPackage } from '../types/tour';
import { getReviewAggregatesForListingIds } from '../data/supabase-reviews';
import { fetchDiscountsByListingIds } from '../data/supabase-discounts';
import { isSupabaseListingId } from '../lib/discount-display';
import {
  filterCatalogByFamily,
  inventoryFamilyFromListing,
  listingIsOnTravelerCatalog,
} from '../lib/inventory';
import { isListingVisibleToTravelers } from '../lib/product-workflows';
import { listingHasUpcomingBookableSeason } from '../lib/booking-quote';
import { PublicListingBrowseCard } from '../components/PublicListingBrowseCard';
import { useTravelerWishlist } from '../hooks/useTravelerWishlist';
import { assignUniqueDestinationCovers, destinationCoverSrc, destinationParentCountrySlug, slugifyPlace } from '../lib/destinationCover';
import { recordTravelerInterest } from '../lib/traveler-interest';
import { DestinationCoverImage } from '../components/DestinationCoverImage';
import { useDestinationProfiles } from '../hooks/useDestinationProfiles';
import { destinationProfileBySlug } from '../lib/destination-profiles';
import {
  childDestinationPlaces,
  destinationKindForSlug,
  destinationPlaceCountLabel,
  listingMatchesDestinationSlug,
} from '../lib/destination-discovery';
import { HOME_DISCOVERY_GRID_CLASS } from '../lib/marketplaceBrowse';
import { normalizeRentalDetails, rentalListingOffersUnit } from '../lib/rental-details';
import { rentalCategoryTitle, rentalFromPrice } from '../lib/rental-presentation';

const TAG_LABELS: Record<string, string> = {
  'free-cancellation': 'Free cancellation',
  'small-group': 'Small group',
  'pickup-available': 'Pickup available',
  'mobile-ticket': 'Mobile ticket',
};

function slugToLabel(slug: string): string {
  return slug
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function destinationRentalBrowseMeta(listing: TourPackage): {
  badge: string;
  meta: string;
  priceLabel: string | null;
} | null {
  const rental =
    normalizeRentalDetails(listing.listingExtras?.rental) ?? normalizeRentalDetails(listing.listingExtras);
  if (!rental) return null;
  const hour = rentalListingOffersUnit(rental, 'hour');
  const day = rentalListingOffersUnit(rental, 'day');
  const meta = hour && day ? 'Daily or hourly' : hour ? 'Hourly' : 'Daily';
  return {
    badge: rentalCategoryTitle(rental),
    meta,
    priceLabel: rentalFromPrice(rental)?.label ?? null,
  };
}

interface DestinationPageProps {
  slug: string | null;
  onTourSelect: (tour: TourPackage) => void;
  onBack: () => void;
  onNavigate?: (page: string) => void;
}

export default function DestinationPage({ slug, onTourSelect, onBack, onNavigate }: DestinationPageProps) {
  const { listings: supplierListings, error: listingsError, reload: reloadCatalog } = usePublishedSupplierListings({
    emptyOnFirstError: false,
  });
  const catalogLoading = isSupabaseConfigured() && supplierListings === null && !listingsError;
  const wishlist = useTravelerWishlist();
  const destinationProfiles = useDestinationProfiles();
  const [familyTab, setFamilyTab] = useState<'all' | 'tours' | 'stays' | 'rentals'>('all');
  useEffect(() => {
    setFamilyTab('all');
  }, [slug]);
  const [reviewAggregates, setReviewAggregates] = useState<Map<string, { rating: number; count: number }>>(
    () => new Map()
  );
  const [discountsByListing, setDiscountsByListing] = useState<
    Map<string, import('../data/supabase-discounts').ListingDiscount[]> | null
  >(null);
  const [discountsLoadedForKey, setDiscountsLoadedForKey] = useState<string | null>(null);
  const discountsLoadGenRef = useRef(0);
  const allListings = useMemo(() => {
    if (isSupabaseConfigured()) {
      // Phase 1356: never invent Destination catalog from localStorage when live fetch is null/failed.
      if (supplierListings !== null) return [...supplierListings];
      return [];
    }
    return getAllListings({ includeSeed: false, includeHolidayPackages: false });
  }, [supplierListings]);

  const { label, listings } = useMemo(() => {
    if (!slug) return { label: '', listings: [] as TourPackage[] };
    const labelFromSlug = slugToLabel(slug);
    const list = allListings.filter(t => {
      if (!isListingVisibleToTravelers(t.status)) return false;
      // Layer B: experience/package rows must not inflate hero counts while rendering zero sections.
      if (!listingIsOnTravelerCatalog(t)) return false;
      // Phase 1263: hide season-ended tours (Packages/sitemap 1260/1261 parity).
      if (
        inventoryFamilyFromListing(t) !== 'stay' &&
        inventoryFamilyFromListing(t) !== 'rental' &&
        !listingHasUpcomingBookableSeason(t)
      ) {
        return false;
      }
      return listingMatchesDestinationSlug(t, slug);
    });
    const kind = destinationKindForSlug(slug, list);
    const label =
      kind === 'country'
        ? list[0]?.country || labelFromSlug
        : kind === 'region'
          ? list[0]?.region || labelFromSlug
          : list[0]?.city || labelFromSlug;
    return { label: label || labelFromSlug, listings: list };
  }, [slug, allListings]);

  const tourListings = useMemo(() => filterCatalogByFamily(listings, 'tour'), [listings]);
  const stayListings = useMemo(() => filterCatalogByFamily(listings, 'stay'), [listings]);
  const rentalListings = useMemo(() => filterCatalogByFamily(listings, 'rental'), [listings]);

  const listingIdsForReviews = useMemo(
    () => listings.map((t) => t.id).filter(isSupabaseListingId),
    [listings]
  );
  const listingIdsForReviewsKey = useMemo(() => listingIdsForReviews.join(','), [listingIdsForReviews]);
  const discountsForDestinationCatalog =
    discountsLoadedForKey === listingIdsForReviewsKey ? discountsByListing : null;

  useEffect(() => {
    if (!isSupabaseConfigured() || !listingIdsForReviewsKey) {
      setReviewAggregates(new Map());
      setDiscountsByListing(null);
      setDiscountsLoadedForKey(null);
      return;
    }
    const ids = listingIdsForReviewsKey.split(',');
    const keyAtStart = listingIdsForReviewsKey;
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
        if (!cancelled) setReviewAggregates(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [listingIdsForReviewsKey]);

  const profile = destinationProfileBySlug(destinationProfiles, slug);

  useEffect(() => {
    if (!label) return;
    recordTravelerInterest({ kind: 'destination_view', key: label, family: 'destination' });
  }, [label]);

  useEffect(() => {
    if (!label) return;
    const fallbackDescription = `Tours, stays, and rentals in ${label}. ${tourListings.length} tour${tourListings.length !== 1 ? 's' : ''}${
      stayListings.length > 0
        ? `, ${stayListings.length} stay${stayListings.length !== 1 ? 's' : ''}`
        : ''
    }${
      rentalListings.length > 0
        ? `, ${rentalListings.length} rental${rentalListings.length !== 1 ? 's' : ''}`
        : ''
    }.`;
    setPageMetaWithOg(profile?.seoTitle || label, profile?.seoDescription || profile?.description || fallbackDescription, {
      image: profile?.coverImageUrl || undefined,
    });
  }, [label, tourListings.length, stayListings.length, rentalListings.length, profile]);

  const heroSrc = useMemo(
    () =>
      destinationCoverSrc(slug, {
        managedCover: profile?.coverImageUrl,
        candidates: listings.map((l) => l.image),
      }),
    [slug, listings, profile]
  );

  const destinationKind = useMemo(
    () => (slug ? destinationKindForSlug(slug, listings) : null),
    [slug, listings]
  );

  const parentCountry = useMemo(() => {
    if (!slug || destinationKind === 'country' || !listings[0]) return null;
    const country = listings[0].country?.trim() || null;
    const parentSlug = destinationParentCountrySlug(slug, country);
    if (!parentSlug || parentSlug === slug) return null;
    return { slug: parentSlug, label: country || slugToLabel(parentSlug) };
  }, [slug, listings, destinationKind]);

  const parentRegion = useMemo(() => {
    if (!slug || destinationKind !== 'city') return null;
    const cityListing =
      listings.find((listing) => slugifyPlace(listing.city ?? '') === slugifyPlace(slug)) ?? listings[0];
    const region = cityListing?.region?.trim() || null;
    if (!region) return null;
    const regionSlug = slugifyPlace(region);
    if (!regionSlug || regionSlug === slugifyPlace(slug)) return null;
    if (parentCountry && regionSlug === parentCountry.slug) return null;
    return { slug: regionSlug, label: region };
  }, [slug, listings, parentCountry, destinationKind]);

  const childPlaces = useMemo(
    () => (slug ? childDestinationPlaces(slug, listings) : []),
    [slug, listings]
  );
  const childCovers = useMemo(
    () =>
      assignUniqueDestinationCovers(
        childPlaces.map((place) => ({
          id: place.id,
          candidates: place.listingImages,
          managedCover: destinationProfileBySlug(destinationProfiles, place.id)?.coverImageUrl,
        }))
      ),
    [childPlaces, destinationProfiles]
  );

  const countLine = useMemo(() => {
    return [
      tourListings.length > 0
        ? `${tourListings.length} ${tourListings.length === 1 ? 'tour' : 'tours'}`
        : null,
      stayListings.length > 0
        ? `${stayListings.length} ${stayListings.length === 1 ? 'stay' : 'stays'}`
        : null,
      rentalListings.length > 0
        ? `${rentalListings.length} ${rentalListings.length === 1 ? 'rental' : 'rentals'}`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }, [tourListings.length, stayListings.length, rentalListings.length]);

  if (!slug) {
    if (onNavigate) onNavigate('packages');
    return null;
  }

  return (
    <div className="min-h-screen bg-paper tv-page">
      <section className="relative text-white min-h-[min(32dvh,16rem)] sm:min-h-[min(36dvh,18rem)] flex flex-col justify-end overflow-hidden">
        <div className="page-hero-media" aria-hidden>
          <DestinationCoverImage
            src={heroSrc}
            fallbacks={listings.map((listing) => listing.image)}
            loading="eager"
            fetchPriority="high"
            label={label}
            className="object-cover object-center sm:object-[center_40%]"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/45 to-black/25" aria-hidden />
        <div className="relative z-10 w-full tv-shell px-4 sm:px-6 lg:px-8 pb-5 sm:pb-7 pt-12">
          <nav
            aria-label="Breadcrumb"
            className="mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-white/85"
          >
            <button
              type="button"
              onClick={onBack}
              className="lux-flat min-h-9 rounded px-1 py-0.5 hover:text-white hover:underline underline-offset-2"
            >
              Home
            </button>
            <span className="text-white/45" aria-hidden>
              /
            </span>
            <span className="text-white/70">Destinations</span>
            {parentCountry && onNavigate ? (
              <>
                <span className="text-white/45" aria-hidden>
                  /
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate(`destinations/${parentCountry.slug}`)}
                  className="lux-flat min-h-9 max-w-[10rem] truncate rounded px-1 py-0.5 hover:text-white hover:underline underline-offset-2"
                >
                  {parentCountry.label}
                </button>
              </>
            ) : null}
            {parentRegion && onNavigate ? (
              <>
                <span className="text-white/45" aria-hidden>
                  /
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate(`destinations/${parentRegion.slug}`)}
                  className="lux-flat min-h-9 max-w-[10rem] truncate rounded px-1 py-0.5 hover:text-white hover:underline underline-offset-2"
                >
                  {parentRegion.label}
                </button>
              </>
            ) : null}
            <span className="text-white/45" aria-hidden>
              /
            </span>
            <span className="max-w-[12rem] truncate font-medium text-white" aria-current="page">
              {label}
            </span>
          </nav>
          <h1 className="font-sans text-3xl font-bold leading-[1.08] tracking-tight break-words [overflow-wrap:anywhere] sm:text-4xl">
            {label}
          </h1>
          {catalogLoading ? (
            <Skeleton className="mt-2.5 h-4 w-40 bg-white/20" />
          ) : listings.length > 0 ? (
            <div className="mt-2.5 max-w-xl">
              <p className="text-sm text-white/85 sm:text-base">
                {profile?.description || `Tours, stays, and rentals in ${label}`}
              </p>
              {countLine ? <p className="mt-1 text-sm text-white/75">{countLine}</p> : null}
            </div>
          ) : (
            <p className="mt-2.5 text-sm text-white/85 sm:text-base">
              Browse when operators publish here.
            </p>
          )}
        </div>
      </section>

      <div className="tv-shell px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-12 motion-safe:animate-fade-in">
        {listingsError ? (
          <ErrorState
            className="mb-6 py-6"
            title="Destination unavailable"
            body={userFacingError(listingsError, USER_ERROR.listings)}
            retry={{ onClick: () => reloadCatalog() }}
            back={{ onClick: onBack, label: 'Back to home' }}
            extra={
              onNavigate ? (
                <button type="button" onClick={() => onNavigate('contact')} className="tv-btn-ghost">
                  Contact support
                </button>
              ) : (
                <a href="/contact" className="tv-btn-ghost inline-flex">
                  Contact support
                </a>
              )
            }
          />
        ) : null}
        {catalogLoading && listings.length === 0 ? (
          <div aria-busy="true" aria-label="Loading destination">
            <SkeletonCardGrid count={6} />
          </div>
        ) : listings.length === 0 && !listingsError ? (
          <EmptyState
            className="py-10 sm:py-12 max-w-lg"
            icon={MapPin}
            title="Nothing published here yet"
            body={`Nothing is live in ${label} right now. That is normal until an operator lists a tour or stay for this place.`}
            action={
              <div className="flex flex-wrap gap-2">
                {/* Phase 1669: onBack is home — label truthfully; offer real browse exits. */}
                <button type="button" onClick={onBack} className="tv-btn-primary">
                  Back to home
                </button>
                {onNavigate ? (
                  <>
                    <button type="button" onClick={() => onNavigate('packages')} className="tv-btn-ghost">
                      Browse tours
                    </button>
                    <button type="button" onClick={() => onNavigate('stays')} className="tv-btn-ghost">
                      Browse stays
                    </button>
                  </>
                ) : null}
              </div>
            }
          />
        ) : listings.length > 0 ? (
            <div className="tv-dest-family-panel space-y-10" key={familyTab}>
            {childPlaces.length > 0 ? (
              <section aria-labelledby="destination-children-heading">
                <h2 id="destination-children-heading" className="tv-section-heading mb-4 sm:text-[1.45rem]">
                  Explore {label}
                </h2>
                <div className="tv-dest-grid">
                  {childPlaces.map((place) => {
                    const countLabel = destinationPlaceCountLabel(place);
                    const img = childCovers.get(place.id) ?? '';
                    const usedElsewhere = new Set(
                      [...childCovers.entries()]
                        .filter(([id, src]) => id !== place.id && src)
                        .map(([, src]) => src)
                    );
                    const fallbacks = place.listingImages.filter((url) => url === img || !usedElsewhere.has(url));
                    return (
                      <button
                        key={`${place.kind}-${place.id}`}
                        type="button"
                        className="tv-dest-tile lux-flat"
                        aria-label={countLabel ? `${place.label}, ${countLabel}` : place.label}
                        onClick={() => onNavigate?.(`destinations/${place.id}`)}
                      >
                        <DestinationCoverImage
                          src={img}
                          fallbacks={fallbacks}
                          label={place.label}
                        />
                        <span className="tv-dest-tile-label">
                          <span className="tv-dest-tile-label__name">{place.label}</span>
                          {countLabel ? (
                            <span className="tv-dest-tile-label__count" aria-hidden>
                              {countLabel}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
            <div className="tv-dest-family-tabs" role="tablist" aria-label="Listing types">
              {(
                [
                  ['all', 'All', listings.length],
                  ['tours', 'Tours', tourListings.length],
                  ['stays', 'Stays', stayListings.length],
                  ['rentals', 'Rentals', rentalListings.length],
                ] as const
              )
                .filter(([, , count]) => count > 0)
                .map(([id, tabLabel, count]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={familyTab === id}
                    className="tv-dest-family-tabs__btn lux-flat"
                    onClick={() => setFamilyTab(id)}
                  >
                    {tabLabel}
                    <span>{count}</span>
                  </button>
                ))}
            </div>
            {tourListings.length > 0 && (familyTab === 'all' || familyTab === 'tours') ? (
              <section aria-labelledby="destination-tours-heading">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 id="destination-tours-heading" className="tv-section-heading sm:text-[1.65rem]">
                      Experiences and tours
                    </h2>
                    <p className="tv-meta mt-1">
                      {tourListings.length}{' '}
                      {tourListings.length === 1 ? 'experience' : 'experiences'} in {label}
                    </p>
                  </div>
                  {onNavigate ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('packages')}
                      className="tv-section-cta lux-flat text-sm"
                    >
                      All tours
                    </button>
                  ) : null}
                </div>
                <div className={HOME_DISCOVERY_GRID_CLASS}>
                  {tourListings.map((tour, index) => (
                    <PublicListingBrowseCard
                      key={tour.id}
                      tour={tour}
                      index={index}
                      onSelect={() => onTourSelect(tour)}
                      discountsByListing={discountsForDestinationCatalog}
                      reviewAggregate={reviewAggregates.get(tour.id)}
                      tagLabels={TAG_LABELS}
                      size="compact"
                      showTagPills
                      wishlist={
                        wishlist.enabled && wishlist.heartsKnown
                          ? {
                              saved: wishlist.isSaved(tour.id),
                              busy: wishlist.busyId === tour.id,
                              onToggle: () => wishlist.toggle(tour.id),
                            }
                          : null
                      }
                    />
                  ))}
                </div>
              </section>
            ) : null}
            {stayListings.length > 0 && (familyTab === 'all' || familyTab === 'stays') ? (
              <section aria-labelledby="destination-stays-heading">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 id="destination-stays-heading" className="tv-section-heading sm:text-[1.65rem]">
                      Stays
                    </h2>
                    <p className="tv-meta mt-1">
                      {stayListings.length} {stayListings.length === 1 ? 'place' : 'places'} to stay
                    </p>
                  </div>
                  {onNavigate ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('stays')}
                      className="tv-section-cta lux-flat text-sm"
                    >
                      All stays
                    </button>
                  ) : null}
                </div>
                <div className={HOME_DISCOVERY_GRID_CLASS}>
                  {stayListings.map((stay, index) => (
                    <PublicListingBrowseCard
                      key={stay.id}
                      tour={stay}
                      index={index}
                      onSelect={() => onTourSelect(stay)}
                      discountsByListing={discountsForDestinationCatalog}
                      reviewAggregate={reviewAggregates.get(stay.id)}
                      tagLabels={TAG_LABELS}
                      size="compact"
                      showTagPills={false}
                      wishlist={
                        wishlist.enabled && wishlist.heartsKnown
                          ? {
                              saved: wishlist.isSaved(stay.id),
                              busy: wishlist.busyId === stay.id,
                              onToggle: () => wishlist.toggle(stay.id),
                            }
                          : null
                      }
                    />
                  ))}
                </div>
              </section>
            ) : null}
            {rentalListings.length > 0 && (familyTab === 'all' || familyTab === 'rentals') ? (
              <section aria-labelledby="destination-rentals-heading">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 id="destination-rentals-heading" className="tv-section-heading sm:text-[1.65rem]">
                      Rentals
                    </h2>
                    <p className="tv-meta mt-1">
                      {rentalListings.length}{' '}
                      {rentalListings.length === 1 ? 'rental' : 'rentals'} in {label}
                    </p>
                  </div>
                  {onNavigate ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('rentals')}
                      className="tv-section-cta lux-flat text-sm"
                    >
                      All rentals
                    </button>
                  ) : null}
                </div>
                <div className={HOME_DISCOVERY_GRID_CLASS}>
                  {rentalListings.map((listing, index) => {
                    const rentalBrowse = destinationRentalBrowseMeta(listing);
                    return (
                      <PublicListingBrowseCard
                        key={listing.id}
                        tour={listing}
                        index={index}
                        onSelect={() => onTourSelect(listing)}
                        discountsByListing={null}
                        reviewAggregate={reviewAggregates.get(listing.id)}
                        tagLabels={TAG_LABELS}
                        size="compact"
                        showTagPills={false}
                        rentalBrowse={rentalBrowse}
                        wishlist={
                          wishlist.enabled && wishlist.heartsKnown
                            ? {
                                saved: wishlist.isSaved(listing.id),
                                busy: wishlist.busyId === listing.id,
                                onToggle: () => wishlist.toggle(listing.id),
                              }
                            : null
                        }
                      />
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
