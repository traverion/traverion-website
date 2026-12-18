/**
 * Per-room-type nightly inventory for multi-room stays.
 * Nights are half-open: check-in is occupied, check-out is free.
 * A room type never consumes inventory from a different room type.
 */

export type StayRoomType = {
  id: string;
  name?: string;
  quantity: number;
  maxGuests: number;
  nightlyPrice: number;
  minNights?: number;
  archived?: boolean;
};

export type StayRoomReservation = {
  roomTypeId: string;
  checkIn: string;
  checkOut: string;
  /** Rooms of this type held by the reservation. Defaults to 1. */
  rooms?: number;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function stayNightRangesOverlap(
  checkIn: string,
  checkOut: string,
  otherIn: string,
  otherOut: string,
): boolean {
  return checkIn < otherOut && otherIn < checkOut;
}

export function bookableStayRoomTypes(
  options: readonly StayRoomType[] | null | undefined,
): StayRoomType[] {
  if (!options) return [];
  const seen = new Set<string>();
  const out: StayRoomType[] = [];
  for (const option of options) {
    const id = option.id.trim();
    if (!id || seen.has(id) || option.archived) continue;
    if (!Number.isInteger(option.quantity) || option.quantity < 1) continue;
    if (!Number.isInteger(option.maxGuests) || option.maxGuests < 1) continue;
    if (!(option.nightlyPrice > 0)) continue;
    seen.add(id);
    out.push({ ...option, id });
  }
  return out;
}

export function stayMultiRoomPublishBlocker(stay: {
  accommodationMode?: string | null;
  options?: readonly StayRoomType[] | null;
} | null | undefined): string | null {
  if (stay?.accommodationMode !== 'multi') return null;
  const active = (stay.options ?? []).filter((option) => option.id.trim() && !option.archived);
  if (active.length > 0 && bookableStayRoomTypes(stay.options).length === active.length) return null;
  return 'Publishing several room types requires each listed room to have a price, guest capacity, and at least one bookable unit.';
}

export function roomsOccupiedForType(
  roomTypeId: string,
  checkIn: string,
  checkOut: string,
  reservations: readonly StayRoomReservation[] | null | undefined,
): number {
  const id = roomTypeId.trim();
  let occupied = 0;
  for (const row of reservations ?? []) {
    if (row.roomTypeId.trim() !== id) continue;
    if (!stayNightRangesOverlap(checkIn, checkOut, row.checkIn, row.checkOut)) continue;
    const rooms = row.rooms ?? 1;
    if (Number.isFinite(rooms) && rooms > 0) occupied += Math.floor(rooms);
  }
  return occupied;
}

export function stayRoomInventoryDecision(input: {
  room: StayRoomType;
  checkIn: string;
  checkOut: string;
  guests: number;
  rooms?: number;
  reservations?: readonly StayRoomReservation[] | null;
}):
  | { ok: true; remaining: number }
  | { ok: false; code: 'dates' | 'party' | 'capacity'; error: string } {
  if (!ISO_DATE.test(input.checkIn) || !ISO_DATE.test(input.checkOut) || input.checkOut <= input.checkIn) {
    return { ok: false, code: 'dates', error: 'Choose a check-out after check-in.' };
  }
  const guests = Math.floor(Number(input.guests));
  if (!Number.isFinite(guests) || guests < 1) {
    return { ok: false, code: 'party', error: 'Enter how many guests will stay.' };
  }
  if (guests > input.room.maxGuests) {
    return {
      ok: false,
      code: 'party',
      error: `This room allows up to ${input.room.maxGuests} guests.`,
    };
  }
  const requested = Math.max(1, Math.floor(input.rooms ?? 1));
  const occupied = roomsOccupiedForType(
    input.room.id,
    input.checkIn,
    input.checkOut,
    input.reservations,
  );
  const remaining = input.room.quantity - occupied;
  if (requested > remaining) {
    return {
      ok: false,
      code: 'capacity',
      error: remaining < 1
        ? 'That room is already booked for those nights.'
        : `Only ${remaining} of that room ${remaining === 1 ? 'is' : 'are'} free for those nights.`,
    };
  }
  return { ok: true, remaining: remaining - requested };
}
