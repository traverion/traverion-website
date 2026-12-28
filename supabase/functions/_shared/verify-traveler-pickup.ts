/**
 * Resolve a Google Place ID with a server credential.
 * Client coordinates and address text are not accepted as proof.
 */

import { pickupPlaceIsPrecise, PICKUP_PRECISE_LOCATION_MESSAGE } from './pickup-area.ts';

export type VerifiedPickupPlace = {
  placeId: string;
  formattedAddress: string;
  name: string;
  lat: number;
  lng: number;
  types?: string[];
  primaryType?: string | null;
  addressComponents?: Array<{ longText?: string; shortText?: string; types?: string[] }>;
};

export type PickupVerificationResult =
  | { ok: true; place: VerifiedPickupPlace }
  | { ok: false; error: string; unavailable: boolean };

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; place: VerifiedPickupPlace }>();

export const PICKUP_VERIFICATION_UNAVAILABLE =
  'Pickup locations cannot be confirmed right now. You can provide the pickup location later if that option is offered.';

export function pickupPlaceIdFromClient(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = (raw as { placeId?: unknown }).placeId;
  const id = String(value ?? '')
    .trim()
    .replace(/^places\//, '');
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(id)) return null;
  return id;
}

function serverMapsKey(override?: string): string {
  if (typeof override === 'string') return override.trim();
  const deno = (globalThis as { Deno?: { env?: { get: (name: string) => string | undefined } } }).Deno;
  return (deno?.env?.get('GOOGLE_MAPS_SERVER_KEY') ?? '').trim();
}

export async function verifyPickupPlace(
  placeId: string,
  deps?: { fetchImpl?: typeof fetch; apiKey?: string; now?: number }
): Promise<PickupVerificationResult> {
  const id = placeId.trim().replace(/^places\//, '');
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(id)) {
    return { ok: false, error: 'Choose a pickup location from the suggestions.', unavailable: false };
  }
  const now = deps?.now ?? Date.now();
  const cached = cache.get(id);
  if (cached && now - cached.at < CACHE_MS) return { ok: true, place: cached.place };

  const apiKey = serverMapsKey(deps?.apiKey);
  if (!apiKey) {
    return { ok: false, error: PICKUP_VERIFICATION_UNAVAILABLE, unavailable: true };
  }
  const fetchImpl = deps?.fetchImpl ?? fetch;
  let response: Response;
  try {
    const deno = (globalThis as { Deno?: { env?: { get: (name: string) => string | undefined } } }).Deno;
    const referer = (deno?.env?.get('PUBLIC_SITE_URL') ?? 'https://www.traverion.com').trim() || 'https://www.traverion.com';
    response = await fetchImpl(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?languageCode=en`, {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'id,formattedAddress,displayName,location,types,primaryType,addressComponents',
        Referer: referer,
      },
    });
  } catch {
    return { ok: false, error: PICKUP_VERIFICATION_UNAVAILABLE, unavailable: true };
  }
  if (response.status === 404 || response.status === 400) {
    return { ok: false, error: 'Choose a pickup location from the suggestions.', unavailable: false };
  }
  if (!response.ok) {
    return { ok: false, error: PICKUP_VERIFICATION_UNAVAILABLE, unavailable: true };
  }
  const data = (await response.json()) as {
    id?: string;
    formattedAddress?: string;
    displayName?: { text?: string };
    location?: { latitude?: number; longitude?: number };
    types?: string[];
    primaryType?: string;
    addressComponents?: Array<{ longText?: string; shortText?: string; types?: string[] }>;
  };
  const lat = Number(data.location?.latitude);
  const lng = Number(data.location?.longitude);
  const formattedAddress = (data.formattedAddress ?? '').trim();
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || formattedAddress.length < 3) {
    return { ok: false, error: 'Choose a pickup location from the suggestions.', unavailable: false };
  }
  const types = (data.types ?? []).filter((item) => typeof item === 'string' && item.trim());
  const primaryType = (data.primaryType ?? '').trim();
  const addressComponents = data.addressComponents ?? [];
  const place: VerifiedPickupPlace = {
    placeId: (data.id ?? id).trim(),
    formattedAddress,
    name: (data.displayName?.text ?? formattedAddress).trim() || formattedAddress,
    lat,
    lng,
    ...(types.length ? { types } : {}),
    ...(primaryType ? { primaryType } : {}),
    ...(addressComponents.length ? { addressComponents } : {}),
  };
  if (!pickupPlaceIsPrecise(place)) {
    return { ok: false, error: PICKUP_PRECISE_LOCATION_MESSAGE, unavailable: false };
  }
  cache.set(id, { at: now, place });
  if (place.placeId !== id) cache.set(place.placeId, { at: now, place });
  return { ok: true, place };
}
