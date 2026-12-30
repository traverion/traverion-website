export function formatPartnerReviewsUnreadBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 9 ? '9+' : String(Math.floor(count));
}

export const PARTNER_REVIEWS_UNREAD_EVENT = 'traverion:partner-reviews-unread';

export function notifyPartnerReviewsUnreadChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(PARTNER_REVIEWS_UNREAD_EVENT));
}
