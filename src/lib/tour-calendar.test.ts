import { describe, expect, it } from 'vitest';
import type { ListingBookingOption } from '../types/listingExtras';
import { tourDayState, publicTourPaidGuestsByDeparture, bookingCountsTowardPublicTourSoldOut, tourSoldOutDates, tourDateLacksCapacityForParty, tourMonthAvailabilityNote, tourDayAvailabilityReason, formatTourDayAria } from './tour-calendar';

function option(weekdays: boolean[], from = '2026-01-01', to = ''): ListingBookingOption {
  return {
    id: 'opt',
    name: 'Adult',
    priceUsd: 189,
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

const WEEKDAYS = [true, true, true, true, true, false, false];

describe('tour calendar states', () => {
  it('marks past days', () => {
    expect(
      tourDayState({
        iso: '2026-09-01',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS)],
      })
    ).toBe('past');
  });

  it('marks weekday-closed days', () => {
    expect(
      tourDayState({
        iso: '2026-09-12',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS)],
      })
    ).toBe('closed');
  });

  it('marks operating weekdays available', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS)],
      })
    ).toBe('available');
  });

  it('closes days when the option is missing a season start date', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS, '')],
      })
    ).toBe('closed');
  });

  it('marks the selected day', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '2026-09-14',
        options: [option(WEEKDAYS)],
      })
    ).toBe('selected');
  });

  it('respects a season window', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS, '2026-10-01', '')],
      })
    ).toBe('closed');
  });

  it('treats missing options as available (do not hide the listing)', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '',
        options: [],
      })
    ).toBe('available');
  });

  it('marks a day fully booked from paid occupancy, not failed checkouts', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS)],
        soldOut: true,
      })
    ).toBe('full');
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '',
        options: [option(WEEKDAYS)],
        soldOut: false,
      })
    ).toBe('available');
  });

  it('does not keep selection chrome on a sold-out or closed day', () => {
    expect(
      tourDayState({
        iso: '2026-09-14',
        todayIso: '2026-09-08',
        selected: '2026-09-14',
        options: [option(WEEKDAYS)],
        soldOut: true,
      })
    ).toBe('full');
    expect(
      tourDayState({
        iso: '2026-09-12',
        todayIso: '2026-09-08',
        selected: '2026-09-12',
        options: [option(WEEKDAYS)],
      })
    ).toBe('closed');
  });

  it('does not call a sold-out month “no departures”', () => {
    expect(tourMonthAvailabilityNote(['closed', 'past', 'closed'])).toMatch(/No departures/);
    expect(tourMonthAvailabilityNote(['full', 'closed', 'full'])).toMatch(/fully booked/);
    expect(tourMonthAvailabilityNote(['full', 'available'])).toBeNull();
    expect(tourMonthAvailabilityNote(['selected', 'full'])).toBeNull();
  });

  it('does not sell out a departure with refunded, failed, or cancelled guests', () => {
    const paidByDay = publicTourPaidGuestsByDeparture([
      { status: 'confirmed', payment_status: 'paid', booking_date: '2026-09-11', guests: 1 },
      { status: 'confirmed', payment_status: 'refunded', booking_date: '2026-10-15', guests: 8 },
      { status: 'pending', payment_status: 'failed', booking_date: '2026-10-15', guests: 8 },
      { status: 'cancelled', payment_status: 'paid', booking_date: '2026-11-04', guests: 1 },
    ]);
    expect(paidByDay).toEqual({ '2026-09-11': 1, '2026-10-15': 8 });
    expect(bookingCountsTowardPublicTourSoldOut({ status: 'confirmed', payment_status: 'refunded' })).toBe(
      true
    );
    const sold = tourSoldOutDates({
      paidByDay,
      capByDay: new Map([['2026-10-15', 8]]),
      fallbackCapacity: 8,
    });
    expect(sold.has('2026-10-15')).toBe(true);
    expect(sold.has('2026-09-11')).toBe(false);
    expect(
      tourSoldOutDates({
        paidByDay: { '2026-10-15': 8 },
        capByDay: new Map([['2026-10-15', 8]]),
        fallbackCapacity: 8,
      }).has('2026-10-15')
    ).toBe(true);
  });

  it('counts paid bookings and live checkout holds, and releases expired holds without double counting', () => {
    const now = Date.parse('2026-09-27T12:00:00.000Z');
    // Migration 313: a pending Instant Book hold occupies only while hold_expires_at is still ahead.
    expect(
      bookingCountsTowardPublicTourSoldOut(
        {
          status: 'pending',
          payment_status: 'pending',
          hold_expires_at: '2026-09-27T12:20:00.000Z',
        },
        now
      )
    ).toBe(true);
    expect(
      bookingCountsTowardPublicTourSoldOut(
        {
          status: 'pending',
          payment_status: 'pending',
          hold_expires_at: '2026-09-27T11:59:00.000Z',
        },
        now
      )
    ).toBe(false);
    expect(
      bookingCountsTowardPublicTourSoldOut(
        {
          status: 'pending',
          payment_status: 'authorized',
          hold_expires_at: '2026-09-27T12:20:00.000Z',
        },
        now
      )
    ).toBe(true);
    expect(
      bookingCountsTowardPublicTourSoldOut(
        {
          status: 'pending',
          payment_status: 'authorized',
          hold_expires_at: '2026-09-27T11:59:00.000Z',
        },
        now
      )
    ).toBe(false);
    // A paid row occupies once. An expired hold on the same day does not add a second count.
    expect(
      publicTourPaidGuestsByDeparture(
        [
          {
            status: 'confirmed',
            payment_status: 'paid',
            hold_expires_at: '2026-09-27T11:00:00.000Z',
            booking_date: '2026-10-01',
            guests: 4,
          },
          {
            status: 'pending',
            payment_status: 'pending',
            hold_expires_at: '2026-09-27T12:20:00.000Z',
            booking_date: '2026-10-01',
            guests: 2,
          },
          {
            status: 'pending',
            payment_status: 'pending',
            hold_expires_at: '2026-09-27T11:00:00.000Z',
            booking_date: '2026-10-01',
            guests: 8,
          },
        ],
        now
      )
    ).toEqual({ '2026-10-01': 6 });
  });

  it('catalog date filter hides tours only when a day-level capacity override is exhausted', () => {
    expect(
      tourDateLacksCapacityForParty({
        paidGuestsThatDay: 11,
        dayCapacity: 12,
        fallbackCapacity: 12,
        partySize: 2,
      })
    ).toBe(true);
    // No day override: morning fill must not hide the listing from browse.
    expect(
      tourDateLacksCapacityForParty({
        paidGuestsThatDay: 12,
        dayCapacity: undefined,
        fallbackCapacity: 8,
        partySize: 1,
      })
    ).toBe(false);
    expect(
      tourDateLacksCapacityForParty({
        paidGuestsThatDay: 0,
        dayCapacity: 0,
        fallbackCapacity: 12,
        partySize: 1,
      })
    ).toBe(true);
    // Phase 1189: unknown fallback without day override → lack capacity (fail closed).
    expect(
      tourDateLacksCapacityForParty({
        paidGuestsThatDay: 0,
        dayCapacity: undefined,
        fallbackCapacity: null,
        partySize: 1,
      })
    ).toBe(true);
  });

  it('catalog date filter uses per-departure remaining when slot data is present', () => {
    expect(
      tourDateLacksCapacityForParty({
        paidGuestsThatDay: 8,
        dayCapacity: undefined,
        fallbackCapacity: 8,
        partySize: 2,
        paidBySlot: { '08:00': 8, '20:00': 0 },
        slotKey: (hm) => hm,
        departures: [
          { startTimeHm: '08:00', maxSpots: 8 },
          { startTimeHm: '20:00', maxSpots: 6 },
        ],
      })
    ).toBe(false);
    expect(
      tourDateLacksCapacityForParty({
        paidGuestsThatDay: 14,
        dayCapacity: undefined,
        fallbackCapacity: 8,
        partySize: 2,
        paidBySlot: { '08:00': 8, '20:00': 6 },
        slotKey: (hm) => hm,
        departures: [
          { startTimeHm: '08:00', maxSpots: 8 },
          { startTimeHm: '20:00', maxSpots: 6 },
        ],
      })
    ).toBe(true);
  });

  it('multi-departure day is sold out only when every departure is full', () => {
    const sold = tourSoldOutDates({
      paidByDay: { '2026-10-01': 8 },
      capByDay: new Map(),
      fallbackCapacity: 8,
      paidBySlot: {
        '2026-10-01|08:00': 8,
        '2026-10-01|20:00': 0,
      },
      slotKey: (day, hm) => `${day}|${hm}`,
      departuresForDay: () => [
        { startTimeHm: '08:00', maxSpots: 8 },
        { startTimeHm: '20:00', maxSpots: 6 },
      ],
    });
    expect(sold.has('2026-10-01')).toBe(false);
    const bothFull = tourSoldOutDates({
      paidByDay: { '2026-10-01': 14 },
      capByDay: new Map(),
      fallbackCapacity: 8,
      paidBySlot: {
        '2026-10-01|08:00': 8,
        '2026-10-01|20:00': 6,
      },
      slotKey: (day, hm) => `${day}|${hm}`,
      departuresForDay: () => [
        { startTimeHm: '08:00', maxSpots: 8 },
        { startTimeHm: '20:00', maxSpots: 6 },
      ],
    });
    expect(bothFull.has('2026-10-01')).toBe(true);
  });

  it('distinguishes started, cutoff, season, and fully booked calendar reasons', () => {
    const opt = option([true, true, true, true, true, true, true], '2026-12-19', '2027-04-15');
    opt.startTime = '18:30';
    opt.bookingCutoffHoursBeforeStart = 5;
    const started = tourDayAvailabilityReason({
      iso: '2026-12-21',
      todayIso: '2026-12-21',
      options: [opt],
      cutoffHoursBeforeStart: 5,
      timeZone: 'Europe/Helsinki',
      nowMs: Date.parse('2026-12-21T21:00:00.000Z'),
    });
    expect(started).toBe('departure_started');
    expect(formatTourDayAria('2026-12-21', 'started')).toMatch(/departure started/);

    const cutoff = tourDayAvailabilityReason({
      iso: '2026-12-22',
      todayIso: '2026-12-21',
      options: [opt],
      cutoffHoursBeforeStart: 5,
      timeZone: 'Europe/Helsinki',
      nowMs: Date.parse('2026-12-22T12:00:00.000Z'),
    });
    expect(cutoff).toBe('cutoff_passed');

    const season = tourDayAvailabilityReason({
      iso: '2027-04-16',
      todayIso: '2026-12-21',
      options: [opt],
      cutoffHoursBeforeStart: 5,
      timeZone: 'Europe/Helsinki',
      nowMs: Date.parse('2026-12-21T12:00:00.000Z'),
    });
    expect(season).toBe('outside_season');

    const full = tourDayAvailabilityReason({
      iso: '2026-12-22',
      todayIso: '2026-12-21',
      options: [opt],
      cutoffHoursBeforeStart: 5,
      timeZone: 'Europe/Helsinki',
      nowMs: Date.parse('2026-12-21T12:00:00.000Z'),
      paidByDay: { '2026-12-22': 16 },
      paidBySlot: { '2026-12-22|18:30': 16 },
      fallbackCapacity: 16,
      slotKey: (day, hm) => `${day}|${hm}`,
    });
    expect(full).toBe('fully_booked');
  });
});
