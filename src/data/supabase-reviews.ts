import { supabase } from '../lib/supabase';
import { supplierPortalPublicBaseUrl } from '../lib/partnerHost';
import { bookingEligibleForReview } from '../lib/review-eligibility';
import { redactUnpaidStayCheckInAddress } from '../lib/purchase-snapshot';
import { notifySupplierEvent } from './supabase-supplier-messaging';
import { resolveSupplierId } from './supabase-supplier-team';
import { fetchListingSupplierMetaForParty } from './supabase-listings';
import { inventoryFamilyFromListing, type InventoryFamily } from '../lib/inventory';
import { parseListingExtras } from '../types/listingExtras';
import { reviewHasWrittenFeedback } from '../lib/review-feedback';
import {
  SUPPLIER_REVIEW_REPORT_MAX_CHARS,
  SUPPLIER_REVIEW_REPORT_MIN_CHARS,
  reviewReportCharCount,
  type SupplierReviewReportReason,
} from '../lib/review-report';

export type { SupplierReviewReportReason };

export type ReviewRow = {
  id: string;
  listing_id: string;
  user_id?: string;
  booking_id?: string | null;
  guest_name: string;
  /** When true, guest_name is the public anonymized label. */
  is_anonymous?: boolean;
  rating: number;
  title: string | null;
  comment: string;
  images: string[];
  created_at: string;
};

export type ReviewDisplay = ReviewRow & { verified: boolean };

/** Supplier-authorized enrichment from the linked booking (RLS-gated). */
export type SupplierReviewParty = {
  booking_guest_name?: string | null;
  booking_reference?: string | null;
  booking_date?: string | null;
  option_label?: string | null;
};

export type SupplierReviewDisplay = ReviewDisplay &
  SupplierReviewParty & {
    listing_title?: string;
    listing_family?: InventoryFamily;
    listing_image?: string | null;
    booking_guests?: number | null;
    booking_guest_breakdown?: { label?: string; quantity?: number; kind?: string; categoryId?: string }[] | null;
    hidden_at?: string | null;
    unread?: boolean;
    reported_by_me?: boolean;
    report_reference?: string | null;
    report_status?: string | null;
  };

export type SupplierReviewsOverview = {
  count: number;
  avg: number | null;
  awaiting: number;
  written: number;
  repliedWritten: number;
  unread: number;
  dist: [number, number, number, number, number];
};

export type SupplierReviewsWorkspace = {
  overview: SupplierReviewsOverview;
  filteredCount: number;
  limit: number;
  offset: number;
  rows: SupplierReviewDisplay[];
  replies: Record<string, ReviewReplyRow>;
  listings: { id: string; title: string; image: string | null }[];
  options: string[];
};

export type SupplierReviewsQuery = {
  listingId?: string;
  optionLabel?: string;
  rating?: number | '';
  reply?: 'all' | 'unreplied' | 'replied';
  commentsOnly?: boolean;
  from?: string;
  to?: string;
  search?: string;
  sort?: 'newest' | 'oldest' | 'highest' | 'lowest';
  limit?: number;
  offset?: number;
  highlightId?: string;
  unreadOnly?: boolean;
  reportedOnly?: boolean;
  ratingOnly?: boolean;
};

export const REVIEW_REPLY_MAX_CHARS = 2000;
export { SUPPLIER_REVIEW_REPORT_MIN_CHARS, SUPPLIER_REVIEW_REPORT_MAX_CHARS };

export function sanitizeReviewReplyText(text: string): string {
  return text.replace(/<[^>]*>/g, '').replace(/\s+\n/g, '\n').trim().slice(0, REVIEW_REPLY_MAX_CHARS);
}

function optionLabelFromPurchaseSnapshot(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const label = (snapshot as { optionLabel?: unknown }).optionLabel;
  if (typeof label !== 'string') return null;
  const trimmed = label.trim();
  return trimmed || null;
}

