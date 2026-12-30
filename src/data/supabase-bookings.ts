import { supabase } from '../lib/supabase';
import { isRentalDevPreviewId } from '../lib/rental-dev-preview';
import { appStripeCheckoutAllowed } from '../lib/money';
import { localYmd } from '../lib/local-ymd';
import { publicSiteBaseUrl } from '../lib/publicSiteUrl';
import { supplierPortalPublicBaseUrl } from '../lib/partnerHost';
import { notifySupplierEvent } from './supabase-supplier-messaging';
import { postBookingMessage } from './supabase-booking-ops';
import { invalidatePublishedTourOccupancyCache } from './supabase-availability';
import { resolveSupplierId } from './supabase-supplier-team';
import { hmToPgTime, pgTimeToHm, fetchListingSupplierMetaForParty } from './supabase-listings';
import { createInflightCache } from '../lib/inflight-dedupe';
import {
  upsertBookingPickupNoteOverrides,
  parseBookingMeetingPointOverride,
  parseBookingPickupInstructionsOverride,
  upsertPickupDraft,
  upsertSupplierPickupPoint,
  type PickupDraftRecord,
  type SupplierPickupPoint,
} from '../lib/booking-notes';
import {
  travelerSelfCancelBlock,
  travelerSelfCancelError,
  travelerSelfCancelIsUnpaidCheckout,
  partnerBookingStatusRewriteBlock,
  partnerManualConfirmBlock,
  partnerManualConfirmError,
} from '../lib/cancellation-policy';
import {
  TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND,
  TRAVELER_SELF_CANCEL_EMAIL_DIFF_NO_REFUND,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_DIFF,
} from '../lib/booking-confirmation-copy';
import {
  displayListingTitleFromPurchase,
  isPurchaseSnapshot,
  redactUnpaidStayCheckInAddress,
} from '../lib/purchase-snapshot';
import { bookingPaymentWasCollected } from '../lib/payment-states';
import {
  softNotifyFromEdgePayload,
  softNotifyFromSupplierInvoke,
  softNotifyWarningFromResults,
} from '../lib/softNotify';

/** Best-effort: close open Stripe Checkout after unpaid cancel (Phase 134 still refunds late captures). */
async function expireUnpaidCancelledCheckout(bookingId: string): Promise<void> {
  if (!supabase) return;
  // Phase 1782: await expire so cancel does not leave a payable orphan session silently.
  // Phase 1787: functions.invoke does not throw on 4xx — check error / success body.
  try {
    const { data, error } = await supabase.functions.invoke('expire-booking-checkout', {
      body: { bookingId },
    });
    if (error) {
      console.warn('[Traverion] expire-booking-checkout failed after cancel:', bookingId, error.message);
      return;
    }
    if (data && typeof data === 'object' && (data as { success?: unknown }).success === false) {
      console.warn(
        '[Traverion] expire-booking-checkout declined after cancel:',
        bookingId,
        (data as { error?: unknown }).error ?? 'unknown'
      );
    }
  } catch {
    /* cancel already succeeded; Stripe webhook still refunds late captures */
  }
}
/** Shape used by BookingForm (legacy). Mapped to public.bookings in DB. */
export type Booking = {
  id?: string;
  created_at?: string;
  updated_at?: string;
  tour_id: string;
  tour_title?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  departure_date?: string;
  return_date?: string;
  travelers?: number;
  room_type?: string;
  hotel_category?: string;
  single_supplement?: boolean;
  special_requests?: string;
  total_price?: number;
  currency?: string;
  status?: 'pending' | 'confirmed' | 'cancelled';
};

/** Row from public.bookings (for supplier dashboard). */
export type BookingRow = {
  id: string;
  listing_id: string;
  guest_email: string | null;
  guest_name: string | null;
  guests: number;
  booking_date: string | null;
  status: string;
  special_requests: string | null;
  cancellation_reason?: string | null;
  refund_choice?: string | null;
  cancelled_at?: string | null;
  /** Phase 1+: traveler | supplier | support | system */
  cancellation_origin?: string | null;
  /** Phase 1+: pending_customer_choice | full_refund | reschedule | support */
  cancellation_resolution?: string | null;
  rescheduled_from_booking_id?: string | null;
  rescheduled_to_booking_id?: string | null;
  acknowledged_at?: string | null;
  created_at: string;
  /** Local experience start time (Postgres time, e.g. 18:30:00). */
  start_time?: string | null;
  /** Assigned guest pickup time (local). */
  pickup_time?: string | null;
  /** App-wide sequential order # (1 = first booking ever). Internal — not the customer reference. */
  booking_number?: number | null;
  /** Stable customer-facing code (TV-XXXXXXXX). Null until migration 245 is applied. */
  public_reference?: string | null;
  /** Present when selected with payment columns (supplier list, dashboard). */
  payment_status?: string;
  /** B2B.9.4 Tour fulfillment: scheduled | in_progress | completed | no_show | disputed */
  service_fulfillment_status?: string | null;
  service_fulfilled_at?: string | null;
  service_fulfillment_note?: string | null;
  listing_inventory_family?: string | null;
  checkout_session_id?: string | null;
  payment_intent_id?: string | null;
  total_amount?: number | null;
  amount_paid?: number | null;
  original_amount_paid?: number | null;
  refunded_amount?: number | null;
  currency?: string | null;
  /** Stay auto-refund pipeline (null once Stripe confirms refunded). */
  auto_refund_status?: 'queued' | 'processing' | 'submitted' | 'failed' | string | null;
  auto_refund_error?: string | null;
  auto_refund_stripe_id?: string | null;
  /** Stay check-out (exclusive). Null for tours. */
  check_out?: string | null;
  nights?: number | null;
  nightly_amount?: number | null;
  cleaning_fee?: number | null;
  /** Age/price category mix when age-dependent pricing was used. */
  guest_breakdown?: { categoryId?: string; label: string; kind?: string; quantity: number; unitPrice?: number }[] | null;
  booking_option_id?: string | null;
  /** Pending checkout inventory hold expiry (Stripe session). */
  hold_expires_at?: string | null;
  /** Stay Request-to-Book host decision (null for Instant). */
  approval_status?: string | null;
  approval_expires_at?: string | null;
  approval_decided_at?: string | null;
  /** Checkout-time commercial display (title/option/meeting); prefer over live listing. */
  purchase_snapshot?: {
    listingTitle?: string;
    optionLabel?: string | null;
    meetingPoint?: string | null;
    pickupInstructions?: string | null;
    startTimeHm?: string | null;
    capturedAt?: string;
  } | null;
};

/** Consumer booking row including Stripe payment fields (RLS same as BookingRow). */
export type BookingWithPaymentRow = BookingRow;

const BOOKING_LIST_COLUMNS =
  'id, listing_id, guest_email, guest_name, guests, booking_date, check_out, nights, nightly_amount, cleaning_fee, status, special_requests, cancellation_reason, refund_choice, cancelled_at, cancellation_origin, cancellation_resolution, rescheduled_from_booking_id, rescheduled_to_booking_id, acknowledged_at, created_at, start_time, pickup_time, booking_number, public_reference, guest_breakdown, booking_option_id, hold_expires_at, purchase_snapshot, approval_status, approval_expires_at, approval_decided_at';

const BOOKING_PAYMENT_COLUMNS = `${BOOKING_LIST_COLUMNS}, payment_status, checkout_session_id, payment_intent_id, total_amount, amount_paid, original_amount_paid, refunded_amount, currency, auto_refund_status, auto_refund_error, auto_refund_stripe_id, service_fulfillment_status, service_fulfilled_at, service_fulfillment_note`;

/** Pre–approval columns (migration 252). */
const BOOKING_LIST_COLUMNS_NO_APPROVAL =
  'id, listing_id, guest_email, guest_name, guests, booking_date, check_out, nights, nightly_amount, cleaning_fee, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time, booking_number, public_reference, guest_breakdown, booking_option_id, hold_expires_at, purchase_snapshot';

const BOOKING_PAYMENT_COLUMNS_NO_APPROVAL = `${BOOKING_LIST_COLUMNS_NO_APPROVAL}, payment_status, checkout_session_id, total_amount, amount_paid, currency`;

/** Pre–purchase_snapshot (migration 077). */
const BOOKING_LIST_COLUMNS_NO_SNAPSHOT =
  'id, listing_id, guest_email, guest_name, guests, booking_date, check_out, nights, nightly_amount, cleaning_fee, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time, booking_number, guest_breakdown, booking_option_id, hold_expires_at';

const BOOKING_PAYMENT_COLUMNS_NO_SNAPSHOT = `${BOOKING_LIST_COLUMNS_NO_SNAPSHOT}, payment_status, checkout_session_id, amount_paid, currency`;

/** Pre–hold_expires_at on list selects (still has guest_breakdown). */
const BOOKING_LIST_COLUMNS_NO_HOLD =
  'id, listing_id, guest_email, guest_name, guests, booking_date, check_out, nights, nightly_amount, cleaning_fee, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time, booking_number, guest_breakdown, booking_option_id';

const BOOKING_PAYMENT_COLUMNS_NO_HOLD = `${BOOKING_LIST_COLUMNS_NO_HOLD}, payment_status, checkout_session_id, amount_paid, currency`;

/** Pre–migration 073 (no guest_breakdown) — still prefers hold when present. */
const BOOKING_LIST_COLUMNS_NO_BREAKDOWN =
  'id, listing_id, guest_email, guest_name, guests, booking_date, check_out, nights, nightly_amount, cleaning_fee, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time, booking_number, booking_option_id, hold_expires_at';

const BOOKING_PAYMENT_COLUMNS_NO_BREAKDOWN = `${BOOKING_LIST_COLUMNS_NO_BREAKDOWN}, payment_status, checkout_session_id, amount_paid, currency`;

/** No hold_expires_at and no guest_breakdown. */
const BOOKING_LIST_COLUMNS_NO_HOLD_NO_BREAKDOWN =
  'id, listing_id, guest_email, guest_name, guests, booking_date, check_out, nights, nightly_amount, cleaning_fee, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time, booking_number, booking_option_id';

const BOOKING_PAYMENT_COLUMNS_NO_HOLD_NO_BREAKDOWN = `${BOOKING_LIST_COLUMNS_NO_HOLD_NO_BREAKDOWN}, payment_status, checkout_session_id, amount_paid, currency`;

/** Pre–migration 047 (no booking_number). */
const BOOKING_PAYMENT_COLUMNS_LEGACY =
  'id, listing_id, guest_email, guest_name, guests, booking_date, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time, payment_status, checkout_session_id, amount_paid, currency';

/** Pre–migration 045 (no Stripe payment columns). */
const BOOKING_LIST_COLUMNS_LEGACY =
  'id, listing_id, guest_email, guest_name, guests, booking_date, status, special_requests, cancellation_reason, refund_choice, cancelled_at, acknowledged_at, created_at, start_time, pickup_time';

/** Core columns from early migrations (no ops / schedule fields). */
const BOOKING_CORE_COLUMNS =
  'id, listing_id, guest_email, guest_name, guests, booking_date, status, special_requests, created_at';

