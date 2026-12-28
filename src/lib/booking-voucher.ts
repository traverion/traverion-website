import { fetchMyBookingById, type BookingRow } from '../data/supabase-bookings';
import { fetchListingOpsByIds, pgTimeToHm, type ListingOpsMeta } from '../data/supabase-listings';
import { fetchSupplierPublicLegal } from '../data/supabase-supplier-profile';
import { BRAND_LOGO_SRC } from './brandAssets';
import { formatBookingDateDisplay } from './booking-flow';
import { formatBookingContactForDisplay } from './listing-booking-contact-phone';
import { guestPhoneFromBookingNotes } from './booking-notes';
import { formatMoney } from './money';
import { optionLogisticsLines, readOptionLogistics } from './option-logistics';
import { formatBookingParticipantsLabel } from './participant-mix';
import {
  bookingIsRental,
  bookingIsStayNight,
  resolvePartnerPickupCopy,
} from './pickup-completeness';
import {
  PICKUP_LOCATION_TO_BE_PROVIDED_LATER,
  travelerPickupAddressFromRecord,
  travelerPickupNameFromRecord,
} from './pickup-area';
import {
  displayBookingContactPhoneFromPurchase,
  displayCancellationPolicyFromPurchase,
  displayCheckInAddressFromPurchase,
  displayDepartureTimezoneFromPurchase,
  displayDurationFromPurchase,
  displayFulfillmentFromPurchase,
  displayListingTitleFromPurchase,
  displayOptionLabelFromPurchase,
  displayStartTimeFromPurchase,
  displayStayCheckInTimeFromPurchase,
  displayStayCheckOutTimeFromPurchase,
  formatTravelerDepartureClock,
} from './purchase-snapshot';
import { parseRentalPurchaseSnapshot } from './rental-booking-domain';
import { formatRentalQuantityLabel } from './rental-presentation';
import { bookingLifecycleLabel } from './status-language';
import { stayRangeFromBooking, nightsOccupiedByStay } from './stayOccupancy';
import { travelerPublicBookingReference } from './public-booking-reference';
import { travelerTripReferenceLabel } from './trip-views';
import {
  bookingPaymentWasCollected,
  customerPaymentStatusLabel,
  travelerPaymentLabel,
} from './payment-states';
import { travelerBookingMoneyBreakdown } from './traveler-booking-money';
import { TRAVERION_STANDARD_CANCELLATION_POLICY } from '../types/listingExtras';
import { isRentalCategoryId } from '../types/rental';

export type BookingVoucherModel = {
  logoSrc: string;
  reference: string;
  travelerName: string;
  travelerPhone: string;
  bookingStatus: string;
  experienceTitle: string;
  optionLabel: string;
  dateLabel: string;
  timeLabel: string;
  durationLabel: string;
  participantsLabel: string;
  pickupHeading: string;
  pickupAddress: string;
  pickupInstructions: string;
  operatorName: string;
  operatorContact: string;
  paymentStatus: string;
  totalPaid: string;
  cancellationPolicy: string;
  supportContact: string;
  cancelled: boolean;
  cancelledNotice: string;
};

export const TRAVERION_VOUCHER_SUPPORT_CONTACT =
  'Traverion Support · traverion.com/contact · info@traverion.com';

function dash(value: string | null | undefined): string {
  const t = (value ?? '').trim();
  return t || '—';
}

function rentalClock(iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: formatBookingDateDisplay(d.toISOString().slice(0, 10)) || d.toISOString().slice(0, 10),
    time: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
  };
}

function rentalDurationLabel(snap: ReturnType<typeof parseRentalPurchaseSnapshot>): string {
  if (!snap || typeof snap.durationCount !== 'number' || snap.durationCount <= 0) return '';
  const unit = snap.durationUnit === 'hour' ? 'hour' : 'day';
  return `${snap.durationCount} ${snap.durationCount === 1 ? unit : `${unit}s`}`;
}

export function bookingVoucherFileStem(reference: string): string {
  const clean = reference.replace(/[^A-Za-z0-9-]+/g, '') || 'booking';
  return `Traverion-voucher-${clean}`;
}

