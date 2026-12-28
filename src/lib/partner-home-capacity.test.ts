import { describe, expect, it } from 'vitest';
import type { TourPackage } from '../types/tour';
import {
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
  },
} as unknown as TourPackage;

describe('Partner Home remaining capacity', () => {
  it('subtracts occupying guests from the departure capacity', () => {
    const remaining = partnerHomeRemainingCapacity({
      listing,
      booking: {
        listing_id: 'listing-1',
        booking_option_id: 'opt-1',
        booking_date: '2026-12-29',
        start_time: '20:00',
        guests: 1,
        status: 'confirmed',
        payment_status: 'paid',
      },
      bookings: [
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-29',
          start_time: '20:00',
          guests: 1,
          status: 'confirmed',
          payment_status: 'paid',
        },
        {
          listing_id: 'listing-1',
          booking_option_id: 'opt-1',
          booking_date: '2026-12-29',
          start_time: '20:00',
          guests: 2,
          status: 'confirmed',
          payment_status: 'paid',
        },
      ],
    });
    expect(remaining).toBe(5);
    expect(partnerHomeRemainingCapacityLabel(remaining)).toBe('5 left');
    expect(partnerHomeRemainingCapacityLabel(0)).toBe('Fully booked');
  });
});
