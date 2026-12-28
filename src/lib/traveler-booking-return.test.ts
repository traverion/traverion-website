import { describe, expect, it } from 'vitest';
import {
  readTravelerBookingReturnFromSearch,
  travelerBookingReturnHref,
  travelerLoginHrefForBookingReturn,
} from './traveler-booking-return';

const bookingId = '440c9d45-7191-4697-8431-c9a8922603b7';

describe('traveler booking return destination', () => {
  it('reads the email conversation link and rebuilds it after login', () => {
    const state = readTravelerBookingReturnFromSearch(`?booking=${bookingId}&tab=messages`);
    expect(state).toEqual({ bookingId, tab: 'messages' });
    expect(travelerBookingReturnHref(state!)).toBe(`/bookings?booking=${bookingId}&tab=messages`);
    expect(travelerLoginHrefForBookingReturn(state)).toBe(
      `/log-in?next=bookings&booking=${bookingId}&tab=messages`
    );
  });

  it('ignores a missing or invalid booking id', () => {
    expect(readTravelerBookingReturnFromSearch('?tab=messages')).toBeNull();
    expect(readTravelerBookingReturnFromSearch('?booking=not-a-uuid&tab=messages')).toBeNull();
  });
});
