import {
  Accessibility,
  CalendarCheck,
  CarFront,
  Clock,
  Languages,
  MapPin,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TourPackage } from '../../types/tour';
import type { ListingBookingOption } from '../../types/listingExtras';
import { tourQuickFacts } from '../../lib/tour-quick-facts';
import {
  ACCESSIBILITY_FEATURES_CATALOG,
  labelsForCatalogIds,
} from '../../lib/listing-information-catalogs';
import ListingPdpQuickFacts from '../ListingPdpQuickFacts';

type Props = {
  tour: TourPackage;
  option?: Pick<
    ListingBookingOption,
    'duration' | 'fulfillment' | 'maxPersons' | 'transportMode' | 'transportOther'
  > | null;
};

const ICONS: Record<string, LucideIcon> = {
  Duration: Clock,
  'Group size': Users,
  Languages: Languages,
  Pickup: MapPin,
  Meeting: MapPin,
  Start: MapPin,
  Transport: CarFront,
  Cancellation: CalendarCheck,
  Accessibility: Accessibility,
};

function pickupValue(raw: string): { label: string; value: string } {
  if (raw === 'Pickup included') return { label: 'Pickup', value: 'Hotel pickup' };
  if (raw === 'Meeting point') return { label: 'Meeting', value: 'Fixed meeting point' };
  if (raw === 'Pickup or meet') return { label: 'Start', value: 'Pickup or meeting point' };
  return { label: 'Start', value: raw };
}

export default function TourQuickFacts({ tour, option }: Props) {
  const facts = tourQuickFacts(tour, option).map((fact) => {
    if (fact.label === 'Language') {
      return { label: 'Languages', value: fact.value, icon: ICONS.Languages };
    }
    if (fact.label === 'Start') {
      const mapped = pickupValue(fact.value);
      return { ...mapped, icon: ICONS[mapped.label] ?? MapPin };
    }
    if (fact.label === 'Cancellation') {
      return { label: 'Cancellation', value: 'Free cancellation', icon: CalendarCheck };
    }
    if (fact.label === 'Transport') {
      return { label: 'Transport', value: fact.value, icon: CarFront };
    }
    return { label: fact.label, value: fact.value, icon: ICONS[fact.label] ?? Clock };
  });

  const accessibilityLabels = labelsForCatalogIds(
    tour.listingExtras?.accessibilityFeatureIds ?? [],
    ACCESSIBILITY_FEATURES_CATALOG
  );
  const accessibility =
    accessibilityLabels[0] || tour.listingExtras?.accessibilitySummary?.trim() || '';
  if (accessibility && !facts.some((fact) => fact.label === 'Accessibility')) {
    facts.push({ label: 'Accessibility', value: accessibility, icon: Accessibility });
  }

  return (
    <section className="tv-tour-essential" aria-labelledby="tour-essential-heading">
      <h2 id="tour-essential-heading" className="tv-section-heading">
        Essential information
      </h2>
      <ListingPdpQuickFacts facts={facts} appearance="plain" className="tv-tour-essential__facts" />
    </section>
  );
}
