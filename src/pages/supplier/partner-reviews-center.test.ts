import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARTNER_SIDEBAR_PRIMARY } from '../../lib/partnerNav';

describe('Partner Reviews Center', () => {
  it('places Reviews immediately below Inbox with a star icon', () => {
    const ids = PARTNER_SIDEBAR_PRIMARY.map((e) => e.id);
    expect(ids.indexOf('reviews')).toBe(ids.indexOf('inbox') + 1);
    const reviews = PARTNER_SIDEBAR_PRIMARY.find((e) => e.id === 'reviews');
    expect(reviews && reviews.kind === 'item' ? reviews.label : '').toBe('Reviews');
  });

  it('keeps unread state separate from reply actions', () => {
    const src = readFileSync(resolve(__dirname, 'SupplierReviews.tsx'), 'utf8');
    expect(src).toContain('Mark all as read');
    expect(src).toContain('Mark as read');
    expect(src).toContain('New review');
    expect(src).toContain('Reply publicly');
    expect(src).toContain('Publish response');
    expect(src).toContain('Report review');
    expect(src).toContain('fetchSupplierReviewsWorkspace');
    expect(src).toContain('Booking reference');
    expect(src).toContain('tv-reviews-booking-link');
    expect(src).toContain('partnerBookingHrefFromReview');
    expect(src).not.toContain('Translate');
  });

  it('opens booking details from the review booking relationship and returns to Reviews', () => {
    const bookings = readFileSync(resolve(__dirname, 'SupplierBookings.tsx'), 'utf8');
    const sql = readFileSync(
      resolve(__dirname, '../../../supabase/migrations/351_review_booking_navigation.sql'),
      'utf8'
    );
    expect(bookings).toContain('Back to reviews');
    expect(bookings).toContain('BookingGuestReviewSection');
    expect(bookings).toContain('fetchSupplierReviewForBooking');
    expect(sql).toContain('supplier_review_for_booking');
    expect(sql).toContain('b.listing_id = r.listing_id');
    expect(sql).not.toContain('guest_name =');
  });

  it('reuses reviews, replies, and content reports rather than a second review store', () => {
    const sql = readFileSync(
      resolve(__dirname, '../../../supabase/migrations/350_partner_reviews_center.sql'),
      'utf8'
    );
    expect(sql).toContain('supplier_review_reads');
    expect(sql).toContain('supplier_list_reviews');
    expect(sql).toContain('supplier_report_review');
    expect(sql).toContain('from public.reviews r');
    expect(sql).not.toContain('create table if not exists public.partner_reviews');
  });
});
