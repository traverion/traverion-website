import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListingBookingOption } from '../types/listingExtras';
import { normalizeListingBookingOption } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';
import { tourCheckoutOccupiedGuests } from './booking-hold';
import { tourBookableSellingDeparturesOnDate } from './booking-quote';
import { departureSlotSpotsLeft, partyMaxCappedByRemainingSpots } from './departure-slot-remaining';
import { optionCapacityForDepartureTime, tourSellingDeparturesOnDate } from './listing-option-schedules';
import { applySlotOverrideCapacity } from './listing-slot-overrides';
import {
  partnerUnifiedReopenTourDeparture,
  partnerUnifiedSaveTourDepartureWithListing,
  partnerUnifiedSetTourDayClosed,
  partnerUnifiedTourDeparturesForDay,
} from './partner-unified-day-edits';
import { tourDayAvailabilityReason, tourSoldOutDates } from './tour-calendar';
import { tourPublicAvailabilityRemaining } from './tour-check-availability';
import { tourPaidSlotKey } from '../data/supabase-availability';
import {
  tourDepartureRemainingSeats,
  tourDepartureSlotCapacity,
} from '../../supabase/functions/_shared/booking-quote.ts';

const upsertAvailability = vi.fn();
const deleteAvailability = vi.fn();
const updateListing = vi.fn();

vi.mock('../data/supabase-availability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/supabase-availability')>();
  return {
    ...actual,
    upsertAvailability: (...args: unknown[]) => upsertAvailability(...args),
    deleteAvailability: (...args: unknown[]) => deleteAvailability(...args),
  };
});

vi.mock('../data/supabase-listings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/supabase-listings')>();
  return {
    ...actual,
    updateListing: (...args: unknown[]) => updateListing(...args),
  };
});

const daily = [true, true, true, true, true, true, true];
const DATE = '2026-12-29';
const OTHER_DATE = '2026-12-30';
const TIME = '18:30';
const OTHER_TIME = '20:00';
const NOW = Date.parse('2026-12-28T12:00:00+02:00');

function option(): ListingBookingOption {
  return normalizeListingBookingOption(
    {
      id: 'opt-1',
      name: 'Standard',
      priceUsd: 100,
      startTime: TIME,
      duration: '3 hours',
      pickupPlace: 'Rovaniemi',
      minPersons: 1,
      maxPersons: 16,
      maxSpotsPerSlot: 16,
      optionInfo: '',
      weekdays: daily,
      availabilityDateFrom: '2026-12-01',
      availabilityDateTo: '2026-12-31',
      pricingMode: 'uniform',
      chargeModel: 'per_person',
      startMode: 'fixed',
      schedules: [
        {
          id: 'sch-1',
          name: 'December',
          availabilityDateFrom: '2026-12-01',
          availabilityDateTo: '2026-12-31',
          weekdays: daily,
          startTime: TIME,
          weekdayStartTimes: daily.map(() => [TIME, OTHER_TIME]),
          priceUsd: 100,
          minPersons: 1,
          maxPersons: 16,
          maxSpotsPerSlot: 16,
          status: 'ready',
        },
      ],
    },
    'opt-1'
  );
}

function listing(capacity?: number): TourPackage {
  return {
    id: 'listing-1',
    title: 'Override tour',
    listingExtras: {
      bookingOptions: [option()],
      slotOverrides:
        capacity == null
          ? []
          : [{ date: DATE, startTimeHm: TIME, capacity }],
    },
  } as unknown as TourPackage;
}

function remainingFor(capacity: number, booked: number, date = DATE, time = TIME): number | null {
  const extras = listing(capacity).listingExtras;
  const cap = optionCapacityForDepartureTime(option(), date, time, extras?.slotOverrides);
  if (!cap) return null;
  return departureSlotSpotsLeft({
    dayIso: date,
    startTimeHm: time,
    maxSpotsPerSlot: cap.maxSpotsPerSlot,
    maxPersonsFallback: cap.maxPersons,
    paidBySlot: { [tourPaidSlotKey(date, time)]: booked },
    paidByDay: { [date]: booked },
    fallbackDayCap: 16,
  });
}

function checkoutCapacity(capacity?: number, date = DATE, time = TIME): number | null {
  return tourDepartureSlotCapacity({
    listing_extras: listing(capacity).listingExtras,
    bookingDate: date,
    bookingOptionId: 'opt-1',
    startTime: time,
  });
}