export async function loadBookingVoucherModel(input: {
  booking: BookingRow;
  listingTitle?: string | null;
  optionLabel?: string | null;
  listingOps?: ListingOpsMeta | null;
}): Promise<BookingVoucherModel> {
  let booking = input.booking;
  try {
    const fresh = await fetchMyBookingById(booking.id);
    if (fresh) booking = fresh;
  } catch {
    booking = input.booking;
  }
  let ops = input.listingOps ?? null;
  if (!ops && booking.listing_id) {
    try {
      const map = await fetchListingOpsByIds([booking.listing_id]);
      ops = map[booking.listing_id] ?? null;
    } catch {
      ops = null;
    }
  }

  let operatorName = '';
  let operatorAddress = '';
  if (ops?.supplier_id) {
    try {
      const legal = await fetchSupplierPublicLegal(ops.supplier_id);
      operatorName = (legal?.display_name || legal?.company_legal_name || '').trim();
      operatorAddress = (legal?.business_address ?? '').trim();
    } catch {
      operatorName = '';
    }
  }

  const isStay = bookingIsStayNight(booking);
  const isRental = bookingIsRental(booking);
  const rentalSnap = isRental ? parseRentalPurchaseSnapshot(booking.purchase_snapshot) : null;
  const stayRange = isStay ? stayRangeFromBooking(booking) : null;
  const pickupCopy = resolvePartnerPickupCopy({
    purchaseSnapshot: booking.purchase_snapshot,
    bookingOptionId: booking.booking_option_id,
    specialRequests: booking.special_requests,
    listingMeetingPoint: ops?.meeting_point,
    listingPickupInstructions: ops?.pickup_instructions,
  });
  const fulfillment = displayFulfillmentFromPurchase(booking.purchase_snapshot);
  const chosenPickup = travelerPickupAddressFromRecord({
    snapshot: booking.purchase_snapshot,
    specialRequests: booking.special_requests,
  });
  const pickupName = travelerPickupNameFromRecord({
    snapshot: booking.purchase_snapshot,
    specialRequests: booking.special_requests,
  });
  const deferred =
    fulfillment === 'pickup' &&
    !chosenPickup &&
    Boolean(
      booking.purchase_snapshot &&
        typeof booking.purchase_snapshot === 'object' &&
        (booking.purchase_snapshot as { travelerPickupDeferred?: unknown }).travelerPickupDeferred === true
    );
  const logistics = readOptionLogistics(booking.purchase_snapshot);
  const hideExactPickup = logistics?.pickupTiming === 'before_start';
  const pickupTime = booking.pickup_time ? pgTimeToHm(booking.pickup_time) : '';

  let dateLabel = booking.booking_date ? formatBookingDateDisplay(booking.booking_date) : '';
  let timeLabel = '';
  let durationLabel = displayDurationFromPurchase(booking.purchase_snapshot, null);
  let participantsLabel = formatBookingParticipantsLabel(booking);
  let pickupHeading = fulfillment === 'pickup' ? 'Pickup' : 'Meeting point';
  let pickupAddress = '';
  const instructionParts: string[] = [];

  if (isStay && stayRange) {
    dateLabel = `${formatBookingDateDisplay(stayRange.checkIn)} – ${formatBookingDateDisplay(stayRange.checkOut)}`;
    const inT = displayStayCheckInTimeFromPurchase(booking.purchase_snapshot, null);
    const outT = displayStayCheckOutTimeFromPurchase(booking.purchase_snapshot, null);
    timeLabel = [inT ? `Check-in from ${inT}` : null, outT ? `Check-out by ${outT}` : null]
      .filter(Boolean)
      .join(' · ');
    const nights = nightsOccupiedByStay(stayRange.checkIn, stayRange.checkOut).length;
    durationLabel = nights > 0 ? `${nights} night${nights === 1 ? '' : 's'}` : durationLabel;
    pickupHeading = 'Check-in';
    pickupAddress =
      displayCheckInAddressFromPurchase(booking.purchase_snapshot, booking.payment_status) ||
      pickupCopy.meetingPoint;
    if (pickupCopy.pickupInstructions) instructionParts.push(pickupCopy.pickupInstructions);
  } else if (isRental && rentalSnap) {
    const pick = rentalClock(rentalSnap.pickupAt);
    const back = rentalClock(rentalSnap.returnAt);
    dateLabel = [pick?.date, back?.date && back.date !== pick?.date ? back.date : null]
      .filter(Boolean)
      .join(' – ');
    timeLabel = [pick?.time, back?.time ? `return ${back.time}` : null].filter(Boolean).join(' · ');
    durationLabel = rentalDurationLabel(rentalSnap) || durationLabel;
    const rawCat = (booking.purchase_snapshot as { rentalCategory?: unknown } | null)?.rentalCategory;
    const cat = typeof rawCat === 'string' && isRentalCategoryId(rawCat) ? rawCat : null;
    participantsLabel = formatRentalQuantityLabel(rentalSnap.quantity, cat);
    pickupHeading = 'Collection';
    pickupAddress = (rentalSnap.pickupAddress ?? '').trim();
    const rentalInstructions = (rentalSnap.pickupInstructions ?? '').trim();
    if (rentalInstructions) instructionParts.push(rentalInstructions);
  } else {
    const live = booking.start_time ? pgTimeToHm(booking.start_time) : null;
    const shown = displayStartTimeFromPurchase(booking.purchase_snapshot, live);
    timeLabel = shown
      ? formatTravelerDepartureClock(shown, displayDepartureTimezoneFromPurchase(booking.purchase_snapshot))
      : '';
    if (deferred) {
      pickupAddress = PICKUP_LOCATION_TO_BE_PROVIDED_LATER;
    } else if (chosenPickup) {
      pickupAddress =
        pickupName && pickupName !== chosenPickup ? `${pickupName}\n${chosenPickup}` : chosenPickup;
    } else {
      pickupAddress = pickupCopy.meetingPoint;
    }
    if (pickupTime && !hideExactPickup) instructionParts.push(`Pickup ${pickupTime}`);
    if (pickupCopy.pickupInstructions) instructionParts.push(pickupCopy.pickupInstructions);
    for (const line of optionLogisticsLines({
      ...logistics,
      fulfillment: fulfillment ?? logistics?.fulfillment,
    })) {
      if (line.trim()) instructionParts.push(line.trim());
    }
    if (
      hideExactPickup &&
      !instructionParts.some((line) => /day before/i.test(line))
    ) {
      instructionParts.push('Pickup time is confirmed the day before.');
    }
  }

  const phone = displayBookingContactPhoneFromPurchase(
    booking.purchase_snapshot,
    booking.payment_status
  );
  const contactBits = [
    phone ? formatBookingContactForDisplay(phone) : '',
    operatorAddress,
  ].filter(Boolean);

  const money = travelerBookingMoneyBreakdown(booking);
  const collected = bookingPaymentWasCollected(booking.payment_status);
  const totalMajor =
    booking.total_amount != null && Number.isFinite(Number(booking.total_amount))
      ? Number(booking.total_amount)
      : null;
  // Historical capture can be stored as 0 after a full refund if original_amount_paid
  // was never backfilled. Reconstruct the paid amount from net + refunded or total.
  const reconstructedOriginal =
    money?.netMajor != null && money.refundedMajor > 0
      ? money.netMajor + money.refundedMajor
      : totalMajor;
  const originalPaid =
    money?.originalMajor != null && money.originalMajor > 0
      ? money.originalMajor
      : reconstructedOriginal;
  let totalPaid = '—';
  if (money?.showRefundBreakdown) {
    totalPaid = `Paid ${originalPaid != null ? formatMoney(originalPaid, booking.currency) : '—'} · Refunded ${formatMoney(money.refundedMajor, booking.currency)} · Net ${money.netMajor != null ? formatMoney(money.netMajor, booking.currency) : '—'}`;
  } else if (collected && originalPaid != null) {
    totalPaid = formatMoney(originalPaid, booking.currency);
  } else if (collected && money?.netMajor != null) {
    totalPaid = formatMoney(money.netMajor, booking.currency);
  } else if (totalMajor != null) {
    totalPaid = formatMoney(totalMajor, booking.currency);
  }

  const rentalPolicy = (rentalSnap?.cancellationLabel ?? '').trim();
  const cancellationPolicy =
    rentalPolicy ||
    displayCancellationPolicyFromPurchase(
      booking.purchase_snapshot,
      TRAVERION_STANDARD_CANCELLATION_POLICY
    ) ||
    TRAVERION_STANDARD_CANCELLATION_POLICY;

  const reference =
    travelerPublicBookingReference(booking.public_reference) ??
    travelerTripReferenceLabel(booking.booking_number) ??
    'Reference pending';

  const status = String(booking.status ?? '').trim().toLowerCase();
  const payment = String(booking.payment_status ?? '').trim().toLowerCase();
  const cancelled = status === 'cancelled' || payment === 'refunded';
  const logoSrc =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}${BRAND_LOGO_SRC}`
      : BRAND_LOGO_SRC;

  return {
    logoSrc,
    reference,
    travelerName: dash(booking.guest_name),
    travelerPhone: dash(
      (() => {
        const phone = guestPhoneFromBookingNotes(booking.special_requests);
        return phone ? formatBookingContactForDisplay(phone) : '';
      })()
    ),
    bookingStatus: bookingLifecycleLabel(
      booking.status,
      booking.payment_status,
      booking,
      booking
    ),
    experienceTitle: dash(
      input.listingTitle ||
        displayListingTitleFromPurchase(booking.purchase_snapshot, ops?.title, 'Your booking')
    ),
    optionLabel: dash(
      input.optionLabel ||
        (isRental ? rentalSnap?.variantName : null) ||
        displayOptionLabelFromPurchase(booking.purchase_snapshot, null)
    ),
    dateLabel: dash(dateLabel),
    timeLabel: dash(timeLabel),
    durationLabel: dash(durationLabel),
    participantsLabel: dash(participantsLabel),
    pickupHeading,
    pickupAddress: dash(pickupAddress),
    pickupInstructions: dash(instructionParts.join('\n')),
    operatorName: dash(operatorName || 'Operator'),
    operatorContact: dash(contactBits.join(' · ')),
    paymentStatus: customerPaymentStatusLabel(travelerPaymentLabel(booking)),
    totalPaid,
    cancellationPolicy,
    supportContact: TRAVERION_VOUCHER_SUPPORT_CONTACT,
    cancelled,
    cancelledNotice: cancelled
      ? 'This booking is cancelled. This voucher is not valid for travel.'
      : '',
  };
}
