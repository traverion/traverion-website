import { partnerPaymentLabel, normalizePaymentStatus, bookingPaymentWasCollected, type MoneyBookingRow } from './payment-states';
import { bookingIsStayNight } from './pickup-completeness';
import { nightsOccupiedByStay, stayRangeFromBooking } from './stayOccupancy';
import { stayPaidAdjacentNightCount } from './booking-confirmation-copy';
import type { PurchaseSnapshot } from './purchase-snapshot';
import { displayOptionLabelFromPurchase } from './purchase-snapshot';
import { customerRequestNotes, guestPhoneFromBookingNotes } from './booking-notes';
import { travelerPublicBookingReference } from './public-booking-reference';
import { formatCommissionPercentLabel, resolvePartnerArrivalDisplay } from './partner-booking-logistics';

export type PartnerBookingCsvRow = MoneyBookingRow & {
  id: string;
  listing_id?: string | null;
  booking_number?: number | null;
  public_reference?: string | null;
  guest_name?: string | null;
  guest_email?: string | null;
  guests?: number | null;
  guest_breakdown?: { kind?: string | null; label?: string | null; quantity?: number | null }[] | null;
  booking_date?: string | null;
  check_out?: string | null;
  nights?: number | null;
  nightly_amount?: number | null;
  cleaning_fee?: number | null;
  start_time?: string | null;
  pickup_time?: string | null;
  acknowledged_at?: string | null;
  created_at?: string | null;
  special_requests?: string | null;
  cancellation_reason?: string | null;
  purchase_snapshot?: unknown;
  booking_option_id?: string | null;
  refunded_amount?: number | null;
};

export type PartnerBookingCsvCommercial = {
  currency: string;
  gross_minor: number;
  commission_minor: number;
  supplier_minor: number;
  remaining_gross_minor: number;
  remaining_commission_minor: number;
  remaining_supplier_minor: number;
  commission_bps: number;
};

export type PartnerBookingCsvListingMeta = {
  meetingPoint?: string | null;
  pickupInstructions?: string | null;
  bookingOptions?: Array<{
    id: string;
    name?: string;
    pickupPlace?: string;
    optionInfo?: string;
    travelerStartInstructions?: string;
  }> | null;
};

/** Columns for partner Bookings export — payment_label matches UI honesty (Refund due, etc.). */
export const PARTNER_BOOKINGS_CSV_HEADER = [
  'booking_id',
  'booking_number',
  'public_reference',
  'listing_id',
  'listing_title',
  'listing_option',
  'inventory',
  'guest_name',
  'guest_email',
  'guest_phone',
  'guests',
  'adults',
  'children',
  'infants',
  'booking_date',
  'check_out',
  'nights',
  'start_time',
  'pickup_time',
  'pickup_address',
  'pickup_instructions',
  'status',
  'payment_status',
  'payment_label',
  'amount_paid',
  'gross_payment',
  'commission_amount',
  'commission_percentage',
  'supplier_net_earnings',
  'refund_amount',
  'currency',
  'acknowledged_at',
  'created_at',
  'special_requests',
  'cancellation_reason',
  'refund_choice',
] as const;

const UUID_ONLY_LINE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MACHINE_NOTE_LINE =
  /^(booking_option_id|check_out|meeting_point|pickup_instructions|pickup_draft_|supplier_pickup_|option_id|listing_id|booking_id)\s*:/i;

function csvMajorFromMinor(minor: number | null | undefined): string {
  if (minor == null || !Number.isFinite(Number(minor))) return '';
  return (Math.round(Number(minor)) / 100).toFixed(2);
}

function csvMajorAmount(amount: number | string | null | undefined): string {
  if (amount == null || amount === '') return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  return String(n);
}

/** Genuine guest notes only: drop checkout metadata, machine keys, and bare UUIDs. */
export function partnerBookingCsvSpecialRequests(raw: string | null | undefined): string {
  return customerRequestNotes(raw)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !UUID_ONLY_LINE.test(line) && !MACHINE_NOTE_LINE.test(line))
    .join('\n')
    .trim();
}