function isLikelyMissingColumnError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('does not exist') ||
    m.includes('unknown column') ||
    (m.includes('column') && m.includes('bookings'))
  );
}

function blankForEmail(s: string | null | undefined): string {
  const t = (s ?? '').trim();
  return t ? t : '—';
}

function extractPlaceOfStayFromNotes(notes: string | null | undefined): string {
  const text = (notes ?? '').trim();
  if (!text) return '';
  const line = text
    .split(/\n+/)
    .map((l) => l.trim())
    .find((l) => /^place of stay:/i.test(l));
  return line ? line.replace(/^place of stay:/i, '').trim() : '';
}

function stripPlaceLineFromNotes(notes: string | null | undefined): string {
  return (notes ?? '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^place of stay:/i.test(l))
    .join('\n')
    .trim();
}

function truncateForEmail(s: string, max: number): string {
  const t = s.trim();
  if (!t || t === '—') return '—';
  if (t.length <= max) return t;
  return `${t.slice(0, max)}…`;
}

function timeForEmail(pg: string | null | undefined): string {
  if (!pg || !String(pg).trim()) return '—';
  return pgTimeToHm(pg) ?? String(pg).slice(0, 5);
}

async function readEdgeFunctionErrorMessage(
  error: unknown,
  data: unknown
): Promise<string> {
  if (data && typeof data === 'object' && data !== null && 'error' in data) {
    const e = (data as { error?: unknown }).error;
    if (typeof e === 'string' && e.trim()) return e.trim();
  }
  const err = error as { message?: string; context?: { json?: () => Promise<unknown> } };
  if (err?.context && typeof err.context.json === 'function') {
    try {
      const body = (await err.context.json()) as { error?: unknown; message?: unknown };
      if (typeof body?.error === 'string' && body.error.trim()) return body.error.trim();
      if (typeof body?.message === 'string' && body.message.trim()) return body.message.trim();
    } catch {
      /* ignore */
    }
  }
  return typeof err?.message === 'string' && err.message.trim()
    ? err.message.trim()
    : 'Could not start checkout. Try again or contact support.';
}

export async function createBookingCheckoutSession(params: {
  bookingId?: string;
  listingId: string;
  listingTitle?: string;
  bookingDate: string;
  guests: number;
  customerName?: string;
  customerPhone?: string;
  specialRequests?: string;
  travelerPickup?: {
    placeId: string;
    name: string;
    formattedAddress: string;
    lat: number;
    lng: number;
  } | null;
  /** Guest will add accommodation pickup after checkout. */
  travelerPickupDeferred?: boolean;
  /** Display-only; Stripe amount is computed on the server from listing + discounts. */
  totalAmount?: number;
  currency?: string;
  bookingOptionId?: string;
  /** HH:MM when multiple schedules apply on the departure date. */
  startTime?: string;
  guestBreakdown?: { categoryId: string; label: string; kind: string; quantity: number; unitPrice: number }[];
  stayParty?: { adults: number; children: number; infants: number };
  stayExtras?: { id: string; quantity: number }[];
  participantMix?: Record<string, number>;
  checkoutDate?: string;
  successPath?: string;
  cancelPath?: string;
  /** Traveler checked checkout consent (required for new sessions). */
  checkoutConsentAccepted?: boolean;
  /**
   * Total shown on the review screen (major units). Edge refuses Stripe when this
   * differs from the server quote (integer minor units).
   */
  expectedTotal?: number;
  /** Rental interval checkout (ignored unless listing inventoryFamily=rental). */
  rental?: {
    variantId: string;
    quantity: number;
    pickupAt: string;
    returnAt: string;
    durationCount: number;
    durationUnit: 'hour' | 'day';
  };
}): Promise<{
  success: boolean;
  checkoutUrl?: string;
  bookingId?: string;
  error?: string;
  /** Server-authoritative total when checkout succeeds or quote_changed. */
  quotedTotal?: number;
  currency?: string;
  code?: string;
  /** Edge stage timings (ms) — no PII. */
  timings?: Record<string, number>;
}> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  if (isRentalDevPreviewId(params.listingId)) {
    return { success: false, error: 'Development preview rentals cannot be booked.' };
  }
  {
    const stripeGate = appStripeCheckoutAllowed();
    if (!stripeGate.ok) return { success: false, error: stripeGate.error };
  }
  const returnOrigin =
    typeof window !== 'undefined' && typeof window.location?.origin === 'string'
      ? window.location.origin
      : undefined;
  const { data, error } = await supabase.functions.invoke('create-booking-checkout-session', {
    body: {
      bookingId: params.bookingId,
      listingId: params.listingId,
      listingTitle: params.listingTitle,
      bookingDate: params.bookingDate,
      guests: params.guests,
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      specialRequests: params.specialRequests,
      travelerPickup: params.travelerPickup ?? undefined,
      travelerPickupDeferred: params.travelerPickupDeferred === true,
      currency: params.currency,
      bookingOptionId: params.bookingOptionId,
      startTime: params.startTime,
      guestBreakdown: params.guestBreakdown,
      stayParty: params.stayParty,
      stayExtras: params.stayExtras,
      participantMix: params.participantMix,
      checkoutDate: params.checkoutDate,
      successPath: params.successPath,
      cancelPath: params.cancelPath,
      returnOrigin,
      checkoutConsentAccepted: params.checkoutConsentAccepted === true,
      ...(typeof params.expectedTotal === 'number' && Number.isFinite(params.expectedTotal)
        ? { expectedTotal: params.expectedTotal }
        : {}),
      ...(params.rental
        ? {
            rental: {
              variantId: params.rental.variantId,
              quantity: params.rental.quantity,
              pickupAt: params.rental.pickupAt,
              returnAt: params.rental.returnAt,
              durationCount: params.rental.durationCount,
              durationUnit: params.rental.durationUnit,
            },
          }
        : {}),
    },
  });
  if (error) {
    let payloadOnErr = data as {
      error?: unknown;
      quotedTotal?: unknown;
      currency?: unknown;
      code?: unknown;
    } | null;
    const errCtx = error as { context?: { json?: () => Promise<unknown> } };
    if ((!payloadOnErr || typeof payloadOnErr !== 'object') && errCtx?.context?.json) {
      try {
        payloadOnErr = (await errCtx.context.json()) as typeof payloadOnErr;
      } catch {
        /* ignore */
      }
    }
    return {
      success: false,
      error: await readEdgeFunctionErrorMessage(error, payloadOnErr ?? data),
      quotedTotal:
        typeof payloadOnErr?.quotedTotal === 'number' && Number.isFinite(payloadOnErr.quotedTotal)
          ? payloadOnErr.quotedTotal
          : undefined,
      currency: typeof payloadOnErr?.currency === 'string' ? payloadOnErr.currency : undefined,
      code: typeof payloadOnErr?.code === 'string' ? payloadOnErr.code : undefined,
    };
  }
  const payload = data as {
    success?: unknown;
    checkoutUrl?: unknown;
    bookingId?: unknown;
    error?: unknown;
    quotedTotal?: unknown;
    currency?: unknown;
    code?: unknown;
    timings?: unknown;
  } | null;
  const timings =
    payload?.timings && typeof payload.timings === 'object' && !Array.isArray(payload.timings)
      ? (payload.timings as Record<string, number>)
      : undefined;
  return {
    success: Boolean(payload?.success && payload?.checkoutUrl),
    checkoutUrl: typeof payload?.checkoutUrl === 'string' ? payload.checkoutUrl : undefined,
    bookingId: typeof payload?.bookingId === 'string' ? payload.bookingId : undefined,
    error: typeof payload?.error === 'string' ? payload.error : undefined,
    quotedTotal:
      typeof payload?.quotedTotal === 'number' && Number.isFinite(payload.quotedTotal)
        ? payload.quotedTotal
        : undefined,
    currency: typeof payload?.currency === 'string' ? payload.currency : undefined,
    code: typeof payload?.code === 'string' ? payload.code : undefined,
    timings,
  };
}

export async function resumePendingBookingCheckout(params: {
  bookingId: string;
  /** Phase 1773: fill empty guest_name on Pay-now when the booking never captured a lead name. */
  customerName?: string | null;
}): Promise<{ success: boolean; checkoutUrl?: string; bookingId?: string; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  {
    const stripeGate = appStripeCheckoutAllowed();
    if (!stripeGate.ok) return { success: false, error: stripeGate.error };
  }
  const returnOrigin =
    typeof window !== 'undefined' && typeof window.location?.origin === 'string'
      ? window.location.origin
      : undefined;
  const cancelPath = `/cart?payment=cancelled&booking=${encodeURIComponent(params.bookingId)}`;
  const customerName = String(params.customerName ?? '').trim();
  const { data, error } = await supabase.functions.invoke('create-booking-checkout-session', {
    body: {
      bookingId: params.bookingId,
      successPath: '/booking-confirmed',
      cancelPath,
      returnOrigin,
      ...(customerName ? { customerName } : {}),
    },
  });
  if (error) {
    return { success: false, error: await readEdgeFunctionErrorMessage(error, data) };
  }
  const payload = data as { success?: unknown; checkoutUrl?: unknown; bookingId?: unknown; error?: unknown } | null;
  return {
    success: Boolean(payload?.success && payload?.checkoutUrl),
    checkoutUrl: typeof payload?.checkoutUrl === 'string' ? payload.checkoutUrl : undefined,
    bookingId: typeof payload?.bookingId === 'string' ? payload.bookingId : undefined,
    error: typeof payload?.error === 'string' ? payload.error : undefined,
  };
}

/**
 * @deprecated Client INSERT into public.bookings is closed (migration 086).
 * Paid booking creation must go through createBookingCheckoutSession /
 * create-booking-checkout-session. Kept as an explicit failure so any stale
 * caller cannot silently appear to succeed.
 */
export async function submitBooking(
  data: Omit<Booking, 'id' | 'created_at' | 'updated_at'>
): Promise<{ success: boolean; error?: string }> {
  void data;
  return {
    success: false,
    error: 'Direct booking insert is disabled. Use Stripe TEST checkout (createBookingCheckoutSession).',
  };
}

export async function updateTravelerPickupLocation(
  bookingId: string,
  travelerPickup: { placeId: string }
): Promise<{
  success: boolean;
  unchanged?: boolean;
  notified?: boolean;
  error?: string;
  pickup?: { name: string; address: string; placeId: string; lat: number; lng: number };
}> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const { data, error } = await supabase.functions.invoke('update-traveler-pickup', {
    body: { bookingId, travelerPickup },
  });
  if (error) {
    return { success: false, error: await readEdgeFunctionErrorMessage(error, data) };
  }
  const payload = data as {
    success?: unknown;
    unchanged?: unknown;
    notified?: unknown;
    error?: unknown;
    pickup?: { name: string; address: string; placeId: string; lat: number; lng: number };
  } | null;
  if (payload?.success) {
    return {
      success: true,
      unchanged: payload.unchanged === true,
      notified: payload.notified === true,
      pickup: payload.pickup,
    };
  }
  return {
    success: false,
    error: typeof payload?.error === 'string' ? payload.error : 'Could not save pickup location.',
  };
}

