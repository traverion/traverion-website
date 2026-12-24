import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 3B tour booking experience', () => {
  const tour = readFileSync(resolve(__dirname, 'TourDetails.tsx'), 'utf8');
  const picker = readFileSync(resolve(__dirname, '../components/TourDatePicker.tsx'), 'utf8');
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
  const card = readFileSync(resolve(__dirname, '../components/PublicListingBrowseCard.tsx'), 'utf8');

  it('puts a first-viewport Check availability action near the title', () => {
    expect(tour).toContain('tv-tour-pdp-title-book');
    expect(tour).toContain('Check availability');
    expect(css).toContain('.tv-tour-pdp-title-book');
  });

  it('uses real quick dates, calendar keyboard support, and search intent', () => {
    expect(tour).toContain('TourQuickDates');
    expect(tour).toContain('upcomingTourQuickDates');
    expect(tour).toContain('readTourSearchBookingIntent');
    expect(picker).toContain('handleCalendarGridKeyDown');
    expect(picker).toContain('dayPriceLabels');
    expect(card).toContain('tourListingHrefWithSearchIntent');
  });

  it('opens a mobile booking sheet instead of scrolling to the panel', () => {
    expect(tour).toContain('TourBookingSheet');
    expect(tour).toContain('tv-tour-booking-sheet-open');
    expect(tour).toContain('bookingSheetOpen');
    expect(css).toContain('.tv-tour-pdp.tv-tour-booking-sheet-open .tv-pdp-aside');
    expect(tour).not.toContain('Choose a date to see available options.');
  });

  it('keeps quote totals on the existing panel quote path', () => {
    expect(tour).toContain('quotedOfferPrice(panelQuote)');
    expect(tour).toContain('Price details');
    expect(tour).toContain('tv-booking-price mt-1 text-[1.65rem]');
  });
});
