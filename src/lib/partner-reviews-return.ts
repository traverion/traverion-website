/**
 * Preserve Partner Reviews workspace state when opening Booking Details,
 * and restore it on Back to reviews.
 */

import { partnerBookingDeskPath, type PartnerBookingDeskFamily } from './partner-booking-desk-path';
import { PARTNER_APP_BASE } from './partnerPortalPaths';

const RETURN_KEY = 'traverion.partner.reviews.return.v1';
const REVIEWS_PATH = `${PARTNER_APP_BASE}/reviews`;

export type PartnerReviewsReturnState = {
  bookingId: string;
  reviewId: string;
  reviewsHref: string;
  scrollTop: number;
};

export function sanitizePartnerReviewsReturnPath(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(REVIEWS_PATH)) return null;
  if (trimmed.startsWith('//') || trimmed.includes('://') || trimmed.includes('\\')) return null;
  const hashless = trimmed.split('#')[0] ?? trimmed;
  const q = hashless.indexOf('?');
  const path = q >= 0 ? hashless.slice(0, q) : hashless;
  if (path !== REVIEWS_PATH || path.includes('..')) return null;
  const search = q >= 0 ? hashless.slice(q + 1, q + 1 + 800) : '';
  return search ? `${path}?${search}` : path;
}

export function partnerReviewsMainPane(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.partner-main-pane');
}

export function readPartnerReviewsScrollTop(): number {
  const pane = partnerReviewsMainPane();
  if (pane) return pane.scrollTop;
  if (typeof window === 'undefined') return 0;
  return window.scrollY;
}

export function restorePartnerReviewsScrollTop(scrollTop: number): void {
  const top = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  const pane = partnerReviewsMainPane();
  if (pane) {
    pane.scrollTop = top;
    return;
  }
  if (typeof window !== 'undefined') window.scrollTo(0, top);
}

export function currentPartnerReviewsHref(opts?: { detailsId?: string | null }): string {
  if (typeof window === 'undefined') return REVIEWS_PATH;
  const url = new URL(window.location.href);
  if (opts?.detailsId) url.searchParams.set('details', opts.detailsId);
  return sanitizePartnerReviewsReturnPath(`${url.pathname}${url.search}`) ?? REVIEWS_PATH;
}

export function rememberPartnerReviewsReturn(state: PartnerReviewsReturnState): void {
  const bookingId = state.bookingId.trim();
  const reviewId = state.reviewId.trim();
  const reviewsHref = sanitizePartnerReviewsReturnPath(state.reviewsHref);
  if (!bookingId || !reviewId || !reviewsHref) return;
  try {
    sessionStorage.setItem(
      RETURN_KEY,
      JSON.stringify({
        bookingId,
        reviewId,
        reviewsHref,
        scrollTop: Number.isFinite(state.scrollTop) ? Math.max(0, state.scrollTop) : 0,
      } satisfies PartnerReviewsReturnState)
    );
  } catch {
    /* private mode / quota */
  }
}

export function readPartnerReviewsReturn(): PartnerReviewsReturnState | null {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PartnerReviewsReturnState;
    const bookingId = typeof parsed?.bookingId === 'string' ? parsed.bookingId.trim() : '';
    const reviewId = typeof parsed?.reviewId === 'string' ? parsed.reviewId.trim() : '';
    const reviewsHref = sanitizePartnerReviewsReturnPath(parsed?.reviewsHref);
    if (!bookingId || !reviewId || !reviewsHref) return null;
    return {
      bookingId,
      reviewId,
      reviewsHref,
      scrollTop: Number.isFinite(parsed.scrollTop) ? Math.max(0, parsed.scrollTop) : 0,
    };
  } catch {
    return null;
  }
}

export function clearPartnerReviewsReturn(): void {
  try {
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    /* ignore */
  }
}

export function partnerReviewsReturnMatches(bookingId: string | null | undefined): boolean {
  if (!bookingId) return false;
  return readPartnerReviewsReturn()?.bookingId === bookingId;
}

export function partnerReviewsReturnFromSearch(search: string): {
  reviewId: string | null;
  reviewsHref: string | null;
} {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (q.get('from') !== 'reviews') return { reviewId: null, reviewsHref: null };
  const reviewId = (q.get('review') ?? '').trim() || null;
  const reviewsHref = sanitizePartnerReviewsReturnPath(q.get('return'));
  return { reviewId, reviewsHref };
}

export function partnerBookingHrefFromReview(params: {
  bookingId: string;
  reviewId: string;
  family?: PartnerBookingDeskFamily;
  reviewsHref: string;
}): string {
  const extra = new URLSearchParams();
  extra.set('from', 'reviews');
  extra.set('review', params.reviewId);
  const safeReturn = sanitizePartnerReviewsReturnPath(params.reviewsHref);
  if (safeReturn) extra.set('return', safeReturn);
  return partnerBookingDeskPath({
    bookingId: params.bookingId,
    family: params.family ?? 'tour',
    extraSearch: extra,
  });
}

export function partnerReviewsHrefForReview(reviewId: string, opts?: { compose?: boolean }): string {
  const q = new URLSearchParams();
  q.set('highlight', reviewId);
  q.set('details', reviewId);
  if (opts?.compose) q.set('compose', reviewId);
  return `${REVIEWS_PATH}?${q.toString()}`;
}
