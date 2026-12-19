/**
 * Tour option wizard: 5 supplier-facing steps with strict forward gating for NEW options.
 *
 * Scenes: Setup → Meeting & Pickups → Pricing → Availability → Booking settings.
 * Schedules own dates, days, departure, and price on Availability.
 * A schedule’s booking size and groups override the option Pricing defaults at checkout.
 * Option Pricing owns charge model, booking size, and departure capacity.
 * Cutoff (option) and listing timezone live on Booking settings.
 *
 * Existing options remain freely visitable so legacy data is not trapped behind new gates.
 */

import type { ListingBookingOption } from '../types/listingExtras';
import { listingCreationAccessState, previousStepsSatisfied } from './listing-creation-progression';
import type { ListingCreationNavItem } from './listing-creation-workspace';
import { formatOptionWeekdays } from './booking-quote';
import {
  bookingOptionAvailabilitySceneIssues,
  bookingOptionCapacityIssues,
  bookingOptionChargeModelIssues,
  bookingOptionIdentityIssues,
  bookingOptionMeetingIssues,
  bookingOptionMeetingLocationIssues,
  bookingOptionMeetingStartIssues,
  bookingOptionPickupTimingIssues,
  bookingOptionBookingSizeIssues,
  bookingOptionDepartureCapacityIssues,
  bookingOptionPricingIssues,
  bookingOptionPricingSceneIssues,
  bookingOptionSetupIssues,
  bookingOptionStartModeIssues,
  type OptionEndingDateState,
} from './listing-option-validation';

/** Internal Setup screens. Both stay on the Setup sidebar item. */
export type TourOptionSetupPart = 0 | 1;

/** Internal Meeting & Pickups screens. Pickup adds a timing screen. */
export type TourOptionMeetingPart = 0 | 1 | 2 | 3;

/** Internal Pricing screens. All three stay on the Pricing sidebar item. */
export type TourOptionPricingPart = 0 | 1 | 2;

export function lastTourOptionMeetingPart(option: ListingBookingOption): TourOptionMeetingPart {
  return option.fulfillment === 'pickup' ? 3 : 2;
}

export function tourOptionMeetingPartCount(option: ListingBookingOption): number {
  return lastTourOptionMeetingPart(option) + 1;
}

export const TOUR_OPTION_SCENES = [
  { id: 'setup', label: 'Setup', question: 'What are you offering?' },
  { id: 'meeting', label: 'Meeting & Pickups', question: 'Where will guests start and finish?' },
  { id: 'pricing', label: 'Pricing', question: 'How will guests be charged?' },
  { id: 'availability', label: 'Availability', question: 'When can guests book?' },
  { id: 'booking_settings', label: 'Booking settings', question: 'Booking cutoff and timezone' },
] as const;

export type TourOptionSceneId = (typeof TOUR_OPTION_SCENES)[number]['id'];
export const TOUR_OPTION_SCENE_COUNT = TOUR_OPTION_SCENES.length;

/** Scene index for schedule management (Availability). */
export const TOUR_OPTION_AVAILABILITY_SCENE_INDEX = TOUR_OPTION_SCENES.findIndex(
  (s) => s.id === 'availability'
);

export function clampTourOptionSceneIndex(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(TOUR_OPTION_SCENE_COUNT - 1, Math.trunc(index)));
}

export function nextTourOptionScene(index: number): number {
  return clampTourOptionSceneIndex(index + 1);
}

export function previousTourOptionScene(index: number): number {
  return clampTourOptionSceneIndex(index - 1);
}

/** Booking settings has no required fields — timezone always resolves; cutoff may inherit. */
export function isTourOptionBookingSettingsSatisfied(): boolean {
  return true;
}

/** Finish is allowed only when Setup, Meeting, Pricing, and Availability are ready. */
export function isTourOptionReadyToFinish(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): boolean {
  return [0, 1, 2, 3].every((index) => isTourOptionSceneSatisfied(index, option, ending));
}

export function isTourOptionSceneSatisfied(
  sceneIndex: number,
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): boolean {
  const scene = TOUR_OPTION_SCENES[clampTourOptionSceneIndex(sceneIndex)];
  if (!scene) return false;
  if (scene.id === 'setup') return bookingOptionSetupIssues(option).length === 0;
  if (scene.id === 'meeting') return bookingOptionMeetingIssues(option).length === 0;
  if (scene.id === 'pricing') return bookingOptionPricingSceneIssues(option).length === 0;
  if (scene.id === 'availability') {
    return bookingOptionAvailabilitySceneIssues(option, ending).length === 0;
  }
  if (scene.id === 'booking_settings') {
    return isTourOptionBookingSettingsSatisfied() && isTourOptionReadyToFinish(option, ending);
  }
  return false;
}

