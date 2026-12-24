import { Check, Minus } from 'lucide-react';
import type { TourPackage } from '../../types/tour';
import {
  TRAVERION_STANDARD_CANCELLATION_POLICY,
  type ListingBookingOption,
} from '../../types/listingExtras';
import { resolveTourPickupMeetingDisplay } from '../../lib/tour-pickup-meeting';
import {
  bookingCutoffTravelerLabel,
  normalizeBookingCutoffHours,
} from '../../lib/tour-departure-cutoff';
import { travelerItinerary } from '../../lib/tour-itinerary';
import {
  ACCESSIBILITY_FEATURES_CATALOG,
  NOT_SUITABLE_FOR_CATALOG,
  WHAT_TO_BRING_CATALOG,
  labelsForCatalogIds,
} from '../../lib/listing-information-catalogs';
import { listingShowsFreeCancellation } from '../../lib/listingTruth';
import { tourPickupKindLabel, tourPickupMapModel } from '../../lib/tour-pdp-pickup-map';
import ListingPdpCheckList from '../ListingPdpCheckList';
import ListingPdpCollapsible from '../ListingPdpCollapsible';
import ListingPdpFaq, { type ListingPdpFaqItem } from '../ListingPdpFaq';
import ListingPdpPolicyBlock from '../ListingPdpPolicyBlock';
import TourPickupMap from './TourPickupMap';

type Legal = {
  operatorName: string;
  business_logo_url: string | null;
  privacy_policy_text: string | null;
  terms_conditions_text: string | null;
  public_description?: string | null;
  company_legal_name?: string | null;
  business_address?: string | null;
};

function publicOperatorSubtitle(legal: Legal, fallback: string): string {
  const parts: string[] = [];
  const company = legal.company_legal_name?.trim() || '';
  if (company && company !== legal.operatorName.trim()) parts.push(company);
  const address = legal.business_address?.trim() || '';
  if (address) {
    const lines = address
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const postalLocality = lines
      .map((line) => line.match(/^\d{4,6}\s+(.+)$/)?.[1]?.trim() || '')
      .find(Boolean);
    if (postalLocality) parts.push(postalLocality);
  }
  return parts.join(' · ') || fallback;
}

type Props = {
  tour: TourPackage;
  /** When set, Pickup and meeting follows this option — not first-option listing denormalization. */
  selectedOption?: ListingBookingOption | null;
  supplierLegal: Legal | null;
  onOpenLegal: (kind: 'privacy' | 'terms') => void;
  /** Reviews sit before the operator. Pass false and render TourOperatorBlock after them. */
  showOperator?: boolean;
  /** Tour PDP renders highlights in the overview column. */
  hideHighlights?: boolean;
};

const sectionClass = 'tv-pdp-section';
const headingClass = 'tv-section-heading';

