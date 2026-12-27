/**
 * Bookable-option validation truth for the supplier wizard.
 * Publish still uses listingPublishGate; this module must not invent extra requirements.
 */

import type { ListingBookingOption } from '../types/listingExtras';
import { getListingBookingOptionDurationIssue, TOUR_OPTION_INFO_MAX } from '../types/listingExtras';
import { LISTING_CAPACITY_MAX, maxWholeGroupsForSlot } from './listing-option-schedules';
import { priceCategoryValidationMessages } from './price-categories';
import { optionScheduleManagementIssues } from './listing-schedule-wizard';
import {
  effectiveBookingCutoffHours,
  lateCutoffMoreRestrictive,
} from './booking-cutoff-duration';
import { resolveLastMinuteCutoffHours } from './last-minute-booking';

export type OptionEndingDateState = {
  hasEndingDate: boolean;
  /** Listing-level cutoff used when the option has not stored its own rule. */
  listingCutoffHours?: number;
};

/** Name, description, and duration. Start time style is the next Setup screen. */
export function bookingOptionIdentityIssues(option: ListingBookingOption): string[] {
  const msg: string[] = [];
  if (!option.name.trim()) {
    msg.push('Add an option name to continue.');
  }
  const durIssue = getListingBookingOptionDurationIssue(option.duration);
  if (durIssue) msg.push(durIssue);
  if (option.optionInfo.trim().length < 3) {
    msg.push(
      `Add an option description (shown on the tour page) — at least 3 characters, max ${TOUR_OPTION_INFO_MAX}.`
    );
  } else if (option.optionInfo.length > TOUR_OPTION_INFO_MAX) {
    msg.push(`Keep the option description to ${TOUR_OPTION_INFO_MAX} characters or fewer.`);
  }
  return msg;
}

export function bookingOptionStartModeIssues(option: ListingBookingOption): string[] {
  if (option.startMode !== 'fixed' && option.startMode !== 'flexible') {
    return ['Choose fixed start time or flexible operating hours.'];
  }
  return [];
}

export function bookingOptionSetupIssues(option: ListingBookingOption): string[] {
  return [
    ...bookingOptionIdentityIssues(option),
    ...bookingOptionStartModeIssues(option),
    ...bookingOptionChargeModelIssues(option),
  ];
}

export function bookingOptionChargeModelIssues(option: ListingBookingOption): string[] {
  if (option.chargeModel !== 'per_person' && option.chargeModel !== 'flat_group') {
    return ['Choose how guests will be charged.'];
  }
  return [];
}

export function isWholeGroupChargeModel(option: ListingBookingOption): boolean {
  return (
    option.chargeModel === 'flat_group' ||
    (option.isPrivate === true && option.privatePricing === 'flat_group')
  );
}

function firstScheduleGroupCapacity(option: ListingBookingOption): {
  maxPersons: number;
  maxGroupsPerSlot: number;
} | null {
  if (!Array.isArray(option.schedules)) return null;
  for (const schedule of option.schedules) {
    const size = schedule.maxPersons >= 1 ? schedule.maxPersons : 0;
    const groups =
      typeof schedule.maxGroupsPerSlot === 'number' && schedule.maxGroupsPerSlot >= 1
        ? schedule.maxGroupsPerSlot
        : 0;
    if (size >= 1 && groups >= 1) return { maxPersons: size, maxGroupsPerSlot: groups };
  }
  return null;
}

/** Group size and concurrent groups already stored on the option or a schedule. */
export function resolvedOptionGroupCapacity(option: ListingBookingOption): {
  maxPersons: number;
  maxGroupsPerSlot: number;
} {
  const schedule = firstScheduleGroupCapacity(option);
  const maxPersons =
    option.maxPersons >= 1 ? option.maxPersons : schedule?.maxPersons ?? 0;
  const storedGroups =
    typeof option.maxGroupsPerSlot === 'number' && option.maxGroupsPerSlot >= 1
      ? option.maxGroupsPerSlot
      : 0;
  const maxGroupsPerSlot =
    storedGroups >= 1
      ? storedGroups
      : schedule?.maxGroupsPerSlot ??
        (maxPersons >= 1 && option.maxSpotsPerSlot >= 1
          ? Math.max(1, maxWholeGroupsForSlot(option.maxSpotsPerSlot, maxPersons) > 0 ? 1 : 0)
          : 0);
  return { maxPersons, maxGroupsPerSlot };
}

/**
 * Individual reservation size. This is not departure inventory.
 * A matching schedule overrides these option defaults at checkout.
 */
