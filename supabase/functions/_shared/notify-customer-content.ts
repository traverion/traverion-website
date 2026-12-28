/**
 * Phase 1052: pure content re-derivation for notify-customer-booking.
 * Recipient/amount already re-derived (Phases 562/578/585). Content fields
 * (listingTitle, customerName, bookingDate, guests, bookingNumber, listingKind,
 * checkOutDate, meetingPoint) were still trusted from the request body —
 * anyone citing a real bookingId could email the real guest forged title/date/
 * party/meeting copy. Prefer purchase_snapshot title/meeting when present
 * (historical purchase truth), else live listing/booking columns.
 * Phase 1060: join snap meetingPoint + pickupInstructions (place + start copy).
 * Phase 1066: stay emails get snap checkInAddress + house times (not tour meeting).
 * Phase 1070: stay houseRules + tour includes/excludes from purchase_snapshot.
 * Phase 1325: checkInAddress only when payment was collected (not pending holds).
 *
 * Deliberately left caller-supplied (same scoping as supplier Phase 579):
 * fieldDiffs, unpaidCheckout, refundStatusNote, paidAtIso, paymentIntentId.
 *
 * Self-contained (no imports) so the Deno mirror stays deployable and
 * byte-synced with this file via edge-function-deno-mirror-sync.test.ts.
 *
 * Mirrored at supabase/functions/_shared/notify-customer-content.ts.
 */

export type NotifyCustomerContentKind =
  | 'booking_request'
  | 'booking_confirmed_paid'
  | 'your_details_updated'
  | 'host_updated_schedule'
  | 'pickup_confirmed'
  | 'pickup_changed'
  | 'booking_cancelled'
  | 'cancellation_requested_by_supplier'
  | 'supplier_cancelled_choose_resolution'
  | 'cancellation_accepted'
  | 'cancellation_declined'
  | 'new_booking_message'
  | 'pickup_action_required'
  | 'pickup_location_reminder'
  | 'traveler_welcome'
  | 'refund_completed'
  | 'experience_reminder'
  | 'review_request'
  | 'checkout_payment_reversed';

function isBookingTiedContentKind(kind: NotifyCustomerContentKind): boolean {
  return kind !== 'traveler_welcome';
}

export type BookingRowForContent =
  | {
      guest_name?: string | null;
      booking_date?: string | null;
      check_out?: string | null;
      nights?: number | null;
      guests?: number | null;
      booking_number?: number | null;
      purchase_snapshot?: unknown;
      listing_id?: string | null;
      payment_status?: string | null;
      /** Phase 1741: host Pickup planner overrides (meeting_point / pickup_instructions). */
      special_requests?: string | null;
    }
  | null
  | undefined;

function paymentWasCollectedForContent(raw: unknown): boolean {
  const pay = String(raw ?? '')
    .trim()
    .toLowerCase();
  return pay === 'paid' || pay === 'refunded';
}

export type ListingRowForContent =
  | {
      id?: string | null;
      title?: string | null;
      listing_extras?: unknown;
      experience_kind?: string | null;
    }
  | null
  | undefined;

export type CustomerContentOverrides = {
  listingTitle?: string;
  customerName?: string;
  bookingDate?: string;
  guests?: number;
  bookingNumber?: number;
  listingKind?: string;
  checkOutDate?: string;
  meetingPoint?: string;
  /** Stay: purchased check-in address. */
  checkInAddress?: string;
  /** Tour: experience provider booking contact E.164 (paid only). */
  bookingContactPhoneE164?: string;
  /** Stay: purchased house check-in HH:MM. */
  checkInTime?: string;
  /** Stay: purchased house check-out HH:MM. */
  checkOutTime?: string;
  /** Stay: purchased house rules text. */
  houseRules?: string;
  /** Tour: purchased included items. */
  includes?: string[];
  /** Tour: purchased excluded items. */
  excludes?: string[];
};

export type CustomerContentResolution =
  | { ok: true; overrides: CustomerContentOverrides }
  | { ok: false; error: string; status: number };

function snapshotRecord(snapshot: unknown): Record<string, unknown> | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  return snapshot as Record<string, unknown>;
}