function participantKind(row: { kind?: string | null; label?: string | null }): 'adult' | 'child' | 'infant' | null {
  const text = `${row.kind ?? ''} ${row.label ?? ''}`.trim().toLowerCase();
  if (!text) return null;
  if (/\binfants?\b/.test(text)) return 'infant';
  if (/\b(children|child)\b/.test(text)) return 'child';
  if (/\badults?\b/.test(text)) return 'adult';
  return null;
}

function emptyParticipantCounts(): { adults: number; children: number; infants: number; known: boolean } {
  return { adults: 0, children: 0, infants: 0, known: false };
}

function addParticipantCount(
  counts: { adults: number; children: number; infants: number; known: boolean },
  kind: 'adult' | 'child' | 'infant',
  quantity: number
): void {
  if (!Number.isFinite(quantity) || quantity <= 0) return;
  counts[kind === 'adult' ? 'adults' : kind === 'child' ? 'children' : 'infants'] += Math.floor(quantity);
  counts.known = true;
}

export function partnerBookingCsvParticipantCounts(booking: {
  guest_breakdown?: { kind?: string | null; label?: string | null; quantity?: number | null }[] | null;
  special_requests?: string | null;
}): { adults: string; children: string; infants: string } {
  const counts = emptyParticipantCounts();
  for (const row of booking.guest_breakdown ?? []) {
    const kind = participantKind(row);
    if (!kind) continue;
    addParticipantCount(counts, kind, Number(row.quantity));
  }
  if (!counts.known) {
    const notes = booking.special_requests ?? '';
    for (const line of notes.split(/\n+/)) {
      const match = line.trim().match(/^Participants:\s*(.+)$/i);
      if (!match?.[1]) continue;
      const parts = match[1].matchAll(/(\d+)\s*(adults?|children|child|infants?)/gi);
      for (const part of parts) {
        const kind = participantKind({ label: part[2] });
        if (!kind) continue;
        addParticipantCount(counts, kind, Number(part[1]));
      }
    }
  }
  if (!counts.known) return { adults: '', children: '', infants: '' };
  return {
    adults: String(counts.adults),
    children: String(counts.children),
    infants: String(counts.infants),
  };
}

function liveOptionName(
  bookingOptionId: string | null | undefined,
  listing?: PartnerBookingCsvListingMeta | null
): string {
  const oid = (bookingOptionId ?? '').trim();
  if (!oid || !listing?.bookingOptions?.length) return '';
  return (listing.bookingOptions.find((option) => option.id === oid)?.name ?? '').trim();
}

