/** Geodesic pickup eligibility. A radius is a straight-line rule, not a driving distance. */

export type GeoPoint = { lat: number; lng: number };

export type PickupArea = GeoPoint & {
  radiusKm: number;
  /** Supplier's area label. Not the traveler's chosen hotel. */
  label: string;
  placeId: string | null;
};

export type PickupAddressComponent = {
  longText?: string;
  shortText?: string;
  types?: string[];
};

export type TravelerPickupPoint = GeoPoint & {
  placeId: string;
  formattedAddress: string;
  name: string;
  types?: string[];
  primaryType?: string | null;
  addressComponents?: PickupAddressComponent[];
};

export const PICKUP_OUTSIDE_AREA_MESSAGE =
  'This location is outside the available pickup area. Please choose another location within the supported area.';

export const PICKUP_AREA_MISSING_MESSAGE =
  'This option does not have a pickup area yet. The operator needs to set a pickup center and radius.';

export const PICKUP_CHOOSE_SUGGESTION_MESSAGE = 'Choose a pickup location from the suggestions.';

export const PICKUP_PRECISE_LOCATION_MESSAGE =
  'Choose a hotel or a street address with a street number. Cities, postal codes and streets without a number cannot be used.';

/** Traveler deferred pickup. Never a confirmed street address. */
export const PICKUP_LOCATION_TO_BE_CONFIRMED = 'Pickup location to be confirmed.';

/** Checkout review and confirmation copy for deferred pickup. */
export const PICKUP_LOCATION_TO_BE_PROVIDED_LATER = 'Pickup location to be provided later';

export const TRAVELER_PICKUP_EDIT_CLOSED =
  'Pickup editing is closed. Contact the operator if you need help.';

export type TravelerPickupStatus = 'pending' | 'provided' | 'not_applicable';

export function purchasePickupIsDeferred(snapshot: unknown): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  return (snapshot as { travelerPickupDeferred?: unknown }).travelerPickupDeferred === true;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function finiteCoord(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function pickupAreaFromOption(option: {
  fulfillment?: 'pickup' | 'meeting_point' | null;
  pickupPlace?: string | null;
  pickupCenterLat?: number | null;
  pickupCenterLng?: number | null;
  pickupRadiusKm?: number | null;
  pickupPlaceId?: string | null;
} | null | undefined): PickupArea | null {
  if (!option || option.fulfillment !== 'pickup') return null;
  const lat = Number(option.pickupCenterLat);
  const lng = Number(option.pickupCenterLng);
  const radiusKm = Number(option.pickupRadiusKm);
  if (!finiteCoord(lat, lng)) return null;
  if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 150) return null;
  const placeId = (option.pickupPlaceId ?? '').trim();
  return {
    lat,
    lng,
    radiusKm,
    label: (option.pickupPlace ?? '').trim(),
    placeId: placeId || null,
  };
}

export function parseTravelerPickupPoint(raw: unknown): TravelerPickupPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const placeId = typeof row.placeId === 'string' ? row.placeId.trim() : '';
  const formattedAddress = typeof row.formattedAddress === 'string' ? row.formattedAddress.trim() : '';
  const name = typeof row.name === 'string' ? row.name.trim() : '';
  if (!placeId || formattedAddress.length < 3 || !finiteCoord(lat, lng)) return null;
  const types = Array.isArray(row.types)
    ? row.types.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : undefined;
  const primaryType = typeof row.primaryType === 'string' ? row.primaryType.trim() : '';
  const addressComponents = Array.isArray(row.addressComponents)
    ? (row.addressComponents as PickupAddressComponent[])
    : undefined;
  return {
    lat,
    lng,
    placeId,
    formattedAddress,
    name: name || formattedAddress,
    ...(types?.length ? { types } : {}),
    ...(primaryType ? { primaryType } : {}),
    ...(addressComponents?.length ? { addressComponents } : {}),
  };
}

const GENERIC_PLACE_TYPES = new Set([
  'locality',
  'postal_code',
  'postal_code_prefix',
  'postal_code_suffix',
  'postal_town',
  'route',
  'country',
  'political',
  'administrative_area_level_1',
  'administrative_area_level_2',
  'administrative_area_level_3',
  'administrative_area_level_4',
  'administrative_area_level_5',
  'administrative_area_level_6',
  'administrative_area_level_7',
  'neighborhood',
  'sublocality',
  'sublocality_level_1',
  'sublocality_level_2',
  'colloquial_area',
  'plus_code',
  'geocode',
  'continent',
  'archipelago',
]);

