import {
  RENTAL_ONBOARDING_SCREENS,
  rentalStageBlocker,
  type RentalOnboardingCheck,
  type RentalOnboardingScreenId,
} from './rental-onboarding';
import {
  STAY_ONBOARDING_SCREENS,
  stayStageBlocker,
  type StayOnboardingCheck,
  type StayOnboardingScreenId,
} from './stay-onboarding';
import {
  TOUR_ONBOARDING_SCREENS,
  tourStageBlocker,
  type TourOnboardingCheck,
  type TourOnboardingScreenId,
} from './tour-onboarding';

export type ListingPreviewStageRow = {
  id: string;
  label: string;
  ready: boolean;
  missing: string | null;
};

const TOUR_STAGE_LABELS: Record<Exclude<TourOnboardingScreenId, 'preview'>, string> = {
  'product-type': 'Product type',
  location: 'Location and language',
  identity: 'Title and introduction',
  experience: 'Description',
  highlights: 'Highlights',
  included: 'Inclusions',
  'guest-prep': 'Guest preparation',
  suitability: 'Suitability',
  'languages-contact': 'Spoken languages',
  'booking-contact': 'Booking contact',
  options: 'Booking options',
  photos: 'Photos',
};

const STAY_STAGE_LABELS: Partial<Record<StayOnboardingScreenId, string>> = {
  location: 'Location',
  confirm: 'Map pin',
  'property-type': 'Property type',
  'property-name': 'Property name',
  'property-intro': 'Introduction',
  amenities: 'Amenities',
  rooms: 'Sleeping',
  description: 'Description',
  highlights: 'Highlights',
  'booking-method': 'Booking method',
  'booking-times': 'Check-in times',
  'booking-cutoff': 'Booking notice',
  availability: 'Availability',
  guests: 'Guests',
  'stay-length': 'Stay length',
  price: 'Nightly price',
  fees: 'Cleaning and extras',
  'arrival-method': 'Arrival method',
  'arrival-notes': 'Arrival notes',
  'booking-contact': 'Booking contact',
  photos: 'Photos',
  'room-photos': 'Room photos',
  cancellation: 'Cancellation',
  'house-rules': 'House rules',
  'quiet-hours': 'Quiet hours',
  safety: 'Safety',
};

export function tourPreviewStageRows(check: TourOnboardingCheck): ListingPreviewStageRow[] {
  return TOUR_ONBOARDING_SCREENS.filter((screen) => screen.id !== 'preview').map((screen) => {
    const missing = tourStageBlocker(screen.id, check);
    return {
      id: screen.id,
      label: TOUR_STAGE_LABELS[screen.id as Exclude<TourOnboardingScreenId, 'preview'>] ?? screen.title,
      ready: missing == null,
      missing,
    };
  });
}

export function stayPreviewStageRows(check: StayOnboardingCheck): ListingPreviewStageRow[] {
  return STAY_ONBOARDING_SCREENS.filter((screen) => screen.id !== 'preview' && screen.id !== 'publish').map(
    (screen) => {
      const missing = stayStageBlocker(screen.id, check);
      return {
        id: screen.id,
        label: STAY_STAGE_LABELS[screen.id] ?? screen.title,
        ready: missing == null,
        missing,
      };
    }
  );
}

export function rentalPreviewStageRows(check: RentalOnboardingCheck): ListingPreviewStageRow[] {
  return RENTAL_ONBOARDING_SCREENS.filter((screen) => screen.id !== 'preview').map((screen) => {
    const missing = rentalStageBlocker(screen.id as RentalOnboardingScreenId, check);
    return {
      id: screen.id,
      label: screen.title,
      ready: missing == null,
      missing,
    };
  });
}