export function bookingOptionBookingSizeIssues(option: ListingBookingOption): string[] {
  const msg: string[] = [];
  if (!Array.isArray(option.schedules)) {
    return bookingOptionCapacityIssues(option).filter((line) => !/spots|departure|start time/i.test(line));
  }
  if (option.minPersons < 1) {
    msg.push('Set the minimum guests per booking.');
  }
  if (option.maxPersons < 1) {
    msg.push(
      isWholeGroupChargeModel(option)
        ? 'Set how many guests the group price covers.'
        : 'Set the maximum guests per booking.'
    );
  } else if (option.maxPersons < option.minPersons) {
    msg.push('Maximum guests per booking must be at least the minimum.');
  }
  if (option.minPersons > LISTING_CAPACITY_MAX || option.maxPersons > LISTING_CAPACITY_MAX) {
    msg.push(`Booking size cannot exceed ${LISTING_CAPACITY_MAX} guests.`);
  }
  if (
    option.maxPersons >= 1 &&
    option.maxSpotsPerSlot >= 1 &&
    option.maxPersons > option.maxSpotsPerSlot
  ) {
    msg.push('Maximum guests per booking cannot exceed departure capacity.');
  }
  return msg;
}

/**
 * Combined departure capacity. Inventory stays traveler seats (`maxSpotsPerSlot`).
 * Group bookings share that departure; they are not assumed to be private.
 */
export function bookingOptionDepartureCapacityIssues(option: ListingBookingOption): string[] {
  const msg: string[] = [];
  if (!Array.isArray(option.schedules)) {
    if (option.maxSpotsPerSlot < 1) msg.push('Set the total guest capacity per departure.');
    return msg;
  }
  if (option.maxSpotsPerSlot < 1) {
    msg.push('Set the total guest capacity per departure.');
  } else if (option.maxSpotsPerSlot > LISTING_CAPACITY_MAX) {
    msg.push(`Capacity cannot exceed ${LISTING_CAPACITY_MAX} travelers.`);
  } else if (option.maxPersons >= 1 && option.maxSpotsPerSlot < option.maxPersons) {
    msg.push('Departure capacity must be at least the maximum guests per booking.');
  }
  if (isWholeGroupChargeModel(option)) {
    const group = resolvedOptionGroupCapacity(option);
    if (group.maxGroupsPerSlot < 1) {
      msg.push('Set the maximum groups per departure.');
    } else if (
      option.maxPersons >= 1 &&
      option.maxSpotsPerSlot >= 1 &&
      group.maxGroupsPerSlot * option.maxPersons > option.maxSpotsPerSlot
    ) {
      msg.push('Those groups cannot fit in this departure’s guest capacity.');
    }
  }
  return msg;
}

/**
 * Capacity fields for the selected charge method.
 * Inventory stays traveler seats per departure (`maxSpotsPerSlot`).
 * Booking size is one reservation; departure capacity is the combined total.
 */
export function bookingOptionPricingCapacityIssues(option: ListingBookingOption): string[] {
  if (!Array.isArray(option.schedules)) {
    return [...bookingOptionPricingIssues(option), ...bookingOptionCapacityIssues(option)];
  }
  return [...bookingOptionBookingSizeIssues(option), ...bookingOptionDepartureCapacityIssues(option)];
}

/**
 * Pricing scene: charge method only for schedule-based options.
 * Booking size, departure capacity, and prices live on each schedule.
 * Legacy non-schedule options still collect price amounts and capacity on Pricing.
 */
export function bookingOptionPricingSceneIssues(option: ListingBookingOption): string[] {
  if (Array.isArray(option.schedules)) {
    return bookingOptionChargeModelIssues(option);
  }
  return [...bookingOptionChargeModelIssues(option), ...bookingOptionPricingCapacityIssues(option)];
}

/** Schedules need start mode and charge model from Setup first. */
export function bookingOptionSchedulePrereqIssues(option: ListingBookingOption): string[] {
  const msg: string[] = [];
  if (option.startMode !== 'fixed' && option.startMode !== 'flexible') {
    msg.push('Choose fixed start time or flexible hours in Setup before adding a schedule.');
  }
  if (option.chargeModel !== 'per_person' && option.chargeModel !== 'flat_group') {
    msg.push('Choose per person or per group in Setup before adding a schedule.');
  }
  return msg;
}

export function bookingOptionPickupAreaIssues(option: ListingBookingOption): string[] {
  const hasCenter =
    Boolean(option.pickupPlaceId) &&
    option.pickupCenterLat != null &&
    option.pickupCenterLng != null &&
    Number.isFinite(option.pickupCenterLat) &&
    Number.isFinite(option.pickupCenterLng);
  if (!hasCenter) return ['Choose a pickup center from search.'];
  const radius = option.pickupRadiusKm;
  if (radius == null || radius < 1 || radius > 150) return ['Set the pickup radius.'];
  return [];
}