/** Fetch public-safe reviews for a listing (newest first). Uses reviews_public view. */
export async function fetchReviewsByListingId(listingId: string): Promise<ReviewDisplay[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('reviews_public')
    .select('id, listing_id, guest_name, is_anonymous, rating, title, comment, images, created_at, verified')
    .eq('listing_id', listingId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: {
    id: string;
    listing_id: string;
    guest_name: string;
    is_anonymous?: boolean;
    rating: number;
    title: string | null;
    comment: string;
    images: string[] | null;
    created_at: string;
    verified?: boolean;
  }) => ({
    id: r.id,
    listing_id: r.listing_id,
    guest_name: r.guest_name,
    is_anonymous: Boolean(r.is_anonymous),
    rating: r.rating,
    title: r.title,
    comment: r.comment ?? '',
    images: Array.isArray(r.images) ? r.images : [],
    created_at: r.created_at,
    verified: Boolean(r.verified),
  }));
}

/**
 * Mean of finite numeric ratings, rounded to one decimal. Count is the number of valid ratings used.
 */
export function aggregateReviewRatings(ratings: Array<number | string | null | undefined>): { avg: number; count: number } {
  const nums = ratings.map((x) => Number(x)).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return { avg: 0, count: 0 };
  const sum = nums.reduce((a, b) => a + b, 0);
  return { avg: Math.round((sum / nums.length) * 10) / 10, count: nums.length };
}

/** Aggregate rating and count for a listing from reviews table. */
export async function getReviewAggregateForListing(listingId: string): Promise<{ rating: number; count: number }> {
  if (!supabase) return { rating: 0, count: 0 };
  const { data, error } = await supabase
    .from('reviews')
    .select('rating')
    .eq('listing_id', listingId)
    .is('hidden_at', null);
  // Phase 1097: query failure ≠ zero reviews.
  if (error) throw new Error(error.message);
  if (!data?.length) return { rating: 0, count: 0 };
  const { avg, count } = aggregateReviewRatings(data.map((r: { rating: number }) => r.rating));
  return { rating: avg, count };
}

/** Batch aggregates for listing cards (packages, home, destinations). One round-trip per chunk. */
export async function getReviewAggregatesForListingIds(
  listingIds: string[]
): Promise<Map<string, { rating: number; count: number }>> {
  const out = new Map<string, { rating: number; count: number }>();
  if (!supabase || listingIds.length === 0) return out;
  const unique = [...new Set(listingIds)];
  const chunkSize = 120;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const { data, error } = await supabase
      .from('reviews')
      .select('listing_id, rating')
      .in('listing_id', chunk)
      .is('hidden_at', null);
    // Phase 1097: chunk failure must not silently omit ratings (looks like “no reviews”).
    if (error) throw new Error(error.message);
    const buckets = new Map<string, number[]>();
    for (const row of data ?? []) {
      const lid = String((row as { listing_id: string }).listing_id);
      const r = Number((row as { rating: number }).rating);
      if (!Number.isFinite(r)) continue;
      if (!buckets.has(lid)) buckets.set(lid, []);
      buckets.get(lid)!.push(r);
    }
    for (const lid of chunk) {
      const ratings = buckets.get(lid);
      if (ratings?.length) {
        const { avg, count } = aggregateReviewRatings(ratings);
        out.set(lid, { rating: avg, count });
      } else {
        out.set(lid, { rating: 0, count: 0 });
      }
    }
  }
  return out;
}

