import { describe, expect, it } from 'vitest';
import { parsePathname } from './appRouting';
import {
  readTravelerBookingIdFromPath,
  readTravelerBookingIdFromSearch,
  travelerBookingDetailPath,
  travelerBookingMapsHref,
} from './traveler-booking-route';

const ID = 'a1b2c3d4-e5f6-4789-a012-3456789abcde';

describe('traveler booking detail routes', () => {
  it('parses /bookings/:uuid as the dedicated booking page', () => {
    expect(parsePathname(`/bookings/${ID}`)).toEqual({
      page: 'booking-detail',
      destinationSlug: ID,
    });
    expect(parsePathname(`/bookings/${ID}/`).destinationSlug).toBe(ID);
    expect(parsePathname(`/trips/${ID}`).page).toBe('booking-detail');
  });

  it('keeps /bookings as the list and rejects a non-uuid booking path', () => {
    expect(parsePathname('/bookings').page).toBe('bookings');
    expect(parsePathname('/bookings/not-a-booking').page).toBe('not-found');
  });

  it('reads canonical path and legacy query booking ids', () => {
    expect(readTravelerBookingIdFromPath(`/bookings/${ID}`)).toBe(ID);
    expect(readTravelerBookingIdFromSearch(`?booking=${ID}`)).toBe(ID);
    expect(readTravelerBookingIdFromSearch('?booking=nope')).toBeNull();
    expect(travelerBookingDetailPath(ID, 'pickup')).toBe(`/bookings/${ID}#pickup`);
  });

  it('builds map links only for a real location', () => {
    expect(travelerBookingMapsHref({ query: 'Arctic City Hotel' })).toContain('Arctic');
    expect(travelerBookingMapsHref({ query: 'x' })).toBeNull();
    expect(travelerBookingMapsHref({ lat: 66.5, lng: 25.7 })).toContain('66.5');
  });
});