export function canVisitTourOptionScene(input: {
  targetIndex: number;
  isNewOption: boolean;
  option: ListingBookingOption;
  ending?: OptionEndingDateState;
}): boolean {
  if (!input.isNewOption) return true;
  return previousStepsSatisfied(input.targetIndex, (index) =>
    isTourOptionSceneSatisfied(index, input.option, input.ending)
  );
}

export function canContinueTourOptionScene(input: {
  sceneIndex: number;
  option: ListingBookingOption;
  ending?: OptionEndingDateState;
  setupPart?: TourOptionSetupPart;
  meetingPart?: TourOptionMeetingPart;
  pricingPart?: TourOptionPricingPart;
}): boolean {
  const scene = TOUR_OPTION_SCENES[clampTourOptionSceneIndex(input.sceneIndex)];
  if (scene?.id === 'setup' && input.setupPart === 0) {
    return bookingOptionIdentityIssues(input.option).length === 0;
  }
  if (scene?.id === 'setup' && input.setupPart === 1) {
    return bookingOptionStartModeIssues(input.option).length === 0;
  }
  if (scene?.id === 'meeting' && input.meetingPart != null) {
    if (input.meetingPart === 0) return bookingOptionMeetingStartIssues(input.option).length === 0;
    if (input.meetingPart === 1) return bookingOptionMeetingLocationIssues(input.option).length === 0;
    if (input.meetingPart === 2 && input.option.fulfillment === 'pickup') {
      return bookingOptionPickupTimingIssues(input.option).length === 0;
    }
  }
  if (scene?.id === 'pricing' && input.pricingPart === 0) {
    return bookingOptionChargeModelIssues(input.option).length === 0;
  }
  if (scene?.id === 'pricing' && input.pricingPart === 1) {
    return (
      bookingOptionChargeModelIssues(input.option).length === 0 &&
      bookingOptionBookingSizeIssues(input.option).length === 0
    );
  }
  if (scene?.id === 'pricing' && input.pricingPart === 2) {
    return (
      bookingOptionChargeModelIssues(input.option).length === 0 &&
      bookingOptionBookingSizeIssues(input.option).length === 0 &&
      bookingOptionDepartureCapacityIssues(input.option).length === 0
    );
  }
  if (scene?.id === 'booking_settings') {
    return isTourOptionReadyToFinish(input.option, input.ending);
  }
  return isTourOptionSceneSatisfied(input.sceneIndex, input.option, input.ending);
}

export function tourOptionSceneContinueHint(input: {
  sceneIndex: number;
  option: ListingBookingOption;
  ending?: OptionEndingDateState;
  canContinue: boolean;
  setupPart?: TourOptionSetupPart;
  meetingPart?: TourOptionMeetingPart;
  pricingPart?: TourOptionPricingPart;
}): string | null {
  if (input.canContinue) return null;
  const scene = TOUR_OPTION_SCENES[clampTourOptionSceneIndex(input.sceneIndex)];
  if (scene?.id === 'setup' && input.setupPart === 0) {
    return bookingOptionIdentityIssues(input.option)[0] ?? 'Finish Setup to continue.';
  }
  if (scene?.id === 'setup' && input.setupPart === 1) {
    return bookingOptionStartModeIssues(input.option)[0] ?? 'Choose a start time style to continue.';
  }
  if (scene?.id === 'setup') return bookingOptionSetupIssues(input.option)[0] ?? 'Finish Setup to continue.';
  if (scene?.id === 'meeting' && input.meetingPart === 0) {
    return bookingOptionMeetingStartIssues(input.option)[0] ?? 'Choose how travelers meet you.';
  }
  if (scene?.id === 'meeting' && input.meetingPart === 1) {
    return bookingOptionMeetingLocationIssues(input.option)[0] ?? 'Finish the pickup area to continue.';
  }
  if (scene?.id === 'meeting' && input.meetingPart === 2 && input.option.fulfillment === 'pickup') {
    return bookingOptionPickupTimingIssues(input.option)[0] ?? 'Finish pickup timing to continue.';
  }
  if (scene?.id === 'meeting') {
    return bookingOptionMeetingIssues(input.option)[0] ?? 'Finish Meeting & Pickups to continue.';
  }
  if (scene?.id === 'pricing' && input.pricingPart === 0) {
    return bookingOptionChargeModelIssues(input.option)[0] ?? 'Choose how guests will be charged.';
  }
  if (scene?.id === 'pricing' && input.pricingPart === 1) {
    return (
      bookingOptionChargeModelIssues(input.option)[0] ??
      bookingOptionBookingSizeIssues(input.option)[0] ??
      'Set how many guests can book together.'
    );
  }
  if (scene?.id === 'pricing' && input.pricingPart === 2) {
    return (
      bookingOptionChargeModelIssues(input.option)[0] ??
      bookingOptionBookingSizeIssues(input.option)[0] ??
      bookingOptionDepartureCapacityIssues(input.option)[0] ??
      'Set how many guests can join each departure.'
    );
  }
  if (scene?.id === 'pricing') {
    return bookingOptionPricingSceneIssues(input.option)[0] ?? 'Finish Pricing to continue.';
  }
  if (scene?.id === 'availability') {
    return (
      bookingOptionAvailabilitySceneIssues(input.option, input.ending)[0] ??
      'Add a ready schedule to continue.'
    );
  }
  if (scene?.id === 'booking_settings') {
    const firstIncomplete = [0, 1, 2, 3].find(
      (index) => !isTourOptionSceneSatisfied(index, input.option, input.ending)
    );
    if (firstIncomplete == null) return null;
    return (
      tourOptionSceneContinueHint({
        sceneIndex: firstIncomplete,
        option: input.option,
        ending: input.ending,
        canContinue: false,
      }) ?? 'Finish the remaining option details before completing.'
    );
  }
  return 'Finish the remaining option details before completing.';
}

