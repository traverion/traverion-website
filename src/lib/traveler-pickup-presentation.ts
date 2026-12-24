/**
 * Traveler-facing pickup copy. A free-text place of stay is not a verified pickup address.
 * Card, overview, confirmation, calendar, and voucher must use this same presentation.
 */

import { displayFulfillmentFromPurchase } from './purchase-snapshot';
import {
  PICKUP_LOCATION_TO_BE_CONFIRMED,
  purchasePickupIsDeferred,
} from './pickup-area';

export type TravelerPickupKind =
  | 'verified_pickup'
  | 'place_of_stay'
  | 'deferred'
  | 'meeting_point'
  | 'unconfirmed'
  | 'none';

export type TravelerPickupPresentation = {
  kind: TravelerPickupKind;
  heading: string;
  value: string;
  detail: string | null;
  directionsQuery: string | null;
};

function noteValue(notes: string | null | undefined, pattern: RegExp): string {
  const line = (notes ?? '')
    .split(/\n+/)
    .map((part) => part.trim())
    .find((part) => pattern.test(part));
  if (!line) return '';
  return line.replace(pattern, '').trim();
}

function snapshotRecord(snapshot: unknown): Record<string, unknown> | null {
  return snapshot && typeof snapshot === 'object' ? (snapshot as Record<string, unknown>) : null;
}

function verifiedPickupAddress(snapshot: unknown, specialRequests?: string | null): string {
  const supplier = noteValue(specialRequests, /^supplier_pickup_address\s*:/i);
  if (supplier.length >= 3) return supplier;
  const snap = snapshotRecord(snapshot);
  const placeId = typeof snap?.travelerPickupPlaceId === 'string' ? snap.travelerPickupPlaceId.trim() : '';
  const address = typeof snap?.travelerPickupAddress === 'string' ? snap.travelerPickupAddress.trim() : '';
  if (placeId && address.length >= 3) return address;
  return '';
}

export function travelerPickupPresentation(input: {
  purchaseSnapshot?: unknown;
  specialRequests?: string | null;
  meetingPoint?: string | null;
}): TravelerPickupPresentation {
  const fulfillment = displayFulfillmentFromPurchase(input.purchaseSnapshot);
  const meeting = (input.meetingPoint ?? '').trim();
  const verified = verifiedPickupAddress(input.purchaseSnapshot, input.specialRequests);
  const placeOfStay = noteValue(input.specialRequests, /^place of stay\s*:/i);

  if (fulfillment === 'meeting_point' || (!fulfillment && meeting && !verified && !placeOfStay)) {
    if (!meeting) {
      return {
        kind: 'unconfirmed',
        heading: 'Meeting point',
        value: 'Meeting point is not confirmed yet.',
        detail: null,
        directionsQuery: null,
      };
    }
    return {
      kind: 'meeting_point',
      heading: 'Meeting point',
      value: meeting,
      detail: null,
      directionsQuery: meeting,
    };
  }

  if (fulfillment === 'pickup' || verified || placeOfStay || purchasePickupIsDeferred(input.purchaseSnapshot)) {
    if (verified) {
      return {
        kind: 'verified_pickup',
        heading: 'Pickup location',
        value: verified,
        detail: 'Verified pickup address.',
        directionsQuery: verified,
      };
    }
    if (placeOfStay.length >= 3) {
      return {
        kind: 'place_of_stay',
        heading: 'Place of stay',
        value: placeOfStay,
        detail: 'This is the place of stay you saved. It is not a verified pickup address.',
        directionsQuery: null,
      };
    }
    if (purchasePickupIsDeferred(input.purchaseSnapshot) || fulfillment === 'pickup') {
      return {
        kind: purchasePickupIsDeferred(input.purchaseSnapshot) ? 'deferred' : 'unconfirmed',
        heading: 'Pickup location',
        value: PICKUP_LOCATION_TO_BE_CONFIRMED,
        detail: purchasePickupIsDeferred(input.purchaseSnapshot)
          ? 'Add a place of stay in My bookings if you want the operator to see where you are staying.'
          : null,
        directionsQuery: null,
      };
    }
  }

  if (meeting) {
    return {
      kind: 'meeting_point',
      heading: 'Meeting point',
      value: meeting,
      detail: null,
      directionsQuery: meeting,
    };
  }

  return {
    kind: 'none',
    heading: 'Location',
    value: '',
    detail: null,
    directionsQuery: null,
  };
}
