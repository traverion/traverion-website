import type { ListingBookingOption } from '../types/listingExtras';
import { materializedBookingOptions, resolveOptionTravelerStartInstructions } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';

export type TourPickupMeetingDisplay = {
  visible: boolean;
  /** How this start works for the traveler. */
  modeIntro: string | null;
  /** Label above the place line when a concrete place is shown. */
  placeLabel: string | null;
  place: string | null;
  instructions: string | null;
  /** True when copy comes from the selected bookable option. */
  optionScoped: boolean;
  optionName: string | null;
  /** Shown when options exist but none is selected yet. */
  multiOptionHint: string | null;
};

type TourPickupSource = Pick<
  TourPackage,
  'meetingPoint' | 'pickupInstructions' | 'experienceStartStyle' | 'listingExtras'
>;

function listingModeIntro(style: TourPackage['experienceStartStyle']): string | null {
  if (style === 'operator_pickup') {
    return 'The operator picks you up. Pickup details appear on your booking in My bookings after you pay.';
  }
  if (style === 'fixed_meeting_place') {
    return 'Meet at the place given below. Arrive a few minutes early.';
  }
  if (style === 'either_available') {
    return 'Pickup or meeting point — the option you choose decides which applies.';
  }
  return null;
}

function optionPickupIntro(option: ListingBookingOption): string | null {
  if (option.fulfillment === 'meeting_point') {
    return 'This option starts at a meeting point. Arrive a few minutes early.';
  }
  if (option.fulfillment !== 'pickup') return null;
  const place = option.pickupPlace.trim();
  const radius =
    typeof option.pickupRadiusKm === 'number' && Number.isFinite(option.pickupRadiusKm) && option.pickupRadiusKm > 0
      ? option.pickupRadiusKm
      : null;
  const parts: string[] = [];
  if (radius && place) {
    parts.push(`Pickup is included within ${radius} km of ${place}.`);
  } else if (place) {
    parts.push(`Pickup is included in ${place}.`);
  } else {
    parts.push('This option includes pickup.');
  }
  if (option.pickupTiming === 'before_start' && option.pickupWindowMinutes) {
    parts.push(`Please be ready during the ${option.pickupWindowMinutes}-minute pickup window before departure.`);
  } else if (option.pickupTiming === 'at_start') {
    parts.push('Pickup is at the departure time.');
  }
  if (option.pickupTimeConfirmation === 'day_before') {
    parts.push('The operator confirms the pickup time the day before.');
  } else if (option.pickupTimeConfirmation === 'at_booking') {
    parts.push('The pickup time is confirmed at booking.');
  }
  if (option.dropoffMode === 'same') {
    parts.push('Drop-off is at the same place as pickup.');
  } else if (option.dropoffMode === 'different' && option.dropoffPlace?.trim()) {
    parts.push(`Drop-off is at ${option.dropoffPlace.trim()}.`);
  } else if (option.dropoffMode === 'none') {
    parts.push('This option does not include drop-off.');
  }
  return parts.join(' ');
}

function optionModeIntro(option: ListingBookingOption): string | null {
  return optionPickupIntro(option);
}

function placeLabelFor(fulfillment: ListingBookingOption['fulfillment'] | undefined): string | null {
  if (fulfillment === 'pickup') return 'Pickup area';
  if (fulfillment === 'meeting_point') return 'Meeting point';
  return null;
}

/** Prefix for option cards / meta lines — never invents pickup from a bare place string. */
export function optionFulfillmentPlaceMeta(
  fulfillment: ListingBookingOption['fulfillment'] | undefined,
  pickupPlace: string
): string | null {
  const place = pickupPlace.trim();
  if (!place) return null;
  if (fulfillment === 'pickup') return `Pickup · ${place}`;
  if (fulfillment === 'meeting_point') return `Meet · ${place}`;
  return place;
}

/**
 * Traveler “Pickup and meeting” truth for the PDP.
 * Selected option wins over listing-denormalized first-option copy.
 */
export function resolveTourPickupMeetingDisplay(
  tour: TourPickupSource,
  selectedOption?: ListingBookingOption | null
): TourPickupMeetingDisplay {
  const options = materializedBookingOptions(tour.listingExtras?.bookingOptions);
  const listingPlace = (tour.meetingPoint ?? '').trim() || null;
  const listingInstructions = (tour.pickupInstructions ?? '').trim() || null;
  const listingIntro = listingModeIntro(tour.experienceStartStyle);

  const soleOption = !selectedOption && options.length === 1 ? options[0] : null;
  const scopedOption = selectedOption ?? soleOption;

  if (scopedOption) {
    const place = scopedOption.pickupPlace.trim() || listingPlace;
    const instructions =
      resolveOptionTravelerStartInstructions(scopedOption) || listingInstructions;
    const modeIntro = optionModeIntro(scopedOption) ?? listingIntro;
    const labeled = placeLabelFor(scopedOption.fulfillment);
    return {
      visible: Boolean(modeIntro || place || instructions),
      modeIntro,
      placeLabel: place ? labeled ?? 'Location' : null,
      place,
      instructions,
      optionScoped: Boolean(selectedOption),
      optionName: selectedOption ? selectedOption.name.trim() || null : null,
      multiOptionHint: null,
    };
  }

  const distinctPlaces = [
    ...new Set(options.map((o) => o.pickupPlace.trim()).filter((p) => p.length > 0)),
  ];
  const distinctFulfillment = [
    ...new Set(options.map((o) => o.fulfillment).filter((f): f is NonNullable<typeof f> => Boolean(f))),
  ];
  const multi =
    options.length > 1 && (distinctPlaces.length > 1 || distinctFulfillment.length > 1);

  const listingPlaceLabel =
    tour.experienceStartStyle === 'operator_pickup'
      ? 'Pickup area'
      : tour.experienceStartStyle === 'fixed_meeting_place'
        ? 'Meeting point'
        : tour.experienceStartStyle === 'either_available'
          ? 'Pickup or meeting'
          : listingPlace
            ? 'Location'
            : null;

  return {
    visible: Boolean(listingIntro || listingPlace || listingInstructions || multi),
    modeIntro: listingIntro,
    placeLabel: listingPlace ? listingPlaceLabel : null,
    place: listingPlace,
    instructions: listingInstructions,
    optionScoped: false,
    optionName: null,
    multiOptionHint: multi
      ? 'Pickup and meeting details depend on the option you choose — select an option above to see the exact place.'
      : null,
  };
}
