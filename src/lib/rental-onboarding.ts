/**
 * Rental Creator screens — streamlined journey (24 screens).
 * Duration mode/limits live on each rental option (not a listing screen).
 * Final Review & Publish merges the former preview + publish steps.
 * Split-out screens remap via LEGACY_RENTAL_SCREEN_ALIASES so drafts resume.
 */

import type { RentalDetails } from '../types/rental';
import { rentalCategoryConfig } from './rental-categories';
import { isRentalCancellationPreset } from './rental-cancellation';
import {
  rentalMissingOptionRateMessage,
  rentalOperatingHoursIssue,
  rentalOptionNameReady,
  rentalVariantComplete,
} from './rental-details';
import { bookingContactContinueMessage } from './listing-booking-contact-phone';
import {
  MIN_LISTING_TITLE_LENGTH,
  fullDescriptionContinueMessage,
  shortDescriptionContinueMessage,
} from './listingQualityScore';

/** Short introduction ceiling in the rental creator (must stay ≥ the shared 100-character floor). */
export const RENTAL_SHORT_INTRO_MAX = 280;

export const RENTAL_ONBOARDING_SCREENS = [
  {
    id: 'basics-category',
    group: 'Basics',
    part: '1 of 7',
    title: 'What are you renting out?',
    body: 'Choose the category that best matches your rental.',
  },
  {
    id: 'basics-item',
    group: 'Basics',
    part: '2 of 7',
    title: 'Which item type?',
    body: 'Pick the closest match for this category. You can refine details later.',
  },
  {
    id: 'basics-location',
    group: 'Basics',
    part: '3 of 7',
    title: 'Where is your rental?',
    body: 'Destination, time zone, and the language you write the listing in.',
  },
  {
    id: 'basics-title',
    group: 'Basics',
    part: '4 of 7',
    title: 'Name your rental',
    body: 'A clear title and a short introduction for search and cards.',
  },
  {
    id: 'basics-description',
    group: 'Basics',
    part: '5 of 7',
    title: 'Describe your rental',
    body: 'Write the full description customers read on the listing.',
  },
  {
    id: 'basics-highlights',
    group: 'Basics',
    part: '6 of 7',
    title: 'What makes your rental special?',
    body: 'Add short highlights that help travelers understand why they should book.',
  },
  {
    id: 'basics-specs',
    group: 'Basics',
    part: '7 of 7',
    title: 'Shared specifications',
    body: 'Facts that apply to every option. Sizes and models that differ belong in options.',
  },
  {
    id: 'photos',
    group: 'Photos',
    part: '1 of 1',
    title: 'Add rental photos',
    body: 'The first photo is the cover. Reorder anytime. At least three photos.',
  },
  {
    id: 'pickup-location',
    group: 'Pickup & return',
    part: '1 of 5',
    title: 'Pickup place',
    body: 'Where customers collect the rental.',
  },
  {
    id: 'return-location',
    group: 'Pickup & return',
    part: '2 of 5',
    title: 'Return place',
    body: 'Where customers bring the rental back. Use the same spot as pickup, or set a different place.',
  },
  {
    id: 'hours',
    group: 'Pickup & return',
    part: '3 of 5',
    title: 'Pickup and return hours',
    body: 'Choose the open days, then set one pickup window and one return window.',
  },
  {
    id: 'pickup-handover',
    group: 'Pickup & return',
    part: '4 of 5',
    title: 'Pickup handover',
    body: 'How customers receive the rental at pickup.',
  },
  {
    id: 'return-handover',
    group: 'Pickup & return',
    part: '5 of 5',
    title: 'Return handover',
    body: 'How customers hand the rental back at return.',
  },
  {
    id: 'options',
    group: 'Rental options',
    part: '1 of 1',
    title: 'Rental options',
    body: 'Each option has its own rental type, duration limits, price, and stock.',
  },
  {
    id: 'booking-rules',
    group: 'Availability',
    part: '1 of 1',
    title: 'Notice and preparation',
    body: 'Notice is how far ahead a customer must book. Preparation is the buffer between two rentals.',
  },
  {
    id: 'requirements',
    group: 'Guest information',
    part: '1 of 7',
    title: 'Guest requirements',
    body: 'ID, minimum age, and licence or experience when they apply.',
  },
  {
    id: 'accessibility',
    group: 'Guest information',
    part: '2 of 7',
    title: 'Accessibility',
    body: 'Access at pickup when it applies to this rental.',
  },
  {
    id: 'suitability',
    group: 'Guest information',
    part: '3 of 7',
    title: 'Suitability',
    body: 'Optional notes on who this rental suits.',
  },
  {
    id: 'inclusions',
    group: 'Guest information',
    part: '4 of 7',
    title: "What's included and restricted",
    body: 'Optional. List what comes with the rental, and any uses you do not allow.',
  },
  {
    id: 'rules',
    group: 'Guest information',
    part: '5 of 7',
    title: 'Rental rules',
    body: 'Optional. Write the practical rules guests should follow.',
  },
  {
    id: 'cancellation',
    group: 'Guest information',
    part: '6 of 7',
    title: 'Cancellation policy',
    body: 'Choose how far ahead guests may request cancellation. Requests are not guaranteed refunds.',
  },
  {
    id: 'deposit-info',
    group: 'Guest information',
    part: '7 of 7',
    title: 'Deposits and insurance',
    body: 'Optional terms you handle yourself. Traverion does not collect deposits or manage insurance claims.',
  },
  {
    id: 'booking-contact',
    group: 'Booking contact',
    part: '1 of 1',
    title: 'Booking contact',
    body: 'Provide a phone number guests can use to contact you about their booking.',
  },
  {
    id: 'preview',
    group: 'Completion',
    part: '1 of 1',
    title: 'Review & Publish',
    body: 'Review the listing, fix anything missing, then publish.',
  },
] as const;

