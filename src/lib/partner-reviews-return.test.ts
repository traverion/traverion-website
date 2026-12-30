import { describe, expect, it } from 'vitest';
import {
  partnerBookingHrefFromReview,
  partnerReviewsHrefForReview,
  partnerReviewsReturnFromSearch,
  sanitizePartnerReviewsReturnPath,
} from './partner-reviews-return';

describe('Partner review booking navigation', () => {
  it('keeps only Partner Reviews return paths', () => {
    expect(sanitizePartnerReviewsReturnPath('/partner/reviews?reply=unreplied&page=2')).toBe(
      '/partner/reviews?reply=unreplied&page=2'
    );
    expect(sanitizePartnerReviewsReturnPath('/partner/bookings/abc')).toBeNull();
    expect(sanitizePartnerReviewsReturnPath('https://evil.example/partner/reviews')).toBeNull();
  });

  it('builds an authorized booking details href from the review relationship', () => {
    const href = partnerBookingHrefFromReview({
      bookingId: 'booking-1',
      reviewId: 'review-1',
      family: 'stay',
      reviewsHref: '/partner/reviews?rating=5&details=review-1',
    });
    expect(href.startsWith('/partner/reservations/booking-1?')).toBe(true);
    expect(href).toContain('from=reviews');
    expect(href).toContain('review=review-1');
    expect(href).toContain('return=');
  });

  it('reads reverse navigation from booking details search', () => {
    expect(
      partnerReviewsReturnFromSearch('?from=reviews&review=review-1&return=%2Fpartner%2Freviews%3Fpage%3D2')
    ).toEqual({
      reviewId: 'review-1',
      reviewsHref: '/partner/reviews?page=2',
    });
    expect(partnerReviewsHrefForReview('review-1', { compose: true })).toBe(
      '/partner/reviews?highlight=review-1&details=review-1&compose=review-1'
    );
  });
});