/** Experience-local clock for rental pickup/return. Falls back to UTC if the zone is invalid. */
function formatInstantInZone(iso: string, timeZone: string | undefined): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const tz = (timeZone ?? '').trim() || 'Europe/Helsinki';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const stamp = `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
    return stamp.includes('undefined') ? `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC` : `${stamp} ${tz}`;
  } catch {
    return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
  }
}

function snapshotString(snapshot: unknown, key: string): string | undefined {
  const rec = snapshotRecord(snapshot);
  if (!rec) return undefined;
  const v = rec[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function snapshotNumber(snapshot: unknown, key: string): number | undefined {
  const rec = snapshotRecord(snapshot);
  if (!rec) return undefined;
  const v = rec[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Phase 1741: keyed lines from bookings.special_requests (Pickup planner). */
function keyedSpecialRequestLine(notes: string | null | undefined, key: string): string | undefined {
  const raw = String(notes ?? '');
  if (!raw.trim()) return undefined;
  const re = new RegExp(`^${key}\\s*:\\s*(.+)$`, 'im');
  for (const line of raw.split(/\n+/)) {
    const m = line.trim().match(re);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return undefined;
}

function snapshotStringList(snapshot: unknown, key: string, maxItems = 40, maxLen = 200): string[] | undefined {
  const rec = snapshotRecord(snapshot);
  if (!rec) return undefined;
  const raw = rec[key];
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const t = item.trim().slice(0, maxLen);
    if (!t) continue;
    out.push(t);
    if (out.length >= maxItems) break;
  }
  return out.length ? out : undefined;
}

function resolveListingKind(
  listing: ListingRowForContent,
  booking: BookingRowForContent
): string | undefined {
  // Purchase snapshot family wins (rentals reuse check_out for return-day accounting).
  const snapFam = snapshotString(booking?.purchase_snapshot, 'inventoryFamily');
  if (snapFam === 'rental') return 'rental';
  if (snapFam === 'stay') return 'stay';
  if (snapFam === 'tour') return 'tour';

  const extras = listing?.listing_extras;
  if (extras && typeof extras === 'object') {
    const fam = (extras as Record<string, unknown>).inventoryFamily;
    if (typeof fam === 'string' && fam.trim().toLowerCase() === 'rental') return 'rental';
    if (typeof fam === 'string' && fam.trim().toLowerCase() === 'stay') return 'stay';
    if (typeof fam === 'string' && fam.trim()) return fam.trim().toLowerCase();
  }
  // Phase 1525: bookingIsStayNight parity — column / nights / snap (never notes-only).
  // Skip when snapshot already identified a non-stay family above.
  const checkOut = typeof booking?.check_out === 'string' ? booking.check_out.trim() : '';
  if (checkOut && /^\d{4}-\d{2}-\d{2}$/.test(checkOut)) return 'stay';
  const nights = Math.floor(Number(booking?.nights ?? 0));
  if (Number.isFinite(nights) && nights >= 1) return 'stay';
  const snapCheckOut = snapshotString(booking?.purchase_snapshot, 'checkOut');
  if (snapCheckOut && /^\d{4}-\d{2}-\d{2}$/.test(snapCheckOut)) return 'stay';
  const kind = String(listing?.experience_kind ?? '')
    .trim()
    .toLowerCase();
  if (kind === 'stay') return 'stay';
  if (kind) return kind;
  return undefined;
}

/** Phase 1524/1556/1564: exclusive stay check-out = latest of column / nights / snap (never notes). */
function resolveStayCheckOutDate(booking: BookingRowForContent): string | undefined {
  if (!booking) return undefined;
  const checkIn =
    typeof booking.booking_date === 'string' && booking.booking_date.trim()
      ? booking.booking_date.trim()
      : '';
  const fromColumn =
    typeof booking.check_out === 'string' && booking.check_out.trim()
      ? booking.check_out.trim()
      : '';
  const columnOk =
    fromColumn && /^\d{4}-\d{2}-\d{2}$/.test(fromColumn) && (!checkIn || fromColumn > checkIn)
      ? fromColumn
      : undefined;
  const nights = Math.floor(Number(booking.nights ?? 0));
  let fromNights: string | undefined;
  if (checkIn && /^\d{4}-\d{2}-\d{2}$/.test(checkIn) && Number.isFinite(nights) && nights >= 1) {
    const [y, m, d] = checkIn.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + nights));
    fromNights = dt.toISOString().slice(0, 10);
  }
  const nightsOk = fromNights && (!checkIn || fromNights > checkIn) ? fromNights : undefined;
  const fromSnapRaw = snapshotString(booking.purchase_snapshot, 'checkOut');
  const snapOk =
    fromSnapRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromSnapRaw) && (!checkIn || fromSnapRaw > checkIn)
      ? fromSnapRaw
      : undefined;
  // Phase 1564: later of all signals (stale short column must not win).
  const candidates = [columnOk, nightsOk, snapOk].filter((d): d is string => Boolean(d));
  if (candidates.length > 0) return candidates.reduce((a, b) => (a > b ? a : b));
  if (fromColumn && /^\d{4}-\d{2}-\d{2}$/.test(fromColumn)) return fromColumn;
  return undefined;
}

/**
 * Call after recipient resolution succeeded for a booking-tied kind.
 * traveler_welcome returns empty overrides (no booking).
 */
export function resolveBookingTiedContent(params: {
  kind: NotifyCustomerContentKind;
  bookingId: string | undefined;
  bookingRow: BookingRowForContent;
  listingRow: ListingRowForContent;
}): CustomerContentResolution {
  if (!isBookingTiedContentKind(params.kind)) {
    return { ok: true, overrides: {} };
  }
  if (!String(params.bookingId ?? '').trim()) {
    return { ok: false, error: 'bookingId required for this emailKind', status: 400 };
  }
  if (!params.bookingRow) {
    return { ok: false, error: 'Booking not found', status: 404 };
  }

  const snap = params.bookingRow.purchase_snapshot;
  const listingTitle =
    snapshotString(snap, 'listingTitle') ||
    (typeof params.listingRow?.title === 'string' && params.listingRow.title.trim()
      ? params.listingRow.title.trim()
      : undefined);

  const listingKind = resolveListingKind(params.listingRow, params.bookingRow);
  const isStay = listingKind === 'stay';
  const isRental = listingKind === 'rental';

  // Tours: place + traveler start instructions (Phase 1059/1060).
  // Phase 1741: host Pickup planner note overrides win over purchase_snapshot (Trips 1716 parity).
  // Stays: do not invent tour meeting copy — use purchased house logistics instead.
  // Rentals: pickup/return from rental snapshot fields (not tour meeting points).
  const notePlace = keyedSpecialRequestLine(params.bookingRow.special_requests, 'meeting_point');
  const noteInstructions = keyedSpecialRequestLine(
    params.bookingRow.special_requests,
    'pickup_instructions'
  );
  const snapPlace = snapshotString(snap, 'meetingPoint');
  const snapInstructions = snapshotString(snap, 'pickupInstructions');
  const travelerPickup =
    snapshotString(snap, 'fulfillment') === 'pickup' ? snapshotString(snap, 'travelerPickupAddress') : '';
  const deferredPickup =
    snapshotString(snap, 'fulfillment') === 'pickup' &&
    snapshotRecord(snap)?.travelerPickupDeferred === true &&
    !travelerPickup;
  const logisticsNote = isStay || isRental
    ? ''
    : [
        snapshotString(snap, 'pickupTiming') === 'at_start' ? 'Pickup is at the departure time.' : '',
        snapshotString(snap, 'pickupTiming') === 'before_start' &&
        Number(snapshotNumber(snap, 'pickupWindowMinutes')) >= 5
          ? `Pickup window: up to ${snapshotNumber(snap, 'pickupWindowMinutes')} minutes before departure.`
          : '',
        snapshotString(snap, 'dropoffMode') === 'same' ? 'Drop-off is at the same place.' : '',
        snapshotString(snap, 'dropoffMode') === 'different' && snapshotString(snap, 'dropoffPlace')
          ? `Drop-off: ${snapshotString(snap, 'dropoffPlace')}`
          : '',
        snapshotString(snap, 'transportMode') === 'car'
          ? 'Transport: Car'
          : snapshotString(snap, 'transportMode') === 'minivan'
            ? 'Transport: Minivan'
            : snapshotString(snap, 'transportMode') === 'van'
              ? 'Transport: Van / shuttle'
              : snapshotString(snap, 'transportMode') === 'bus'
                ? 'Transport: Bus / coach'
                : snapshotString(snap, 'transportMode') === 'suv'
                  ? 'Transport: SUV / 4×4'
                  : snapshotString(snap, 'transportMode') === 'limousine'
                    ? 'Transport: Limousine'
                    : snapshotString(snap, 'transportMode') === 'motorcycle'
                      ? 'Transport: Motorcycle'
                      : snapshotString(snap, 'transportMode') === 'boat'
                        ? 'Transport: Boat'
                        : snapshotString(snap, 'transportMode') === 'other'
                          ? `Transport: ${snapshotString(snap, 'transportOther') || 'Other'}`
                          : '',
      ]
        .filter(Boolean)
        .join(' ');
  const rentalPickupIso = isRental ? snapshotString(snap, 'pickupAt') : undefined;
  const rentalReturnIso = isRental ? snapshotString(snap, 'returnAt') : undefined;
  const rentalZone = isRental ? snapshotString(snap, 'departureTimezone') || 'Europe/Helsinki' : undefined;
  const rentalPickupLabel =
    isRental && rentalPickupIso ? formatInstantInZone(rentalPickupIso, rentalZone) : undefined;
  const rentalReturnLabel =
    isRental && rentalReturnIso ? formatInstantInZone(rentalReturnIso, rentalZone) : undefined;
  // Rentals: structured Pickup/Return dates go on bookingDate/checkOutDate.
  // Keep meetingPoint for optional handover notes only (not dates/qty/option).
  const snapRec = snapshotRecord(snap);
  const meetingPoint = isStay
    ? undefined
    : isRental
      ? [
          snapRec?.staffAssisted === true
            ? 'Pickup method: Staff handover'
            : snapRec?.staffAssisted === false
              ? 'Pickup method: Self-service pickup'
              : '',
          snapshotString(snap, 'collectionNotes') || '',
          snapRec?.returnStaffAssisted === true
            ? 'Return method: Staff return'
            : snapRec?.returnStaffAssisted === false
              ? 'Return method: Self-service return'
              : '',
          snapshotString(snap, 'returnCollectionNotes') || '',
        ]
          .filter(Boolean)
          .join(' — ') || undefined
      : [
          travelerPickup ||
            notePlace ||
            (deferredPickup ? 'Pickup location to be provided later' : snapPlace),
          noteInstructions || snapInstructions,
          logisticsNote,
        ]
          .filter(Boolean)
          .join(' — ') ||
        undefined;

  const paymentCollected = paymentWasCollectedForContent(params.bookingRow.payment_status);
  const checkInAddress =
    isStay && paymentCollected ? snapshotString(snap, 'checkInAddress') : undefined;
  const bookingContactPhoneE164 =
    !isStay && paymentCollected ? snapshotString(snap, 'bookingContactPhoneE164') : undefined;
  const checkInTimeRaw = isStay ? snapshotString(snap, 'checkInTime') : undefined;
  const checkOutTimeRaw = isStay ? snapshotString(snap, 'checkOutTime') : undefined;
  const checkInTime =
    checkInTimeRaw && /^\d{2}:\d{2}/.test(checkInTimeRaw) ? checkInTimeRaw.slice(0, 5) : undefined;
  const checkOutTime =
    checkOutTimeRaw && /^\d{2}:\d{2}/.test(checkOutTimeRaw)
      ? checkOutTimeRaw.slice(0, 5)
      : undefined;
  const houseRules = isStay ? snapshotString(snap, 'houseRules')?.slice(0, 2000) : undefined;
  const includes = !isStay ? snapshotStringList(snap, 'includes') : undefined;
  const excludes = !isStay ? snapshotStringList(snap, 'excludes') : undefined;

  const overrides: CustomerContentOverrides = {};
  if (listingTitle) overrides.listingTitle = listingTitle;

  const guestName =
    typeof params.bookingRow.guest_name === 'string' && params.bookingRow.guest_name.trim()
      ? params.bookingRow.guest_name.trim()
      : undefined;
  if (guestName) overrides.customerName = guestName;

  const bookingDate = rentalPickupLabel
    ? rentalPickupLabel
    : typeof params.bookingRow.booking_date === 'string' && params.bookingRow.booking_date
      ? params.bookingRow.booking_date
      : undefined;
  if (bookingDate) overrides.bookingDate = bookingDate;

  if (isRental) {
    const qty = snapshotNumber(snap, 'quantity');
    if (typeof qty === 'number' && qty > 0) overrides.guests = qty;
    else if (
      typeof params.bookingRow.guests === 'number' &&
      Number.isFinite(params.bookingRow.guests) &&
      params.bookingRow.guests > 0
    ) {
      overrides.guests = params.bookingRow.guests;
    }
  } else if (
    typeof params.bookingRow.guests === 'number' &&
    Number.isFinite(params.bookingRow.guests) &&
    params.bookingRow.guests > 0
  ) {
    overrides.guests = params.bookingRow.guests;
  }

  if (
    typeof params.bookingRow.booking_number === 'number' &&
    Number.isFinite(params.bookingRow.booking_number)
  ) {
    overrides.bookingNumber = params.bookingRow.booking_number;
  }

  if (listingKind) overrides.listingKind = listingKind;

  // Phase 1525: nights-only stays must surface checkOutDate like Trips / stayRangeFromBooking.
  // Rentals: exclusive return instant (with time) from purchase_snapshot.
  if (rentalReturnLabel) {
    overrides.checkOutDate = rentalReturnLabel;
  } else {
    const checkOut = isStay
      ? resolveStayCheckOutDate(params.bookingRow)
      : typeof params.bookingRow.check_out === 'string' && params.bookingRow.check_out.trim()
        ? params.bookingRow.check_out.trim()
        : snapshotString(snap, 'checkOut');
    if (checkOut && /^\d{4}-\d{2}-\d{2}$/.test(checkOut)) overrides.checkOutDate = checkOut;
  }

  if (meetingPoint) overrides.meetingPoint = meetingPoint;
  if (checkInAddress) overrides.checkInAddress = checkInAddress;
  if (bookingContactPhoneE164) overrides.bookingContactPhoneE164 = bookingContactPhoneE164;
  if (checkInTime) overrides.checkInTime = checkInTime;
  if (checkOutTime) overrides.checkOutTime = checkOutTime;
  if (houseRules) overrides.houseRules = houseRules;
  if (includes) overrides.includes = includes;
  if (excludes) overrides.excludes = excludes;

  return { ok: true, overrides };
}
