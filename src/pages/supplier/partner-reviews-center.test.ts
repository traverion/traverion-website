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
    expect(src).toContain('Unread');
    expect(src).toContain('Reply publicly');
    expect(src).toContain('Publish reply');
    expect(src).toContain('Report review');
    expect(src).toContain('View report');
    expect(src).toContain('fetchSupplierReviewsWorkspace');
    expect(src).toContain('Booking reference');
    expect(src).toContain('tv-reviews-booking-link');
    expect(src).toContain('partnerBookingHrefFromReview');
    expect(src).toContain('Copy booking reference');
    expect(src).not.toContain('Open listing');
    expect(src).not.toContain('View booking');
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

  it('routes supplier reports into content_reports with duplicate protection and a 500 character cap', () => {
    const sql = readFileSync(
      resolve(__dirname, '../../../supabase/migrations/352_review_reports_moderation.sql'),
      'utf8'
    );
    const modal = readFileSync(
      resolve(__dirname, '../../components/supplier/ReportReviewModal.tsx'),
      'utf8'
    );
    expect(sql).toContain('duplicate_report');
    expect(sql).toContain('char_length(v_details) > 500');
    expect(sql).toContain('RR-');
    expect(sql).toContain('content_report_events');
    expect(sql).not.toContain('info@traverion.com');
    expect(modal).toContain('Select a reason');
    expect(modal).toContain('SUPPLIER_REVIEW_REPORT_MAX_CHARS');
    expect(modal).toContain('{count} / {SUPPLIER_REVIEW_REPORT_MAX_CHARS}');
    expect(modal).not.toContain('mailto:');
  });
});