export type RentalOnboardingScreenId = (typeof RENTAL_ONBOARDING_SCREENS)[number]['id'];

/**
 * Maps retired screen ids onto the current 24-screen journey so drafts resume.
 * Listing-level duration screens now land on options (duration lives per option).
 * accessibility and suitability are first-class screens (no longer aliased).
 * Former standalone publish step resumes on Review & Publish.
 */
export const LEGACY_RENTAL_SCREEN_ALIASES: Record<string, RentalOnboardingScreenId> = {
  category: 'basics-category',
  'item-type': 'basics-item',
  location: 'basics-location',
  language: 'basics-location',
  title: 'basics-title',
  intro: 'basics-title',
  description: 'basics-description',
  highlights: 'basics-highlights',
  specs: 'basics-specs',
  gallery: 'photos',
  pickup: 'pickup-location',
  return: 'return-location',
  collection: 'pickup-handover',
  handover: 'pickup-handover',
  duration: 'options',
  'duration-mode': 'options',
  'duration-limits': 'options',
  'daily-rules': 'options',
  'daily-counting': 'options',
  buffers: 'booking-rules',
  notice: 'booking-rules',
  'availability-summary': 'options',
  pricing: 'options',
  'multi-day': 'options',
  'pricing-overrides': 'options',
  earnings: 'options',
  /** Pre-split “Who can book” drafts resume on guest requirements. */
  'who-can-book': 'requirements',
  restrictions: 'inclusions',
  /** Merged into Review & Publish. */
  publish: 'preview',
};

export function rentalScreenIndex(id: string): number {
  const index = RENTAL_ONBOARDING_SCREENS.findIndex((screen) => screen.id === id);
  return index >= 0 ? index : 0;
}

export function resolveRentalScreenId(storedId: string | null | undefined): RentalOnboardingScreenId {
  if (!storedId) return RENTAL_ONBOARDING_SCREENS[0].id;
  if (RENTAL_ONBOARDING_SCREENS.some((s) => s.id === storedId)) {
    return storedId as RentalOnboardingScreenId;
  }
  const aliased = LEGACY_RENTAL_SCREEN_ALIASES[storedId];
  if (aliased) return aliased;
  return RENTAL_ONBOARDING_SCREENS[0].id;
}

export function rentalScreenIndexFromStorage(storedId: string | null): number {
  return rentalScreenIndex(resolveRentalScreenId(storedId));
}

export type RentalOnboardingCheck = {
  title: string;
  subtitle?: string;
  description?: string;
  highlights?: string[];
  galleryCount: number;
  city: string;
  country: string;
  experienceLanguage: string;
  rental: RentalDetails;
  bookingContactPhoneE164?: string;
};

