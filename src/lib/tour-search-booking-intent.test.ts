import { describe, expect, it } from 'vitest';
import {
  readTourSearchBookingIntent,
  tourListingHrefWithSearchIntent,
} from './tour-search-booking-intent';

describe('readTourSearchBookingIntent', () => {
  it('reads a search date and guest count', () => {
    expect(readTourSearchBookingIntent('?tour=abc&date=2026-12-28&guests=3')).toEqual({
      date: '2026-12-28',
      guests: 3,
    });
  });

  it('ignores checkout URLs and invalid values', () => {
    expect(readTourSearchBookingIntent('?tour=abc&book=1&date=2026-12-28&guests=2')).toEqual({
      date: null,
      guests: null,
    });
    expect(readTourSearchBookingIntent('?date=28-12-2026&guests=0')).toEqual({
      date: null,
      guests: null,
    });
  });

  it('appends inherited search intent to a tour listing path', () => {
    expect(
      tourListingHrefWithSearchIntent('/packages?tour=abc', '?date=2026-12-28&guests=2')
    ).toBe('/packages?tour=abc&date=2026-12-28&guests=2');
  });
});