function Fact({ label, children }: { label: string; children: string }) {
  const value = children.trim();
  if (!value) return null;
  return (
    <div className="tv-tour-important__row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Genuine supplier FAQs only. Auto-generated repeats of visible sections are omitted. */
export function supplierTourFaqItems(tour: TourPackage): ListingPdpFaqItem[] {
  const extras = tour.listingExtras as { faqs?: unknown } | undefined;
  if (!Array.isArray(extras?.faqs)) return [];
  return extras.faqs
    .map((row) => {
      if (!row || typeof row !== 'object') return null;
      const item = row as { question?: unknown; answer?: unknown };
      const question = typeof item.question === 'string' ? item.question.trim() : '';
      const answer = typeof item.answer === 'string' ? item.answer.trim() : '';
      return question && answer ? { question, answer } : null;
    })
    .filter((item): item is ListingPdpFaqItem => Boolean(item));
}

export function TourOperatorBlock({
  supplierLegal,
  onOpenLegal,
  heading = 'About the operator',
  subtitle = 'Experience operator on Traverion',
  privacyNote = null,
}: {
  supplierLegal: Legal;
  onOpenLegal: (kind: 'privacy' | 'terms') => void;
  heading?: string;
  subtitle?: string;
  privacyNote?: string | null;
}) {
  const name = supplierLegal.operatorName.trim();
  if (!name) return null;
  const description = supplierLegal.public_description?.trim() || '';
  const company = supplierLegal.company_legal_name?.trim() || '';
  const address = supplierLegal.business_address?.trim() || '';
  const location = publicOperatorSubtitle(supplierLegal, subtitle);
  const hasPrivacy = Boolean(supplierLegal.privacy_policy_text?.trim());
  const hasTerms = Boolean(supplierLegal.terms_conditions_text?.trim());

  return (
    <section className={`${sectionClass} tv-tour-operator`}>
      <h2 className={headingClass}>{heading}</h2>
      <div className="tv-tour-operator__identity">
        {supplierLegal.business_logo_url ? (
          <img src={supplierLegal.business_logo_url} alt="" className="tv-tour-operator__logo" />
        ) : (
          <div className="tv-tour-operator__mark" aria-hidden>
            {name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <p className="tv-tour-operator__name">{name}</p>
          {location ? <p className="tv-tour-operator__place">{location}</p> : null}
        </div>
      </div>
      {description ? <p className="tv-tour-operator__about">{description}</p> : null}
      {privacyNote?.trim() ? <p className="tv-tour-operator__note">{privacyNote.trim()}</p> : null}
      {company || address ? (
        <dl className="tv-tour-operator__legal">
          {company ? (
            <div>
              <dt>Company</dt>
              <dd>{company}</dd>
            </div>
          ) : null}
          {address ? (
            <div>
              <dt>Registered address</dt>
              <dd>{address}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {hasPrivacy || hasTerms ? (
        <div className="tv-tour-operator__links">
          {hasPrivacy ? (
            <button type="button" onClick={() => onOpenLegal('privacy')} className="tv-btn-ghost">
              Privacy policy
            </button>
          ) : null}
          {hasTerms ? (
            <button type="button" onClick={() => onOpenLegal('terms')} className="tv-btn-ghost">
              Terms & conditions
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export default function TourListingSections({
  tour,
  selectedOption = null,
  supplierLegal,
  onOpenLegal,
  showOperator = true,
  hideHighlights = false,
}: Props) {
  const highlights = tour.highlights.map((h) => String(h).trim()).filter(Boolean);
  const itinerary = travelerItinerary(tour);
  const includes = tour.includes.map((s) => String(s).trim()).filter(Boolean);
  const excludes = tour.excludes.map((s) => String(s).trim()).filter(Boolean);
  const notes = (tour.price?.importantNotes ?? []).map((n) => String(n).trim()).filter(Boolean);
  const extras = tour.listingExtras;
  const whatToBringLabels = labelsForCatalogIds(extras?.whatToBringIds ?? [], WHAT_TO_BRING_CATALOG);
  const notSuitableLabels = labelsForCatalogIds(
    extras?.notSuitableForIds ?? [],
    NOT_SUITABLE_FOR_CATALOG
  );
  const accessibilityLabels = labelsForCatalogIds(
    extras?.accessibilityFeatureIds ?? [],
    ACCESSIBILITY_FEATURES_CATALOG
  );
  const accessibilityShownInEssentials =
    accessibilityLabels.length > 0 || Boolean(extras?.accessibilitySummary?.trim());
  const showImportant =
    Boolean(tour.difficulty) ||
    notes.length > 0 ||
    Boolean(extras?.minGuestAge?.trim()) ||
    Boolean(extras?.knowBeforeYouGo?.trim()) ||
    Boolean(extras?.whatToBring?.trim()) ||
    whatToBringLabels.length > 0 ||
    notSuitableLabels.length > 0 ||
    Boolean(extras?.requirementsNotes?.trim()) ||
    Boolean(extras?.additionalInfo?.trim()) ||
    normalizeBookingCutoffHours(extras?.bookingCutoffHoursBeforeStart) > 0 ||
    (!accessibilityShownInEssentials &&
      (accessibilityLabels.length > 0 || Boolean(extras?.accessibilitySummary?.trim())));
  const pickup = resolveTourPickupMeetingDisplay(tour, selectedOption);
  const pickupKind = tourPickupKindLabel(tour, selectedOption);
  const pickupMap = tourPickupMapModel(tour, selectedOption);
  const cutoffLabel = bookingCutoffTravelerLabel(
    tour.listingExtras?.bookingCutoffHoursBeforeStart ?? 0
  );
  const cancellationBody =
    tour.cancellationPolicy?.trim() || TRAVERION_STANDARD_CANCELLATION_POLICY;
  const faqItems = supplierTourFaqItems(tour);
  const startLocation = tour.startLocation?.trim() || '';
  const endLocation = tour.endLocation?.trim() || tour.dropoffLocation?.trim() || '';

  return (
    <div>
      {!hideHighlights && highlights.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Highlights</h2>
          <ListingPdpCheckList items={highlights} appearance="plain" />
        </section>
      ) : null}

      {itinerary.kind === 'steps' ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Itinerary</h2>
          <ol className="tv-tour-itinerary">
            {startLocation ? (
              <li className="tv-tour-itinerary__stop">
                <p className="tv-tour-itinerary__kicker">Starting location</p>
                <h3>{startLocation}</h3>
              </li>
            ) : null}
            {itinerary.steps.map((day, index) => {
              const location = day.location?.trim() || '';
              const title = day.title?.trim() || '';
              const description = day.description?.trim() || '';
              const activities = (day.activities ?? []).map((a) => String(a).trim()).filter(Boolean);
              return (
                <li key={`${day.day}-${index}`} className="tv-tour-itinerary__stop">
                  <p className="tv-tour-itinerary__kicker">
                    {itinerary.steps.length > 1 ? `Stop ${index + 1}` : 'Stop'}
                    {location ? ` · ${location}` : ''}
                  </p>
                  {title ? <h3>{title}</h3> : null}
                  {description ? <p>{description}</p> : null}
                  {activities.length > 0 ? (
                    <ul>
                      {activities.map((activity) => (
                        <li key={activity}>{activity}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
            {endLocation ? (
              <li className="tv-tour-itinerary__stop">
                <p className="tv-tour-itinerary__kicker">Return location</p>
                <h3>{endLocation}</h3>
              </li>
            ) : null}
          </ol>
        </section>
      ) : null}

      {itinerary.kind === 'notes' ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Itinerary</h2>
          <p className="tv-tour-description">{itinerary.notes}</p>
        </section>
      ) : null}

      {includes.length > 0 || excludes.length > 0 ? (
        <section className={sectionClass}>
          <div className="tv-tour-inclusions">
            {includes.length > 0 ? (
              <div>
                <h2 className={headingClass}>Included</h2>
                <ul>
                  {includes.map((item) => (
                    <li key={item}>
                      <Check className="tv-tour-inclusions__yes" strokeWidth={2.25} aria-hidden />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {excludes.length > 0 ? (
              <div>
                <h2 className={headingClass}>Not included</h2>
                <ul>
                  {excludes.map((item) => (
                    <li key={item}>
                      <Minus className="tv-tour-inclusions__no" strokeWidth={2.25} aria-hidden />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {pickup.visible ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Pickup and meeting point</h2>
          <div className="tv-tour-pickup">
            {pickupKind ? <p className="tv-tour-pickup__kind">{pickupKind}</p> : null}
            {pickup.optionScoped && pickup.optionName ? (
              <p className="tv-tour-pickup__option">Selected option · {pickup.optionName}</p>
            ) : null}
            {pickup.multiOptionHint ? <p>{pickup.multiOptionHint}</p> : null}
            {!pickup.multiOptionHint && pickup.modeIntro ? <p>{pickup.modeIntro}</p> : null}
            {!pickup.multiOptionHint && pickup.place ? (
              <div>
                {pickup.placeLabel ? <p className="tv-tour-pickup__label">{pickup.placeLabel}</p> : null}
                <p className="tv-tour-pickup__place">{pickup.place}</p>
              </div>
            ) : null}
            {!pickup.multiOptionHint && pickup.instructions ? (
              <p className="tv-tour-pickup__instructions">{pickup.instructions}</p>
            ) : null}
            {pickupMap ? <TourPickupMap model={pickupMap} /> : null}
          </div>
        </section>
      ) : null}

      {showImportant ? (
        <section className={sectionClass}>
          <h2 className={headingClass}>Important information</h2>
          <ListingPdpCollapsible
            textForLength={[
              tour.difficulty,
              extras?.knowBeforeYouGo,
              whatToBringLabels.join(' '),
              extras?.whatToBring,
              notSuitableLabels.join(' '),
              extras?.requirementsNotes,
              extras?.minGuestAge,
              accessibilityShownInEssentials ? '' : accessibilityLabels.join(' '),
              accessibilityShownInEssentials ? '' : extras?.accessibilitySummary,
              extras?.additionalInfo,
              cutoffLabel,
              ...notes,
            ]
              .filter(Boolean)
              .join(' ')}
            collapseAtChars={520}
            collapsedMaxHeightClass="max-h-[18rem]"
          >
            <dl className="tv-tour-important">
              {tour.difficulty ? <Fact label="Difficulty">{tour.difficulty}</Fact> : null}
              {extras?.knowBeforeYouGo?.trim() ? (
                <Fact label="Before you go">{extras.knowBeforeYouGo.trim()}</Fact>
              ) : null}
              {whatToBringLabels.length > 0 ? (
                <Fact label="What to bring">{whatToBringLabels.join(', ')}</Fact>
              ) : null}
              {extras?.whatToBring?.trim() ? (
                <Fact label="What to bring">{extras.whatToBring.trim()}</Fact>
              ) : null}
              {notSuitableLabels.length > 0 ? (
                <Fact label="Not suitable">{notSuitableLabels.join(', ')}</Fact>
              ) : null}
              {extras?.requirementsNotes?.trim() ? (
                <Fact label="Requirements">{extras.requirementsNotes.trim()}</Fact>
              ) : null}
              {extras?.minGuestAge?.trim() ? (
                <Fact label="Minimum age">{extras.minGuestAge.trim()}</Fact>
              ) : null}
              {!accessibilityShownInEssentials && accessibilityLabels.length > 0 ? (
                <Fact label="Accessibility">{accessibilityLabels.join(', ')}</Fact>
              ) : null}
              {!accessibilityShownInEssentials && extras?.accessibilitySummary?.trim() ? (
                <Fact label="Accessibility">{extras.accessibilitySummary.trim()}</Fact>
              ) : null}
              {extras?.additionalInfo?.trim() ? (
                <Fact label="Also note">{extras.additionalInfo.trim()}</Fact>
              ) : null}
              {cutoffLabel ? <Fact label="Booking cutoff">{cutoffLabel}</Fact> : null}
              {notes.map((n) => (
                <Fact key={n} label="Note">
                  {n}
                </Fact>
              ))}
            </dl>
          </ListingPdpCollapsible>
        </section>
      ) : null}

      <ListingPdpPolicyBlock
        className={sectionClass}
        title="Cancellation policy"
        summary={
          listingShowsFreeCancellation(tour)
            ? 'Free cancellation up to 24 hours before departure'
            : null
        }
        body={cancellationBody}
      />

      {faqItems.length > 0 ? <ListingPdpFaq items={faqItems} className={sectionClass} /> : null}

      {showOperator && supplierLegal ? (
        <TourOperatorBlock supplierLegal={supplierLegal} onOpenLegal={onOpenLegal} />
      ) : null}
    </div>
  );
}