export function rentalStageBlocker(screenId: RentalOnboardingScreenId, check: RentalOnboardingCheck): string | null {
  const r = check.rental;

  switch (screenId) {
    case 'basics-category':
      return r.category ? null : 'Choose a rental category to continue.';
    case 'basics-item': {
      if (!r.category) return 'Choose a rental category first.';
      const cfg = rentalCategoryConfig(r.category);
      if (r.itemType === 'custom') {
        if (!cfg?.allowCustomItemType) return 'Choose an item type.';
        return (r.customItemType ?? '').trim() ? null : 'Enter a custom item type.';
      }
      if (!r.itemType || !cfg?.itemTypes.some((t) => t.id === r.itemType)) {
        return 'Choose an item type.';
      }
      return null;
    }
    case 'basics-location':
      if (!(check.city || '').trim()) return 'Add a city.';
      if (!(check.country || '').trim()) return 'Add a country.';
      if (!(check.experienceLanguage || '').trim()) return 'Choose a listing language.';
      return null;
    case 'basics-title': {
      const title = (check.title || '').trim();
      if (title.length < MIN_LISTING_TITLE_LENGTH) {
        return `Use a title of at least ${MIN_LISTING_TITLE_LENGTH} characters.`;
      }
      return shortDescriptionContinueMessage(r.shortIntro || check.subtitle, RENTAL_SHORT_INTRO_MAX);
    }
    case 'basics-description':
      return fullDescriptionContinueMessage(check.description);
    case 'basics-highlights':
      return null;
    case 'basics-specs':
      return null;
    case 'photos': {
      if (check.galleryCount < 1) return 'Add at least one photo.';
      if (check.galleryCount < 3) return 'Add at least 3 photos before continuing.';
      return null;
    }
    case 'pickup-location':
      return (r.pickupAddress || '').trim().length >= 5
        ? null
        : 'Add a pickup address or meeting place.';
    case 'return-location':
      if (r.returnSameAsPickup === false && (r.returnAddress || '').trim().length < 5) {
        return 'Add a return address, or choose same as pickup.';
      }
      return null;
    case 'pickup-handover':
      return r.staffAssisted === true || r.staffAssisted === false
        ? null
        : 'Choose staff handover or self-service pickup.';
    case 'return-handover':
      return r.returnStaffAssisted === true || r.returnStaffAssisted === false
        ? null
        : 'Choose staff return or self-service return.';
    case 'hours': {
      const open = (r.operatingDays ?? []).some((d) => d.open);
      if (!open) return 'Select at least one operating day.';
      return rentalOperatingHoursIssue(r.operatingDays);
    }
    case 'options': {
      const variants = r.variants ?? [];
      if (variants.length < 1) return 'Add at least one rental option.';
      if (!variants.some((v) => rentalVariantComplete(v, r))) {
        return 'Finish at least one rental option with name, quantity, duration, and pricing.';
      }
      if (!variants.every((v) => rentalOptionNameReady(v.name) && v.quantity >= 1)) {
        return 'Each option needs a name and at least 1 unit.';
      }
      return rentalMissingOptionRateMessage(r);
    }
    case 'booking-rules':
      return null;
    case 'requirements':
      if (r.category === 'snowmobiles' || r.category === 'vehicles') {
        const license = (r.requirements?.license ?? '').trim();
        if (!license) return 'Describe the licence or driver requirements.';
      }
      return null;
    case 'accessibility':
    case 'suitability':
      return null;
    case 'cancellation':
      return isRentalCancellationPreset(r.cancellationPreset) ? null : 'Choose a cancellation policy.';
    case 'inclusions':
    case 'rules':
    case 'booking-contact':
      return bookingContactContinueMessage(check.bookingContactPhoneE164);
    case 'deposit-info':
    case 'preview':
      // Review & Publish never blocks Continue — publish actions use rentalPublishBlockers.
      return null;
    default:
      return null;
  }
}

