import { describe, expect, it } from 'vitest';
import {
  checkoutSummaryPickupAddress,
  haversineKm,
  notesWithVerifiedPickup,
  pickupAreaFromOption,
  restoredPickupForOption,
  travelerPickupAllowed,
  pickupPlaceIsPrecise,
  PICKUP_OUTSIDE_AREA_MESSAGE,
  PICKUP_PRECISE_LOCATION_MESSAGE,
} from './pickup-area';

const rovaniemi = { lat: 66.5039, lng: 25.7294 };

describe('pickup area', () => {
  it('measures a short distance inside Rovaniemi', () => {
    const km = haversineKm(rovaniemi, { lat: 66.51, lng: 25.74 });
    expect(km).toBeGreaterThan(0.4);
    expect(km).toBeLessThan(2);
  });

  it('does not treat a name-only pickup place as a center', () => {
    expect(
      pickupAreaFromOption({
        fulfillment: 'pickup',
        pickupPlace: 'Arctic City',
      })
    ).toBeNull();
  });

  it('uses the same 50 metre tolerance on the 19 km boundary', () => {
    const area = pickupAreaFromOption({
      fulfillment: 'pickup',
      pickupPlace: 'Rovaniemi',
      pickupCenterLat: rovaniemi.lat,
      pickupCenterLng: rovaniemi.lng,
      pickupRadiusKm: 19,
      pickupPlaceId: 'center',
    });
    const northOf = (km: number) => ({ lat: rovaniemi.lat + km / 111.195, lng: rovaniemi.lng });
    const point = (km: number, id: string) => ({
      ...northOf(km),
      placeId: id,
      formattedAddress: `Koskikatu 1, 96200 Rovaniemi`,
      name: id,
    });
    const insideKm = haversineKm(rovaniemi, northOf(18.9));
    const edgeKm = haversineKm(rovaniemi, northOf(19.04));
    const outsideKm = haversineKm(rovaniemi, northOf(19.2));
    expect(insideKm).toBeLessThan(19);
    expect(edgeKm).toBeGreaterThan(19);
    expect(edgeKm).toBeLessThan(19.05);
    expect(outsideKm).toBeGreaterThan(19.05);
    expect(travelerPickupAllowed({ fulfillment: 'pickup', area, point: point(18.9, 'inside') }).ok).toBe(true);
    expect(travelerPickupAllowed({ fulfillment: 'pickup', area, point: point(19.04, 'edge') }).ok).toBe(true);
    const rejected = travelerPickupAllowed({ fulfillment: 'pickup', area, point: point(19.2, 'outside') });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error).toBe(PICKUP_OUTSIDE_AREA_MESSAGE);
    const deferred = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: null,
      deferLocation: true,
    });
    expect(deferred).toEqual({ ok: true, address: null, deferred: true });
    const manipulated = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        lat: rovaniemi.lat,
        lng: rovaniemi.lng,
        placeId: 'fake-place',
        formattedAddress: 'Mannerheimintie 1, Helsinki',
        name: 'Helsinki Central',
      },
    });
    expect(manipulated.ok).toBe(true);
  });

  it('accepts a point inside the radius and rejects one outside', () => {
    const area = pickupAreaFromOption({
      fulfillment: 'pickup',
      pickupPlace: 'Rovaniemi city center',
      pickupCenterLat: rovaniemi.lat,
      pickupCenterLng: rovaniemi.lng,
      pickupRadiusKm: 15,
      pickupPlaceId: 'center-1',
    });
    expect(area).not.toBeNull();
    const inside = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        ...{ lat: 66.51, lng: 25.74 },
        placeId: 'hotel-1',
        formattedAddress: 'Apukka Resort, Rovaniemi',
        name: 'Apukka Resort',
      },
    });
    expect(inside.ok).toBe(true);
    const outside = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        lat: 60.17,
        lng: 24.94,
        placeId: 'helsinki',
        formattedAddress: 'Mannerheimintie 1, 00100 Helsinki, Finland',
        name: 'Helsinki Central Railway Station',
      },
    });
    expect(outside.ok).toBe(false);
    if (!outside.ok) expect(outside.error).toBe(PICKUP_OUTSIDE_AREA_MESSAGE);
  });

  it('replaces a typed place of stay with the verified address', () => {
    expect(notesWithVerifiedPickup('Place of stay: Arctic city\n\nWindow seat', 'Apukka Resort, Rovaniemi')).toBe(
      'Place of stay: Apukka Resort, Rovaniemi\n\nWindow seat'
    );
  });

  it('accepts a street number or a hotel and rejects cities, postal codes and streets without a number', () => {
    const area = pickupAreaFromOption({
      fulfillment: 'pickup',
      pickupPlace: 'Rovaniemi',
      pickupCenterLat: rovaniemi.lat,
      pickupCenterLng: rovaniemi.lng,
      pickupRadiusKm: 15,
      pickupPlaceId: 'center',
    });
    const street = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        ...rovaniemi,
        placeId: 'street-1',
        formattedAddress: 'Koskikatu 1, 96200 Rovaniemi, Finland',
        name: 'Koskikatu 1',
        types: ['street_address'],
        addressComponents: [
          { longText: '1', types: ['street_number'] },
          { longText: 'Koskikatu', types: ['route'] },
        ],
      },
    });
    expect(street.ok).toBe(true);
    const hotel = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        ...rovaniemi,
        placeId: 'hotel-2',
        formattedAddress: 'Koskikatu 4, 96200 Rovaniemi, Finland',
        name: 'Santa Claus Hotel',
        types: ['lodging', 'establishment', 'point_of_interest'],
        primaryType: 'lodging',
      },
    });
    expect(hotel.ok).toBe(true);
    expect(pickupPlaceIsPrecise({ name: 'Rovaniemi', formattedAddress: 'Rovaniemi, Finland', types: ['locality', 'political'] })).toBe(false);
    expect(pickupPlaceIsPrecise({ name: '96200', formattedAddress: '96200 Rovaniemi, Finland', types: ['postal_code'] })).toBe(false);
    expect(
      pickupPlaceIsPrecise({
        name: 'Koskikatu',
        formattedAddress: 'Koskikatu, Rovaniemi, Finland',
        types: ['route'],
        addressComponents: [{ longText: 'Koskikatu', types: ['route'] }],
      })
    ).toBe(false);
    const city = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        ...rovaniemi,
        placeId: 'city-1',
        formattedAddress: 'Rovaniemi, Finland',
        name: 'Rovaniemi',
        types: ['locality', 'political'],
        primaryType: 'locality',
      },
    });
    expect(city.ok).toBe(false);
    if (!city.ok) expect(city.error).toBe(PICKUP_PRECISE_LOCATION_MESSAGE);
    const postal = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        ...rovaniemi,
        placeId: 'postal-1',
        formattedAddress: '96200 Rovaniemi, Finland',
        name: '96200',
        types: ['postal_code'],
        primaryType: 'postal_code',
      },
    });
    expect(postal.ok).toBe(false);
    if (!postal.ok) expect(postal.error).toBe(PICKUP_PRECISE_LOCATION_MESSAGE);
    const streetOnly = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: {
        ...rovaniemi,
        placeId: 'route-1',
        formattedAddress: 'Koskikatu, Rovaniemi, Finland',
        name: 'Koskikatu',
        types: ['route'],
        primaryType: 'route',
      },
    });
    expect(streetOnly.ok).toBe(false);
    if (!streetOnly.ok) expect(streetOnly.error).toBe(PICKUP_PRECISE_LOCATION_MESSAGE);
  });

  it('does not accept free text without a place id', () => {
    const area = pickupAreaFromOption({
      fulfillment: 'pickup',
      pickupCenterLat: rovaniemi.lat,
      pickupCenterLng: rovaniemi.lng,
      pickupRadiusKm: 15,
    });
    const result = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: { lat: rovaniemi.lat, lng: rovaniemi.lng, placeId: '', formattedAddress: 'Arctic City', name: '' },
    });
    expect(result.ok).toBe(false);
  });

  it('hides a leftover pickup address when the option has no area', () => {
    const leftover = {
      lat: 66.5783616,
      lng: 26.0153995,
      placeId: 'ChIJ-example',
      formattedAddress: 'Apukka Resort, Tutkijantie 28, Rovaniemi',
      name: 'Apukka Resort',
    };
    expect(
      checkoutSummaryPickupAddress({
        fulfillment: 'pickup',
        area: pickupAreaFromOption({ fulfillment: 'pickup', pickupPlace: 'Arctic city' }),
        point: leftover,
      })
    ).toBe('');
    expect(
      checkoutSummaryPickupAddress({
        fulfillment: 'pickup',
        area: pickupAreaFromOption({
          fulfillment: 'pickup',
          pickupPlace: 'Rovaniemi city center',
          pickupCenterLat: rovaniemi.lat,
          pickupCenterLng: rovaniemi.lng,
          pickupRadiusKm: 25,
        }),
        point: leftover,
      })
    ).toBe(leftover.formattedAddress);
    expect(
      checkoutSummaryPickupAddress({
        fulfillment: 'pickup',
        area: pickupAreaFromOption({
          fulfillment: 'pickup',
          pickupCenterLat: rovaniemi.lat,
          pickupCenterLng: rovaniemi.lng,
          pickupRadiusKm: 25,
        }),
        point: null,
      })
    ).toBe('');
  });

  it('drops a saved address that the current option cannot accept', () => {
    const draft = {
      placeOfStay: 'Apukka Resort, Tutkijantie 28, Rovaniemi',
      travelerPickup: {
        lat: 66.5783616,
        lng: 26.0153995,
        placeId: 'ChIJ-example',
        formattedAddress: 'Apukka Resort, Tutkijantie 28, Rovaniemi',
        name: 'Apukka Resort',
      },
    };
    expect(
      restoredPickupForOption({ fulfillment: 'pickup', pickupPlace: 'Arctic city' }, draft)
    ).toEqual({ address: '', point: null });
    expect(restoredPickupForOption(null, draft).address).toBe(draft.placeOfStay);
  });
});
