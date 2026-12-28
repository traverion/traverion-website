import { describe, expect, it } from 'vitest';
import type { TourPackage } from '../types/tour';
import {
  partnerHomeBookedCapacityLabel,
  partnerHomeDepartureCapacity,
  partnerHomeRemainingCapacity,
  partnerHomeRemainingCapacityLabel,
} from './partner-home-capacity';

const listing = {
  id: 'listing-1',
  title: 'Northern Lights',
  listingExtras: {
    bookingOptions: [
      {
        id: 'opt-1',
        name: 'Small group',
        priceUsd: 100,
        startTime: '20:00',
        duration: '3 hours',
        pickupPlace: 'Rovaniemi',
        minPersons: 1,
        maxPersons: 8,
        maxSpotsPerSlot: 8,
        optionInfo: '',
        weekdays: [true, true, true, true, true, true, true],
        availabilityDateFrom: '',
        availabilityDateTo: '',
      },
    ],
    slotOverrides: [{ date: '2026-12-29', startTimeHm: '20:00', capacity: 6 }],
  },
} as unknown as TourPackage;

describe('Partner Home departure capacity', () => {
  it('counts occupying participants against the departure capacity', () => {
    const capacity = partnerHomeDepartureCapacity({
      listing,
      booking: {
        listing_id: 'listing-1',
        booking_option_id: 'opt-1',
        booking_date: '2026-12-28',
        start_time: '20:00',
        guests: 1,
        status: 'confirmed',
        payment_status: 'paid',
      },
      bookings: [
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-28',
          start_time: '20:00',
          guests: 1,
          status: 'confirmed',
          payment_status: 'paid',
        },
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-28',
          start_time: '20:00',
          guests: 2,
          status: 'confirmed',
          payment_status: 'paid',
        },
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-28',
          start_time: '20:00',
          guests: 4,
          status: 'cancelled',
          payment_status: 'paid',
        },
      ],
    });
    expect(capacity).toEqual({ booked: 3, capacity: 8, status: 'open' });
    expect(partnerHomeBookedCapacityLabel(capacity)).toBe('3/8 booked');
    expect(partnerHomeRemainingCapacity({
      listing,
      booking: {
        listing_id: 'listing-1',
        booking_option_id: 'opt-1',
        booking_date: '2026-12-28',
        start_time: '20:00',
        guests: 1,
        status: 'confirmed',
        payment_status: 'paid',
      },
      bookings: [
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-28',
          start_time: '20:00',
          guests: 3,
          status: 'confirmed',
          payment_status: 'paid',
        },
      ],
    })).toBe(5);
    expect(partnerHomeRemainingCapacityLabel(0)).toBe('Full');
  });

  it('uses the date-specific slot capacity and marks a full departure', () => {
    const capacity = partnerHomeDepartureCapacity({
      listing,
      booking: {
        listing_id: 'listing-1',
        booking_option_id: 'opt-1',
        booking_date: '2026-12-29',
        start_time: '20:00',
        guests: 6,
        status: 'confirmed',
        payment_status: 'paid',
      },
      bookings: [
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-29',
          start_time: '20:00',
          guests: 6,
          status: 'confirmed',
          payment_status: 'paid',
        },
      ],
    });
    expect(capacity).toEqual({ booked: 6, capacity: 6, status: 'full' });
    expect(partnerHomeBookedCapacityLabel(capacity)).toBe('Full');
  });

  it('treats a closed availability day as full and reports missing capacity', () => {
    const closed = partnerHomeDepartureCapacity({
      listing,
      dayCapacity: 0,
      booking: {
        listing_id: 'listing-1',
        booking_option_id: 'opt-1',
        booking_date: '2026-12-28',
        start_time: '20:00',
        guests: 1,
        status: 'confirmed',
        payment_status: 'paid',
      },
      bookings: [
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-28',
          start_time: '20:00',
          guests: 1,
          status: 'confirmed',
          payment_status: 'paid',
        },
      ],
    });
    expect(closed.status).toBe('full');
    expect(partnerHomeBookedCapacityLabel(closed)).toBe('Full');

    const missing = partnerHomeDepartureCapacity({
      listing: { id: 'listing-2', title: 'Open tour', listingExtras: {} } as TourPackage,
      booking: {
        listing_id: 'listing-2',
        booking_date: '2026-12-28',
        start_time: '20:00',
        guests: 2,
        status: 'confirmed',
        payment_status: 'paid',
      },
      bookings: [
        {
          listing_id: 'listing-2',
          booking_date: '2026-12-28',
          start_time: '20:00',
          guests: 2,
          status: 'confirmed',
          payment_status: 'paid',
        },
      ],
    });
    expect(missing.status).toBe('unavailable');
    expect(partnerHomeBookedCapacityLabel(missing)).toBe('Capacity unavailable');
  });
});