const LODGING_PLACE_TYPES = new Set([
  'lodging',
  'hotel',
  'motel',
  'hostel',
  'guest_house',
  'bed_and_breakfast',
  'resort_hotel',
  'inn',
  'campground',
  'extended_stay_hotel',
  'farmstay',
  'japanese_inn',
  'budget_japanese_inn',
  'cottage',
  'camping_cabin',
]);

const ESTABLISHMENT_PLACE_TYPES = new Set([
  ...LODGING_PLACE_TYPES,
  'establishment',
  'point_of_interest',
  'premise',
  'subpremise',
  'tourist_attraction',
  'airport',
  'international_airport',
  'train_station',
  'bus_station',
  'transit_station',
  'subway_station',
  'light_rail_station',
  'shopping_mall',
  'museum',
  'stadium',
  'park',
  'university',
  'hospital',
]);

function componentText(components: PickupAddressComponent[] | undefined, type: string): string {
  const row = (components ?? []).find((item) => item.types?.includes(type));
  return (row?.longText ?? row?.shortText ?? '').trim();
}

function placeTypes(input: {
  types?: string[] | null;
  primaryType?: string | null;
}): string[] {
  const out: string[] = [];
  if (input.primaryType) out.push(input.primaryType);
  for (const type of input.types ?? []) out.push(type);
  return [...new Set(out.map((type) => type.trim().toLowerCase()).filter(Boolean))];
}

/** House numbers such as 1, 12A or 12-14. Five-digit postal codes do not count. */
export function addressLooksLikeStreetNumber(address: string): boolean {
  const first = address.split(',')[0]?.trim() ?? '';
  if (!first) return false;
  const withoutPostal = first.replace(/\b\d{5}\b/g, ' ');
  return /(?:^|\s)\d{1,4}[A-Za-z]?(?:\s*[-/]\s*\d{1,4}[A-Za-z]?)?(?=\s|$)/.test(withoutPostal);
}

function nameLooksLikeLodging(value: string): boolean {
  return /\b(hotel|hostel|resort|lodge|inn|motel|guest\s*house|b\s*&\s*b)\b/i.test(value);
}

/** Street number, or a verified hotel / named establishment. */
export function pickupPlaceIsPrecise(input: {
  name?: string | null;
  formattedAddress?: string | null;
  types?: string[] | null;
  primaryType?: string | null;
  addressComponents?: PickupAddressComponent[] | null;
}): boolean {
  const components = input.addressComponents ?? undefined;
  if (componentText(components, 'street_number')) return true;
  const types = placeTypes(input);
  if (types.some((type) => LODGING_PLACE_TYPES.has(type))) return true;

  const name = (input.name ?? '').trim();
  const address = (input.formattedAddress ?? '').trim();
  const city = componentText(components, 'locality') || componentText(components, 'postal_town');
  const postal = componentText(components, 'postal_code');
  if (city && name.toLowerCase() === city.toLowerCase()) return false;
  if (postal && (name === postal || address === postal)) return false;

  if (types.length > 0) {
    const hasEstablishment = types.some((type) => ESTABLISHMENT_PLACE_TYPES.has(type));
    if (!hasEstablishment) {
      return addressLooksLikeStreetNumber(address) || addressLooksLikeStreetNumber(name);
    }
    if (types.every((type) => GENERIC_PLACE_TYPES.has(type))) return false;
    return name.length >= 2;
  }

  if (addressLooksLikeStreetNumber(address) || addressLooksLikeStreetNumber(name)) return true;
  if (nameLooksLikeLodging(name) || nameLooksLikeLodging(address)) return true;
  return false;
}

/** Replace any client place-of-stay line with the address the server accepted. */
export function notesWithVerifiedPickup(notes: string, address: string): string {
  const rest = notes
    .split('\n')
    .filter((line) => !/^place of stay:/i.test(line.trim()))
    .join('\n')
    .trim();
  const line = `Place of stay: ${address.trim()}`;
  return rest ? `${line}\n\n${rest}` : line;
}

export function notesWithoutPlaceOfStay(notes: string): string {
  return notes
    .split('\n')
    .filter((line) => !/^place of stay:/i.test(line.trim()))
    .join('\n')
    .trim();
}

