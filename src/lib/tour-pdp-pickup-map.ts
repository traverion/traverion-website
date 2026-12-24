import type { ListingBookingOption } from '../types/listingExtras';
import { materializedBookingOptions } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';
import { pickupAreaFromOption } from './pickup-area';

export type TourPickupMapKind =
  | 'hotel_pickup'
  | 'coverage'
  | 'meeting'
  | 'tbc';

export type TourPickupMapModel = {
  kind: TourPickupMapKind;
  kindLabel: string;
  lat: number;
  lng: number;
  radiusKm: number | null;
  placeLabel: string;
};

function finiteCoord(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function scopedOption(
  tour: Pick<TourPackage, 'listingExtras'>,
  selected?: ListingBookingOption | null
): ListingBookingOption | null {
  if (selected) return selected;
  const options = materializedBookingOptions(tour.listingExtras?.bookingOptions);
  return options.length === 1 ? options[0] : null;
}

/**
 * Map model from saved coordinates only. Never geocodes place text and never
 * calls Places. Returns null when no valid stored point exists.
 */
export function tourPickupMapModel(
  tour: Pick<TourPackage, 'listingExtras' | 'experienceStartStyle' | 'meetingPoint'>,
  selected?: ListingBookingOption | null
): TourPickupMapModel | null {
  const option = scopedOption(tour, selected);
  const area = pickupAreaFromOption(option);
  if (area) {
    return {
      kind: 'coverage',
      kindLabel: 'Pickup coverage area',
      lat: area.lat,
      lng: area.lng,
      radiusKm: area.radiusKm,
      placeLabel: area.label || option?.pickupPlace.trim() || '',
    };
  }

  if (option?.fulfillment === 'meeting_point') {
    const lat = Number(option.meetingLat);
    const lng = Number(option.meetingLng);
    if (finiteCoord(lat, lng)) {
      return {
        kind: 'meeting',
        kindLabel: 'Fixed meeting point',
        lat,
        lng,
        radiusKm: null,
        placeLabel: option.pickupPlace.trim() || (tour.meetingPoint ?? '').trim(),
      };
    }
  }

  if (option?.fulfillment === 'pickup') {
    const lat = Number(option.pickupCenterLat);
    const lng = Number(option.pickupCenterLng);
    if (finiteCoord(lat, lng)) {
      return {
        kind: 'hotel_pickup',
        kindLabel: 'Hotel pickup',
        lat,
        lng,
        radiusKm: null,
        placeLabel: option.pickupPlace.trim(),
      };
    }
    if (!option.pickupPlace.trim()) {
      return null;
    }
  }

  const dest = tour.listingExtras?.destinationPlace;
  if (dest && finiteCoord(Number(dest.lat), Number(dest.lng))) {
    const meeting =
      option?.fulfillment === 'meeting_point' || tour.experienceStartStyle === 'fixed_meeting_place';
    return {
      kind: meeting ? 'meeting' : option?.fulfillment === 'pickup' ? 'hotel_pickup' : 'coverage',
      kindLabel: meeting ? 'Fixed meeting point' : 'Hotel pickup',
      lat: Number(dest.lat),
      lng: Number(dest.lng),
      radiusKm: null,
      placeLabel: dest.formatted || dest.city,
    };
  }

  return null;
}

export function tourPickupKindLabel(
  tour: Pick<TourPackage, 'experienceStartStyle' | 'listingExtras' | 'meetingPoint'>,
  selected?: ListingBookingOption | null
): string | null {
  const option = scopedOption(tour, selected);
  if (option?.fulfillment === 'meeting_point' || tour.experienceStartStyle === 'fixed_meeting_place') {
    return 'Fixed meeting point';
  }
  if (option?.fulfillment === 'pickup' || tour.experienceStartStyle === 'operator_pickup') {
    if (pickupAreaFromOption(option) || (typeof option?.pickupRadiusKm === 'number' && option.pickupRadiusKm > 0)) {
      return 'Pickup coverage area';
    }
    if (option && !option.pickupPlace.trim() && !(tour.meetingPoint ?? '').trim()) {
      return 'Pickup to be confirmed';
    }
    return 'Hotel pickup';
  }
  if (tour.experienceStartStyle === 'either_available') return 'Pickup or meeting point';
  return null;
}