/**
 * Guest updates the note / special requests on their booking.
 * Attempts supplier notify (guest_message); Bookings is the durable record.
 */
export async function updateGuestBookingSpecialRequests(
  bookingId: string,
  specialRequests: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };

  const { data: prevSnap } = await supabase
    .from('bookings')
    .select('special_requests, guest_email, guest_name, listing_id, booking_date, guests')
    .eq('id', bookingId)
    .maybeSingle();
  const prevNotes = prevSnap?.special_requests ?? null;

  const { data: ok, error: rpcError } = await supabase.rpc('update_guest_booking_special_requests', {
    p_booking_id: bookingId,
    p_special_requests: specialRequests,
  });
  if (rpcError) return { success: false, error: rpcError.message };
  if (!ok) return { success: false, error: 'Could not update this booking.' };

  const { data: row } = await supabase
    .from('bookings')
    .select(
      'id, listing_id, booking_date, guests, guest_name, guest_email, booking_number, purchase_snapshot, payment_status'
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (!row?.listing_id) return { success: true };

  // Phase 1707: resolve supplier even when listing is draft/unpublished.
  const listingMeta = await fetchListingSupplierMetaForParty(row.listing_id);

  // Phase 1480: details-update emails name what was purchased, not a later partner rename.
  const listingTitle = displayListingTitleFromPurchase(
    row.purchase_snapshot,
    listingMeta.title,
    'Listing'
  );

  const prevPlace = extractPlaceOfStayFromNotes(prevNotes);
  const nextPlace = extractPlaceOfStayFromNotes(specialRequests);
  const prevOther = stripPlaceLineFromNotes(prevNotes);
  const nextOther = stripPlaceLineFromNotes(specialRequests);

  const fieldDiffs: { label: string; before: string; after: string }[] = [];
  if (prevPlace !== nextPlace) {
    fieldDiffs.push({
      label: 'Place of stay / meeting details',
      before: blankForEmail(prevPlace),
      after: blankForEmail(nextPlace),
    });
  }
  if (prevOther !== nextOther) {
    fieldDiffs.push({
      label: 'Other notes for the host',
      before: truncateForEmail(blankForEmail(prevOther), 500),
      after: truncateForEmail(nextOther, 500),
    });
  }

  const softResults: ReturnType<typeof softNotifyFromSupplierInvoke>[] = [];
  if (listingMeta.supplier_id) {
    const preview =
      specialRequests.trim().length > 400 ? `${specialRequests.trim().slice(0, 400)}…` : specialRequests.trim();
    const ord =
      typeof row.booking_number === 'number' && Number.isFinite(row.booking_number)
        ? Math.floor(row.booking_number)
        : undefined;
    // Phase 1859: await host email — note already saved; soft-warn only.
    softResults.push(
      softNotifyFromSupplierInvoke(
        await notifySupplierEvent({
          supplierId: listingMeta.supplier_id,
          eventType: 'booking_detail_changed',
          listingId: row.listing_id,
          listingTitle,
          bookingId: row.id,
          bookingDate: row.booking_date ?? undefined,
          guests: Number(row.guests ?? 0),
          guestName: row.guest_name ?? undefined,
          messagePreview: preview || '(empty note)',
          portalBaseUrl: supplierPortalPublicBaseUrl(),
          fieldDiffs: fieldDiffs.length ? fieldDiffs : undefined,
          bookingNumber: ord,
          // Phase 1710/1723: notes use booking_detail_changed so Inbox guest_message cooldown does not drop them.
          idempotencyKey: `supplier:booking_detail_changed:${row.id}:notes:${fieldDiffs
            .map((d) => `${d.label}:${d.after}`)
            .join('|')
            .slice(0, 80)}`,
        })
      )
    );
    // Phase 1766: also post a traveler thread row so Inbox Unread lights up (email alone is not enough).
    // Phase 1769: post_booking_message only opens after paid — skip unpaid so note+email still succeed.
    // Phase 1794: await thread post — void hid Inbox Unread misses after note save.
    if (fieldDiffs.length > 0 && bookingPaymentWasCollected(row.payment_status)) {
      const threadBody = fieldDiffs
        .map((d) => `${d.label}: ${d.after}`)
        .join('\n')
        .slice(0, 1500);
      const thread = await postBookingMessage(row.id, `Updated booking details:\n${threadBody}`);
      if (!thread.ok) {
        console.warn('[Traverion] guest note saved but Inbox thread post failed:', thread.error);
        const notifyWarning = softNotifyWarningFromResults(...softResults);
        return {
          success: true,
          error: notifyWarning
            ? `Note saved, but the host Inbox thread update failed, and email notification may not have been sent. Try messaging from My bookings.`
            : 'Note saved, but the host Inbox thread update failed. Try sending a message from My bookings.',
        };
      }
    }
  }

  // Phase 1788: invoke even when guest_email blank — edge resolves via guest_user_id.
  if (fieldDiffs.length > 0) {
    const guestEmail = (row.guest_email ?? '').trim().toLowerCase();
    const ord =
      typeof row.booking_number === 'number' && Number.isFinite(row.booking_number)
        ? Math.floor(row.booking_number)
        : undefined;
    const customer = await supabase.functions.invoke('notify-customer-booking', {
      body: {
        customerEmail: guestEmail || 'resolve@guest.local',
        customerName: row.guest_name ?? undefined,
        listingTitle,
        bookingId: row.id,
        bookingNumber: ord,
        bookingDate: row.booking_date ?? undefined,
        guests: row.guests ?? undefined,
        emailKind: 'your_details_updated',
        fieldDiffs,
        publicSiteUrl: publicSiteBaseUrl(),
        // Phase 1710: each note change must self-receipt (not one-shot per booking).
        idempotencyKey: `customer:your_details_updated:${row.id}:${fieldDiffs
          .map((d) => `${d.label}:${d.after}`)
          .join('|')
          .slice(0, 80)}`,
      },
    });
    softResults.push(softNotifyFromEdgePayload(customer.data, customer.error));
  }
  const notifyWarning = softNotifyWarningFromResults(...softResults);
  return notifyWarning ? { success: true, error: notifyWarning } : { success: true };
}

/** Short TTL + coalescing for Partner desk hops (Dashboard → Bookings → Inbox). */
const supplierBookingsCache = createInflightCache<BookingRow[]>({ ttlMs: 8_000 });

export function invalidateSupplierBookingsCache(ownerSupplierId?: string): void {
  supplierBookingsCache.invalidate(ownerSupplierId);
}

/** Bounded partner booking read. Omit the scope to keep the full supplier list (Income). */
export type SupplierBookingScope = {
  /** Inclusive service-date window. Also includes stays that overlap it. */
  fromDate?: string;
  toDate?: string;
  /** Bookings created at or after this ISO timestamp. ORed with the service window when both are set. */
  createdSince?: string;
  /** With fromDate, toDate, and createdSince: keep created-at rows that are outside the service window. */
  excludeServiceWindow?: boolean;
  listingId?: string;
  /** Exact booking id, still limited to this supplier's listings. */
  bookingId?: string;
  /** Guest name, email, reference, or numeric booking number. */
  search?: string;
  limit?: number;
};

const BOOKING_COLUMN_TIERS = [
  BOOKING_PAYMENT_COLUMNS,
  BOOKING_PAYMENT_COLUMNS_NO_APPROVAL,
  BOOKING_PAYMENT_COLUMNS_NO_SNAPSHOT,
  BOOKING_PAYMENT_COLUMNS_NO_HOLD,
  BOOKING_PAYMENT_COLUMNS_NO_BREAKDOWN,
  BOOKING_PAYMENT_COLUMNS_NO_HOLD_NO_BREAKDOWN,
  BOOKING_PAYMENT_COLUMNS_LEGACY,
  BOOKING_LIST_COLUMNS_LEGACY,
  BOOKING_CORE_COLUMNS,
];