export function travelerPickupAddressFromRecord(input: {
  snapshot?: unknown;
  specialRequests?: string | null;
}): string {
  const confirmed = (input.specialRequests ?? '')
    .split(/\n+/)
    .map((part) => part.trim())
    .find((part) => /^supplier_pickup_address\s*:/i.test(part));
  const supplierAddress = confirmed ? confirmed.replace(/^supplier_pickup_address\s*:/i, '').trim() : '';
  if (supplierAddress.length >= 3) return supplierAddress;
  const snap = input.snapshot && typeof input.snapshot === 'object' ? (input.snapshot as Record<string, unknown>) : null;
  const fromSnap = typeof snap?.travelerPickupAddress === 'string' ? snap.travelerPickupAddress.trim() : '';
  if (fromSnap.length >= 3) return fromSnap;
  const line = (input.specialRequests ?? '')
    .split(/\n+/)
    .map((part) => part.trim())
    .find((part) => /^place of stay:/i.test(part));
  const fromNotes = line ? line.replace(/^place of stay:/i, '').trim() : '';
  return fromNotes.length >= 3 ? fromNotes : '';
}

export function travelerPickupNameFromRecord(input: {
  snapshot?: unknown;
  specialRequests?: string | null;
}): string {
  const address = travelerPickupAddressFromRecord(input);
  const snap = input.snapshot && typeof input.snapshot === 'object' ? (input.snapshot as Record<string, unknown>) : null;
  const fromSnap = typeof snap?.travelerPickupName === 'string' ? snap.travelerPickupName.trim() : '';
  if (fromSnap && fromSnap !== address) return fromSnap;
  return fromSnap || address;
}

export function travelerPickupStatus(input: {
  fulfillment?: string | null;
  snapshot?: unknown;
  specialRequests?: string | null;
}): TravelerPickupStatus {
  if (input.fulfillment !== 'pickup') return 'not_applicable';
  return travelerPickupAddressFromRecord(input) ? 'provided' : 'pending';
}

export function travelerPickupStatusLabel(status: TravelerPickupStatus): string {
  if (status === 'pending') return 'Pickup pending';
  if (status === 'provided') return 'Pickup provided';
  return 'Pickup not applicable';
}

export function travelerPickupMapsHref(input: {
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
}): string | null {
  if (typeof input.lat === 'number' && Number.isFinite(input.lat) && typeof input.lng === 'number' && Number.isFinite(input.lng)) {
    return `https://www.google.com/maps/search/?api=1&query=${input.lat},${input.lng}`;
  }
  const address = (input.address ?? '').trim();
  if (address.length < 3) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

export function travelerPickupAllowed(input: {
  fulfillment: 'pickup' | 'meeting_point' | null;
  area: PickupArea | null;
  point: TravelerPickupPoint | null;
  /** Checkout: guest will add accommodation pickup later. */
  deferLocation?: boolean;
}): { ok: true; address: string | null; deferred?: boolean } | { ok: false; error: string } {
  if (input.fulfillment !== 'pickup') return { ok: true, address: null };
  if (input.deferLocation) return { ok: true, address: null, deferred: true };
  if (!input.area) return { ok: false, error: PICKUP_AREA_MISSING_MESSAGE };
  const point = input.point;
  if (!point || !point.placeId.trim() || point.formattedAddress.trim().length < 3 || !finiteCoord(point.lat, point.lng)) {
    return { ok: false, error: PICKUP_CHOOSE_SUGGESTION_MESSAGE };
  }
  if (!pickupPlaceIsPrecise(point)) return { ok: false, error: PICKUP_PRECISE_LOCATION_MESSAGE };
  const distance = haversineKm(input.area, point);
  if (distance > input.area.radiusKm + 0.05) return { ok: false, error: PICKUP_OUTSIDE_AREA_MESSAGE };
  return { ok: true, address: point.formattedAddress.trim() };
}

export function restoredPickupForOption(
  option: Parameters<typeof pickupAreaFromOption>[0],
  draft: { placeOfStay?: string | null; travelerPickup?: TravelerPickupPoint | null }
): { address: string; point: TravelerPickupPoint | null } {
  const typed = (draft.placeOfStay ?? '').trim();
  const matched =
    draft.travelerPickup && draft.travelerPickup.formattedAddress.trim() === typed ? draft.travelerPickup : null;
  if (!option) return { address: typed, point: matched };
  const address = checkoutSummaryPickupAddress({
    fulfillment: option.fulfillment,
    area: pickupAreaFromOption(option),
    point: matched,
  });
  return { address, point: address ? matched : null };
}

/** Checkout summary address. Empty when this option does not currently accept the point. */
export function checkoutSummaryPickupAddress(input: {
  fulfillment: 'pickup' | 'meeting_point' | null | undefined;
  area: PickupArea | null;
  point: TravelerPickupPoint | null;
}): string {
  if (input.fulfillment !== 'pickup') return '';
  const decision = travelerPickupAllowed({
    fulfillment: 'pickup',
    area: input.area,
    point: input.point,
  });
  return decision.ok && decision.address ? decision.address : '';
}