/** Submit a review (user must be logged in). Requires a paid completed booking id (RLS 117/118). */
export async function submitReview(params: {
  listingId: string;
  userId: string;
  guestName: string;
  rating: number;
  title?: string | null;
  comment: string;
  bookingId: string;
  /** Persist public anonymity; guestName should already be the public label when true. */
  isAnonymous?: boolean;
}): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const bookingId = (params.bookingId ?? '').trim();
  if (!bookingId) {
    return { success: false, error: 'A completed booking is required to leave a review.' };
  }
  const rating = Number(params.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return { success: false, error: 'Choose a rating from 1 to 5 stars.' };
  }
  // Phase 579: capture the real row id so notify-supplier-event can re-derive
  // rating/title/guest name from the actual reviews row instead of trusting
  // this call's params verbatim (see supabase/functions/_shared/notify-supplier-event-guard.ts).
  const isAnonymous = Boolean(params.isAnonymous);
  // Edits must not fire another "New review" email / in-app notification.
  const { data: priorRow, error: priorErr } = await supabase
    .from('reviews')
    .select('id')
    .eq('listing_id', params.listingId)
    .eq('user_id', params.userId)
    .maybeSingle();
  if (priorErr) return { success: false, error: priorErr.message };
  const isNewReview = !priorRow?.id;

  const { data: savedReview, error } = await supabase
    .from('reviews')
    .upsert(
      {
        listing_id: params.listingId,
        user_id: params.userId,
        guest_name: params.guestName,
        is_anonymous: isAnonymous,
        rating,
        // Explicit null clears title (Trips journey). Omitted keeps prior row title on upsert
        // only when we merge — upsert replaces columns present, so omit means we still set null
        // unless callers pass a string. Prefer null when undefined for consistent public cards.
        title: params.title ?? null,
        comment: params.comment ?? '',
        booking_id: bookingId,
      },
      { onConflict: 'listing_id,user_id' }
    )
    .select('id')
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  // Phase 1730: draft/unpublished listings are hidden from traveler SELECT; resolve
  // supplier via party RPC so new_review still emails the host (1707/1729 parity).
  // Only notify on first create — edits must not create another "New review".
  // Idempotency key still dedupes retries/refreshes for the same review id.
  if (isNewReview && savedReview?.id) {
    const listingMeta = await fetchListingSupplierMetaForParty(params.listingId);
    if (listingMeta.supplier_id) {
      const commentPreview = (params.comment ?? '').trim().slice(0, 280) || undefined;
      void notifySupplierEvent({
        supplierId: listingMeta.supplier_id,
        eventType: 'new_review',
        listingId: params.listingId,
        listingTitle: listingMeta.title ?? undefined,
        reviewId: savedReview.id,
        reviewRating: rating,
        reviewTitle: params.title ?? undefined,
        guestName: params.guestName,
        messagePreview: commentPreview,
        portalBaseUrl: supplierPortalPublicBaseUrl(),
        // Phase 1722: per-review key — default supplier:new_review:{supplierId} blocked all later reviews.
        idempotencyKey: `supplier:new_review:${savedReview.id}`,
        bookingId: bookingId || undefined,
      });
    }
  }
  return { success: true };
}

/** Check if the current user has a confirmed/completed booking for this listing (for "can leave review").
 * Phase 1160: match guest_user_id or guest_email (parity with booking RLS). */