function isoDateOnly(value: string | undefined): string | null {
  const v = value?.trim() ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function isoTimestamp(value: string | undefined): string | null {
  const v = value?.trim() ?? '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v)) return null;
  return Number.isNaN(Date.parse(v)) ? null : v;
}

function safeBookingSearch(value: string | undefined): string {
  return (value ?? '').trim().slice(0, 80).replace(/[^a-zA-Z0-9 @.+_-]/g, '');
}

function bookingScopeKey(ownerSupplierId: string, scope?: SupplierBookingScope): string {
  if (!scope) return ownerSupplierId;
  return [
    ownerSupplierId,
    isoDateOnly(scope.fromDate) ?? '',
    isoDateOnly(scope.toDate) ?? '',
    isoTimestamp(scope.createdSince) ?? '',
    scope.excludeServiceWindow ? 'out' : '',
    scope.listingId?.trim() ?? '',
    scope.bookingId?.trim() ?? '',
    safeBookingSearch(scope.search),
    scope.limit != null ? String(Math.min(500, Math.max(1, Math.floor(scope.limit)))) : '',
  ].join('|');
}

function serviceWindowOr(from: string | null, to: string | null): string[] {
  if (from && to) {
    return [
      `and(booking_date.gte.${from},booking_date.lte.${to})`,
      `and(booking_date.lte.${to},check_out.gte.${from})`,
    ];
  }
  if (from) return [`booking_date.gte.${from}`, `check_out.gte.${from}`];
  if (to) return [`booking_date.lte.${to}`];
  return [];
}

/** Fetch bookings for a supplier's listings (RLS allows select for own listings). Throws on Supabase error.
 * Phase 1140: resolve team JWT → owner supplier_id before listing filter.
 * A scope keeps Home, Calendar, Bookings, Inbox, and Analytics off the full history.
 * Income calls this without a scope so ledger labels still see every booking. */
export async function fetchBookingsForSupplier(
  supplierId: string,
  scope?: SupplierBookingScope
): Promise<BookingRow[]> {
  const client = supabase;
  if (!client) return [];
  const ownerSupplierId = await resolveSupplierId(supplierId);
  return supplierBookingsCache.get(bookingScopeKey(ownerSupplierId, scope), async () => {
    const { data: listingIds, error: listErr } = await client
      .from('listings')
      .select('id')
      .eq('supplier_id', ownerSupplierId);
    if (listErr) throw new Error(listErr.message);
    let ids = (listingIds ?? []).map((r: { id: string }) => r.id);
    const listingId = scope?.listingId?.trim() ?? '';
    if (listingId) {
      if (!ids.includes(listingId)) return [];
      ids = [listingId];
    }
    if (ids.length === 0) return [];

    const from = isoDateOnly(scope?.fromDate);
    const to = isoDateOnly(scope?.toDate);
    const since = isoTimestamp(scope?.createdSince);
    const search = safeBookingSearch(scope?.search).replace(/ /g, '%');
    const bookingId = scope?.bookingId?.trim() ?? '';
    const limit = scope?.limit != null ? Math.min(500, Math.max(1, Math.floor(scope.limit))) : null;
    const windowParts = scope?.excludeServiceWindow ? [] : [...serviceWindowOr(from, to)];
    if (since && !scope?.excludeServiceWindow) windowParts.push(`created_at.gte."${since}"`);
    const outsideWindow =
      scope?.excludeServiceWindow && since && from && to
        ? `booking_date.gt.${to},and(booking_date.lt.${from},or(check_out.is.null,check_out.lt.${from})),booking_date.is.null`
        : '';

    let lastError: string | null = null;
    for (const columns of BOOKING_COLUMN_TIERS) {
      let query = client
        .from('bookings')
        .select(columns)
        .in('listing_id', ids)
        .order('created_at', { ascending: false });
      if (bookingId) query = query.eq('id', bookingId);
      if (since && outsideWindow) query = query.gte('created_at', since).or(outsideWindow);
      if (windowParts.length > 0) query = query.or(windowParts.join(','));
      if (search) {
        const parts = [
          `guest_name.ilike."%${search}%"`,
          `guest_email.ilike."%${search}%"`,
          `public_reference.ilike."%${search}%"`,
        ];
        if (/^\d+$/.test(search)) parts.push(`booking_number.eq.${search}`);
        query = query.or(parts.join(','));
      }
      if (limit != null) query = query.limit(limit);
      const { data, error } = await query;
      if (!error) return (data ?? []) as unknown as BookingRow[];
      lastError = error.message;
      if (!isLikelyMissingColumnError(error.message)) break;
    }
    throw new Error(lastError ?? 'Could not load bookings');
  });
}

export type SupplierBookingDeskQuery = {
  family?: '' | 'tour' | 'stay' | 'rental';
  rentalListingIds?: string[];
  stayListingIds?: string[];
  optionId?: string;
  ops?: 'all' | 'unpaid' | 'pickup' | 'cancel' | 'refund_due' | 'collected';
  /** Open cancellation booking ids. Required when ops is cancel. */
  cancelBookingIds?: string[];
  /** Listing ids whose meeting + pickup copy is still too thin to operate. */
  thinPickupListingIds?: string[];
  search?: string;
  /** Listing ids whose current title matches the search. */
  searchListingIds?: string[];
  fromDate?: string;
  toDate?: string;
  travel?: 'all' | 'yesterday' | 'today' | 'tomorrow' | 'upcoming' | 'past' | 'range';
  today?: string;
  /** Per-listing local day. Null snapshot timezones use the listing; a snapshot timezone uses its own day. */
  travelDays?: Array<{ day: string; listingIds: string[]; snapshotTimeZone?: string }>;
  listingId?: string;
  offset?: number;
  limit?: number;
  /** Load the next page after this row. Stable when new bookings arrive at the top. */
  cursor?: { createdAt: string; id: string };
  /** Count rows strictly newer than this booking, using the same filters. */
  newerThan?: { createdAt: string; id: string };
  /** Keep pages stable: hide bookings newer than the row that opened this filtered list. */
  notNewerThan?: { createdAt: string; id: string };
};

const DESK_PAGE_CAP = 200;
const DESK_EXPORT_CAP = 20000;

function uuidList(ids: string[] | undefined): string[] {
  return [...new Set((ids ?? []).map((id) => id.trim()).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
}

function paidStatusOr(): string {
  return 'payment_status.ilike.paid,payment_status.ilike.complete,payment_status.ilike.succeeded';
}

/** PostgREST filters for one desk page. Excludes failed checkouts and keeps cancelled rows. */
export function supplierDeskOrGroups(query: SupplierBookingDeskQuery): string[] {
  const groups: string[] = ['payment_status.is.null,payment_status.not.ilike.failed'];
  const from = isoDateOnly(query.fromDate);
  const to = isoDateOnly(query.toDate);
  const today = isoDateOnly(query.today);
  const travel = query.travel ?? 'all';
  const ops = query.ops ?? 'all';
  const ignoreTravel = ops === 'unpaid' || ops === 'refund_due' || ops === 'cancel' || ops === 'collected';

  const travelParts = !ignoreTravel ? travelDayParts(travel, today, query.travelDays) : [];
  if (travelParts.length > 0) {
    groups.push(travelParts.join(','));
    if (travel === 'today' || travel === 'yesterday' || travel === 'tomorrow' || travel === 'upcoming') {
      groups.push('or(status.is.null,status.not.ilike.cancelled)');
      groups.push('or(payment_status.is.null,payment_status.not.ilike.pending)');
    }
  } else if (!ignoreTravel && (from || to)) {
    groups.push(serviceWindowOr(from, to).join(','));
  }

  if (query.family === 'rental') {
    const rentalIds = uuidList(query.rentalListingIds);
    const parts = ['purchase_snapshot->>inventoryFamily.eq.rental'];
    if (rentalIds.length) parts.push(`listing_id.in.(${rentalIds.join(',')})`);
    groups.push(parts.join(','));
  } else if (query.family === 'stay') {
    const rentalIds = uuidList(query.rentalListingIds);
    const stayIds = uuidList(query.stayListingIds);
    const stayParts = ['check_out.not.is.null', 'nights.gte.1', 'purchase_snapshot->>checkOut.not.is.null'];
    if (stayIds.length) stayParts.push(`listing_id.in.(${stayIds.join(',')})`);
    const notRental = ['purchase_snapshot->>inventoryFamily.is.null', 'purchase_snapshot->>inventoryFamily.not.eq.rental'];
    if (rentalIds.length) notRental.push(`listing_id.not.in.(${rentalIds.join(',')})`);
    groups.push(`and(${notRental.join(',')},${stayParts.length ? `or(${stayParts.join(',')})` : 'id.not.is.null'})`);
  } else if (query.family === 'tour') {
    const rentalIds = uuidList(query.rentalListingIds);
    const stayIds = uuidList(query.stayListingIds);
    const excluded = [...rentalIds, ...stayIds];
    const parts = [
      'or(purchase_snapshot->>inventoryFamily.is.null,purchase_snapshot->>inventoryFamily.eq.tour)',
      'check_out.is.null',
      'or(nights.is.null,nights.lt.1)',
      'purchase_snapshot->>checkOut.is.null',
    ];
    if (excluded.length) parts.push(`listing_id.not.in.(${excluded.join(',')})`);
    groups.push(`and(${parts.join(',')})`);
  }

  const optionId = query.optionId?.trim() ?? '';
  if (/^[0-9a-zA-Z_-]{1,80}$/.test(optionId)) {
    groups.push(
      `booking_option_id.eq.${optionId},purchase_snapshot->>optionId.eq.${optionId},purchase_snapshot->>variantId.eq.${optionId}`
    );
  }

  if (ops === 'unpaid') {
    groups.push('payment_status.ilike.pending');
    groups.push('or(status.is.null,status.not.ilike.cancelled)');
  } else if (ops === 'refund_due') {
    groups.push('status.ilike.cancelled');
    groups.push(paidStatusOr());
    groups.push('or(refund_choice.is.null,refund_choice.not.ilike.no_refund)');
    groups.push('or(dispute_status.is.null,dispute_status.not.in.(open,needs_response,under_review,lost))');
  } else if (ops === 'collected') {
    groups.push(paidStatusOr());
    groups.push('amount_paid.gt.0');
    groups.push('or(status.is.null,status.not.ilike.cancelled,and(status.ilike.cancelled,refund_choice.ilike.no_refund))');
  } else if (ops === 'pickup') {
    groups.push('or(status.is.null,status.not.ilike.cancelled)');
    groups.push(paidStatusOr());
    groups.push('pickup_time.is.null');
    groups.push('check_out.is.null');
    groups.push('or(nights.is.null,nights.lt.1)');
    groups.push('or(purchase_snapshot->>inventoryFamily.is.null,purchase_snapshot->>inventoryFamily.eq.tour)');
    const thin = uuidList(query.thinPickupListingIds);
    const copy = [
      'and(purchase_snapshot->>meetingPoint.is.null,purchase_snapshot->>pickupInstructions.is.null)',
    ];
    if (thin.length) copy.push(`listing_id.in.(${thin.join(',')})`);
    groups.push(copy.join(','));
    groups.push('or(special_requests.is.null,and(special_requests.not.ilike.*meeting_point:*,special_requests.not.ilike.*pickup_instructions:*))');
  }

  const search = safeBookingSearch(query.search).replace(/ /g, '%');
  if (search) {
    const parts = [
      `guest_name.ilike."%${search}%"`,
      `guest_email.ilike."%${search}%"`,
      `public_reference.ilike."%${search}%"`,
      `purchase_snapshot->>title.ilike."%${search}%"`,
      `purchase_snapshot->>optionName.ilike."%${search}%"`,
      `purchase_snapshot->>variantName.ilike."%${search}%"`,
    ];
    if (/^\d+$/.test(search)) parts.push(`booking_number.eq.${search}`);
    const searchListings = uuidList(query.searchListingIds);
    if (searchListings.length) parts.push(`listing_id.in.(${searchListings.join(',')})`);
    groups.push(parts.join(','));
  }

  const cursor = query.cursor;
  if (cursor && isoTimestamp(cursor.createdAt) && /^[0-9a-f-]{36}$/i.test(cursor.id)) {
    const ts = isoTimestamp(cursor.createdAt);
    groups.push(`created_at.lt."${ts}",and(created_at.eq."${ts}",id.lt.${cursor.id})`);
  }
  const newer = query.newerThan;
  if (newer && isoTimestamp(newer.createdAt) && /^[0-9a-f-]{36}$/i.test(newer.id)) {
    const ts = isoTimestamp(newer.createdAt);
    groups.push(`created_at.gt."${ts}",and(created_at.eq."${ts}",id.gt.${newer.id})`);
  }
  const bound = query.notNewerThan;
  if (bound && isoTimestamp(bound.createdAt) && /^[0-9a-f-]{36}$/i.test(bound.id)) {
    const ts = isoTimestamp(bound.createdAt);
    groups.push(`created_at.lt."${ts}",and(created_at.eq."${ts}",id.lte.${bound.id})`);
  }
  return groups.filter((group) => group.length > 0);
}

function travelDatePredicate(travel: string, day: string): string {
  if (travel === 'today' || travel === 'yesterday' || travel === 'tomorrow') {
    return `booking_date.eq.${day},and(booking_date.lte.${day},check_out.gt.${day})`;
  }
  if (travel === 'upcoming') return `booking_date.gt.${day}`;
  if (travel === 'past') return `and(booking_date.lt.${day},or(check_out.is.null,check_out.lte.${day}))`;
  return '';
}

function travelDayParts(
  travel: string,
  today: string | null,
  travelDays: SupplierBookingDeskQuery['travelDays']
): string[] {
  const dated = travel === 'today' || travel === 'yesterday' || travel === 'tomorrow' || travel === 'upcoming' || travel === 'past';
  if (!dated) return [];
  const parts: string[] = [];
  for (const group of travelDays ?? []) {
    const day = isoDateOnly(group.day);
    const predicate = day ? travelDatePredicate(travel, day) : '';
    if (!predicate) continue;
    const ids = uuidList(group.listingIds);
    if (ids.length) {
      parts.push(`and(purchase_snapshot->>departureTimezone.is.null,listing_id.in.(${ids.join(',')}),or(${predicate}))`);
    }
    const tz = group.snapshotTimeZone?.trim() ?? '';
    if (/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) {
      parts.push(`and(purchase_snapshot->>departureTimezone.eq."${tz}",or(${predicate}))`);
    }
  }
  if (parts.length > 0) return parts;
  const fallbackDay =
    travel === 'yesterday' && today
      ? addDaysIso(today, -1)
      : travel === 'tomorrow' && today
        ? addDaysIso(today, 1)
        : today;
  const fallback = fallbackDay ? travelDatePredicate(travel, fallbackDay) : '';
  return fallback ? [fallback] : [];
}

function addDaysIso(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function supplierListingIds(client: NonNullable<typeof supabase>, supplierId: string): Promise<string[]> {
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { data, error } = await client.from('listings').select('id').eq('supplier_id', ownerSupplierId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row: { id: string }) => row.id);
}

function applyDeskFilters(query: DeskFilterQuery, desk: SupplierBookingDeskQuery, listingIds: string[]): DeskFilterQuery {
  let next = query.in('listing_id', listingIds);
  if (desk.ops === 'cancel') {
    const ids = uuidList(desk.cancelBookingIds);
    next = ids.length ? next.in('id', ids) : next.in('id', ['00000000-0000-0000-0000-000000000000']);
  }
  for (const group of supplierDeskOrGroups(desk)) next = next.or(group);
  return next;
}

type DeskFilterQuery = {
  in: (column: string, values: string[]) => DeskFilterQuery;
  or: (filters: string) => DeskFilterQuery;
  order: (column: string, options: { ascending: boolean }) => DeskFilterQuery;
  limit: (count: number) => DeskFilterQuery;
  range: (from: number, to: number) => PromiseLike<{ data: BookingRow[] | null; error: { message: string } | null; count: number | null }>;
  then: PromiseLike<{ data: BookingRow[] | null; error: { message: string } | null; count: number | null }>['then'];
};

/** One filtered page plus the total matching the same filters. Failed checkouts stay out; cancelled rows stay in. */
export async function fetchSupplierBookingDeskPage(
  supplierId: string,
  desk: SupplierBookingDeskQuery
): Promise<{ rows: BookingRow[]; total: number }> {
  const client = supabase;
  if (!client) return { rows: [], total: 0 };
  let listingIds = await supplierListingIds(client, supplierId);
  const listingId = desk.listingId?.trim() ?? '';
  if (listingId) listingIds = listingIds.filter((id) => id === listingId);
  if (listingIds.length === 0) return { rows: [], total: 0 };
  if (desk.ops === 'cancel' && uuidList(desk.cancelBookingIds).length === 0) return { rows: [], total: 0 };

  const limit = Math.min(DESK_PAGE_CAP, Math.max(1, Math.floor(desk.limit ?? 20)));
  const offset = desk.cursor || desk.newerThan ? 0 : Math.max(0, Math.floor(desk.offset ?? 0));
  let lastError: string | null = null;
  for (const columns of BOOKING_COLUMN_TIERS) {
    const counted = applyDeskFilters(
      client.from('bookings').select(desk.newerThan ? 'id' : columns, { count: 'exact', head: desk.newerThan ? true : false }) as unknown as DeskFilterQuery,
      desk,
      listingIds
    )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    const limited = desk.newerThan || desk.cursor ? counted.limit(desk.newerThan ? 1 : limit) : counted;
    const result = desk.newerThan || desk.cursor
      ? await limited
      : await limited.range(offset, offset + limit - 1);
    if (!result.error) {
      return {
        rows: desk.newerThan ? [] : ((result.data ?? []) as BookingRow[]),
        total: result.count ?? 0,
      };
    }
    lastError = result.error.message;
    if (!isLikelyMissingColumnError(result.error.message)) break;
  }
  throw new Error(lastError ?? 'Could not load bookings');
}

/** Every row matching the desk filters. Refuses a partial file when the set is too large. */
export async function fetchAllSupplierBookingDeskRows(
  supplierId: string,
  desk: SupplierBookingDeskQuery
): Promise<BookingRow[]> {
  const rows: BookingRow[] = [];
  let cursor: SupplierBookingDeskQuery['cursor'];
  for (;;) {
    const page = await fetchSupplierBookingDeskPage(supplierId, {
      ...desk,
      cursor,
      offset: 0,
      limit: DESK_PAGE_CAP,
      newerThan: undefined,
    });
    rows.push(...page.rows);
    if (page.total > 0 && rows.length >= page.total) return rows;
    if (page.rows.length < DESK_PAGE_CAP) return rows;
    if (rows.length >= DESK_EXPORT_CAP) {
      throw new Error('Too many bookings to export at once. Narrow the filters and try again.');
    }
    const last = page.rows[page.rows.length - 1];
    if (!last?.created_at || !last.id) return rows;
    if (cursor?.id === last.id && cursor.createdAt === last.created_at) {
      throw new Error('Too many bookings to export at once. Narrow the filters and try again.');
    }
    cursor = { createdAt: last.created_at, id: last.id };
  }
}

/** Update booking status (supplier; RLS must allow update for own listing's bookings). */
export async function updateBookingStatus(
  bookingId: string,
  status: 'pending' | 'confirmed' | 'cancelled',
  options?: { cancellation_reason?: string; refund_choice?: 'full_refund' | 'no_refund' | 'reschedule' }
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase not configured' };
  const { data: current, error: loadError } = await supabase
    .from('bookings')
    .select(
      'id, status, payment_status, checkout_session_id, guest_email, guest_name, listing_id, booking_date, guests, booking_number, purchase_snapshot'
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (loadError) return { ok: false, error: loadError.message };
  if (!current) return { ok: false, error: 'This booking is not available.' };
  const locked = partnerBookingStatusRewriteBlock(current, status);
  if (locked !== 'none') {
    return { ok: false, error: travelerSelfCancelError(locked) };
  }
  if (status === 'confirmed') {
    const confirmBlock = partnerManualConfirmBlock(current);
    if (confirmBlock !== 'none') {
      return { ok: false, error: partnerManualConfirmError(confirmBlock) };
    }
  }
  const payload: Record<string, unknown> = { status };
  if (status === 'cancelled') {
    payload.cancelled_at = new Date().toISOString();
    if (options?.cancellation_reason) payload.cancellation_reason = options.cancellation_reason;
    if (options?.refund_choice) payload.refund_choice = options.refund_choice;
  }
  const { data: updated, error } = await supabase
    .from('bookings')
    .update(payload)
    .eq('id', bookingId)
    .select('id')
    .maybeSingle();
  if (error) {
    const message = error.message || '';
    if (/already refunded/i.test(message)) {
      return { ok: false, error: travelerSelfCancelError('refunded') };
    }
    return { ok: false, error: message };
  }
  // Phase 1743: RLS may zero-row finance/viewer updates — do not claim success.
  if (!updated?.id) {
    return { ok: false, error: 'You do not have permission to update this booking.' };
  }
  if (status === 'cancelled' && travelerSelfCancelIsUnpaidCheckout(current)) {
    await expireUnpaidCancelledCheckout(bookingId);
    // Phase 1713: Release hold must email the traveler (parity with traveler unpaid cancel).
    // Phase 1788: invoke even when guest_email blank — edge resolves via guest_user_id.
    if (current.listing_id) {
      const guestEmail = (current.guest_email ?? '').trim().toLowerCase();
      const listingMeta = await fetchListingSupplierMetaForParty(current.listing_id);
      const listingTitle = displayListingTitleFromPurchase(
        current.purchase_snapshot,
        listingMeta.title,
        'Listing'
      );
      const cancelOrd =
        typeof current.booking_number === 'number' && Number.isFinite(current.booking_number)
          ? Math.floor(current.booking_number)
          : undefined;
      void supabase.functions.invoke('notify-customer-booking', {
        body: {
          customerEmail: guestEmail || 'resolve@guest.local',
          customerName: current.guest_name ?? undefined,
          listingTitle,
          bookingId: current.id,
          bookingNumber: cancelOrd,
          bookingDate: current.booking_date ?? undefined,
          guests: current.guests ?? undefined,
          emailKind: 'booking_cancelled',
          unpaidCheckout: true,
          fieldDiffs: [
            {
              label: 'Cancellation & refund',
              before: 'Unpaid checkout',
              after: TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_DIFF,
            },
          ],
          publicSiteUrl: publicSiteBaseUrl(),
          idempotencyKey: `customer:booking_cancelled:${current.id}:partner_release_hold`,
        },
      });
    }
  }
  invalidateSupplierBookingsCache();
  invalidatePublishedTourOccupancyCache();
  return { ok: true };
}

/** Set per-booking start and pickup times (supplier; RLS: own listing’s bookings). Times are HH:MM or empty to clear. */
export async function updateBookingSchedule(
  bookingId: string,
  params: { start_time?: string | null; pickup_time?: string | null }
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase not configured' };

  const { data: prior, error: priorErr } = await supabase
    .from('bookings')
    .select(
      'start_time, pickup_time, guest_email, guest_name, booking_date, listing_id, guests, booking_number, status, payment_status, purchase_snapshot'
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (priorErr || !prior) return { ok: false, error: priorErr?.message || 'This booking is not available.' };
  const closed = travelerSelfCancelBlock(prior);
  if (closed !== 'none') {
    return { ok: false, error: travelerSelfCancelError(closed) };
  }

  const nextStartPg = 'start_time' in params ? hmToPgTime(params.start_time ?? null) : prior.start_time;
  const nextPickupPg = 'pickup_time' in params ? hmToPgTime(params.pickup_time ?? null) : prior.pickup_time;

  const startChanged =
    'start_time' in params && String(prior.start_time ?? '') !== String(nextStartPg ?? '');
  const pickupChanged =
    'pickup_time' in params && String(prior.pickup_time ?? '') !== String(nextPickupPg ?? '');

  const payload: Record<string, unknown> = {};
  if ('start_time' in params) payload.start_time = nextStartPg;
  if ('pickup_time' in params) payload.pickup_time = nextPickupPg;
  // Phase 1: pickup edits must not rewrite purchase cancelReferenceStartHm / startTimeHm.
  if (Object.keys(payload).length === 0) return { ok: true };

  const { data: updated, error } = await supabase
    .from('bookings')
    .update(payload)
    .eq('id', bookingId)
    .select('id')
    .maybeSingle();
  if (error) {
    const message = error.message || '';
    if (/already refunded/i.test(message)) {
      return { ok: false, error: travelerSelfCancelError('refunded') };
    }
    return { ok: false, error: message };
  }
  // Phase 1743: finance/viewer RLS zero-row — do not claim times saved.
  if (!updated?.id) {
    return { ok: false, error: 'You do not have permission to update this booking.' };
  }
  invalidateSupplierBookingsCache();

  if (!startChanged && !pickupChanged) return { ok: true };

  const purchasedStartHm = isPurchaseSnapshot(prior.purchase_snapshot)
    ? (prior.purchase_snapshot.startTimeHm ?? '').trim()
    : '';
  const fieldDiffs: { label: string; before: string; after: string }[] = [];
  if (startChanged) {
    // Phase 1102: bookings.start_time is day-of ops — Trips keep purchase_snapshot.startTimeHm.
    fieldDiffs.push({
      label: purchasedStartHm
        ? `Day-of meeting time (purchased departure stays ${purchasedStartHm})`
        : 'Day-of meeting time',
      before: timeForEmail(prior.start_time),
      after: timeForEmail(nextStartPg),
    });
  }
  if (pickupChanged) {
    fieldDiffs.push({
      label: 'Guest pickup time',
      before: timeForEmail(prior.pickup_time),
      after: timeForEmail(nextPickupPg),
    });
  }

  if (fieldDiffs.length === 0) return { ok: true };

  let listingTitle = displayListingTitleFromPurchase(prior.purchase_snapshot, null, 'Your experience');
  let supplierId: string | null = null;
  if (prior.listing_id) {
    const { data: lt } = await supabase
      .from('listings')
      .select('title, supplier_id')
      .eq('id', prior.listing_id)
      .maybeSingle();
    // Phase 1477: schedule emails must name what the traveler purchased, not a later ops rename.
    listingTitle = displayListingTitleFromPurchase(
      prior.purchase_snapshot,
      lt?.title?.trim() || null,
      'Your experience'
    );
    if (lt?.supplier_id) supplierId = String(lt.supplier_id);
  }

  const ord =
    typeof prior.booking_number === 'number' && Number.isFinite(prior.booking_number)
      ? Math.floor(prior.booking_number)
      : undefined;

  // Phase 1788: invoke even when guest_email blank — edge resolves via guest_user_id.
  {
    const guestEmail = (prior.guest_email ?? '').trim().toLowerCase();
    const priorPickupEmpty = !String(prior.pickup_time ?? '').trim();
    const nextPickupSet = Boolean(String(nextPickupPg ?? '').trim());
    let emailKind: 'pickup_confirmed' | 'pickup_changed' | 'host_updated_schedule' =
      'host_updated_schedule';
    if (pickupChanged && priorPickupEmpty && nextPickupSet && !startChanged) {
      emailKind = 'pickup_confirmed';
    } else if (pickupChanged && !priorPickupEmpty) {
      emailKind = 'pickup_changed';
    } else if (pickupChanged && priorPickupEmpty && nextPickupSet && startChanged) {
      // First pickup + start change: treat as pickup confirmed with schedule diffs
      emailKind = 'pickup_confirmed';
    }

    void supabase.functions.invoke('notify-customer-booking', {
      body: {
        customerEmail: guestEmail || 'resolve@guest.local',
        customerName: prior.guest_name ?? undefined,
        listingTitle,
        bookingId,
        bookingNumber: ord,
        bookingDate: prior.booking_date ?? undefined,
        emailKind,
        fieldDiffs,
        publicSiteUrl: publicSiteBaseUrl(),
        idempotencyKey: `customer:${emailKind}:${bookingId}:${fieldDiffs.map((d) => d.after).join('|').slice(0, 80)}`,
      },
    });
  }

  if (supplierId) {
    void notifySupplierEvent({
      supplierId,
      eventType: 'host_schedule_updated',
      listingId: prior.listing_id ?? undefined,
      listingTitle,
      bookingId,
      bookingDate: prior.booking_date ?? undefined,
      guests: typeof prior.guests === 'number' ? prior.guests : undefined,
      guestName: prior.guest_name ?? undefined,
      fieldDiffs,
      portalBaseUrl: supplierPortalPublicBaseUrl(),
      bookingNumber: ord,
      // Phase 1722: content suffix so a second schedule edit still emails the host ops inbox.
      idempotencyKey: `supplier:host_schedule_updated:${bookingId}:${fieldDiffs
        .map((d) => d.after)
        .join('|')
        .slice(0, 80)}`,
    });
  }

  return { ok: true };
}

/** Persist per-booking meeting / pickup instruction overrides in special_requests. */
export async function updateBookingPickupCopy(
  bookingId: string,
  params: { meetingPoint: string; pickupInstructions: string }
): Promise<{ ok: boolean; error?: string; special_requests?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase not configured' };

  const { data: prior, error: priorErr } = await supabase
    .from('bookings')
    .select(
      'special_requests, status, payment_status, guest_email, guest_name, listing_id, booking_date, guests, booking_number, purchase_snapshot'
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (priorErr || !prior) return { ok: false, error: priorErr?.message || 'This booking is not available.' };
  const closed = travelerSelfCancelBlock(prior);
  if (closed !== 'none') {
    return { ok: false, error: travelerSelfCancelError(closed) };
  }

  const prevMeeting = parseBookingMeetingPointOverride(prior.special_requests) ?? '';
  const prevInstructions = parseBookingPickupInstructionsOverride(prior.special_requests) ?? '';
  const nextNotes = upsertBookingPickupNoteOverrides(
    prior.special_requests,
    params.meetingPoint,
    params.pickupInstructions
  );
  const { data: updated, error } = await supabase
    .from('bookings')
    .update({ special_requests: nextNotes || null })
    .eq('id', bookingId)
    .select('id')
    .maybeSingle();
  if (error) return { ok: false, error: error.message || 'Could not save pickup details.' };
  // Phase 1743: finance/viewer RLS zero-row — do not claim pickup saved.
  if (!updated?.id) {
    return { ok: false, error: 'You do not have permission to update this booking.' };
  }

  // Phase 1716: email traveler when host fills/changes place or instructions (schedule-time parity).
  const nextMeeting = params.meetingPoint.trim();
  const nextInstructions = params.pickupInstructions.trim();
  const fieldDiffs: { label: string; before: string; after: string }[] = [];
  if (prevMeeting !== nextMeeting) {
    fieldDiffs.push({
      label: 'Meeting / pickup place',
      before: prevMeeting || '—',
      after: nextMeeting || '—',
    });
  }
  if (prevInstructions !== nextInstructions) {
    fieldDiffs.push({
      label: 'Pickup instructions',
      before: prevInstructions || '—',
      after: nextInstructions || '—',
    });
  }
  // Phase 1788: invoke even when guest_email blank — edge resolves via guest_user_id.
  if (fieldDiffs.length > 0) {
    const guestEmail = (prior.guest_email ?? '').trim().toLowerCase();
    let listingTitle = displayListingTitleFromPurchase(prior.purchase_snapshot, null, 'Your experience');
    if (prior.listing_id) {
      const meta = await fetchListingSupplierMetaForParty(prior.listing_id);
      listingTitle = displayListingTitleFromPurchase(prior.purchase_snapshot, meta.title, 'Your experience');
    }
    const ord =
      typeof prior.booking_number === 'number' && Number.isFinite(prior.booking_number)
        ? Math.floor(prior.booking_number)
        : undefined;
    const priorEmpty = !prevMeeting.trim() && !prevInstructions.trim();
    const emailKind = priorEmpty ? 'pickup_confirmed' : 'host_updated_schedule';
    void supabase.functions.invoke('notify-customer-booking', {
      body: {
        customerEmail: guestEmail || 'resolve@guest.local',
        customerName: prior.guest_name ?? undefined,
        listingTitle,
        bookingId,
        bookingNumber: ord,
        bookingDate: prior.booking_date ?? undefined,
        guests: prior.guests ?? undefined,
        emailKind,
        fieldDiffs,
        publicSiteUrl: publicSiteBaseUrl(),
        idempotencyKey: `customer:${emailKind}:${bookingId}:pickup_copy:${fieldDiffs
          .map((d) => d.after)
          .join('|')
          .slice(0, 80)}`,
      },
    });
  }

  return { ok: true, special_requests: nextNotes };
}

export type SaveSupplierPickupInput = {
  /** Persist a supplier draft. Customer Trips keep the last confirmed details. */
  notify: boolean;
  pickupTimeHm: string | null;
  address: string;
  placeId: string | null;
  lat: number | null;
  lng: number | null;
  instructions: string;
  /** Meeting-point bookings do not store a hotel pickup. */
  meetingPointOnly: boolean;
};

/**
 * Save one booking's pickup plan.
 * Draft writes internal note keys only. Notify writes the customer-visible time,
 * place, and instructions, then sends one email.
 */
export async function saveSupplierPickupDetails(
  bookingId: string,
  input: SaveSupplierPickupInput
): Promise<{
  ok: boolean;
  error?: string;
  special_requests?: string;
  pickup_time?: string | null;
  notified?: boolean;
  notifyError?: string | null;
}> {
  if (!supabase) return { ok: false, error: 'Supabase not configured' };
  const { data: prior, error: priorErr } = await supabase
    .from('bookings')
    .select(
      'special_requests, status, payment_status, guest_email, guest_name, listing_id, booking_date, guests, booking_number, purchase_snapshot, pickup_time, start_time'
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (priorErr || !prior) return { ok: false, error: priorErr?.message || 'This booking is not available.' };
  const closed = travelerSelfCancelBlock(prior);
  if (closed !== 'none') return { ok: false, error: travelerSelfCancelError(closed) };

  const timeHm = (input.pickupTimeHm ?? '').trim();
  const address = input.meetingPointOnly ? '' : input.address.trim().replace(/\s+/g, ' ');
  const instructions = input.instructions.trim().replace(/\s+/g, ' ');
  const point: SupplierPickupPoint | null =
    !input.meetingPointOnly && address.length >= 3
      ? { address, placeId: input.placeId, lat: input.lat, lng: input.lng }
      : null;

  if (!input.notify) {
    const draft: PickupDraftRecord = {
      timeHm: timeHm || null,
      address: address || null,
      placeId: input.placeId,
      lat: input.lat,
      lng: input.lng,
      instructions: instructions || null,
    };
    const nextNotes = upsertPickupDraft(prior.special_requests, draft);
    const { data: updated, error } = await supabase
      .from('bookings')
      .update({ special_requests: nextNotes || null })
      .eq('id', bookingId)
      .select('id')
      .maybeSingle();
    if (error) return { ok: false, error: error.message || 'Could not save the pickup draft.' };
    if (!updated?.id) return { ok: false, error: 'You do not have permission to update this booking.' };
    return { ok: true, special_requests: nextNotes, pickup_time: prior.pickup_time, notified: false, notifyError: null };
  }

  const prevMeeting = parseBookingMeetingPointOverride(prior.special_requests) ?? '';
  const prevInstructions = parseBookingPickupInstructionsOverride(prior.special_requests) ?? '';
  let notes = upsertBookingPickupNoteOverrides(
    prior.special_requests,
    input.meetingPointOnly ? prevMeeting : address,
    instructions
  );
  notes = upsertSupplierPickupPoint(notes, point);
  notes = upsertPickupDraft(notes, null);
  const nextPickupPg = hmToPgTime(timeHm || null);
  // Phase 1: pickup confirmation must not change the cancel reference clock.
  const { data: updated, error } = await supabase
    .from('bookings')
    .update({ special_requests: notes || null, pickup_time: nextPickupPg })
    .eq('id', bookingId)
    .select('id')
    .maybeSingle();
  if (error) return { ok: false, error: error.message || 'Could not save pickup details.' };
  if (!updated?.id) return { ok: false, error: 'You do not have permission to update this booking.' };

  const fieldDiffs: { label: string; before: string; after: string }[] = [];
  const priorTime = timeForEmail(prior.pickup_time);
  const nextTime = timeHm || '—';
  if (priorTime !== nextTime) {
    fieldDiffs.push({
      label: input.meetingPointOnly ? 'Meeting time' : 'Pickup time',
      before: priorTime,
      after: nextTime,
    });
  }
  if (!input.meetingPointOnly && prevMeeting !== address) {
    fieldDiffs.push({ label: 'Pickup location', before: prevMeeting || '—', after: address || '—' });
  }
  if (prevInstructions !== instructions) {
    fieldDiffs.push({ label: 'Instructions', before: prevInstructions || '—', after: instructions || '—' });
  }
  if (fieldDiffs.length === 0) {
    return { ok: true, special_requests: notes, pickup_time: nextPickupPg, notified: false, notifyError: null };
  }

  const guestEmail = (prior.guest_email ?? '').trim().toLowerCase();
  let listingTitle = displayListingTitleFromPurchase(prior.purchase_snapshot, null, 'Your experience');
  if (prior.listing_id) {
    const meta = await fetchListingSupplierMetaForParty(prior.listing_id);
    listingTitle = displayListingTitleFromPurchase(prior.purchase_snapshot, meta.title, 'Your experience');
  }
  const ord =
    typeof prior.booking_number === 'number' && Number.isFinite(prior.booking_number)
      ? Math.floor(prior.booking_number)
      : undefined;
  const priorEmpty = !String(prior.pickup_time ?? '').trim() && !prevInstructions.trim() && !prevMeeting.trim();
  const emailKind = priorEmpty ? 'pickup_confirmed' : 'pickup_changed';
  const idempotencyKey = `customer:${emailKind}:${bookingId}:pickup:${fieldDiffs.map((d) => d.after).join('|').slice(0, 80)}`;
  const invoked = await supabase.functions.invoke('notify-customer-booking', {
    body: {
      customerEmail: guestEmail || 'resolve@guest.local',
      customerName: prior.guest_name ?? undefined,
      listingTitle,
      bookingId,
      bookingNumber: ord,
      bookingDate: prior.booking_date ?? undefined,
      guests: prior.guests ?? undefined,
      emailKind,
      fieldDiffs,
      publicSiteUrl: publicSiteBaseUrl(),
      idempotencyKey,
    },
  });
  const notify = softNotifyFromEdgePayload(
    invoked.data as { success?: boolean; skipped?: boolean; error?: string } | null,
    invoked.error
  );
  return {
    ok: true,
    special_requests: notes,
    pickup_time: nextPickupPg,
    notified: notify.sent || Boolean(notify.skipped),
    notifyError: notify.sent || notify.skipped ? null : notify.error || 'Email notification was not sent.',
  };
}

/** Acknowledge a booking (supplier confirms receipt). */
export async function acknowledgeBooking(bookingId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('bookings')
    .update({ acknowledged_at: new Date().toISOString() })
    .eq('id', bookingId)
    .select('id')
    .maybeSingle();
  // Phase 1743: RLS zero-row must not look like success.
  return !error && !!data?.id;
}

/** Batch cancel: cancel all bookings for given listing(s) in date range. Returns count cancelled. */
export async function batchCancelBookings(
  supplierId: string,
  params: {
    listingIds: string[];
    dateFrom: string;
    dateTo: string;
    cancellation_reason: string;
    refund_choice?: 'full_refund' | 'no_refund' | 'reschedule';
  }
): Promise<{ count: number; error?: string }> {
  if (!supabase) return { count: 0, error: 'Supabase not configured' };
  // Phase 1200: resolve owner id so team JWTs see owner listings (parity with fetchBookingsForSupplier).
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { data: myListings } = await supabase
    .from('listings')
    .select('id')
    .eq('supplier_id', ownerSupplierId)
    .in('id', params.listingIds);
  const ids = (myListings ?? []).map((r: { id: string }) => r.id);
  if (ids.length === 0) return { count: 0 };
  const { data: toCancel } = await supabase
    .from('bookings')
    .select('id, status, payment_status')
    .in('listing_id', ids)
    .gte('booking_date', params.dateFrom)
    .lte('booking_date', params.dateTo)
    .neq('status', 'cancelled');
  const rows = (toCancel ?? []) as { id: string; status?: string | null; payment_status?: string | null }[];
  const actionable = rows.filter((row) => partnerBookingStatusRewriteBlock(row, 'cancelled') === 'none');
  const skippedRefunded = rows.length - actionable.length;
  let count = 0;
  for (const row of actionable) {
    const res = await updateBookingStatus(row.id, 'cancelled', {
      cancellation_reason: params.cancellation_reason,
      refund_choice: params.refund_choice,
    });
    if (res.ok) count += 1;
  }
  if (count === 0 && skippedRefunded > 0) {
    return { count: 0, error: travelerSelfCancelError('refunded') };
  }
  return { count };
}

/** Consumer cancels own booking. Paid self-cancel only inside free-cancel window; SQL rejects after deadline. */
export async function cancelBookingAsCustomer(
  bookingId: string,
  refundChoice: 'full_refund' | 'no_refund'
): Promise<{
  success: boolean;
  error?: string;
  /** Phase 1726: server-authoritative choice after cancel_booking_as_traveler coerce. */
  refundChoice?: 'full_refund' | 'no_refund';
  unpaidCheckout?: boolean;
  /** Phase 1859: cancel already committed; soft warn if notify failed. */
  notifyWarning?: string;
  /** Step 2.3: Stay auto-refund attempt after cancel (soft). */
  refundExecution?: Awaited<ReturnType<typeof executeBookingRefund>>;
}> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const { data: current, error: loadError } = await supabase
    .from('bookings')
    .select('id, status, payment_status')
    .eq('id', bookingId)
    .maybeSingle();
  if (loadError) return { success: false, error: loadError.message };
  if (!current) return { success: false, error: 'This booking is not available.' };
  const closed = travelerSelfCancelBlock(current);
  if (closed !== 'none') {
    return { success: false, error: travelerSelfCancelError(closed) };
  }
  // Authorized Request-to-Book: release Stripe PI via withdraw — never cancel_booking_as_traveler.
  if (String(current.payment_status ?? '').trim().toLowerCase() === 'authorized') {
    const withdrawn = await stayBookingRequestAction({ bookingId, action: 'withdraw' });
    if (!withdrawn.success) {
      return {
        success: false,
        error: withdrawn.error ?? 'Could not withdraw this stay request.',
      };
    }
    return { success: true, refundChoice: 'no_refund', unpaidCheckout: true };
  }
  const unpaidCheckout = travelerSelfCancelIsUnpaidCheckout(current);
  const effectiveChoice = unpaidCheckout ? 'no_refund' : refundChoice;
  const { data: rpcData, error: rpcError } = await supabase.rpc('cancel_booking_as_traveler', {
    p_booking_id: bookingId,
    p_refund_choice: effectiveChoice,
  });
  if (rpcError) return { success: false, error: rpcError.message };
  if (rpcData && typeof rpcData === 'object' && (rpcData as { ok?: boolean }).ok === false) {
    return {
      success: false,
      error: String((rpcData as { error?: string }).error ?? 'Could not cancel this booking.'),
    };
  }
  if (unpaidCheckout) {
    await expireUnpaidCancelledCheckout(bookingId);
  }
  // Phase 1726: SQL may coerce full_refund → no_refund near the free-cancel cutoff; trust DB.
  const rpcChoiceRaw = String((rpcData as { refund_choice?: string } | null)?.refund_choice ?? '')
    .trim()
    .toLowerCase();
  const { data: bookingMeta } = await supabase
    .from('bookings')
    .select(
      'id, listing_id, booking_date, guests, guest_name, guest_email, refund_choice, booking_number, purchase_snapshot'
    )
    .eq('id', bookingId)
    .maybeSingle();
  const dbChoiceRaw = String(bookingMeta?.refund_choice ?? rpcChoiceRaw)
    .trim()
    .toLowerCase();
  const serverChoice: 'full_refund' | 'no_refund' =
    unpaidCheckout || dbChoiceRaw === 'no_refund' ? 'no_refund' : 'full_refund';
  const cancelDiffAfter = unpaidCheckout
    ? TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_DIFF
    : serverChoice === 'full_refund'
      ? TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND
      : TRAVELER_SELF_CANCEL_EMAIL_DIFF_NO_REFUND;

  let listingTitle = displayListingTitleFromPurchase(bookingMeta?.purchase_snapshot, null, 'Listing');
  const cancelOrd =
    typeof bookingMeta?.booking_number === 'number' && Number.isFinite(bookingMeta.booking_number)
      ? Math.floor(bookingMeta.booking_number)
      : undefined;
  const softResults: ReturnType<typeof softNotifyFromSupplierInvoke>[] = [];
  if (bookingMeta?.listing_id) {
    // Phase 1707: resolve supplier even when listing is draft/unpublished.
    const listingMeta = await fetchListingSupplierMetaForParty(bookingMeta.listing_id);
    // Phase 1478: cancel emails must name what was purchased, not a later partner rename.
    listingTitle = displayListingTitleFromPurchase(
      bookingMeta.purchase_snapshot,
      listingMeta.title,
      'Listing'
    );
    if (listingMeta.supplier_id) {
      softResults.push(
        softNotifyFromSupplierInvoke(
          await notifySupplierEvent({
            supplierId: listingMeta.supplier_id,
            eventType: 'booking_cancelled',
            listingId: bookingMeta.listing_id,
            listingTitle,
            bookingId: bookingMeta.id,
            bookingDate: bookingMeta.booking_date ?? undefined,
            guests: Number(bookingMeta.guests ?? 0),
            guestName: bookingMeta.guest_name ?? undefined,
            portalBaseUrl: supplierPortalPublicBaseUrl(),
            bookingNumber: cancelOrd,
            unpaidCheckout,
            fieldDiffs: [
              {
                label: 'Cancellation & refund',
                before: unpaidCheckout ? 'Unpaid checkout' : 'Active booking',
                after: cancelDiffAfter,
              },
            ],
          })
        )
      );
    }
  }

  // Phase 1788: invoke even when guest_email blank — edge resolves via guest_user_id.
  // Phase 1859: await customer cancel mail; never fail the cancel on notify.
  {
    const guestEmail = (bookingMeta?.guest_email ?? '').trim().toLowerCase();
    const customer = await supabase.functions.invoke('notify-customer-booking', {
      body: {
        customerEmail: guestEmail || 'resolve@guest.local',
        customerName: bookingMeta?.guest_name ?? undefined,
        listingTitle,
        bookingId: bookingMeta?.id,
        bookingNumber: cancelOrd,
        bookingDate: bookingMeta?.booking_date ?? undefined,
        guests: bookingMeta?.guests ?? undefined,
        emailKind: 'booking_cancelled',
        unpaidCheckout,
        fieldDiffs: [
          {
            label: 'Cancellation & refund',
            before: unpaidCheckout ? 'Unpaid checkout' : 'Active booking',
            after: cancelDiffAfter,
          },
        ],
        publicSiteUrl: publicSiteBaseUrl(),
      },
    });
    softResults.push(softNotifyFromEdgePayload(customer.data, customer.error));
  }
  const notifyWarning = softNotifyWarningFromResults(...softResults) ?? undefined;

  // Phase 2 / Step 2.3: queue Stay+Tour auto-refund with Stripe (idempotent). Soft-fail — cancel already committed.
  // Mission 06.5: rentals never auto-refund (manual Stripe + webhook only).
  const isRentalCancel =
    String(
      (bookingMeta?.purchase_snapshot as { inventoryFamily?: unknown } | null | undefined)
        ?.inventoryFamily ?? ''
    )
      .trim()
      .toLowerCase() === 'rental';
  let refundExecution: Awaited<ReturnType<typeof executeBookingRefund>> | undefined;
  if (!unpaidCheckout && serverChoice === 'full_refund' && !isRentalCancel) {
    refundExecution = await executeBookingRefund(bookingId);
  }

  return {
    success: true,
    refundChoice: serverChoice,
    unpaidCheckout,
    notifyWarning,
    refundExecution,
  };
}

/** Submit queued Stay/Tour cancellation refund to Stripe (idempotent). */
export async function executeBookingRefund(bookingId: string): Promise<{
  success: boolean;
  error?: string;
  stripeRefundId?: string | null;
  retryable?: boolean;
  alreadyRefunded?: boolean;
  pending?: boolean;
}> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const { data, error } = await supabase.functions.invoke('execute-booking-refund', {
    body: { bookingId },
  });
  if (error) {
    return { success: false, error: error.message, retryable: true };
  }
  const payload = (data ?? {}) as {
    success?: boolean;
    error?: string;
    stripeRefundId?: string;
    retryable?: boolean;
    alreadyRefunded?: boolean;
    pending?: boolean;
  };
  if (!payload.success) {
    return {
      success: false,
      error: payload.error ?? 'Could not submit refund',
      retryable: payload.retryable !== false,
    };
  }
  return {
    success: true,
    stripeRefundId: payload.stripeRefundId ?? null,
    alreadyRefunded: payload.alreadyRefunded === true,
    pending: payload.pending === true,
  };
}

/** Fetch current consumer's bookings (RLS: guest_user_id or verified guest_email). Must be logged in. Throws on Supabase error. */
export async function fetchMyBookings(): Promise<BookingRow[]> {
  if (!supabase) return [];
  // Wait for the auth session before querying. An anon/RLS-empty select would
  // otherwise look identical to a traveler with no trips ("No trips yet").
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) {
    throw new Error('Sign in to load your trips.');
  }
  const columnTiers = [
    BOOKING_PAYMENT_COLUMNS,
    BOOKING_PAYMENT_COLUMNS_NO_APPROVAL,
    BOOKING_PAYMENT_COLUMNS_NO_SNAPSHOT,
    BOOKING_PAYMENT_COLUMNS_NO_HOLD,
    BOOKING_PAYMENT_COLUMNS_NO_BREAKDOWN,
    BOOKING_PAYMENT_COLUMNS_NO_HOLD_NO_BREAKDOWN,
    BOOKING_PAYMENT_COLUMNS_LEGACY,
    BOOKING_LIST_COLUMNS,
    BOOKING_LIST_COLUMNS_NO_APPROVAL,
    BOOKING_LIST_COLUMNS_NO_SNAPSHOT,
    BOOKING_LIST_COLUMNS_NO_HOLD,
    BOOKING_LIST_COLUMNS_NO_BREAKDOWN,
    BOOKING_LIST_COLUMNS_NO_HOLD_NO_BREAKDOWN,
    BOOKING_LIST_COLUMNS_LEGACY,
    BOOKING_CORE_COLUMNS,
  ];
  let lastError: string | null = null;
  for (const columns of columnTiers) {
    const { data, error } = await supabase
      .from('bookings')
      .select(columns)
      .order('created_at', { ascending: false });
    if (!error) {
      return ((data ?? []) as unknown as BookingRow[]).map((row) =>
        redactUnpaidStayCheckInAddress(row)
      );
    }
    lastError = error.message;
    if (!isLikelyMissingColumnError(error.message)) break;
  }
  throw new Error(lastError ?? 'Could not load bookings');
}

/** Accept, decline, or withdraw a Stay Request-to-Book (authorized payment). */
export async function stayBookingRequestAction(params: {
  bookingId: string;
  action: 'accept' | 'decline' | 'withdraw';
}): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  {
    const stripeGate = appStripeCheckoutAllowed();
    if (!stripeGate.ok) return { success: false, error: stripeGate.error };
  }
  const { data, error } = await supabase.functions.invoke('stay-booking-request-action', {
    body: { bookingId: params.bookingId, action: params.action },
  });
  if (error) {
    return { success: false, error: await readEdgeFunctionErrorMessage(error, data) };
  }
  const payload = data as { success?: unknown; error?: unknown } | null;
  if (payload?.success) return { success: true };
  return {
    success: false,
    error: typeof payload?.error === 'string' ? payload.error : 'Could not update this request',
  };
}

/** Fetch one signed-in traveler booking by id so vouchers use current pickup and status. */
export async function fetchMyBookingById(bookingId: string): Promise<BookingRow | null> {
  if (!supabase) return null;
  const id = bookingId.trim();
  if (!id) return null;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) {
    throw new Error('Sign in to load your trips.');
  }
  const columnTiers = [
    BOOKING_PAYMENT_COLUMNS,
    BOOKING_PAYMENT_COLUMNS_NO_APPROVAL,
    BOOKING_PAYMENT_COLUMNS_NO_SNAPSHOT,
    BOOKING_PAYMENT_COLUMNS_NO_HOLD,
    BOOKING_PAYMENT_COLUMNS_NO_BREAKDOWN,
    BOOKING_PAYMENT_COLUMNS_NO_HOLD_NO_BREAKDOWN,
    BOOKING_PAYMENT_COLUMNS_LEGACY,
    BOOKING_LIST_COLUMNS,
    BOOKING_CORE_COLUMNS,
  ];
  let lastError: string | null = null;
  for (const columns of columnTiers) {
    const { data, error } = await supabase.from('bookings').select(columns).eq('id', id).maybeSingle();
    if (!error) {
      const row = (data ?? null) as BookingRow | null;
      return row ? redactUnpaidStayCheckInAddress(row) : null;
    }
    lastError = error.message;
    if (!isLikelyMissingColumnError(error.message)) break;
  }
  throw new Error(lastError ?? 'Could not load booking');
}

/**
 * Fetch the signed-in guest's booking by Stripe Checkout session id (RLS).
 * Used after redirect from Stripe to show the confirmation screen.
 */
export async function fetchMyBookingByCheckoutSessionId(
  checkoutSessionId: string
): Promise<BookingWithPaymentRow | null> {
  if (!supabase) return null;
  const id = checkoutSessionId.trim();
  if (!id) return null;
  const columnTiers = [
    BOOKING_PAYMENT_COLUMNS,
    BOOKING_PAYMENT_COLUMNS_NO_SNAPSHOT,
    BOOKING_PAYMENT_COLUMNS_NO_HOLD,
    BOOKING_PAYMENT_COLUMNS_NO_BREAKDOWN,
    BOOKING_PAYMENT_COLUMNS_NO_HOLD_NO_BREAKDOWN,
    BOOKING_PAYMENT_COLUMNS_LEGACY,
  ];
  let lastError: string | null = null;
  for (const columns of columnTiers) {
    const { data, error } = await supabase
      .from('bookings')
      .select(columns)
      .eq('checkout_session_id', id)
      .maybeSingle();
    if (!error) {
      const row = (data ?? null) as BookingWithPaymentRow | null;
      return row ? redactUnpaidStayCheckInAddress(row) : null;
    }
    lastError = error.message;
    if (!isLikelyMissingColumnError(error.message)) break;
  }
  throw new Error(lastError ?? 'Could not load booking');
}

/** Ask the server to promote a paid Stripe Checkout session if the webhook lagged. */
export async function reconcileCheckoutSession(sessionId: string): Promise<{
  success: boolean;
  promoted?: boolean;
  alreadySettled?: boolean;
  error?: string;
}> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const id = sessionId.trim();
  if (!id) return { success: false, error: 'Missing checkout session' };
  const { data, error } = await supabase.functions.invoke('reconcile-checkout-session', {
    body: { sessionId: id },
  });
  if (error) {
    return { success: false, error: error.message || 'Could not reconcile checkout' };
  }
  const payload = data as {
    success?: boolean;
    promoted?: boolean;
    alreadySettled?: boolean;
    error?: string;
  } | null;
  return {
    success: Boolean(payload?.success),
    promoted: Boolean(payload?.promoted || payload?.alreadySettled),
    alreadySettled: Boolean(payload?.alreadySettled),
    error: typeof payload?.error === 'string' ? payload.error : undefined,
  };
}

/** Occupied/held stay ranges for a published listing (no guest PII). Includes live checkout holds. */
export async function fetchPublishedStayOccupiedRanges(
  listingId: string
): Promise<{ checkIn: string; checkOut: string }[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('published_stay_occupied_ranges', {
    p_listing_id: listingId,
  });
  if (error) throw new Error(error.message);
  // Phase 1106: non-array ≠ empty occupancy (every night looked open).
  if (!Array.isArray(data)) {
    throw new Error('Unexpected occupancy response from published_stay_occupied_ranges');
  }
  return (data as { check_in: string; check_out: string }[])
    .map((row) => ({
      checkIn: String(row.check_in ?? '').slice(0, 10),
      checkOut: String(row.check_out ?? '').slice(0, 10),
    }))
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.checkIn) && /^\d{4}-\d{2}-\d{2}$/.test(row.checkOut));
}

/**
 * Partner-closed stay nights (listing_availability.capacity <= 0).
 * Public SELECT is allowed; merge into traveler calendars so blocked nights are not pickable.
 */
export async function fetchPublishedStayBlockedNights(
  listingId: string,
  opts?: { fromDate?: string }
): Promise<string[]> {
  if (!supabase) return [];
  const today = opts?.fromDate ?? localYmd();
  const { data, error } = await supabase
    .from('listing_availability')
    .select('available_date, capacity')
    .eq('listing_id', listingId)
    .gte('available_date', today)
    .lte('capacity', 0);
  if (error) throw new Error(error.message);
  // Phase 1106: non-array ≠ empty blocked nights.
  if (!Array.isArray(data)) {
    throw new Error('Unexpected response from listing_availability blocked nights');
  }
  return (data as { available_date: string; capacity: number }[])
    .map((row) => String(row.available_date ?? '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
}