export function bookingOptionMeetingStartIssues(option: ListingBookingOption): string[] {
  if (option.fulfillment !== 'pickup' && option.fulfillment !== 'meeting_point') {
    return ['Choose how travelers meet you.'];
  }
  return [];
}

export function bookingOptionPickupTimingIssues(option: ListingBookingOption): string[] {
  if (option.fulfillment !== 'pickup') return [];
  if (
    option.pickupTiming === 'before_start' &&
    (option.pickupWindowMinutes == null || option.pickupWindowMinutes < 5)
  ) {
    return ['Choose how long before departure the pickup window opens.'];
  }
  return [];
}

export function bookingOptionMeetingLocationIssues(option: ListingBookingOption): string[] {
  if (option.fulfillment === 'pickup') return bookingOptionPickupAreaIssues(option);
  if (option.fulfillment === 'meeting_point' && !option.meetingPlaceId && option.pickupPlace.trim().length < 8) {
    return ['Choose the meeting point from search.'];
  }
  return [];
}

export function bookingOptionMeetingIssues(option: ListingBookingOption): string[] {
  const fulfillment = option.fulfillment;
  const place = option.pickupPlace.trim();
  // Legacy options may omit fulfillment and only store a meeting place.
  const legacyPlaceOnly = !fulfillment && place.length >= 8;
  if (!legacyPlaceOnly && fulfillment !== 'pickup' && fulfillment !== 'meeting_point') {
    return ['Choose how travelers meet you.'];
  }
  if (fulfillment === 'pickup') {
    const areaIssues = bookingOptionPickupAreaIssues(option);
    if (areaIssues.length > 0) return areaIssues;
    if (
      option.pickupTiming === 'before_start' &&
      (option.pickupWindowMinutes == null || option.pickupWindowMinutes < 5)
    ) {
      return ['Choose how long before departure the pickup window opens.'];
    }
  } else if (place.length < 8) {
    if (fulfillment === 'meeting_point') {
      return ['Choose the meeting point from search.'];
    }
    return ['Choose where guests meet or where you pick them up.'];
  }
  if (option.dropoffMode === 'different' && (option.dropoffPlace ?? '').trim().length < 8) {
    return ['Choose the drop-off location from search.'];
  }
  const issues: string[] = [];
  const vehicle =
    option.transportMode && option.transportMode !== 'none' ? option.transportMode : null;
  if (fulfillment === 'pickup' && !vehicle) {
    issues.push('Choose the transport vehicle.');
  }
  if (vehicle === 'other' && (option.transportOther ?? '').trim().length < 2) {
    issues.push('Describe the vehicle.');
  }
  const startInstructions = (option.travelerStartInstructions ?? '').trim();
  if (startInstructions.length < 8) {
    if (fulfillment === 'pickup') {
      issues.push('Add pickup start instructions (e.g. wait outside, how to spot the vehicle).');
    } else if (fulfillment === 'meeting_point') {
      issues.push('Add meeting start instructions (e.g. arrive 15 minutes early, where to stand).');
    } else {
      issues.push('Add traveler start instructions for this option (at least 8 characters).');
    }
  }
  return issues;
}

/** Availability scene: schedules (preferred) or legacy weekday/date/time fields. */
export function bookingOptionAvailabilitySceneIssues(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): string[] {
  if (Array.isArray(option.schedules)) {
    return optionScheduleManagementIssues(option);
  }
  return bookingOptionAvailabilityIssues(option, ending);
}

/** @deprecated Prefer bookingOptionAvailabilitySceneIssues + bookingOptionPricingSceneIssues. */
export function bookingOptionAvailabilityPricingIssues(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): string[] {
  if (Array.isArray(option.schedules)) {
    return optionScheduleManagementIssues(option);
  }
  return [
    ...bookingOptionAvailabilityIssues(option, ending),
    ...bookingOptionPricingIssues(option),
    ...bookingOptionCapacityIssues(option),
  ];
}

export function bookingOptionAvailabilityIssues(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): string[] {
  const msg: string[] = [];
  if (!option.weekdays.some(Boolean)) {
    msg.push('Choose at least one weekday when this option runs.');
  }
  if (option.startMode !== 'flexible' && !option.startTime.trim()) {
    msg.push('Add a start time so travelers know when this option begins.');
  }
  const df = option.availabilityDateFrom.trim();
  const dt = option.availabilityDateTo.trim();
  if (ending?.hasEndingDate && !dt) {
    msg.push('Choose an ending date, or turn off the ending date.');
  }
  if (dt) {
    if (!df) {
      msg.push('Add a starting date when you set an ending date, or clear the ending date.');
    } else if (df > dt) {
      msg.push('Ending date must be on or after the starting date.');
    }
  }
  return msg;
}