function checkoutAllow(params: {
  capacity: number;
  occupied: number;
  guests: number;
}): boolean {
  return (
    tourDepartureRemainingSeats({
      slotMaxSpots: params.capacity,
      paidGuestsSlot: params.occupied,
    }) >= params.guests
  );
}

describe('authoritative tour departure capacity', () => {
  beforeEach(() => {
    upsertAvailability.mockReset();
    deleteAvailability.mockReset();
    updateListing.mockReset();
    upsertAvailability.mockResolvedValue({ success: true });
    deleteAvailability.mockResolvedValue({ success: true });
  });

  it('keeps schedule capacity 16 with 1 booked as 15 remaining', () => {
    expect(remainingFor(16, 1)).toBe(15);
    expect(optionCapacityForDepartureTime(option(), DATE, TIME)?.maxSpotsPerSlot).toBe(16);
    expect(checkoutCapacity()).toBe(16);
    expect(partyMaxCappedByRemainingSpots(16, remainingFor(16, 1))).toBe(15);
  });

  it('uses override capacity 14 with 1 booked as 13 remaining', () => {
    expect(applySlotOverrideCapacity(16, DATE, TIME, listing(14).listingExtras?.slotOverrides)).toBe(14);
    expect(optionCapacityForDepartureTime(option(), DATE, TIME, listing(14).listingExtras?.slotOverrides)?.maxSpotsPerSlot).toBe(14);
    expect(tourSellingDeparturesOnDate([option()], DATE, listing(14).listingExtras?.slotOverrides).find((d) => d.startTime === TIME)?.maxSpotsPerSlot).toBe(14);
    expect(
      tourBookableSellingDeparturesOnDate([option()], DATE, {
        slotOverrides: listing(14).listingExtras?.slotOverrides,
        nowMs: NOW,
        timeZone: 'Europe/Helsinki',
      }).find((d) => d.startTime === TIME)?.maxSpotsPerSlot
    ).toBe(14);
    expect(remainingFor(14, 1)).toBe(13);
    expect(checkoutCapacity(14)).toBe(14);
    expect(partyMaxCappedByRemainingSpots(16, remainingFor(14, 1))).toBe(13);
    const calendar = partnerUnifiedTourDeparturesForDay({
      listing: listing(14),
      iso: DATE,
      bookings: [
        {
          listing_id: 'listing-1',
          booking_date: DATE,
          start_time: TIME,
          guests: 1,
          status: 'confirmed',
          payment_status: 'paid',
        },
      ],
    });
    expect(calendar.find((d) => d.startTimeHm === TIME)).toMatchObject({
      capacity: 14,
      occupying: 1,
      remaining: 13,
    });
  });

  it('marks capacity 1 with 1 booked as sold out', () => {
    expect(remainingFor(1, 1)).toBe(0);
    expect(partyMaxCappedByRemainingSpots(16, remainingFor(1, 1))).toBe(0);
    expect(
      tourPublicAvailabilityRemaining({
        date: DATE,
        guests: 1,
        dayCapacityOverride: null,
        paidGuestsDay: 1,
        fallbackDayCapacity: 16,
        startTimeHm: TIME,
        slotMaxSpots: 1,
        paidGuestsSlot: 1,
      }).available
    ).toBe(false);
    const soldOut = tourSoldOutDates({
      paidByDay: { [DATE]: 1 },
      paidBySlot: { [tourPaidSlotKey(DATE, TIME)]: 1 },
      capByDay: new Map(),
      fallbackCapacity: 16,
      slotKey: tourPaidSlotKey,
      extraDays: [DATE],
      departuresForDay: () => [{ startTimeHm: TIME, maxSpots: 1 }],
    });
    expect(soldOut.has(DATE)).toBe(true);
  });

  it('treats capacity 0 as a closed departure', () => {
    expect(remainingFor(0, 0)).toBe(0);
    expect(checkoutCapacity(0)).toBe(0);
    expect(
      tourPublicAvailabilityRemaining({
        date: DATE,
        guests: 1,
        dayCapacityOverride: null,
        paidGuestsDay: 0,
        fallbackDayCapacity: 16,
        startTimeHm: TIME,
        slotMaxSpots: 0,
        paidGuestsSlot: 0,
      })
    ).toMatchObject({ remaining: 0, available: false, scope: 'departure' });
    expect(
      tourDayAvailabilityReason({
        iso: DATE,
        todayIso: '2026-12-28',
        options: [option()],
        slotOverrides: listing(0).listingExtras?.slotOverrides,
        paidByDay: { [DATE]: 0 },
        paidBySlot: { [tourPaidSlotKey(DATE, TIME)]: 0, [tourPaidSlotKey(DATE, OTHER_TIME)]: 0 },
        slotKey: tourPaidSlotKey,
        nowMs: NOW,
        timeZone: 'Europe/Helsinki',
      })
    ).toBe('available');
    expect(remainingFor(0, 0, DATE, OTHER_TIME)).toBe(16);
  });

  it('releases inventory after a checkout reservation expires', () => {
    const liveHold = {
      id: 'hold-live',
      booking_date: DATE,
      guests: 1,
      status: 'pending',
      payment_status: 'pending',
      hold_expires_at: '2026-12-28T13:00:00+02:00',
      start_time: '18:30:00',
      purchase_snapshot: { startTimeHm: TIME },
    };
    const expiredHold = {
      ...liveHold,
      id: 'hold-expired',
      hold_expires_at: '2026-12-28T11:00:00+02:00',
    };
    expect(tourCheckoutOccupiedGuests([liveHold], DATE, null, NOW, TIME)).toBe(1);
    expect(tourCheckoutOccupiedGuests([expiredHold], DATE, null, NOW, TIME)).toBe(0);
    expect(checkoutAllow({ capacity: 14, occupied: 1, guests: 13 })).toBe(true);
    expect(checkoutAllow({ capacity: 14, occupied: 0, guests: 14 })).toBe(true);
  });

  it('blocks a second reservation from overselling the last remaining seats', () => {
    const confirmed = {
      id: 'paid-1',
      booking_date: DATE,
      guests: 1,
      status: 'confirmed',
      payment_status: 'paid',
      start_time: '18:30:00',
      purchase_snapshot: { startTimeHm: TIME },
    };
    const occupied = tourCheckoutOccupiedGuests([confirmed], DATE, null, NOW, TIME);
    expect(occupied).toBe(1);
    expect(checkoutCapacity(14)).toBe(14);
    expect(checkoutAllow({ capacity: 14, occupied, guests: 13 })).toBe(true);
    expect(checkoutAllow({ capacity: 14, occupied, guests: 14 })).toBe(false);
    const lastSeatHold = {
      id: 'hold-last',
      booking_date: DATE,
      guests: 1,
      status: 'pending',
      payment_status: 'pending',
      hold_expires_at: '2026-12-28T13:00:00+02:00',
      start_time: '18:30:00',
      purchase_snapshot: { startTimeHm: TIME },
    };
    const occupiedAfterHold = tourCheckoutOccupiedGuests(
      [{ ...confirmed, guests: 13 }, lastSeatHold],
      DATE,
      null,
      NOW,
      TIME
    );
    expect(occupiedAfterHold).toBe(14);
    expect(checkoutAllow({ capacity: 14, occupied: occupiedAfterHold, guests: 1 })).toBe(false);
  });

  it('leaves unrelated departures unchanged', () => {
    const overrides = listing(14).listingExtras?.slotOverrides;
    expect(optionCapacityForDepartureTime(option(), DATE, OTHER_TIME, overrides)?.maxSpotsPerSlot).toBe(16);
    expect(optionCapacityForDepartureTime(option(), OTHER_DATE, TIME, overrides)?.maxSpotsPerSlot).toBe(16);
    expect(remainingFor(14, 0, DATE, OTHER_TIME)).toBe(16);
    expect(remainingFor(14, 0, OTHER_DATE, TIME)).toBe(16);
    expect(checkoutCapacity(14, DATE, OTHER_TIME)).toBe(16);
    expect(checkoutCapacity(14, OTHER_DATE, TIME)).toBe(16);
    const calendar = partnerUnifiedTourDeparturesForDay({
      listing: listing(14),
      iso: DATE,
      bookings: [],
    });
    expect(calendar.find((d) => d.startTimeHm === OTHER_TIME)?.capacity).toBe(16);
    expect(calendar.find((d) => d.startTimeHm === TIME)?.capacity).toBe(14);
  });

  it('does not change an existing confirmed booking while remaining seats are recalculated', () => {
    const existing = {
      id: 'existing-paid',
      booking_date: DATE,
      guests: 1,
      status: 'confirmed',
      payment_status: 'paid',
      start_time: '18:30:00',
      purchase_snapshot: { startTimeHm: TIME, guests: 1 },
    };
    const before = { ...existing };
    expect(remainingFor(14, existing.guests)).toBe(13);
    expect(tourCheckoutOccupiedGuests([existing], DATE, null, NOW, TIME)).toBe(1);
    expect(existing).toEqual(before);
  });

  it('rejects capacity below committed inventory', async () => {
    const result = await partnerUnifiedSaveTourDepartureWithListing({
      listing: listing(14),
      iso: DATE,
      startTimeHm: TIME,
      capacity: 1,
      cutoffHours: 0,
      occupying: 2,
      scheduleCapacity: 16,
      baselineCutoffHours: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Cannot set capacity below 2 confirmed guests/);
    expect(updateListing).not.toHaveBeenCalled();
  });

  it('preserves capacity overrides when a day is blocked and unblocked', async () => {
    const extras = listing(14).listingExtras;
    await partnerUnifiedSetTourDayClosed({ listingId: 'listing-1', iso: DATE, closed: true });
    await partnerUnifiedSetTourDayClosed({ listingId: 'listing-1', iso: DATE, closed: false });
    expect(upsertAvailability).toHaveBeenCalledWith('listing-1', [
      { available_date: DATE, capacity: 0 },
    ]);
    expect(deleteAvailability).toHaveBeenCalledWith('listing-1', DATE);
    expect(updateListing).not.toHaveBeenCalled();
    expect(extras?.slotOverrides).toEqual([{ date: DATE, startTimeHm: TIME, capacity: 14 }]);
    expect(optionCapacityForDepartureTime(option(), DATE, TIME, extras?.slotOverrides)?.maxSpotsPerSlot).toBe(14);
  });

  it('persists a zero-capacity closed departure and does not clamp it back to 1', async () => {
    updateListing.mockImplementation(async (_id: string, next: TourPackage) => ({ ok: true, tour: next }));
    const result = await partnerUnifiedSaveTourDepartureWithListing({
      listing: listing(),
      iso: DATE,
      startTimeHm: TIME,
      capacity: 0,
      cutoffHours: 0,
      occupying: 0,
      scheduleCapacity: 16,
      baselineCutoffHours: 0,
    });
    expect(result.ok).toBe(true);
    expect(updateListing).toHaveBeenCalled();
    const saved = updateListing.mock.calls[0]?.[1] as TourPackage;
    expect(saved.listingExtras?.slotOverrides).toEqual([
      { date: DATE, startTimeHm: TIME, capacity: 0 },
    ]);
    expect(remainingFor(0, 0)).toBe(0);
  });

  it('does not silently reopen a cancelled departure when only cutoff is saved', async () => {
    updateListing.mockImplementation(async (_id: string, next: TourPackage) => ({ ok: true, tour: next }));
    const result = await partnerUnifiedSaveTourDepartureWithListing({
      listing: listing(0),
      iso: DATE,
      startTimeHm: TIME,
      capacity: 0,
      cutoffHours: 4,
      occupying: 0,
      scheduleCapacity: 16,
      baselineCutoffHours: 0,
    });
    expect(result.ok).toBe(true);
    const saved = updateListing.mock.calls[0]?.[1] as TourPackage;
    expect(saved.listingExtras?.slotOverrides).toEqual([
      { date: DATE, startTimeHm: TIME, capacity: 0, cutoffHours: 4 },
    ]);
  });

  it('reopens a closed departure only with valid schedule capacity', async () => {
    updateListing.mockImplementation(async (_id: string, next: TourPackage) => ({ ok: true, tour: next }));
    const result = await partnerUnifiedReopenTourDeparture({
      listing: listing(0),
      iso: DATE,
      startTimeHm: TIME,
      occupying: 0,
      scheduleCapacity: 16,
      cutoffHours: 0,
      baselineCutoffHours: 0,
    });
    expect(result.ok).toBe(true);
    const saved = updateListing.mock.calls[0]?.[1] as TourPackage;
    expect(saved.listingExtras?.slotOverrides ?? []).toEqual([]);
    expect(remainingFor(16, 0)).toBe(16);
  });

  it('keeps checkout reservation on the shared slot-capacity helper', () => {
    const checkout = readFileSync(
      resolve(process.cwd(), 'supabase/functions/create-booking-checkout-session/index.ts'),
      'utf8'
    );
    expect(checkout).toContain('tourDepartureSlotCapacity({');
    expect(checkout).toContain('tourDepartureRemainingSeats({');
    expect(checkout).toContain('Not enough capacity left for this departure.');
  });
});