export function rentalPublishBlockers(check: RentalOnboardingCheck): string[] {
  const out: string[] = [];
  const r = check.rental;
  if (!r.category) out.push('Choose a rental category.');
  if (!r.itemType && !(r.customItemType || '').trim()) out.push('Choose an item type.');
  const title = (check.title || '').trim();
  if (title.length < MIN_LISTING_TITLE_LENGTH) {
    out.push(`Title is too short — add a clear, specific title (${MIN_LISTING_TITLE_LENGTH} characters minimum).`);
  }
  const shortIssue = shortDescriptionContinueMessage(r.shortIntro || check.subtitle, RENTAL_SHORT_INTRO_MAX);
  if (shortIssue) out.push(shortIssue);
  const fullIssue = fullDescriptionContinueMessage(check.description);
  if (fullIssue) out.push(fullIssue);
  if (!(check.city || '').trim() || !(check.country || '').trim()) out.push('Add city and country.');
  if (check.galleryCount < 3) out.push('Add at least 3 photos.');
  if (!(r.pickupAddress || '').trim()) out.push('Add pickup location.');
  if (r.returnSameAsPickup === false && !(r.returnAddress || '').trim()) {
    out.push('Add a return address, or choose same as pickup.');
  }
  if (r.staffAssisted !== true && r.staffAssisted !== false) {
    out.push('Choose a pickup handover method.');
  }
  if (r.returnStaffAssisted !== true && r.returnStaffAssisted !== false) {
    out.push('Choose a return handover method.');
  }
  const variants = r.variants ?? [];
  if (variants.length < 1) out.push('Add at least one rental option.');
  for (const v of variants) {
    if (!rentalVariantComplete(v, r)) {
      out.push(`Finish option “${v.name || 'Untitled'}” (quantity, duration, and pricing).`);
    }
  }
  const cfg = rentalCategoryConfig(r.category);
  if ((cfg?.id === 'snowmobiles' || cfg?.id === 'vehicles') && !(r.requirements?.license || '').trim()) {
    out.push('Add licence or driver requirements.');
  }
  if (!isRentalCancellationPreset(r.cancellationPreset)) out.push('Choose a cancellation policy.');
  return out;
}

export function rentalScreenIndexForPublishLine(line: string): number {
  const text = line.toLowerCase();
  if (/booking contact|phone number|international phone/.test(text)) return rentalScreenIndex('booking-contact');
  if (/photo|gallery|image/.test(text)) return rentalScreenIndex('photos');
  if (/item type/.test(text)) return rentalScreenIndex('basics-item');
  if (/categor/.test(text)) return rentalScreenIndex('basics-category');
  if (/short description|subtitle|introduction/.test(text) && !/full description/.test(text)) {
    return rentalScreenIndex('basics-title');
  }
  if (/title/.test(text)) return rentalScreenIndex('basics-title');
  if (/highlight/.test(text)) return rentalScreenIndex('basics-highlights');
  if (/full description|description/.test(text)) return rentalScreenIndex('basics-description');
  if (/city|country|location|language/.test(text)) return rentalScreenIndex('basics-location');
  if (/return handover|staff return|self-service return/.test(text)) {
    return rentalScreenIndex('return-handover');
  }
  if (/pickup handover|staff handover|self-service pickup|handover method/.test(text)) {
    return rentalScreenIndex('pickup-handover');
  }
  if (/handover/.test(text)) return rentalScreenIndex('pickup-handover');
  if (/hours/.test(text)) return rentalScreenIndex('hours');
  if (/return address|return location|same as pickup/.test(text)) return rentalScreenIndex('return-location');
  if (/pickup|return/.test(text)) return rentalScreenIndex('pickup-location');
  if (/option|variant|quantity|pricing|price|duration|hourly|daily/.test(text)) {
    return rentalScreenIndex('options');
  }
  if (/notice|buffer|preparation/.test(text)) return rentalScreenIndex('booking-rules');
  if (/accessib/.test(text)) return rentalScreenIndex('accessibility');
  if (/suitab|difficulty|skill/.test(text)) return rentalScreenIndex('suitability');
  if (/snowmobile|license|licence|requirement|minimum age|identification|\bid\b/.test(text)) {
    return rentalScreenIndex('requirements');
  }
  if (/restriction|included|inclusion/.test(text)) return rentalScreenIndex('inclusions');
  if (/cancellation|policy/.test(text)) return rentalScreenIndex('cancellation');
  return rentalScreenIndex('preview');
}

/** Completion checklist groups for the finish screen. */
export const RENTAL_COMPLETION_GROUPS: {
  id: string;
  label: string;
  screens: RentalOnboardingScreenId[];
}[] = [
  {
    id: 'details',
    label: 'Listing details',
    screens: [
      'basics-category',
      'basics-item',
      'basics-location',
      'basics-title',
      'basics-description',
      'basics-highlights',
      'basics-specs',
    ],
  },
  { id: 'photos', label: 'Photos', screens: ['photos'] },
  { id: 'options', label: 'Rental options', screens: ['options'] },
  { id: 'pricing', label: 'Availability', screens: ['booking-rules'] },
  {
    id: 'pickup',
    label: 'Pickup and return',
    screens: ['pickup-location', 'return-location', 'hours', 'pickup-handover', 'return-handover'],
  },
  {
    id: 'guest',
    label: 'Guest information and policies',
    screens: [
      'requirements',
      'accessibility',
      'suitability',
      'inclusions',
      'rules',
      'cancellation',
      'deposit-info',
      'booking-contact',
    ],
  },
];