export function bookingOptionPricingIssues(option: ListingBookingOption): string[] {
  return priceCategoryValidationMessages(option);
}

export function bookingOptionCapacityIssues(option: ListingBookingOption): string[] {
  const msg: string[] = [];
  if (option.minPersons < 1 || option.maxPersons < option.minPersons) {
    msg.push('Set minimum and maximum guests so max is not below min.');
  }
  if (option.maxSpotsPerSlot < 1) {
    msg.push('Set max spots per departure or start time.');
  }
  if (
    option.maxSpotsPerSlot > LISTING_CAPACITY_MAX ||
    option.maxPersons > LISTING_CAPACITY_MAX ||
    option.minPersons > LISTING_CAPACITY_MAX
  ) {
    msg.push(`Capacity cannot exceed ${LISTING_CAPACITY_MAX} travelers.`);
  }
  if (option.isPrivate && option.privatePricing === 'flat_group' && option.maxPersons < 1) {
    msg.push('Set how many travelers the group price covers.');
  }
  return msg;
}

/** Cutoff and late-booking rules. Missing option cutoff still inherits the listing default. */
export function bookingOptionBookingSettingsIssues(
  option: ListingBookingOption,
  listingCutoffHours = 0
): string[] {
  const msg: string[] = [];
  const standard = effectiveBookingCutoffHours(
    option.bookingCutoffHoursBeforeStart,
    listingCutoffHours
  );
  if (option.lastMinuteBookings === true) {
    const late = resolveLastMinuteCutoffHours(option);
    if (lateCutoffMoreRestrictive(standard, late)) {
      msg.push('The late booking cutoff cannot close earlier than the standard cutoff.');
    }
  }
  return msg;
}

export function getBookingOptionValidationMessages(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): string[] {
  const settings = bookingOptionBookingSettingsIssues(option, ending?.listingCutoffHours ?? 0);
  if (Array.isArray(option.schedules)) {
    return [
      ...bookingOptionSetupIssues(option),
      ...bookingOptionMeetingIssues(option),
      ...bookingOptionPricingSceneIssues(option),
      ...bookingOptionAvailabilitySceneIssues(option, ending),
      ...settings,
    ];
  }
  return [
    ...bookingOptionSetupIssues(option),
    ...bookingOptionMeetingIssues(option),
    ...bookingOptionPricingSceneIssues(option),
    ...bookingOptionAvailabilitySceneIssues(option, ending),
    ...settings,
  ];
}

export function firstBookingOptionIssueFocusId(
  option: ListingBookingOption,
  ending?: OptionEndingDateState
): string | null {
  if (bookingOptionIdentityIssues(option).some((line) => /name/i.test(line))) {
    return 'supplier-listing-field-option-name';
  }
  if (getListingBookingOptionDurationIssue(option.duration)) {
    return 'supplier-listing-field-option-duration';
  }
  if (bookingOptionIdentityIssues(option).length > 0) return 'supplier-listing-field-pickup';
  if (bookingOptionStartModeIssues(option).length > 0) return 'supplier-listing-field-option-start-mode';
  if (bookingOptionChargeModelIssues(option).length > 0) {
    return 'supplier-listing-field-option-charge-model';
  }
  if (bookingOptionMeetingIssues(option).length > 0) return 'supplier-listing-field-meeting';
  if (!Array.isArray(option.schedules) && bookingOptionBookingSizeIssues(option).length > 0) {
    return option.minPersons < 1 ? 'booking-option-min-guests' : 'booking-option-max-guests';
  }
  if (!Array.isArray(option.schedules) && bookingOptionDepartureCapacityIssues(option).length > 0) {
    return isWholeGroupChargeModel(option) &&
      (typeof option.maxGroupsPerSlot !== 'number' || option.maxGroupsPerSlot < 1)
      ? 'booking-option-max-groups'
      : 'booking-option-max-spots';
  }
  if (Array.isArray(option.schedules)) {
    if (bookingOptionAvailabilitySceneIssues(option, ending).length > 0) {
      return 'supplier-listing-field-option-schedules';
    }
    if (bookingOptionBookingSettingsIssues(option, ending?.listingCutoffHours ?? 0).length > 0) {
      return 'supplier-listing-field-option-cutoff';
    }
    return null;
  }
  if (bookingOptionAvailabilityIssues(option, ending).length > 0) {
    return 'supplier-listing-field-option-availability';
  }
  return null;
}
