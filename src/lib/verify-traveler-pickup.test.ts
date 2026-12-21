import { describe, expect, it } from 'vitest';
import { travelerPickupAllowed } from '../../supabase/functions/_shared/pickup-area';
import {
  pickupPlaceIdFromClient,
  verifyPickupPlace,
} from '../../supabase/functions/_shared/verify-traveler-pickup';

const area = { lat: 66.5039478, lng: 25.7293905, radiusKm: 19, placeName: 'Rovaniemi' };

function googleResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('authoritative pickup verification', () => {
  it('reads only the place id from the client payload', () => {
    expect(
      pickupPlaceIdFromClient({
        placeId: 'ChIJrovaniemi123',
        formattedAddress: 'Helsinki Central',
        lat: 66.5,
        lng: 25.7,
      })
    ).toBe('ChIJrovaniemi123');
    expect(pickupPlaceIdFromClient({ placeId: 'short' })).toBeNull();
    expect(pickupPlaceIdFromClient({ formattedAddress: 'Rovaniemi' })).toBeNull();
  });

  it('stores the Google address and coordinates, not the client ones', async () => {
    let calls = 0;
    const verified = await verifyPickupPlace('ChIJinsideArea01', {
      apiKey: 'server-key',
      now: 1_000,
      fetchImpl: async (url, init) => {
        calls += 1;
        expect(String(url)).toContain('/places/ChIJinsideArea01');
        expect((init?.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('server-key');
        return googleResponse({
          id: 'ChIJinsideArea01',
          formattedAddress: 'Koskikatu 1, 96200 Rovaniemi, Finland',
          displayName: { text: 'Koskikatu' },
          location: { latitude: 66.5039, longitude: 25.7294 },
        });
      },
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    const decision = travelerPickupAllowed({
      fulfillment: 'pickup',
      area,
      point: verified.place,
      deferLocation: false,
    });
    expect(decision).toEqual({ ok: true, address: 'Koskikatu 1, 96200 Rovaniemi, Finland' });
    const cached = await verifyPickupPlace('ChIJinsideArea01', {
      apiKey: 'server-key',
      now: 1_000 + 60_000,
      fetchImpl: async () => {
        calls += 1;
        return googleResponse({});
      },
    });
    expect(cached).toEqual(verified);
    expect(calls).toBe(1);
  });

  it('rejects an authoritative point outside the supplier radius', async () => {
    const verified = await verifyPickupPlace('ChIJhelsinkiFar1', {
      apiKey: 'server-key',
      now: 2_000,
      fetchImpl: async () =>
        googleResponse({
          id: 'ChIJhelsinkiFar1',
          formattedAddress: 'Helsinki Central Railway Station',
          location: { latitude: 60.171, longitude: 24.941 },
        }),
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    const decision = travelerPickupAllowed({ fulfillment: 'pickup', area, point: verified.place });
    expect(decision.ok).toBe(false);
  });

  it('rejects an unknown place and fails closed when Google or the server key is unavailable', async () => {
    const invalid = await verifyPickupPlace('not a place', { apiKey: 'server-key', now: 3_000 });
    expect(invalid).toMatchObject({ ok: false, unavailable: false });

    const missing = await verifyPickupPlace('ChIJnoServerKey1', { apiKey: '', now: 4_000 });
    expect(missing).toMatchObject({ ok: false, unavailable: true });

    const down = await verifyPickupPlace('ChIJgoogleDown01', {
      apiKey: 'server-key',
      now: 5_000,
      fetchImpl: async () => {
        throw new Error('network');
      },
    });
    expect(down).toMatchObject({ ok: false, unavailable: true });

    const unknown = await verifyPickupPlace('ChIJmissingPlace1', {
      apiKey: 'server-key',
      now: 6_000,
      fetchImpl: async () => googleResponse({ error: { status: 'NOT_FOUND' } }, 404),
    });
    expect(unknown).toMatchObject({ ok: false, unavailable: false });
  });
});