export function partnerBookingCsvValues(
  b: PartnerBookingCsvRow,
  listingTitle: string,
  startHm: string,
  pickupHm: string,
  opts?: {
    inventory?: 'tour' | 'stay';
    nights?: number | null;
    commercial?: PartnerBookingCsvCommercial | null;
    listing?: PartnerBookingCsvListingMeta | null;
  }
): string[] {
  // Phase 1538: stay shape = bookingIsStayNight + stayRangeFromBooking (1524 parity),
  // not check_out column alone (nights-only / snapshot-only must export check-out).
  const isStay = opts?.inventory === 'stay' || (opts?.inventory !== 'tour' && bookingIsStayNight(b));
  const inventory: 'tour' | 'stay' = opts?.inventory ?? (isStay ? 'stay' : 'tour');
  const range = inventory === 'stay' ? stayRangeFromBooking(b) : null;
  const checkOut = range?.checkOut ?? (typeof b.check_out === 'string' ? b.check_out.trim() : '');
  const nightsFromOpts =
    opts?.nights != null && Number.isFinite(opts.nights) && opts.nights > 0
      ? Math.floor(opts.nights)
      : null;
  // Phase 1552: prefer purchased range over stale bookings.nights (1538 check_out / 1551 parity).
  const nightsFromRange =
    range != null ? nightsOccupiedByStay(range.checkIn, range.checkOut).length : 0;
  const nightsFromRow =
    b.nights != null && Number.isFinite(Number(b.nights)) && Number(b.nights) >= 1
      ? Math.floor(Number(b.nights))
      : null;
  // Phase 1552/1573: purchased range nights beat opts override and stale row nights
  // (opts must not invent short nights beside 1564 exclusive check_out).
  const occupancyNights =
    nightsFromRange >= 1 ? nightsFromRange : nightsFromOpts != null ? nightsFromOpts : nightsFromRow;
  // Phase 1591: when paid+nightly, nights column reconciles to amount_paid (1588 / Bookings UI parity).
  // check_out stays exclusive occupancy range; omit nights when paid+nightly cannot reconcile.
  const paidWithNightly =
    inventory === 'stay' &&
    bookingPaymentWasCollected(b.payment_status) &&
    b.amount_paid != null &&
    Number(b.amount_paid) > 0 &&
    b.nightly_amount != null;
  const paidAdjacent = paidWithNightly
    ? stayPaidAdjacentNightCount({
        amountPaid: b.amount_paid,
        nightlyAmount: b.nightly_amount,
        cleaningFee: b.cleaning_fee,
        paymentCollected: true,
        columnNights: b.nights,
        snapshotNights: (b.purchase_snapshot as PurchaseSnapshot | null | undefined)?.nights,
        occupancyNights,
      })
    : null;
  const nights = paidWithNightly
    ? paidAdjacent != null
      ? String(paidAdjacent)
      : ''
    : occupancyNights != null && occupancyNights >= 1
      ? String(occupancyNights)
      : '';
  const recordedPickupHm = inventory === 'stay' ? '' : pickupHm;
  const arrival = resolvePartnerArrivalDisplay({
    purchaseSnapshot: b.purchase_snapshot,
    bookingOptionId: b.booking_option_id,
    specialRequests: b.special_requests,
    listingMeetingPoint: opts?.listing?.meetingPoint,
    listingPickupInstructions: opts?.listing?.pickupInstructions,
    bookingOptions: opts?.listing?.bookingOptions,
    pickupTimeHm: recordedPickupHm || null,
  });
  const participants = partnerBookingCsvParticipantCounts(b);
  const commercial = opts?.commercial ?? null;
  const currency = (commercial?.currency || b.currency || '').trim();
  const grossPayment =
    commercial != null ? csvMajorFromMinor(commercial.gross_minor) : csvMajorAmount(b.amount_paid);
  return [
    b.id,
    typeof b.booking_number === 'number' ? String(b.booking_number) : '',
    travelerPublicBookingReference(b.public_reference) ?? '',
    b.listing_id ?? '',
    listingTitle,
    displayOptionLabelFromPurchase(b.purchase_snapshot, liveOptionName(b.booking_option_id, opts?.listing)),
    inventory,
    b.guest_name ?? '',
    b.guest_email ?? '',
    guestPhoneFromBookingNotes(b.special_requests) ?? '',
    b.guests != null ? String(b.guests) : '',
    participants.adults,
    participants.children,
    participants.infants,
    b.booking_date ?? '',
    checkOut,
    nights,
    startHm,
    recordedPickupHm,
    (arrival.place ?? '').trim(),
    (arrival.instructions ?? '').trim(),
    b.status ?? '',
    normalizePaymentStatus(b.payment_status),
    partnerPaymentLabel(b),
    b.amount_paid != null ? String(b.amount_paid) : '',
    grossPayment,
    commercial != null ? csvMajorFromMinor(commercial.remaining_commission_minor) : '',
    commercial != null ? formatCommissionPercentLabel(commercial.commission_bps) : '',
    commercial != null ? csvMajorFromMinor(commercial.remaining_supplier_minor) : '',
    csvMajorAmount(b.refunded_amount),
    currency,
    b.acknowledged_at ?? '',
    b.created_at ?? '',
    partnerBookingCsvSpecialRequests(b.special_requests),
    b.cancellation_reason ?? '',
    b.refund_choice ?? '',
  ];
}
