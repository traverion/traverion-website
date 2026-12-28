import {
  TRAVELER_PICKUP_EDIT_CLOSED,
  pickupAreaFromOption,
  type PickupArea,
} from './pickup-area';
import { parseListingExtras } from '../types/listingExtras';
import { ymdInTimeZone } from './booking-lifecycle-calendar';

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function travelerPickupAreaForBooking(input: {
  listingExtras?: unknown;
  optionId?: string | null;
}): PickupArea | null {
  const extras = parseListingExtras(input.listingExtras);
  const want = (input.optionId ?? '').trim();
  const options = extras.bookingOptions ?? [];
  const option =
    (want ? options.find((row) => row.id === want) : null) ??
    (options.length === 1 ? options[0] : null);
  if (!option) return null;
  return pickupAreaFromOption({
    fulfillment: option.fulfillment,
    pickupPlace: option.pickupPlace,
    pickupCenterLat: option.pickupCenterLat,
    pickupCenterLng: option.pickupCenterLng,
    pickupRadiusKm: option.pickupRadiusKm,
    pickupPlaceId: option.pickupPlaceId,
  });
}

function localHm(nowMs: number, timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(nowMs));
    const hour = parts.find((part) => part.type === 'hour')?.value;
    const minute = parts.find((part) => part.type === 'minute')?.value;
    if (!hour || !minute) return null;
    return `${hour}:${minute}`;
  } catch {
    return null;
  }
}

/** Editing stays open until local departure. Sales booking cutoff is not used. */
export function travelerPickupEditingClosed(input: {
  status?: string | null;
  paymentStatus?: string | null;
  bookingDate?: string | null;
  startTimeHm?: string | null;
  departureTimezone?: string | null;
  fulfillment?: string | null;
  nowMs?: number;
}): { closed: boolean; reason: string | null } {
  if (input.fulfillment !== 'pickup') {
    return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
  }
  const status = (input.status ?? '').trim().toLowerCase();
  const pay = (input.paymentStatus ?? '').trim().toLowerCase();
  if (status !== 'confirmed' || (pay !== 'paid' && pay !== 'complete' && pay !== 'succeeded')) {
    return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
  }
  if (pay === 'refunded') return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
  const date = (input.bookingDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
  }
  const tz = (input.departureTimezone ?? '').trim() || 'Europe/Helsinki';
  const nowMs = input.nowMs ?? Date.now();
  const today = ymdInTimeZone(nowMs, tz);
  if (!today) return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
  if (today > date) return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
  if (today === date) {
    const start = (input.startTimeHm ?? '').trim();
    const nowHm = localHm(nowMs, tz);
    if (HM.test(start) && nowHm && nowHm >= start) {
      return { closed: true, reason: TRAVELER_PICKUP_EDIT_CLOSED };
    }
  }
  return { closed: false, reason: null };
}