export async function userHasCompletedBookingForListing(
  userId: string,
  userEmail: string,
  listingId: string
): Promise<{ canReview: boolean; bookingId?: string }> {
  if (!supabase) return { canReview: false };
  const nowMs = Date.now();
  const uid = (userId ?? '').trim();
  const email = (userEmail ?? '').trim().toLowerCase();
  if (!uid && !email) return { canReview: false };

  let q = supabase
    .from('bookings')
    .select(
      'id, status, payment_status, booking_date, start_time, check_out, nights, special_requests, purchase_snapshot'
    )
    .eq('listing_id', listingId)
    .eq('status', 'confirmed')
    .order('booking_date', { ascending: false })
    .limit(50);
  if (uid && email) {
    // Phase 1352: email match only when guest_user_id is unbound (booking_traveler_owns parity).
    q = q.or(`guest_user_id.eq.${uid},and(guest_user_id.is.null,guest_email.eq.${email})`);
  } else if (uid) {
    q = q.eq('guest_user_id', uid);
  } else {
    // Unbound email-only path — RLS also requires guest_user_id IS NULL.
    q = q.is('guest_user_id', null).eq('guest_email', email);
  }
  const listingExtrasQuery = supabase
    .from('listings')
    .select('listing_extras')
    .eq('id', listingId)
    .maybeSingle();
  const [{ data, error }, { data: listingRow, error: listingErr }] = await Promise.all([q, listingExtrasQuery]);
  // Phase 1310: query failure ≠ “no completed booking” — throw so callers fail closed.
  if (error) throw new Error(error.message);
  if (listingErr) throw new Error(listingErr.message);
  if (!data?.length) return { canReview: false };

  const listingDepartureTz =
    parseListingExtras(listingRow?.listing_extras)?.departureTimezone?.trim() || null;

  // Phase 1359/1583: same unpaid checkInAddress strip as Trips; keep stay review fields typed.
  const rows = (data as Array<{
    id: string;
    status?: string | null;
    payment_status?: string | null;
    booking_date: string | null;
    start_time?: string | null;
    check_out?: string | null;
    nights?: number | null;
    special_requests?: string | null;
    purchase_snapshot?: unknown;
  }>).map((row) => redactUnpaidStayCheckInAddress(row));

  const eligible = rows.find((b) =>
    bookingEligibleForReview({ ...b, departureTimezone: listingDepartureTz }, nowMs)
  );
  if (!eligible) return { canReview: false };
  return { canReview: true, bookingId: eligible.id };
}

/**
 * Check if the current user has already reviewed this listing.
 * Phase 1303: throw on Supabase error — callers must not treat infrastructure
 * failure as “not reviewed” (would invent a Leave review CTA).
 */