export function tourOptionLockedReason(input: {
  targetIndex: number;
  option: ListingBookingOption;
  ending?: OptionEndingDateState;
}): string {
  if (input.targetIndex <= 0) return '';
  const firstIncomplete = Array.from({ length: input.targetIndex }, (_, i) => i).find(
    (i) => !isTourOptionSceneSatisfied(i, input.option, input.ending)
  );
  if (firstIncomplete == null) return '';
  return (
    tourOptionSceneContinueHint({
      sceneIndex: firstIncomplete,
      option: input.option,
      ending: input.ending,
      canContinue: false,
    }) ?? 'Complete the previous step first.'
  );
}

export function tourOptionContextNavItems(
  currentIndex: number,
  options?: {
    isNewOption?: boolean;
    option?: ListingBookingOption;
    ending?: OptionEndingDateState;
  }
): ListingCreationNavItem[] {
  const current = clampTourOptionSceneIndex(currentIndex);
  const isNewOption = options?.isNewOption === true;
  const option = options?.option;
  return TOUR_OPTION_SCENES.map((scene, index) => ({
    id: scene.id,
    label: scene.label,
    state: listingCreationAccessState({
      index,
      currentIndex: current,
      isNewCreation: isNewOption,
      isSatisfied: (idx) => (option ? isTourOptionSceneSatisfied(idx, option, options?.ending) : idx < current),
    }),
  }));
}

export function isOptionAvailabilityConfigured(option: ListingBookingOption): boolean {
  return option.weekdays.some(Boolean) && option.startTime.trim().length > 0;
}

export function isOptionPricingConfigured(option: ListingBookingOption): boolean {
  return bookingOptionPricingIssues(option).length === 0;
}

export function isOptionCapacityConfigured(option: ListingBookingOption): boolean {
  return bookingOptionCapacityIssues(option).length === 0;
}

export function summarizeOptionAvailability(option: ListingBookingOption): string {
  if (!isOptionAvailabilityConfigured(option)) return 'Not configured';
  const days = formatOptionWeekdays(option.weekdays);
  const from = option.availabilityDateFrom.trim();
  const to = option.availabilityDateTo.trim();
  const range = from && to ? `${from} – ${to}` : from ? `From ${from}` : to ? `Until ${to}` : 'Ongoing';
  const time = option.startTime.trim();
  return [range, days, time].filter(Boolean).join(' · ');
}

export function summarizeOptionCapacity(option: ListingBookingOption): string {
  if (!isOptionCapacityConfigured(option)) return 'Not configured';
  return `${option.minPersons}–${option.maxPersons} guests · ${option.maxSpotsPerSlot} per departure`;
}

export function summarizeOptionChargeModel(option: ListingBookingOption): string {
  if (
    option.chargeModel === 'flat_group' ||
    (option.isPrivate && option.privatePricing === 'flat_group')
  ) {
    return 'Whole group';
  }
  if (option.pricingMode === 'age_dependent') return 'Per person · by age';
  return 'Per person';
}

export function optionAvailabilityPricingReady(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): boolean {
  return isTourOptionSceneSatisfied(TOUR_OPTION_AVAILABILITY_SCENE_INDEX, option, ending);
}
