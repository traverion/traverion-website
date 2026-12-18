import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { quoteStayNights } from './booking-quote';
import {
  roomsOccupiedForType,
  stayNightRangesOverlap,
  stayRoomInventoryDecision,
  type StayRoomType,
} from './stay-room-inventory';
import { quoteListingBooking } from '../../supabase/functions/_shared/booking-quote.ts';

const DOUBLE: StayRoomType = {
  id: 'double',
  name: 'Double',
  quantity: 2,
  maxGuests: 2,
  nightlyPrice: 90,
};
const FAMILY: StayRoomType = {
  id: 'family',
  name: 'Family',
  quantity: 1,
  maxGuests: 4,
  nightlyPrice: 140,
};

function stayTour(options: StayRoomType[]) {
  return {
    id: 'stay-1',
    title: 'Lake house',
    status: 'published' as const,
    price: { startingFrom: 0, currency: 'EUR' },
    listingExtras: {
      inventoryFamily: 'stay' as const,
      departureTimezone: 'Europe/Helsinki',
      stay: {
        accommodationMode: 'multi' as const,
        nightlyPriceUsd: 999,
        maxGuests: 99,
        minNights: 1,
        checkInTime: '15:00',
        options,
      },
      bookingOptions: [],
    },
  };
}

describe('stay room inventory', () => {
  it('treats nights as half-open and ignores a different room type', () => {
    expect(stayNightRangesOverlap('2026-07-01', '2026-07-03', '2026-07-03', '2026-07-05')).toBe(false);
    expect(stayNightRangesOverlap('2026-07-01', '2026-07-04', '2026-07-03', '2026-07-05')).toBe(true);
    const reservations = [
      { roomTypeId: 'family', checkIn: '2026-07-01', checkOut: '2026-07-04', rooms: 1 },
    ];
    expect(roomsOccupiedForType('double', '2026-07-01', '2026-07-03', reservations)).toBe(0);
    expect(roomsOccupiedForType('family', '2026-07-02', '2026-07-03', reservations)).toBe(1);
  });

  it('protects the last room and a larger party than the room allows', () => {
    const reservations = [
      { roomTypeId: 'double', checkIn: '2026-07-10', checkOut: '2026-07-12', rooms: 1 },
      { roomTypeId: 'double', checkIn: '2026-07-11', checkOut: '2026-07-13', rooms: 1 },
    ];
    const full = stayRoomInventoryDecision({
      room: DOUBLE,
      checkIn: '2026-07-11',
      checkOut: '2026-07-12',
      guests: 2,
      reservations,
    });
    expect(full.ok).toBe(false);
    const adjacent = stayRoomInventoryDecision({
      room: DOUBLE,
      checkIn: '2026-07-13',
      checkOut: '2026-07-15',
      guests: 2,
      reservations,
    });
    expect(adjacent).toEqual({ ok: true, remaining: 1 });
    const party = stayRoomInventoryDecision({
      room: DOUBLE,
      checkIn: '2026-07-20',
      checkOut: '2026-07-22',
      guests: 3,
    });
    expect(party.ok).toBe(false);
    if (!party.ok) expect(party.code).toBe('party');
  });

  it('prices only the selected room and refuses an overlapping reservation of that room', () => {
    const tour = stayTour([DOUBLE, FAMILY]);
    const missing = quoteStayNights({
      tour,
      checkIn: '2026-08-01',
      checkOut: '2026-08-04',
      guests: 2,
      todayIso: '2026-07-01',
      nowMs: Date.parse('2026-07-01T08:00:00.000Z'),
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/choose a room type/i);

    const priced = quoteStayNights({
      tour,
      checkIn: '2026-08-01',
      checkOut: '2026-08-04',
      guests: 2,
      todayIso: '2026-07-01',
      nowMs: Date.parse('2026-07-01T08:00:00.000Z'),
      roomTypeId: 'family',
      roomReservations: [{ roomTypeId: 'double', checkIn: '2026-08-01', checkOut: '2026-08-04' }],
    });
    expect(priced.ok).toBe(true);
    if (priced.ok) {
      expect(priced.optionId).toBe('family');
      expect(priced.nightlyPrice).toBe(140);
      expect(priced.totalAmount).toBe(420);
    }

    const taken = quoteStayNights({
      tour,
      checkIn: '2026-08-02',
      checkOut: '2026-08-03',
      guests: 2,
      todayIso: '2026-07-01',
      nowMs: Date.parse('2026-07-01T08:00:00.000Z'),
      roomTypeId: 'family',
      roomReservations: [{ roomTypeId: 'family', checkIn: '2026-08-01', checkOut: '2026-08-04' }],
    });
    expect(taken.ok).toBe(false);
  });

  it('uses the same room decision on the checkout quote', () => {
    const clock = Date.parse('2026-07-01T08:00:00.000Z');
    const listing = {
      status: 'published',
      price_starting_from: 0,
      price_currency: 'EUR',
      listing_extras: {
        inventoryFamily: 'stay',
        departureTimezone: 'Europe/Helsinki',
        stay: {
          accommodationMode: 'multi',
          nightlyPriceUsd: 999,
          maxGuests: 99,
          minNights: 1,
          checkInTime: '15:00',
          options: [DOUBLE, FAMILY],
        },
      },
      group_size: null,
    };
    const open = quoteListingBooking({
      listing,
      discounts: [],
      bookingDate: '2026-08-01',
      checkoutDate: '2026-08-03',
      guests: 4,
      bookingOptionId: 'family',
      todayIso: '2026-07-01',
      nowMs: clock,
    });
    expect(open.ok).toBe(true);
    if (open.ok) {
      expect(open.optionId).toBe('family');
      expect(open.totalAmount).toBe(280);
    }
    const blocked = quoteListingBooking({
      listing,
      discounts: [],
      bookingDate: '2026-08-01',
      checkoutDate: '2026-08-03',
      guests: 2,
      bookingOptionId: 'family',
      todayIso: '2026-07-01',
      nowMs: clock,
      stayRoomReservations: [{ roomTypeId: 'family', checkIn: '2026-08-01', checkOut: '2026-08-02' }],
    });
    expect(blocked.ok).toBe(false);
  });

  it('keeps the edge inventory helper identical to the client helper', () => {
    const client = readFileSync(new URL('./stay-room-inventory.ts', import.meta.url), 'utf8');
    const edge = readFileSync(
      new URL('../../supabase/functions/_shared/stay-room-inventory.ts', import.meta.url),
      'utf8',
    );
    expect(edge).toBe(client);
  });
});