export async function userHasReviewedListing(userId: string, listingId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('reviews')
    .select('id')
    .eq('user_id', userId)
    .eq('listing_id', listingId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

/** Fetch all reviews for a supplier's listings (for supplier portal). Throws on Supabase error.
 * Phase 1157: resolve team JWT → owner supplier_id.
 * Joins booking party fields; bookings RLS hides other suppliers' guests. */
export async function fetchReviewsForSupplierListings(
  supplierId: string
): Promise<SupplierReviewDisplay[]> {
  if (!supabase) return [];
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { data: listings, error: listErr } = await supabase
    .from('listings')
    .select('id, title, listing_extras')
    .eq('supplier_id', ownerSupplierId);
  if (listErr) throw new Error(listErr.message);
  const ids = (listings ?? []).map((l: { id: string }) => l.id);
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('reviews')
    .select(
      'id, listing_id, user_id, booking_id, guest_name, is_anonymous, rating, title, comment, images, created_at, bookings:booking_id ( guest_name, public_reference, booking_date, purchase_snapshot )'
    )
    .in('listing_id', ids)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  const byListingId: Record<string, { title: string; family: InventoryFamily }> = {};
  (listings ?? []).forEach((l: { id: string; title: string; listing_extras?: unknown }) => {
    byListingId[l.id] = {
      title: l.title,
      family: inventoryFamilyFromListing({ listingExtras: parseListingExtras(l.listing_extras) }),
    };
  });
  return (data ?? []).map((raw) => {
    const r = raw as ReviewRow & {
      bookings?: {
        guest_name?: string | null;
        public_reference?: string | null;
        booking_date?: string | null;
        purchase_snapshot?: unknown;
      } | null;
    };
    const booking = r.bookings && !Array.isArray(r.bookings) ? r.bookings : null;
    return {
      id: r.id,
      listing_id: r.listing_id,
      user_id: r.user_id,
      booking_id: r.booking_id ?? null,
      guest_name: r.guest_name,
      is_anonymous: Boolean(r.is_anonymous),
      rating: r.rating,
      title: r.title,
      comment: r.comment ?? '',
      images: Array.isArray(r.images) ? r.images : [],
      created_at: r.created_at,
      verified: !!r.booking_id,
      booking_guest_name: booking?.guest_name ?? null,
      booking_reference: booking?.public_reference ?? null,
      booking_date: booking?.booking_date ?? null,
      option_label: optionLabelFromPurchaseSnapshot(booking?.purchase_snapshot),
      listing_title: byListingId[r.listing_id]?.title,
      listing_family: byListingId[r.listing_id]?.family ?? 'tour',
    };
  });
}

export type ReviewReplyRow = {
  id: string;
  review_id: string;
  supplier_id: string;
  reply_text: string;
  created_at: string;
};

/** Get replies for given review IDs. Returns review_id -> reply. */
export async function getReviewRepliesByReviewIds(reviewIds: string[]): Promise<Record<string, ReviewReplyRow>> {
  if (!supabase || reviewIds.length === 0) return {};
  const { data, error } = await supabase
    .from('review_replies')
    .select('*')
    .in('review_id', reviewIds);
  // Phase 1094: query failure ≠ empty replies. Callers must not invent “all replied”.
  if (error) throw new Error(error.message);
  const out: Record<string, ReviewReplyRow> = {};
  (data ?? []).forEach((r: ReviewReplyRow) => { out[r.review_id] = r; });
  return out;
}

/** Count written reviews that still need a supplier reply (Today attention). */
export async function countUnrepliedWrittenReviewsForSupplier(supplierId: string): Promise<number> {
  const list = await fetchReviewsForSupplierListings(supplierId);
  const written = list.filter(reviewHasWrittenFeedback);
  if (written.length === 0) return 0;
  const replies = await getReviewRepliesByReviewIds(written.map((r) => r.id));
  return written.filter((r) => !replies[r.id]).length;
}

/** Supplier replies to a review (one reply per review). Phase 1157: team writes under owner supplier_id. */
export async function submitReviewReply(
  reviewId: string,
  supplierId: string,
  replyText: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const clean = sanitizeReviewReplyText(replyText);
  if (!clean) return { success: false, error: 'Write a public response before publishing.' };
  const { error } = await supabase.from('review_replies').upsert(
    { review_id: reviewId, supplier_id: ownerSupplierId, reply_text: clean },
    { onConflict: 'review_id' }
  );
  if (error) return { success: false, error: error.message };
  return { success: true };
}

export async function deleteReviewReply(
  reviewId: string,
  supplierId: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { error } = await supabase.rpc('supplier_delete_review_reply', {
    p_supplier_id: ownerSupplierId,
    p_review_id: reviewId,
  });
  if (error) return { success: false, error: error.message };
  return { success: true };
}

export type SupplierReviewReport = {
  id: string;
  public_reference: string | null;
  reason: string;
  details: string | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
  resolution_action: string | null;
  supplier_resolution_message: string | null;
};

export async function supplierReportReview(params: {
  supplierId: string;
  reviewId: string;
  reason: SupplierReviewReportReason;
  details: string;
}): Promise<{
  success: boolean;
  reportId?: string;
  publicReference?: string;
  status?: string;
  error?: string;
}> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const details = params.details.trim();
  if (reviewReportCharCount(details) < SUPPLIER_REVIEW_REPORT_MIN_CHARS) {
    return { success: false, error: `Add at least ${SUPPLIER_REVIEW_REPORT_MIN_CHARS} characters explaining the report.` };
  }
  if (reviewReportCharCount(details) > SUPPLIER_REVIEW_REPORT_MAX_CHARS) {
    return { success: false, error: `Keep the explanation to ${SUPPLIER_REVIEW_REPORT_MAX_CHARS} characters.` };
  }
  const ownerSupplierId = await resolveSupplierId(params.supplierId);
  const { data, error } = await supabase.rpc('supplier_report_review', {
    p_supplier_id: ownerSupplierId,
    p_review_id: params.reviewId,
    p_reason: params.reason,
    p_details: details,
  });
  if (error) {
    const msg = error.message || 'Could not submit report';
    if (/not_authorized|42501/i.test(msg)) {
      return { success: false, error: 'You can only report reviews for your own listings.' };
    }
    if (/details_required/i.test(msg)) {
      return { success: false, error: `Add at least ${SUPPLIER_REVIEW_REPORT_MIN_CHARS} characters explaining the report.` };
    }
    if (/invalid_details/i.test(msg)) {
      return { success: false, error: `Keep the explanation to ${SUPPLIER_REVIEW_REPORT_MAX_CHARS} characters.` };
    }
    if (/duplicate_report|23505/i.test(msg)) {
      return { success: false, error: 'You already have an open report for this review.' };
    }
    return { success: false, error: msg };
  }
  const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  return {
    success: true,
    reportId: payload && typeof payload.id === 'string' ? payload.id : typeof data === 'string' ? data : undefined,
    publicReference: payload && typeof payload.public_reference === 'string' ? payload.public_reference : undefined,
    status: payload && typeof payload.status === 'string' ? payload.status : 'submitted',
  };
}

export async function fetchSupplierReviewReport(
  supplierId: string,
  reviewId: string
): Promise<SupplierReviewReport | null> {
  if (!supabase) return null;
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { data, error } = await supabase.rpc('supplier_get_review_report', {
    p_supplier_id: ownerSupplierId,
    p_review_id: reviewId,
  });
  if (error) {
    const msg = error.message || 'Could not load that report';
    if (/not_authorized|42501/i.test(msg)) return null;
    throw new Error(msg);
  }
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const id = String(raw.id ?? '').trim();
  if (!id) return null;
  return {
    id,
    public_reference: typeof raw.public_reference === 'string' ? raw.public_reference : null,
    reason: String(raw.reason ?? ''),
    details: typeof raw.details === 'string' ? raw.details : null,
    status: String(raw.status ?? 'submitted'),
    created_at: String(raw.created_at ?? ''),
    resolved_at: typeof raw.resolved_at === 'string' ? raw.resolved_at : null,
    resolution_action: typeof raw.resolution_action === 'string' ? raw.resolution_action : null,
    supplier_resolution_message:
      typeof raw.supplier_resolution_message === 'string' ? raw.supplier_resolution_message : null,
  };
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function mapWorkspaceRow(raw: Record<string, unknown>): {
  review: SupplierReviewDisplay;
  reply: ReviewReplyRow | null;
} {
  const listingId = String(raw.listing_id ?? '');
  const extras = raw.listing_extras;
  const family = inventoryFamilyFromListing({
    listingExtras: extras ? parseListingExtras(extras) : undefined,
  });
  const review: SupplierReviewDisplay = {
    id: String(raw.id ?? ''),
    listing_id: listingId,
    user_id: raw.user_id ? String(raw.user_id) : undefined,
    booking_id: raw.booking_id ? String(raw.booking_id) : null,
    guest_name: String(raw.guest_name ?? ''),
    is_anonymous: Boolean(raw.is_anonymous),
    rating: asNumber(raw.rating),
    title: typeof raw.title === 'string' ? raw.title : null,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
    images: Array.isArray(raw.images) ? (raw.images as string[]) : [],
    created_at: String(raw.created_at ?? ''),
    verified: Boolean(raw.booking_id),
    booking_guest_name: typeof raw.booking_guest_name === 'string' ? raw.booking_guest_name : null,
    booking_reference: typeof raw.booking_reference === 'string' ? raw.booking_reference : null,
    booking_date: typeof raw.booking_date === 'string' ? raw.booking_date : null,
    option_label: typeof raw.option_label === 'string' ? raw.option_label : null,
    listing_title: typeof raw.listing_title === 'string' ? raw.listing_title : undefined,
    listing_family:
      raw.listing_family === 'stay' || raw.listing_family === 'rental' || raw.listing_family === 'tour'
        ? raw.listing_family
        : family === 'stay' || family === 'rental'
          ? family
          : 'tour',
    listing_image: typeof raw.listing_image === 'string' ? raw.listing_image : null,
    booking_guests: raw.booking_guests == null ? null : asNumber(raw.booking_guests, 0) || null,
    booking_guest_breakdown: Array.isArray(raw.booking_guest_breakdown)
      ? (raw.booking_guest_breakdown as SupplierReviewDisplay['booking_guest_breakdown'])
      : null,
    hidden_at: typeof raw.hidden_at === 'string' ? raw.hidden_at : null,
    unread: Boolean(raw.unread),
    reported_by_me: Boolean(raw.reported_by_me),
    report_reference: typeof raw.report_reference === 'string' ? raw.report_reference : null,
    report_status: typeof raw.report_status === 'string' ? raw.report_status : null,
  };
  const replyText = typeof raw.reply_text === 'string' ? raw.reply_text : '';
  const reply: ReviewReplyRow | null = raw.reply_id
    ? {
        id: String(raw.reply_id),
        review_id: review.id,
        supplier_id: '',
        reply_text: replyText,
        created_at: String(raw.reply_created_at ?? ''),
      }
    : null;
  return { review, reply };
}

export type SupplierBookingReview = {
  id: string;
  listing_id: string;
  booking_id: string;
  rating: number;
  title: string | null;
  comment: string;
  created_at: string;
  is_anonymous?: boolean;
  hidden_at?: string | null;
  reply_text?: string | null;
};

export async function fetchSupplierReviewForBooking(
  supplierId: string,
  bookingId: string
): Promise<SupplierBookingReview | null> {
  if (!supabase) return null;
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { data, error } = await supabase.rpc('supplier_review_for_booking', {
    p_supplier_id: ownerSupplierId,
    p_booking_id: bookingId,
  });
  if (error) {
    const msg = error.message || 'Could not load the guest review';
    if (/not_authorized|42501/i.test(msg)) return null;
    throw new Error(msg);
  }
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const id = String(raw.id ?? '').trim();
  if (!id) return null;
  return {
    id,
    listing_id: String(raw.listing_id ?? ''),
    booking_id: String(raw.booking_id ?? bookingId),
    rating: asNumber(raw.rating),
    title: typeof raw.title === 'string' ? raw.title : null,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
    created_at: String(raw.created_at ?? ''),
    is_anonymous: Boolean(raw.is_anonymous),
    hidden_at: typeof raw.hidden_at === 'string' ? raw.hidden_at : null,
    reply_text: typeof raw.reply_text === 'string' ? raw.reply_text : null,
  };
}

export async function fetchSupplierReviewsWorkspace(
  supplierId: string,
  query: SupplierReviewsQuery = {}
): Promise<SupplierReviewsWorkspace> {
  if (!supabase) {
    return {
      overview: { count: 0, avg: null, awaiting: 0, written: 0, repliedWritten: 0, unread: 0, dist: [0, 0, 0, 0, 0] },
      filteredCount: 0,
      limit: query.limit ?? 20,
      offset: query.offset ?? 0,
      rows: [],
      replies: {},
      listings: [],
      options: [],
    };
  }
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const rating = query.rating === '' || query.rating == null ? null : query.rating;
  const { data, error } = await supabase.rpc('supplier_list_reviews', {
    p_supplier_id: ownerSupplierId,
    p_listing_id: query.listingId || null,
    p_option_label: query.optionLabel || null,
    p_rating: rating,
    p_reply: query.reply ?? 'all',
    p_comments_only: Boolean(query.commentsOnly),
    p_from: query.from || null,
    p_to: query.to || null,
    p_search: query.search || null,
    p_sort: query.sort ?? 'newest',
    p_limit: query.limit ?? 20,
    p_offset: query.offset ?? 0,
    p_highlight_id: query.highlightId || null,
    p_unread_only: Boolean(query.unreadOnly),
    p_reported_only: Boolean(query.reportedOnly),
    p_rating_only: Boolean(query.ratingOnly),
  });
  if (error) throw new Error(error.message);
  const payload = (data ?? {}) as Record<string, unknown>;
  const overviewRaw = (payload.overview ?? {}) as Record<string, unknown>;
  const distRaw = Array.isArray(overviewRaw.dist) ? overviewRaw.dist : [0, 0, 0, 0, 0];
  const rowsRaw = Array.isArray(payload.rows) ? payload.rows : [];
  const replies: Record<string, ReviewReplyRow> = {};
  const rows: SupplierReviewDisplay[] = [];
  for (const item of rowsRaw) {
    if (!item || typeof item !== 'object') continue;
    const mapped = mapWorkspaceRow(item as Record<string, unknown>);
    rows.push(mapped.review);
    if (mapped.reply) replies[mapped.review.id] = mapped.reply;
  }
  const listings = Array.isArray(payload.listings)
    ? payload.listings
        .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
        .map((l) => ({
          id: String(l.id ?? ''),
          title: String(l.title ?? 'Listing'),
          image: typeof l.image === 'string' ? l.image : null,
        }))
    : [];
  const options = Array.isArray(payload.options)
    ? payload.options.map((o) => String(o)).filter(Boolean)
    : [];
  return {
    overview: {
      count: asNumber(overviewRaw.count),
      avg: overviewRaw.avg == null ? null : asNumber(overviewRaw.avg),
      awaiting: asNumber(overviewRaw.awaiting),
      written: asNumber(overviewRaw.written),
      repliedWritten: asNumber(overviewRaw.replied_written),
      unread: asNumber(overviewRaw.unread),
      dist: [
        asNumber(distRaw[0]),
        asNumber(distRaw[1]),
        asNumber(distRaw[2]),
        asNumber(distRaw[3]),
        asNumber(distRaw[4]),
      ],
    },
    filteredCount: asNumber(payload.filtered_count),
    limit: asNumber(payload.limit, 20),
    offset: asNumber(payload.offset),
    rows,
    replies,
    listings,
    options,
  };
}

export async function fetchSupplierUnreadReviewCount(supplierId: string): Promise<number> {
  if (!supabase) return 0;
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { data, error } = await supabase.rpc('supplier_unread_review_count', {
    p_supplier_id: ownerSupplierId,
  });
  if (error) throw new Error(error.message);
  return asNumber(data);
}

export async function markSupplierReviewRead(supplierId: string, reviewId: string): Promise<void> {
  if (!supabase) return;
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { error } = await supabase.rpc('supplier_mark_review_read', {
    p_supplier_id: ownerSupplierId,
    p_review_id: reviewId,
  });
  if (error) throw new Error(error.message);
}

export async function markAllSupplierReviewsRead(supplierId: string): Promise<void> {
  if (!supabase) return;
  const ownerSupplierId = await resolveSupplierId(supplierId);
  const { error } = await supabase.rpc('supplier_mark_all_reviews_read', {
    p_supplier_id: ownerSupplierId,
  });
  if (error) throw new Error(error.message);
}

export type ContentReportReason =
  | 'spam'
  | 'fake'
  | 'abusive'
  | 'harassment'
  | 'irrelevant'
  | 'other';

/** Traveler reports a public review. Persists via submit_content_report (idempotent per reporter+target). */
export async function submitReviewContentReport(params: {
  reviewId: string;
  reason: ContentReportReason;
  details?: string;
}): Promise<{ success: boolean; reportId?: string; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const reviewId = params.reviewId.trim();
  if (!reviewId) return { success: false, error: 'Missing review' };
  const details = (params.details ?? '').trim().slice(0, 2000) || null;
  const { data, error } = await supabase.rpc('submit_content_report', {
    p_target_type: 'review',
    p_target_id: reviewId,
    p_reason: params.reason,
    p_details: details,
  });
  if (error) {
    const msg = error.message || 'Could not submit report';
    if (/not_authenticated|JWT/i.test(msg)) {
      return { success: false, error: 'Sign in to report a review.' };
    }
    if (/target_not_found|P0002/i.test(msg)) {
      return { success: false, error: 'That review is no longer available to report.' };
    }
    if (/duplicate|unique/i.test(msg)) {
      return { success: true, error: undefined };
    }
    return { success: false, error: msg };
  }
  return { success: true, reportId: typeof data === 'string' ? data : undefined };
}
