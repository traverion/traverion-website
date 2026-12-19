import { MapPin, Users, Home, BedDouble, Bath, Building2, Clock, Package, KeyRound, CalendarCheck } from 'lucide-react';
import type { TourPackage } from '../../../types/tour';
import type { StayAccommodationOption } from '../../../lib/stay-options';
import type { RentalDetails, RentalVariant } from '../../../types/rental';
import { travelerFacingBookingOptions } from '../../../lib/legacy-participant-options';
import { orderedPhotoUrls, photoSlotsFromTourPackage } from '../../../lib/listingPhotoGrid';
import { headlineStartingAmountFromBookingOptions } from '../../../lib/headline-price';
import { optionHeadlineUnitPrice } from '../../../lib/price-categories';
import { formatMoney, normalizeCurrency } from '../../../lib/money';
import { stayAmenityDisplayList } from '../../../lib/stay-amenities';
import { stayArrivalMethodLabel } from '../../../lib/stay-arrival';
import { stayBedSummary, stayPdpBedroomCount } from '../../../lib/stay-beds';
import { stayRestrictionLines, normalizeStayRestrictions } from '../../../lib/stay-restrictions';
import { staySafetyConsiderationLines } from '../../../lib/stay-safety';
import { listingShowsFreeCancellation } from '../../../lib/listingTruth';
import { STAY_GUEST_CANCELLATION_POLICY } from '../../../types/listingExtras';
import { travelerDestinationLabel } from '../../../lib/destination-place';
import {
  rentalCategoryTitle,
  rentalItemLabel,
  rentalOptionRateLabel,
  rentalReturnPoint,
  rentalPickupHandoverLabel,
  rentalReturnHandoverLabel,
  rentalSpecLabel,
} from '../../../lib/rental-presentation';
import {
  effectiveVariantDurationMode,
  effectiveVariantPricing,
  rentalListingOffersUnit,
} from '../../../lib/rental-details';
import { rentalCancellationCustomerText } from '../../../lib/rental-cancellation';
import ListingPdpPhotoGallery from '../../ListingPdpPhotoGallery';
import ListingPdpCheckList from '../../ListingPdpCheckList';
import ListingPdpQuickFacts from '../../ListingPdpQuickFacts';
import ListingPdpPolicyBlock from '../../ListingPdpPolicyBlock';
import TourQuickFacts from '../../tour-detail/TourQuickFacts';
import TourListingSections from '../../tour-detail/TourListingSections';
import type { ListingPreviewViewport } from './ListingPreviewPublishStage';

const sectionClass = 'tv-pdp-section';
const headingClass = 'tv-section-heading';

function galleryLayout(viewport: ListingPreviewViewport): 'desktop' | 'mobile' {
  return viewport;
}

function PreviewHeader({
  kicker,
  title,
  place,
  price,
}: {
  kicker?: string;
  title: string;
  place: string;
  price?: string | null;
}) {
  return (
    <header>
      {kicker ? (
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0B397E]">{kicker}</p>
      ) : null}
      <h1 className="tv-tour-title font-sans tracking-tight text-[#111827] break-words [overflow-wrap:anywhere]">
        {title}
      </h1>
      <div className="tv-pdp-meta-row mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        {place ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[#111827]">
            <MapPin size={14} className="shrink-0 text-[#0B397E]" aria-hidden />
            <span className="font-semibold tracking-tight break-words [overflow-wrap:anywhere]">{place}</span>
          </span>
        ) : null}
        {price ? <span className="font-semibold tabular-nums text-[#111827]">{price}</span> : null}
      </div>
    </header>
  );
}

