import { partnerPaymentLabel, normalizePaymentStatus, type MoneyBookingRow } from './payment-states';
import { formatBookingParticipantsLabel } from './participant-mix';
import { travelerPickupAddressFromRecord, travelerPickupStatus, travelerPickupStatusLabel } from './pickup-area';
import { displayFulfillmentFromPurchase } from './purchase-snapshot';
import { guestPhoneFromBookingNotes } from './booking-notes';

export type PartnerPickupCsvRow = MoneyBookingRow & {
  booking_date?: string | null;
  status?: string | null;
  guest_name?: string | null;
  guest_email?: string | null;
  guests?: number | null;
  guest_breakdown?: { label?: string; quantity?: number }[] | null;
  special_requests?: string | null;
  booking_number?: number | null;
  purchase_snapshot?: unknown;
};

/** Pickup planner export — payment_label matches Bookings honesty (Paid vs unpaid hold). */
export const PARTNER_PICKUP_CSV_HEADER = [
  'booking_date',
  'booking_number',
  'status',
  'payment_status',
  'payment_label',
  'listing_title',
  'guest',
  'guest_phone',
  'participants',
  'guests',
  'start_time',
  'pickup_time',
  'meeting_point',
  'pickup_instructions',
  'pickup_status',
  'traveler_pickup',
] as const;

export function partnerPickupCsvValues(
  b: PartnerPickupCsvRow,
  listingTitle: string,
  startHm: string,
  pickupHm: string,
  meetingPoint: string,
  pickupInstructions: string
): string[] {
  return [
    b.booking_date ?? '',
    typeof b.booking_number === 'number' ? String(b.booking_number) : '',
    b.status ?? '',
    normalizePaymentStatus(b.payment_status),
    partnerPaymentLabel(b),
    listingTitle,
    b.guest_name ?? b.guest_email ?? '',
    guestPhoneFromBookingNotes(b.special_requests) ?? '',
    formatBookingParticipantsLabel(b),
    b.guests != null ? String(b.guests) : '',
    startHm,
    pickupHm,
    meetingPoint,
    pickupInstructions,
    travelerPickupStatusLabel(
      travelerPickupStatus({
        fulfillment: displayFulfillmentFromPurchase(b.purchase_snapshot),
        snapshot: b.purchase_snapshot,
        specialRequests: b.special_requests,
      })
    ),
    travelerPickupAddressFromRecord({
      snapshot: b.purchase_snapshot,
      specialRequests: b.special_requests,
    }),
  ];
}
