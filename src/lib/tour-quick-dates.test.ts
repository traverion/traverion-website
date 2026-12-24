import { describe, expect, it } from 'vitest';
import type { ListingBookingOption } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';
import { upcomingTourQuickDates, tourBrowseFromPriceLabel } from './tour-quick-dates';

function option(weekdays: boolean[], from = '2026-01-01', to = ''): ListingBookingOption {
  return {
    id: 'opt',
    name: 'Adult',
    priceUsd: 149,
    startTime: '09:00',
    duration: '3 hours',
    pickupPlace: '',
    minPersons: 1,
    maxPersons: 8,
    maxSpotsPerSlot: 8,
    optionInfo: '',
    weekdays,
    availabilityDateFrom: from,
    availabilityDateTo: to,
  };
}

const ALL_DAYS = [true, true, true, true, true, true, true];
const WEEKDAYS = [true, true, true, true, true, false, false];

describe('upcomingTourQuickDates', () => {
  it('returns only bookable upcoming dates and skips closed weekdays', () => {
    const dates = upcomingTourQuickDates({
      todayIso: '2026-09-11',
      selected: '',
      options: [option(WEEKDAYS)],
      limit: 4,
    });
    expect(dates.map((d) => d.iso)).toEqual(['2026-09-11', '2026-09-14', '2026-09-15', '2026-09-16']);
    expect(dates[0]?.weekday).toBe('Fri');
  });

  it('skips sold-out and cutoff-closed days from existing availability reasons', () => {
    const dates = upcomingTourQuickDates({
      todayIso: '2026-09-14',
      selected: '',
      options: [option(ALL_DAYS)],
      soldOutDates: new Set(['2026-09-15']),
      dayReasons: new Map([['2026-09-16', 'cutoff_passed']]),
      limit: 3,
    });
    expect(dates.map((d) => d.iso)).toEqual(['2026-09-14', '2026-09-17', '2026-09-18']);
  });

  it('omits prices when the price helper cannot support a date', () => {
    const dates = upcomingTourQuickDates({
      todayIso: '2026-09-14',
      selected: '',
      options: [option(ALL_DAYS)],
      limit: 1,
      priceForDate: () => null,
    });
    expect(dates[0]?.priceLabel).toBeNull();
  });
});

describe('tourBrowseFromPriceLabel', () => {
  it('returns null until discounts have loaded', () => {
    const tour = {
      id: 't1',
      price: { startingFrom: 149, currency: 'EUR' },
      listingExtras: { bookingOptions: [option(ALL_DAYS)] },
    } as unknown as TourPackage;
    expect(
      tourBrowseFromPriceLabel({
        tour,
        discounts: null,
        dateIso: '2026-09-14',
      })
    ).toBeNull();
  });
});