export function TourTravelerPreview({
  listing,
  viewport,
}: {
  listing: TourPackage;
  viewport: ListingPreviewViewport;
}) {
  const photos = orderedPhotoUrls(photoSlotsFromTourPackage(listing));
  const options = travelerFacingBookingOptions(listing.listingExtras?.bookingOptions);
  const currency = normalizeCurrency(listing.price?.currency);
  const from = headlineStartingAmountFromBookingOptions(options, listing.price?.startingFrom ?? 0);
  const place = listing.destination?.trim() || [listing.city, listing.country].filter(Boolean).join(', ');
  const selected = options[0] ?? null;

  return (
    <article className="listing-traveler-preview bg-white">
      <PreviewHeader
        title={listing.title.trim() || 'Untitled listing'}
        place={place}
        price={from > 0 ? `From ${formatMoney(from, currency)}` : null}
      />
      <div className="mt-4">
        <ListingPdpPhotoGallery
          photos={photos}
          title={listing.title}
          emptyLabel="No photos yet for this experience"
          layout={galleryLayout(viewport)}
        />
      </div>
      {listing.subtitle?.trim() ? (
        <p className="tv-tour-subtitle tv-pdp-lede mt-4 max-w-2xl break-words [overflow-wrap:anywhere]">
          {listing.subtitle.trim()}
        </p>
      ) : null}
      <div className="mt-5">
        <TourQuickFacts tour={listing} option={selected} />
      </div>
      {listing.description?.trim() ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>About this experience</h2>
          <p className="max-w-prose whitespace-pre-wrap text-ink-muted break-words [overflow-wrap:anywhere]">
            {listing.description.trim()}
          </p>
        </section>
      ) : null}
      {options.length > 0 ? (
        <section className={sectionClass} aria-labelledby="preview-tour-options">
          <h2 id="preview-tour-options" className={headingClass}>
            Booking options
          </h2>
          <div className="grid gap-3">
            {options.map((option) => {
              const price = optionHeadlineUnitPrice(option);
              return (
                <div key={option.id} className="tv-tour-option-card tv-tour-option-card--idle px-3.5 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-[0.9375rem] font-bold leading-snug tracking-tight text-[#111827]">
                      {option.name.trim() || 'Option'}
                    </p>
                    {price > 0 ? (
                      <p className="tv-tour-option-card__price shrink-0 text-[1.0625rem] font-bold tabular-nums">
                        {formatMoney(price, currency)}
                      </p>
                    ) : null}
                  </div>
                  {option.duration?.trim() ? (
                    <p className="mt-1.5 text-sm leading-snug text-[#273244]">{option.duration.trim()}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
      <TourListingSections
        tour={listing}
        selectedOption={selected}
        supplierLegal={null}
        onOpenLegal={() => undefined}
        showOperator={false}
      />
    </article>
  );
}

export type StayTravelerPreviewValues = {
  title: string;
  subtitle: string;
  description: string;
  highlights: string[];
  city: string;
  country: string;
  photoSlots: string[];
  stayPropertyType: string;
  stayAmenities: string;
  stayMaxGuests: string;
  stayBedrooms: string;
  stayBathrooms: string;
  stayNightly: string;
  stayCheckIn: string;
  stayCheckOut: string;
  stayArrivalMethod: string;
  stayArrivalNote: string;
  stayPets: string;
  staySmoking: string;
  stayParties: string;
  stayChildren: string;
  stayQuietStart: string;
  stayQuietEnd: string;
  stayHouseRules: string;
  stayExteriorCamera: boolean;
  stayCameraLocation: string;
  staySafetyConsiderations: string[];
  staySafetyNote: string;
};

export function StayTravelerPreview({
  values,
  option,
  currency,
  viewport,
}: {
  values: StayTravelerPreviewValues;
  option: StayAccommodationOption;
  currency: string;
  viewport: ListingPreviewViewport;
}) {
  const photos = values.photoSlots.filter((url) => url.startsWith('http'));
  const propertyType = (option.propertyType || values.stayPropertyType || '').trim();
  const guests = Number.parseInt(values.stayMaxGuests, 10);
  const nightly = Number.parseFloat(values.stayNightly);
  const bedrooms = stayPdpBedroomCount({
    bedrooms: Number.parseInt(values.stayBedrooms, 10) || option.bedrooms,
    sleepingAreas: option.sleepingAreas,
    bedMix: option.bedMix,
  });
  const baths = Number.parseFloat(values.stayBathrooms);
  const amenities = stayAmenityDisplayList(values.stayAmenities.split(',').map((item) => item.trim()));
  const highlights = values.highlights.map((line) => line.trim()).filter(Boolean);
  const rules = stayRestrictionLines(
    normalizeStayRestrictions({
      pets: values.stayPets,
      smoking: values.staySmoking,
      parties: values.stayParties,
      children: values.stayChildren,
      quietHours:
        values.stayQuietStart && values.stayQuietEnd
          ? { start: values.stayQuietStart, end: values.stayQuietEnd }
          : undefined,
    })
  );
  const safety = [
    values.stayExteriorCamera
      ? `Exterior security camera${values.stayCameraLocation.trim() ? `: ${values.stayCameraLocation.trim()}` : ''}`
      : '',
    ...staySafetyConsiderationLines(values.staySafetyConsiderations),
    values.staySafetyNote.trim(),
  ].filter(Boolean);
  const facts = [
    propertyType ? { label: 'Property type', value: propertyType === 'Room' ? 'Private room' : propertyType, icon: Building2 } : null,
    Number.isFinite(guests) && guests > 0
      ? { label: 'Guests', value: guests === 1 ? '1 guest' : `Up to ${guests}`, icon: Users }
      : null,
    bedrooms != null
      ? { label: 'Bedrooms', value: bedrooms === 1 ? '1 bedroom' : `${bedrooms} bedrooms`, icon: Home }
      : null,
    stayBedSummary(option.bedMix)
      ? { label: 'Beds', value: stayBedSummary(option.bedMix), icon: BedDouble }
      : null,
    Number.isFinite(baths) && baths > 0
      ? { label: 'Bathrooms', value: baths === 1 ? '1 bath' : `${baths} baths`, icon: Bath }
      : null,
  ].filter(Boolean) as { label: string; value: string; icon: typeof Users }[];

  return (
    <article className="listing-traveler-preview bg-white">
      <PreviewHeader
        title={values.title.trim() || 'Untitled stay'}
        place={travelerDestinationLabel(values.city, values.country)}
        price={Number.isFinite(nightly) && nightly > 0 ? `${formatMoney(nightly, currency)} / night` : null}
      />
      <div className="mt-4">
        <ListingPdpPhotoGallery
          photos={photos}
          title={values.title}
          emptyLabel="No photos yet for this stay"
          layout={galleryLayout(viewport)}
        />
      </div>
      {values.subtitle.trim() ? (
        <p className="tv-tour-subtitle tv-pdp-lede mt-4 max-w-2xl break-words [overflow-wrap:anywhere]">
          {values.subtitle.trim()}
        </p>
      ) : null}
      {facts.length > 0 ? (
        <div className="mt-5">
          <ListingPdpQuickFacts facts={facts} />
        </div>
      ) : null}
      {values.description.trim() ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>About this place</h2>
          <p className="max-w-prose whitespace-pre-wrap text-ink-muted break-words [overflow-wrap:anywhere]">
            {values.description.trim()}
          </p>
        </section>
      ) : null}
      {highlights.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Property highlights</h2>
          <ListingPdpCheckList items={highlights} />
        </section>
      ) : null}
      {amenities.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Amenities</h2>
          <ListingPdpCheckList items={amenities.map((item) => (item === 'Wifi' ? 'Wi-Fi' : item))} />
        </section>
      ) : null}
      {option.sleepingAreas.some((area) => area.beds.some((bed) => bed.count > 0)) ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Where you’ll sleep</h2>
          <ul className="space-y-2 text-sm text-ink-muted">
            {option.sleepingAreas
              .filter((area) => area.beds.some((bed) => bed.count > 0))
              .map((area) => (
                <li key={area.id}>
                  <span className="font-semibold text-ink">{area.name || 'Sleeping area'}</span>
                  {' · '}
                  {stayBedSummary(
                    area.beds.reduce((mix, bed) => {
                      if (bed.count > 0) mix[bed.kind] = (mix[bed.kind] ?? 0) + bed.count;
                      return mix;
                    }, {} as import('../../../lib/stay-beds').StayBedMix)
                  )}
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      <section className={sectionClass}>
        <h2 className={headingClass}>Arrival</h2>
        <p className="text-sm text-ink-muted">
          {stayArrivalMethodLabel(values.stayArrivalMethod) || 'Arrival method not set'}
        </p>
        {values.stayArrivalNote.trim() ? (
          <p className="mt-1 text-sm text-ink-muted">{values.stayArrivalNote.trim()}</p>
        ) : null}
        {(values.stayCheckIn || values.stayCheckOut) && (
          <p className="mt-2 text-sm text-ink-muted">
            Check-in {values.stayCheckIn || '—'} · Checkout {values.stayCheckOut || '—'}
          </p>
        )}
        <p className="mt-2 text-sm text-ink-faint">
          Access codes and the private arrival address are shared with confirmed guests after payment.
        </p>
      </section>
      {rules.length > 0 || values.stayHouseRules.trim() ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>House rules</h2>
          {rules.length > 0 ? <ListingPdpCheckList items={rules} singleColumn /> : null}
          {values.stayHouseRules.trim() ? (
            <p className="mt-3 whitespace-pre-wrap text-sm text-ink-muted">{values.stayHouseRules.trim()}</p>
          ) : null}
        </section>
      ) : null}
      {safety.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Safety</h2>
          <ul className="space-y-1.5 text-sm text-ink-muted">
            {safety.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <ListingPdpPolicyBlock
        className={sectionClass}
        summary={
          listingShowsFreeCancellation({ cancellationPolicy: STAY_GUEST_CANCELLATION_POLICY })
            ? 'Free cancellation up to 24 hours before check-in'
            : null
        }
        body={STAY_GUEST_CANCELLATION_POLICY}
      />
    </article>
  );
}

function rentalDurationFact(rental: RentalDetails): string {
  const hour = rentalListingOffersUnit(rental, 'hour');
  const day = rentalListingOffersUnit(rental, 'day');
  if (hour && day) return 'Hourly or daily';
  if (hour) return 'Hourly';
  return 'Daily';
}

export function RentalTravelerPreview({
  title,
  subtitle,
  description,
  highlights,
  city,
  country,
  photos,
  rental,
  currency,
  viewport,
}: {
  title: string;
  subtitle: string;
  description: string;
  highlights: string[];
  city: string;
  country: string;
  photos: string[];
  rental: RentalDetails;
  currency: string;
  viewport: ListingPreviewViewport;
}) {
  const place = travelerDestinationLabel(city, country);
  const item = rentalItemLabel(rental);
  const variants = rental.variants ?? [];
  const intro = (rental.shortIntro || subtitle || '').trim();
  const specs = Object.entries(rental.specifications ?? {}).filter(
    ([key, value]) => key !== 'skillLevel' && value.trim()
  );
  const returnPoint = rentalReturnPoint(rental);
  const cancel = rentalCancellationCustomerText(rental.cancellationPreset);
  const fromHour = rentalListingOffersUnit(rental, 'hour');
  const facts = [
    { label: 'Category', value: rentalCategoryTitle(rental), icon: Package },
    item ? { label: 'Item', value: item, icon: KeyRound } : null,
    { label: 'Duration', value: rentalDurationFact(rental), icon: Clock },
    place ? { label: 'Location', value: place, icon: MapPin } : null,
    cancel ? { label: 'Cancellation', value: cancel.split('.')[0] || cancel, icon: CalendarCheck } : null,
  ].filter(Boolean) as { label: string; value: string; icon: typeof Clock }[];
  const starting = variants
    .map((variant) => rentalOptionRateLabel(rental, effectiveVariantPricing(rental, variant), variant))
    .find(Boolean);

  return (
    <article className="listing-traveler-preview bg-white">
      <PreviewHeader
        kicker={[rentalCategoryTitle(rental), item].filter(Boolean).join(' · ')}
        title={title.trim() || 'Untitled rental'}
        place={place}
        price={starting ? `From ${starting}` : null}
      />
      <div className="mt-4">
        <ListingPdpPhotoGallery
          photos={photos}
          title={title}
          emptyLabel="No photos yet for this rental"
          layout={galleryLayout(viewport)}
        />
      </div>
      {intro ? (
        <p className="tv-tour-subtitle tv-pdp-lede mt-4 max-w-2xl break-words [overflow-wrap:anywhere]">{intro}</p>
      ) : null}
      {facts.length > 0 ? (
        <div className="mt-5">
          <ListingPdpQuickFacts facts={facts} />
        </div>
      ) : null}
      {highlights.filter((line) => line.trim()).length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Highlights</h2>
          <ListingPdpCheckList items={highlights} />
        </section>
      ) : null}
      {variants.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Available options</h2>
          <div className="grid gap-3">
            {variants.map((variant: RentalVariant) => {
              const rates = rentalOptionRateLabel(rental, effectiveVariantPricing(rental, variant), variant);
              const attrLine = Object.values(variant.attributes ?? {}).filter(Boolean).join(' · ');
              const mode = effectiveVariantDurationMode(rental, variant);
              const modeLabel = mode === 'both' ? 'Hourly or daily' : mode === 'hourly' ? 'Hourly' : 'Daily';
              return (
                <div key={variant.id} className="tv-tour-option-card tv-tour-option-card--idle px-3.5 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-[0.9375rem] font-bold leading-snug tracking-tight text-[#111827]">
                      {variant.name.trim() || 'Option'}
                    </p>
                    {rates ? (
                      <p className="tv-tour-option-card__price shrink-0 text-[1.0625rem] font-bold tabular-nums">
                        {rates}
                      </p>
                    ) : null}
                  </div>
                  {attrLine ? <p className="mt-1.5 text-sm leading-snug text-[#273244]">{attrLine}</p> : null}
                  <p className="mt-1.5 text-sm text-ink-muted">{modeLabel}</p>
                  {variant.description?.trim() ? (
                    <p className="mt-1.5 text-sm text-ink-muted">{variant.description.trim()}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
      {description.trim() ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>About this rental</h2>
          <p className="max-w-xl whitespace-pre-wrap text-[15px] leading-[1.65] text-[#273244] break-words [overflow-wrap:anywhere]">
            {description.trim()}
          </p>
        </section>
      ) : null}
      {specs.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Specifications</h2>
          <dl className="divide-y divide-[#E8EBF0]">
            {specs.map(([key, value]) => (
              <div key={key} className="grid gap-1 py-3 sm:grid-cols-[minmax(7.5rem,11rem)_minmax(0,1fr)] sm:gap-6">
                <dt className="text-sm font-semibold tracking-tight text-[#111827]">{rentalSpecLabel(rental, key)}</dt>
                <dd className="text-sm leading-relaxed text-ink-muted">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {(rental.inclusions?.length ?? 0) > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>What&apos;s included</h2>
          <ListingPdpCheckList items={rental.inclusions ?? []} singleColumn />
        </section>
      ) : null}
      <section className={sectionClass}>
        <h2 className={headingClass}>Pickup and return</h2>
        <dl className="divide-y divide-[#E8EBF0]">
          <div className="grid gap-1 py-3 sm:grid-cols-[8.75rem_minmax(0,1fr)] sm:gap-5">
            <dt className="text-sm font-semibold tracking-tight text-[#111827]">Pickup</dt>
            <dd className="space-y-1 text-sm leading-relaxed text-ink-muted">
              <p>{rental.pickupAddress || 'The operator shares the pickup place after booking.'}</p>
              {rentalPickupHandoverLabel(rental) ? <p>{rentalPickupHandoverLabel(rental)}</p> : null}
              {rental.pickupInstructions ? <p>{rental.pickupInstructions}</p> : null}
            </dd>
          </div>
          <div className="grid gap-1 py-3 sm:grid-cols-[8.75rem_minmax(0,1fr)] sm:gap-5">
            <dt className="text-sm font-semibold tracking-tight text-[#111827]">Return</dt>
            <dd className="space-y-1 text-sm leading-relaxed text-ink-muted">
              <p>
                {returnPoint.sameAsPickup
                  ? returnPoint.address
                    ? `Same place as pickup · ${returnPoint.address}`
                    : 'Same place as pickup'
                  : returnPoint.address || 'The operator shares the return place after booking.'}
              </p>
              {rentalReturnHandoverLabel(rental) ? <p>{rentalReturnHandoverLabel(rental)}</p> : null}
            </dd>
          </div>
        </dl>
      </section>
      {cancel ? (
        <ListingPdpPolicyBlock className={sectionClass} body={cancel} />
      ) : null}
      <span className="sr-only">{fromHour ? 'Hourly rental' : 'Daily rental'} · {currency}</span>
    </article>
  );
}
