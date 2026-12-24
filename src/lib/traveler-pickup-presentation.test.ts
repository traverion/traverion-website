import { describe, expect, it } from 'vitest';
import { travelerPickupPresentation } from './traveler-pickup-presentation';

const pickupSnap = {
  listingTitle: 'Audit tour',
  capturedAt: '2026-12-01T00:00:00.000Z',
  fulfillment: 'pickup' as const,
  travelerPickupDeferred: true,
};

describe('traveler pickup presentation', () => {
  it('keeps a deferred pickup unconfirmed until a place is saved', () => {
    const shown = travelerPickupPresentation({
      purchaseSnapshot: pickupSnap,
      specialRequests: '',
    });
    expect(shown.kind).toBe('deferred');
    expect(shown.value).toBe('Pickup location to be confirmed.');
    expect(shown.directionsQuery).toBeNull();
  });

  it('treats a saved place of stay as unverified and does not offer directions', () => {
    const shown = travelerPickupPresentation({
      purchaseSnapshot: pickupSnap,
      specialRequests: 'Place of stay: Arctic Hotel',
    });
    expect(shown.kind).toBe('place_of_stay');
    expect(shown.heading).toBe('Place of stay');
    expect(shown.value).toBe('Arctic Hotel');
    expect(shown.detail).toMatch(/not a verified pickup address/i);
    expect(shown.directionsQuery).toBeNull();
  });

  it('shows a verified pickup address only when a Place ID was stored', () => {
    const shown = travelerPickupPresentation({
      purchaseSnapshot: {
        ...pickupSnap,
        travelerPickupDeferred: false,
        travelerPickupAddress: 'Koskikatu 1, Rovaniemi',
        travelerPickupPlaceId: 'place-1',
      },
    });
    expect(shown.kind).toBe('verified_pickup');
    expect(shown.value).toBe('Koskikatu 1, Rovaniemi');
    expect(shown.directionsQuery).toBe('Koskikatu 1, Rovaniemi');
  });

  it('does not treat a snapshot address without a Place ID as verified', () => {
    const shown = travelerPickupPresentation({
      purchaseSnapshot: {
        ...pickupSnap,
        travelerPickupAddress: 'Typed hotel',
        travelerPickupPlaceId: '',
      },
      specialRequests: 'Place of stay: Typed hotel',
    });
    expect(shown.kind).toBe('place_of_stay');
    expect(shown.directionsQuery).toBeNull();
  });
});
