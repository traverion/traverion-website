/**
 * Deno copy of src/lib/booking-quote.ts — keep algorithms in sync.
 * Stripe checkout MUST use this; never trust client totalAmount.
 */

import { bookingOccupiesInventory, type InventoryHoldRow } from './booking-hold.ts';
import { ymdInTimeZone } from './booking-lifecycle-calendar.ts';
import {
  departureHasConfirmedPaidBooking,
  evaluateDepartureBookingWindow,
  type LastMinuteUntil,
} from './last-minute-booking.ts';
import {
  normalizeBookingCutoffHours,
  resolveDepartureTimezone,
  TRAVERION_DEPARTURE_TIMEZONE,
  wallTimeInZoneToUtcMs,
} from './tour-departure-cutoff.ts';
import { normalizeStaySeasons, quoteStayLodging, stayNightDates } from './stay-season-quote.ts';
import { resolveStayLodgingWithOffers } from './stay-offer-pricing.ts';
import { validateStayGuestParty, type StayGuestParty } from './stay-guest-party.ts';
import { priceStayAddOns, stayChargeLines, type StayExtraSelection } from './stay-price.ts';
import {
  bookableStayRoomTypes,
  stayRoomInventoryDecision,
  type StayRoomReservation,
  type StayRoomType,
} from './stay-room-inventory.ts';

/** Calendar “today” for quote past-date gates — listing departure TZ, not UTC. */
function experienceTodayIsoForListing(departureTimezone: unknown, nowMs: number = Date.now()): string {
  const tz = resolveDepartureTimezone(departureTimezone);
  // Phase 1274: platform Helsinki before UTC — matches client booking-quote.
  return (
    ymdInTimeZone(nowMs, tz) ??
    ymdInTimeZone(nowMs, TRAVERION_DEPARTURE_TIMEZONE) ??
    new Date(nowMs).toISOString().slice(0, 10)
  );
}

export type DiscountRow = {
  id?: string | null;
  type: string;
  value: number;
  valid_from: string | null;
  valid_until: string | null;
  booking_option_id: string | null;
  book_from?: string | null;
  book_until?: string | null;
  activity_from?: string | null;
  activity_until?: string | null;
  paused?: boolean | null;
  deleted_at?: string | null;
  booking_limit?: number | null;
  redeemed_count?: number | null;
};

export type ListingQuoteRow = {
  status: string | null;
  price_starting_from: number | null;
  price_currency: string | null;
  listing_extras: unknown;
  group_size: string | null;
  title?: string | null;
};

type PriceCat = {
  id: string;
  label: string;
  kind: string;
  priceUsd: number;
  notPermitted: boolean;
  requiresAdult: boolean;
  countsTowardCapacity: boolean;
};

type Option = {
  id: string;
  name: string;
  priceUsd: number;
  minPersons: number;
  maxPersons: number;
  weekdays: boolean[];
  availabilityDateFrom: string;
  availabilityDateTo: string;
  pricingMode?: string;
  priceCategories?: PriceCat[];
  isPrivate?: boolean;
  privatePricing?: string;
  privateGroupPriceUsd?: number;
  chargeModel?: string;
  pickupPlace?: string;
  startTime?: string;
  duration?: string;
  maxSpotsPerSlot?: number;
  /** Overrides listing-level bookingCutoffHoursBeforeStart when > 0. */
  bookingCutoffHoursBeforeStart?: number;
  lastMinuteBookings?: boolean;
  lastMinuteUntil?: LastMinuteUntil;
  lastMinuteCutoffHours?: number;
  schedules?: OptionSchedule[];
};

type OptionSchedule = {
  id: string;
  name: string;
  availabilityDateFrom: string;
  availabilityDateTo: string;
  weekdays: boolean[];
  startTime: string;
  /** Mon=0 … Sun=6. When set, departures per day; else legacy startTime on enabled weekdays. */
  weekdayStartTimes?: string[][];
  pricingMode?: string;
  priceUsd: number;
  priceCategories?: PriceCat[];
  isPrivate?: boolean;
  privatePricing?: string;
  privateGroupPriceUsd?: number;
  minPersons: number;
  maxPersons: number;
  maxSpotsPerSlot: number;
  maxGroupsPerSlot?: number;
  status?: string;
  needsConfiguration?: boolean;
};

const CLOCK_HM = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeWeekdayStartTimes(raw: unknown): string[][] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: string[][] = [];
  let any = false;
  for (let i = 0; i < 7; i++) {
    const dayRaw = raw[i];
    const times = Array.isArray(dayRaw)
      ? [
          ...new Set(
            dayRaw
              .map((t) => (typeof t === 'string' ? t.trim().slice(0, 5) : ''))
              .filter((t) => CLOCK_HM.test(t))
          ),
        ].sort()
      : [];
    if (times.length > 0) any = true;
    out.push(times);
  }
  return any ? out : undefined;
}

function scheduleTimesOnWeekday(schedule: OptionSchedule, weekdayIndex: number): string[] {
  if (weekdayIndex < 0 || weekdayIndex > 6) return [];
  if (schedule.weekdayStartTimes) {
    const day = schedule.weekdayStartTimes[weekdayIndex] ?? [];
    return [
      ...new Set(day.map((t) => t.trim().slice(0, 5)).filter((t) => CLOCK_HM.test(t))),
    ].sort();
  }
  if (schedule.weekdays[weekdayIndex]) {
    const hm = schedule.startTime.trim().slice(0, 5);
    return hm ? [hm] : [];
  }
  return [];
}

function departureTimesForScheduleOnDate(schedule: OptionSchedule, isoDate: string): string[] {
  const wd = weekdayIndexMondayFirst(isoDate);
  if (wd == null) return [];
  return scheduleTimesOnWeekday(schedule, wd);
}

function scheduleHasDepartures(schedule: OptionSchedule): boolean {
  if (!schedule.weekdays.some(Boolean)) return false;
  for (let i = 0; i < 7; i++) {
    if (!schedule.weekdays[i]) continue;
    if (scheduleTimesOnWeekday(schedule, i).length === 0) return false;
  }
  return true;
}

export type QuoteOk = {
  ok: true;
  currency: string;
  unitPrice: number;
  totalAmount: number;
  optionId: string | null;
  optionLabel: string;
  guests?: number;
  guestBreakdown?: { categoryId: string; label: string; kind: string; quantity: number; unitPrice: number }[];
  /** Stay quotes only. */
  nights?: number;
  /** Stay quotes only. Exact cleaning fee; do not re-derive it from a mixed nightly rate. */
  cleaningFee?: number;
  /** Stay quotes only. Sum of each occupied night before fees. */
  lodgingAmount?: number;
  stayPriceLines?: { label: string; amount: number }[];
  /** Request-only extras the guest asked for. They are not part of the charged total. */
  stayRequests?: { id: string; name: string; quantity: number }[];
  /** Offer row that produced the customer price. Null when no offer applied. */
  appliedDiscountId?: string | null;
};

export type QuoteErr = { ok: false; error: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function addCalendarDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function parseStayCheckOutFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  for (const raw of notes.split(/\n+/)) {
    const m = raw.trim().match(/^check_out:\s*(\d{4}-\d{2}-\d{2})/i);
    if (m?.[1] && ISO_DATE.test(m[1])) return m[1];
  }
  return null;
}

export function stayDateRangesOverlap(aIn: string, aOut: string, bIn: string, bOut: string): boolean {
  if (!ISO_DATE.test(aIn) || !ISO_DATE.test(aOut) || !ISO_DATE.test(bIn) || !ISO_DATE.test(bOut)) return false;
  return aIn < bOut && bIn < aOut;
}

export function stayRangeFromBooking(booking: {
  booking_date: string | null;
  check_out?: string | null;
  nights?: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
}): { checkIn: string; checkOut: string } | null {
  const checkIn = (booking.booking_date ?? '').trim();
  if (!ISO_DATE.test(checkIn)) return null;
  const fromColumn = (booking.check_out ?? '').trim();
  const nights = Math.floor(Number(booking.nights ?? 0));
  const fromNights =
    Number.isFinite(nights) && nights >= 1 ? addCalendarDays(checkIn, nights) : null;
  const snap =
    booking.purchase_snapshot && typeof booking.purchase_snapshot === 'object'
      ? (booking.purchase_snapshot as { checkOut?: unknown }).checkOut
      : null;
  const fromSnap = typeof snap === 'string' ? snap.trim() : '';
  // Phase 1524/1554/1564: exclusive check-out = latest of column, nights, snapshot.
  const snapOk = fromSnap && ISO_DATE.test(fromSnap) && fromSnap > checkIn ? fromSnap : null;
  const columnOk = fromColumn && fromColumn > checkIn ? fromColumn : null;
  const nightsOk = fromNights && fromNights > checkIn ? fromNights : null;
  const candidates = [columnOk, nightsOk, snapOk].filter((d): d is string => Boolean(d));
  const checkOut =
    candidates.length > 0
      ? candidates.reduce((a, b) => (a > b ? a : b))
      : addCalendarDays(checkIn, 1);
  return { checkIn, checkOut };
}

/** Partner closed this night. Occupancy is paid + live holds, not listing_availability.booked. */
export function stayNightIsOperatorBlocked(capacity: number): boolean {
  return !Number.isFinite(capacity) || capacity <= 0;
}

export type StayCheckoutOccupancyRow = InventoryHoldRow & {
  id?: string | null;
  booking_date?: string | null;
  check_out?: string | null;
  nights?: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
};

/**
 * Checkout stay overlap: paid + live holds only.
 * Refunded, cancelled, and failed bookings must not block a new checkout.
 */
export function stayCheckoutNightsAlreadyBooked(
  rows: StayCheckoutOccupancyRow[],
  checkIn: string,
  checkOut: string,
  excludeBookingId?: string | null,
  nowMs: number = Date.now()
): boolean {
  for (const row of rows) {
    if (excludeBookingId && String(row.id ?? '') === excludeBookingId) continue;
    if (!bookingOccupiesInventory(row, nowMs)) continue;
    const range = stayRangeFromBooking({
      booking_date: typeof row.booking_date === 'string' ? row.booking_date : null,
      check_out: typeof row.check_out === 'string' ? row.check_out : null,
      nights: row.nights ?? null,
      special_requests: typeof row.special_requests === 'string' ? row.special_requests : null,
      purchase_snapshot: row.purchase_snapshot,
    });
    if (range && stayDateRangesOverlap(checkIn, checkOut, range.checkIn, range.checkOut)) return true;
  }
  return false;
}

function money(n: number): number {
  return Math.round(n * 100) / 100;
}

function nightsBetween(checkIn: string, checkOut: string): number | null {
  if (!ISO_DATE.test(checkIn) || !ISO_DATE.test(checkOut)) return null;
  const a = Date.parse(`${checkIn}T12:00:00Z`);
  const b = Date.parse(`${checkOut}T12:00:00Z`);
  const n = Math.round((b - a) / 86400000);
  return n >= 1 ? n : null;
}

function parseStayRoomOptions(raw: unknown): StayRoomType[] {
  if (!Array.isArray(raw)) return [];
  const out: StayRoomType[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) continue;
    const quantity = Number(rec.quantity);
    const maxGuests = Number(rec.maxGuests);
    const nightlyPrice = Number(rec.nightlyPrice);
    const minNights = Number(rec.minNights);
    out.push({
      id,
      name: typeof rec.name === 'string' ? rec.name : undefined,
      quantity: Number.isFinite(quantity) ? Math.floor(quantity) : 0,
      maxGuests: Number.isFinite(maxGuests) ? Math.floor(maxGuests) : 0,
      nightlyPrice: Number.isFinite(nightlyPrice) ? nightlyPrice : 0,
      minNights: Number.isFinite(minNights) && minNights >= 1 ? Math.floor(minNights) : undefined,
      archived: rec.archived === true,
    });
  }
  return out;
}

function quoteStayListing(input: {
  listing: ListingQuoteRow;
  checkIn: string;
  checkOut: string;
  guests: number;
  party?: StayGuestParty | null;
  selectedExtras?: StayExtraSelection[] | null;
  discounts?: DiscountRow[];
  today: string;
  nowMs?: number;
  timeZone?: string;
  roomTypeId?: string | null;
  roomReservations?: readonly StayRoomReservation[] | null;
}): QuoteOk | QuoteErr {
  const extras =
    input.listing.listing_extras && typeof input.listing.listing_extras === 'object'
      ? (input.listing.listing_extras as { stay?: Record<string, unknown> })
      : null;
  const stay = extras?.stay ?? {};
  let maxGuestsSource: unknown = stay.maxGuests;
  let nightlySource: unknown = stay.nightlyPriceUsd;
  let minNightsSource: unknown = stay.minNights;
  let selectedRoom: StayRoomType | null = null;
  if (stay.accommodationMode === 'multi') {
    const rooms = bookableStayRoomTypes(parseStayRoomOptions(stay.options));
    if (rooms.length === 0) {
      return { ok: false, error: 'This property is not available to book yet.' };
    }
    const requested = (input.roomTypeId ?? '').trim();
    const room = rooms.find((row) => row.id === requested) ?? null;
    if (!room) return { ok: false, error: 'Choose a room type.' };
    selectedRoom = room;
    maxGuestsSource = room.maxGuests;
    nightlySource = room.nightlyPrice;
    minNightsSource = room.minNights ?? stay.minNights;
  }
  if (!ISO_DATE.test(input.checkIn) || !ISO_DATE.test(input.checkOut)) {
    return { ok: false, error: 'Choose valid check-in and check-out dates.' };
  }
  if (input.checkIn < input.today) return { ok: false, error: 'Check-in must be today or later.' };
  const nights = nightsBetween(input.checkIn, input.checkOut);
  if (nights == null) return { ok: false, error: 'Check-out must be after check-in.' };
  const STAY_MAX_OCCUPIED_NIGHTS = 400;
  if (nights > STAY_MAX_OCCUPIED_NIGHTS) {
    return {
      ok: false,
      error: `This stay can be booked for up to ${STAY_MAX_OCCUPIED_NIGHTS} nights at a time.`,
    };
  }
  // Phase 1217: unknown maxGuests → fail closed (no invent-99; StayDetails 1216 parity).
  if (typeof maxGuestsSource !== 'number' || !Number.isFinite(maxGuestsSource) || maxGuestsSource < 1) {
    return { ok: false, error: 'Guest capacity is unavailable for this stay.' };
  }
  const maxGuests = Math.floor(maxGuestsSource);
  let guests = Number(input.guests);
  let guestBreakdown: QuoteOk['guestBreakdown'] = undefined;
  if (input.party) {
    const checked = validateStayGuestParty(input.party, stay.guestPolicy, maxGuests);
    if (!checked.ok) return { ok: false, error: checked.error };
    guests = checked.counted;
    guestBreakdown = checked.breakdown;
  } else if (!Number.isFinite(guests) || guests < 1) {
    return { ok: false, error: 'Enter how many guests will stay.' };
  } else if (guests > maxGuests) {
    return { ok: false, error: `This stay allows up to ${maxGuests} guests.` };
  }
  if (selectedRoom) {
    const held = stayRoomInventoryDecision({
      room: selectedRoom,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      guests,
      reservations: input.roomReservations,
    });
    if (!held.ok) return { ok: false, error: held.error };
  }
  const nightly =
    typeof nightlySource === 'number' && nightlySource > 0
      ? nightlySource
      : Number(input.listing.price_starting_from ?? 0);
  if (!(nightly > 0)) return { ok: false, error: 'This stay does not have a nightly price yet.' };
  const lodging = quoteStayLodging({
    checkIn: input.checkIn,
    nights,
    baseNightly: nightly,
    baseMinNights: typeof minNightsSource === 'number' && minNightsSource >= 1 ? minNightsSource : 1,
    // Parity with src/lib/booking-quote.ts quoteStayNights — listing cleaning when season omits it.
    baseCleaningFee: typeof stay.cleaningFeeUsd === 'number' ? stay.cleaningFeeUsd : null,
    availabilityMode: stay.availabilityMode === 'scheduled' ? 'scheduled' : 'open',
    seasons: normalizeStaySeasons(stay.seasons),
  });
  if (!lodging.ok) return { ok: false, error: lodging.error };
  if (nights < lodging.minNights) {
    return { ok: false, error: `Minimum stay is ${lodging.minNights} night${lodging.minNights === 1 ? '' : 's'}.` };
  }
  if (lodging.maxNights != null && nights > lodging.maxNights) {
    return { ok: false, error: `This period can be booked for up to ${lodging.maxNights} night${lodging.maxNights === 1 ? '' : 's'}.` };
  }
  if (lodging.minGuests != null && guests < lodging.minGuests) {
    return { ok: false, error: `This period requires at least ${lodging.minGuests} guests.` };
  }
  if (lodging.maxGuests != null && guests > lodging.maxGuests) {
    return { ok: false, error: `This period allows up to ${lodging.maxGuests} guests.` };
  }
  {
    const hmRaw =
      lodging.checkIn || (typeof stay.checkInTime === 'string' ? stay.checkInTime.trim().slice(0, 5) : '');
    const hm = /^\d{2}:\d{2}$/.test(hmRaw) ? hmRaw : '15:00';
    const arrivalMs = wallTimeInZoneToUtcMs(
      input.checkIn,
      hm,
      resolveDepartureTimezone(input.timeZone)
    );
    const nowMs = input.nowMs ?? Date.now();
    if (arrivalMs != null && nowMs >= arrivalMs) {
      return { ok: false, error: 'Booking for this check-in has closed.' };
    }
    const cutoffMinutes = stay.reservationCutoffMinutes;
    if (typeof cutoffMinutes === 'number' && cutoffMinutes >= 0 && arrivalMs != null) {
      const closesAt = arrivalMs - Math.floor(cutoffMinutes) * 60_000;
      if (nowMs > closesAt) {
        return { ok: false, error: 'Booking for this check-in has closed.' };
      }
    }
  }
  const cleaning =
    lodging.cleaningFee != null
      ? lodging.cleaningFee
      : typeof stay.cleaningFeeUsd === 'number' && stay.cleaningFeeUsd > 0
        ? stay.cleaningFeeUsd
        : 0;
  const currency = (input.listing.price_currency ?? 'EUR').trim().toUpperCase() || 'EUR';
  const addOns = priceStayAddOns({
    lodging: lodging.lodging,
    nights,
    countedGuests: guests,
    includedGuests: lodging.includedGuests,
    extraGuestNightly: lodging.extraGuestNightly,
    weeklyDiscountPercent: lodging.weeklyDiscountPercent,
    monthlyDiscountPercent: lodging.monthlyDiscountPercent,
    extras: lodging.extras,
    selected: input.selectedExtras,
  });
  if (!addOns.ok) return { ok: false, error: addOns.error };
  const resolved = resolveStayLodgingWithOffers({
    nightDates: stayNightDates(input.checkIn, nights),
    baseNightlyPrices: lodging.nightlyPrices,
    lengthOfStayDiscount: addOns.discount,
    lengthOfStayLabel: addOns.discountLabel,
    discounts: input.discounts ?? [],
  });
  const flat = resolved.nightlyPrices.every((price) => price === resolved.nightlyPrices[0]);
  const extraSum = addOns.extraLines.reduce((sum, line) => sum + line.amount, 0);
  const unitPrice = money(flat ? resolved.nightlyPrices[0] : nightly);
  const cleaningFee = money(cleaning);
  const stayPriceLines = stayChargeLines({
    nights,
    nightlyPrice: unitPrice,
    nightlyPrices: resolved.nightlyPrices,
    cleaningFee,
    extraGuestCount: addOns.extraGuestCount,
    extraGuestFee: addOns.extraGuestFee,
    discount: resolved.discount,
    discountLabel: resolved.discountLabel,
    extraLines: addOns.extraLines,
  });
  // lodging is pre-discount; discount line is subtracted (weekly/monthly or timed Offer — never both).
  return {
    ok: true,
    currency,
    unitPrice,
    totalAmount: money(resolved.lodging + cleaningFee + addOns.extraGuestFee + extraSum - resolved.discount),
    cleaningFee,
    lodgingAmount: resolved.lodging,
    optionId: selectedRoom?.id ?? null,
    optionLabel: `${nights} night${nights === 1 ? '' : 's'}`,
    nights,
    guests,
    guestBreakdown,
    stayPriceLines,
    stayRequests: addOns.requests.map((row) => ({ id: row.id, name: row.name, quantity: row.quantity })),
    appliedDiscountId: resolved.appliedDiscountId,
  };
}

function weekdayIndexMondayFirst(isoDate: string): number | null {
  if (!ISO_DATE.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  return (dt.getUTCDay() + 6) % 7;
}

function isEmptyOption(o: Option): boolean {
  const hasCats = (o.priceCategories ?? []).some((c) => c.label.trim() || c.priceUsd > 0);
  const hasSchedules = (o.schedules ?? []).length > 0;
  return (
    !o.name.trim() &&
    o.priceUsd <= 0 &&
    !hasCats &&
    !(o.pickupPlace ?? '').trim() &&
    !(o.startTime ?? '').trim() &&
    !o.availabilityDateFrom.trim() &&
    !o.availabilityDateTo.trim() &&
    !o.isPrivate &&
    !hasSchedules
  );
}

function normalizeWeekdays(raw: unknown): boolean[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [true, true, true, true, true, false, false];
  }
  const out = raw.slice(0, 7).map((x) => Boolean(x));
  while (out.length < 7) out.push(false);
  return out;
}

function parsePriceCategories(raw: unknown): PriceCat[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: PriceCat[] = [];
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i];
    if (x == null || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    out.push({
      id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `cat-${i}`,
      label: typeof o.label === 'string' && o.label.trim() ? o.label.trim() : 'Participant',
      kind: typeof o.kind === 'string' ? o.kind : 'participant',
      priceUsd: typeof o.priceUsd === 'number' && !Number.isNaN(o.priceUsd) ? Math.max(0, o.priceUsd) : 0,
      notPermitted: Boolean(o.notPermitted),
      requiresAdult: Boolean(o.requiresAdult),
      countsTowardCapacity: o.countsTowardCapacity === false ? false : true,
    });
  }
  return out.length > 0 ? out : undefined;
}

function parseSchedule(raw: Record<string, unknown>, fallbackId: string): OptionSchedule {
  const minP = typeof raw.minPersons === 'number' && raw.minPersons >= 1 ? Math.floor(raw.minPersons) : 1;
  // Phase 1235: unset maxPersons → 0 (no invent as minPersons; client 1232 parity).
  const maxP =
    typeof raw.maxPersons === 'number' && raw.maxPersons >= minP ? Math.floor(raw.maxPersons) : 0;
  // Phase 1205: never invent slot cap from maxPersons (assert_checkout_inventory only reads maxSpotsPerSlot).
  const spots =
    typeof raw.maxSpotsPerSlot === 'number' && Number.isFinite(raw.maxSpotsPerSlot) && raw.maxSpotsPerSlot >= 1
      ? Math.floor(raw.maxSpotsPerSlot)
      : 0;
  const cats = parsePriceCategories(raw.priceCategories);
  let priceUsd = typeof raw.priceUsd === 'number' && !Number.isNaN(raw.priceUsd) ? Math.max(0, raw.priceUsd) : 0;
  if (raw.pricingMode === 'age_dependent' && cats?.length) {
    const usable = cats.filter((c) => !c.notPermitted);
    const adult = usable.find((c) => c.kind === 'adult' && c.priceUsd > 0);
    if (adult) priceUsd = adult.priceUsd;
    else {
      const priced = usable.filter((c) => c.priceUsd > 0).sort((a, b) => b.priceUsd - a.priceUsd);
      if (priced[0]) priceUsd = priced[0].priceUsd;
    }
  }
  if (raw.isPrivate && raw.privatePricing === 'flat_group') {
    const flat =
      typeof raw.privateGroupPriceUsd === 'number' && !Number.isNaN(raw.privateGroupPriceUsd)
        ? Math.max(0, raw.privateGroupPriceUsd)
        : 0;
    if (flat > 0) priceUsd = flat;
  }
  const out: OptionSchedule = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : fallbackId,
    name: typeof raw.name === 'string' ? raw.name : '',
    availabilityDateFrom: typeof raw.availabilityDateFrom === 'string' ? raw.availabilityDateFrom : '',
    availabilityDateTo: typeof raw.availabilityDateTo === 'string' ? raw.availabilityDateTo : '',
    weekdays: normalizeWeekdays(raw.weekdays),
    startTime: typeof raw.startTime === 'string' ? raw.startTime : '',
    priceUsd,
    minPersons: minP,
    maxPersons: maxP,
    maxSpotsPerSlot: spots,
  };
  const weekdayStartTimes = normalizeWeekdayStartTimes(raw.weekdayStartTimes);
  if (weekdayStartTimes) {
    out.weekdayStartTimes = weekdayStartTimes;
    out.weekdays = weekdayStartTimes.map((times) => times.length > 0);
    const earliest = weekdayStartTimes.flat().sort()[0];
    if (earliest) out.startTime = earliest;
  }
  if (raw.pricingMode === 'age_dependent' || raw.pricingMode === 'uniform') out.pricingMode = String(raw.pricingMode);
  if (cats) out.priceCategories = cats;
  if (raw.isPrivate) {
    out.isPrivate = true;
    if (raw.privatePricing === 'flat_group' || raw.privatePricing === 'per_person') {
      out.privatePricing = String(raw.privatePricing);
    }
    if (typeof raw.privateGroupPriceUsd === 'number' && !Number.isNaN(raw.privateGroupPriceUsd)) {
      out.privateGroupPriceUsd = Math.max(0, raw.privateGroupPriceUsd);
    }
  }
  if (raw.status === 'ready' || raw.status === 'draft') out.status = String(raw.status);
  if (raw.needsConfiguration === true) out.needsConfiguration = true;
  if (typeof raw.maxGroupsPerSlot === 'number' && Number.isFinite(raw.maxGroupsPerSlot) && raw.maxGroupsPerSlot >= 1) {
    out.maxGroupsPerSlot = Math.floor(raw.maxGroupsPerSlot);
  }
  return out;
}

function scheduleIsBookable(s: OptionSchedule): boolean {
  if (s.status === 'draft' || s.needsConfiguration === true) return false;
  if (!(s.priceUsd > 0) && !(s.privateGroupPriceUsd && s.privateGroupPriceUsd > 0)) {
    const catPriced = (s.priceCategories ?? []).some((c) => !c.notPermitted && c.priceUsd > 0);
    if (!catPriced) return false;
  }
  if (!s.weekdays.some(Boolean)) return false;
  const from = (s.availabilityDateFrom ?? '').trim();
  const to = (s.availabilityDateTo ?? '').trim();
  if (to && !from) return false;
  if (from && to && from > to) return false;
  if (!from || !scheduleHasDepartures(s)) return false;
  return s.minPersons >= 1 && s.maxPersons >= s.minPersons && s.maxSpotsPerSlot >= 1;
}

function scheduleAppliesOnDate(s: OptionSchedule, isoDate: string): boolean {
  const from = (s.availabilityDateFrom ?? '').trim();
  const to = (s.availabilityDateTo ?? '').trim();
  if (from && isoDate < from) return false;
  if (to && isoDate > to) return false;
  const idx = weekdayIndexMondayFirst(isoDate);
  if (idx == null) return false;
  if (s.weekdays.length >= 7 && !s.weekdays[idx]) return false;
  return true;
}

function resolveScheduleForDate(option: Option, isoDate: string, startTime?: string | null): OptionSchedule | null {
  const ready = (option.schedules ?? []).filter((s) => scheduleIsBookable(s) && scheduleAppliesOnDate(s, isoDate));
  const time = (startTime ?? '').trim();
  const pool = time
    ? ready.filter((s) => departureTimesForScheduleOnDate(s, isoDate).includes(time))
    : ready;
  if (pool.length === 0) return null;
  if (!time) {
    const times = new Set<string>();
    for (const s of pool) {
      for (const t of departureTimesForScheduleOnDate(s, isoDate)) times.add(t);
    }
    if (times.size > 1) return null;
    if (pool.length === 1) return pool[0];
    return null;
  }
  if (pool.length === 1) return pool[0];
  return null;
}

function applyScheduleToOption(option: Option, schedule: OptionSchedule, departureHm?: string | null): Option {
  const chosen = (departureHm ?? '').trim().slice(0, 5);
  return {
    ...option,
    startTime: chosen || schedule.startTime,
    weekdays: [...schedule.weekdays],
    availabilityDateFrom: schedule.availabilityDateFrom,
    availabilityDateTo: schedule.availabilityDateTo,
    pricingMode: schedule.pricingMode,
    priceUsd: schedule.priceUsd,
    priceCategories: schedule.priceCategories,
    isPrivate: schedule.isPrivate,
    privatePricing: schedule.privatePricing,
    privateGroupPriceUsd: schedule.privateGroupPriceUsd,
    minPersons: schedule.minPersons,
    maxPersons: schedule.maxPersons,
    maxSpotsPerSlot: schedule.maxSpotsPerSlot,
  };
}

/**
 * Phase 1278: catalog/checkout fail-closed when every ready season has ended
 * (client listingHasUpcomingBookableSeason / publish 1258–1260 parity).
 */
export function listingHasUpcomingBookableSeason(
  listingExtras: unknown,
  todayIso?: string,
  nowMs?: number
): boolean {
  const extras =
    listingExtras != null && typeof listingExtras === 'object' && !Array.isArray(listingExtras)
      ? (listingExtras as Record<string, unknown>)
      : {};
  if (extras.inventoryFamily === 'stay' || extras.inventoryFamily === 'rental') return true;
  const today = todayIso ?? experienceTodayIsoForListing(extras.departureTimezone, nowMs);
  if (!ISO_DATE.test(today)) return true;
  const opts = parseOptions(listingExtras);
  if (opts.length === 0) return true;
  for (const o of opts) {
    if (Array.isArray(o.schedules) && o.schedules.length > 0) {
      for (const s of o.schedules) {
        // Phase 1295: full scheduleIsBookable + not-ended (client listingHasUpcomingBookableSeason).
        if (s.status !== 'ready' || !scheduleIsBookable(s)) continue;
        const to = (s.availabilityDateTo ?? '').trim();
        if (!to || to >= today) return true;
      }
    } else {
      // Phase 1296: flat options need from + startTime (tourSellingDeparturesOnDate 1293).
      const from = (o.availabilityDateFrom ?? '').trim();
      const to = (o.availabilityDateTo ?? '').trim();
      if (!from || !(o.startTime ?? '').trim()) continue;
      if (!to || to >= today) return true;
    }
  }
  return false;
}

function parseOptions(extras: unknown): Option[] {
  if (extras == null || typeof extras !== 'object' || Array.isArray(extras)) return [];
  const raw = (extras as { bookingOptions?: unknown }).bookingOptions;
  if (!Array.isArray(raw)) return [];
  const opts: Option[] = [];
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i];
    if (x == null || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const minP = typeof o.minPersons === 'number' && o.minPersons >= 1 ? Math.floor(o.minPersons) : 1;
    // Phase 1235: unset maxPersons → 0 (no invent as minPersons; client 1232 parity).
    const maxP =
      typeof o.maxPersons === 'number' && o.maxPersons >= minP ? Math.floor(o.maxPersons) : 0;
    const cats = parsePriceCategories(o.priceCategories);
    let priceUsd = typeof o.priceUsd === 'number' && !Number.isNaN(o.priceUsd) ? Math.max(0, o.priceUsd) : 0;
    if (o.pricingMode === 'age_dependent' && cats?.length) {
      const usable = cats.filter((c) => !c.notPermitted);
      const adult = usable.find((c) => c.kind === 'adult' && c.priceUsd > 0);
      if (adult) priceUsd = adult.priceUsd;
      else {
        const priced = usable.filter((c) => c.priceUsd > 0).sort((a, b) => b.priceUsd - a.priceUsd);
        if (priced[0]) priceUsd = priced[0].priceUsd;
      }
    }
    if (o.chargeModel === 'flat_group' || (o.isPrivate && o.privatePricing === 'flat_group')) {
      const flat =
        typeof o.privateGroupPriceUsd === 'number' && !Number.isNaN(o.privateGroupPriceUsd)
          ? Math.max(0, o.privateGroupPriceUsd)
          : typeof o.priceUsd === 'number' && !Number.isNaN(o.priceUsd)
            ? Math.max(0, o.priceUsd)
            : 0;
      if (flat > 0) priceUsd = flat;
    }
    const opt: Option = {
      id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `opt-${i}`,
      name: typeof o.name === 'string' ? o.name : '',
      priceUsd,
      minPersons: minP,
      maxPersons: maxP,
      weekdays: normalizeWeekdays(o.weekdays),
      availabilityDateFrom: typeof o.availabilityDateFrom === 'string' ? o.availabilityDateFrom : '',
      availabilityDateTo: typeof o.availabilityDateTo === 'string' ? o.availabilityDateTo : '',
    };
    if (typeof o.pickupPlace === 'string' && o.pickupPlace.trim()) opt.pickupPlace = o.pickupPlace.trim();
    if (typeof o.startTime === 'string' && o.startTime.trim()) opt.startTime = o.startTime.trim();
    if (typeof o.duration === 'string' && o.duration.trim()) opt.duration = o.duration.trim();
    if (typeof o.maxSpotsPerSlot === 'number' && Number.isFinite(o.maxSpotsPerSlot) && o.maxSpotsPerSlot >= 1) {
      opt.maxSpotsPerSlot = Math.floor(o.maxSpotsPerSlot);
    }
    if (o.pricingMode === 'age_dependent' || o.pricingMode === 'uniform') opt.pricingMode = String(o.pricingMode);
    if (cats) opt.priceCategories = cats;
    if (o.chargeModel === 'per_person' || o.chargeModel === 'flat_group') {
      opt.chargeModel = String(o.chargeModel);
    } else if (o.isPrivate && o.privatePricing === 'flat_group') {
      opt.chargeModel = 'flat_group';
    }
    if (o.privatePricing === 'flat_group' || o.privatePricing === 'per_person') {
      opt.privatePricing = String(o.privatePricing);
    }
    if (typeof o.privateGroupPriceUsd === 'number' && !Number.isNaN(o.privateGroupPriceUsd)) {
      opt.privateGroupPriceUsd = Math.max(0, o.privateGroupPriceUsd);
    }
    if (o.isPrivate) {
      opt.isPrivate = true;
    }
    if (Array.isArray(o.schedules) && o.schedules.length > 0) {
      opt.schedules = o.schedules
        .filter((x): x is Record<string, unknown> => x != null && typeof x === 'object')
        .slice(0, 24)
        .map((rawSchedule, si) => {
          const schedule = parseSchedule(rawSchedule, `${opt.id}-sch-${si}`);
          const next = { ...schedule };
          if (
            (rawSchedule.minPersons == null || rawSchedule.minPersons === '') &&
            opt.minPersons >= 1
          ) {
            next.minPersons = opt.minPersons;
          }
          if (next.maxPersons < 1 && opt.maxPersons >= 1) next.maxPersons = opt.maxPersons;
          if (
            next.maxSpotsPerSlot < 1 &&
            typeof opt.maxSpotsPerSlot === 'number' &&
            opt.maxSpotsPerSlot >= 1
          ) {
            next.maxSpotsPerSlot = opt.maxSpotsPerSlot;
          }
          return next;
        });
    }
    if (o.bookingCutoffHoursBeforeStart != null && o.bookingCutoffHoursBeforeStart !== '') {
      opt.bookingCutoffHoursBeforeStart = normalizeBookingCutoffHours(o.bookingCutoffHoursBeforeStart);
    }
    if (o.lastMinuteBookings === true) {
      opt.lastMinuteBookings = true;
      const lateHours =
        o.lastMinuteCutoffHours != null
          ? normalizeBookingCutoffHours(o.lastMinuteCutoffHours)
          : o.lastMinuteUntil === '30m'
            ? 0.5
            : o.lastMinuteUntil === '1h'
              ? 1
              : 0;
      opt.lastMinuteCutoffHours = lateHours;
      opt.lastMinuteUntil =
        o.lastMinuteUntil === '30m' || o.lastMinuteUntil === '1h' || o.lastMinuteUntil === 'departure'
          ? o.lastMinuteUntil
          : lateHours === 0.5
            ? '30m'
            : lateHours === 1
              ? '1h'
              : 'departure';
    }
    if (!isEmptyOption(opt)) opts.push(opt);
  }
  return coalesceLegacyParticipantTicketOptions(opts);
}

/** Option cutoff overrides listing cutoff when set (client booking-quote parity). */
export function effectiveBookingCutoffHours(params: {
  listingExtras: unknown;
  bookingOptionId?: string | null;
  /** When set with startTimeHm, prefer listing_extras.slotOverrides for that departure. */
  bookingDate?: string | null;
  startTimeHm?: string | null;
}): number {
  const extras =
    params.listingExtras != null && typeof params.listingExtras === 'object' && !Array.isArray(params.listingExtras)
      ? (params.listingExtras as {
          bookingCutoffHoursBeforeStart?: unknown;
          slotOverrides?: unknown;
        })
      : null;
  const listingCutoff = normalizeBookingCutoffHours(extras?.bookingCutoffHoursBeforeStart);
  const opts = parseOptions(params.listingExtras);
  const requestedId = (params.bookingOptionId ?? '').trim();
  let option: Option | undefined;
  if (requestedId) {
    option = opts.find((o) => o.id === requestedId);
  } else if (opts.length === 1) {
    option = opts[0];
  }
  const optionCutoff = option?.bookingCutoffHoursBeforeStart;
  const baseline =
    typeof optionCutoff === 'number' && Number.isFinite(optionCutoff)
      ? normalizeBookingCutoffHours(optionCutoff)
      : listingCutoff;
  const date = String(params.bookingDate ?? '').slice(0, 10);
  const hmRaw = String(params.startTimeHm ?? '').trim();
  const hmMatch = hmRaw.match(/^(\d{1,2}):(\d{2})/);
  const hm = hmMatch ? `${hmMatch[1].padStart(2, '0')}:${hmMatch[2]}` : '';
  if (date && hm && Array.isArray(extras?.slotOverrides)) {
    for (const row of extras.slotOverrides) {
      if (!row || typeof row !== 'object') continue;
      const r = row as { date?: unknown; startTimeHm?: unknown; cutoffHours?: unknown };
      const rd = String(r.date ?? '').slice(0, 10);
      const rh = String(r.startTimeHm ?? '').trim().slice(0, 5);
      if (rd === date && rh === hm && r.cutoffHours != null) {
        return normalizeBookingCutoffHours(r.cutoffHours);
      }
    }
  }
  return baseline;
}

/**
 * Remaining seats for a departure: slot occupancy always, and when a day override
 * exists also the shared day-wide budget (Phase 1113).
 */
export function tourDepartureRemainingSeats(params: {
  slotMaxSpots: number;
  paidGuestsSlot: number;
  dayCapacityOverride?: number | null;
  paidGuestsDay?: number;
}): number {
  const slotCap = Math.max(0, Math.floor(params.slotMaxSpots));
  const slotPaid = Math.max(0, Math.floor(params.paidGuestsSlot));
  const slotLeft = Math.max(0, slotCap - slotPaid);
  const dayCap =
    params.dayCapacityOverride != null && Number.isFinite(params.dayCapacityOverride)
      ? Math.max(0, Math.floor(params.dayCapacityOverride))
      : null;
  if (dayCap == null) return slotLeft;
  const dayPaid = Math.max(0, Math.floor(params.paidGuestsDay ?? 0));
  const dayLeft = Math.max(0, dayCap - dayPaid);
  return Math.min(slotLeft, dayLeft);
}

/**
 * Spots for the traveler's chosen departure (option + date + optional start time).
 * Null when options are missing or the slot cannot be resolved — caller may fall back.
 */
export function tourDepartureSlotCapacity(input: {
  listing_extras: unknown;
  bookingDate: string;
  bookingOptionId?: string | null;
  startTime?: string | null;
}): number | null {
  const opts = parseOptions(input.listing_extras);
  if (opts.length === 0) return null;
  const requestedId = (input.bookingOptionId ?? '').trim();
  let option: Option | undefined;
  if (requestedId) {
    option = opts.find((o) => o.id === requestedId);
    if (!option) return null;
  } else if (opts.length === 1) {
    option = opts[0];
  } else {
    return null;
  }
  const date = (input.bookingDate ?? '').trim();
  let scheduled: number | null = null;
  if (option.schedules && option.schedules.length > 0) {
    const resolved = resolveScheduleForDate(option, date, input.startTime);
    if (!resolved) return null;
    const spots =
      resolved.maxSpotsPerSlot >= 1
        ? resolved.maxSpotsPerSlot
        : option.maxSpotsPerSlot;
    if (typeof spots !== 'number' || !Number.isFinite(spots) || spots < 1) return null;
    scheduled = Math.min(99, Math.floor(spots));
  } else {
    const spots = option.maxSpotsPerSlot;
    if (typeof spots === 'number' && Number.isFinite(spots) && spots >= 1) {
      scheduled = Math.min(99, Math.floor(spots));
    }
  }
  // Phase 1205: unknown legacy slot cap → null (no invent from maxPersons).
  if (scheduled == null) return null;
  const override = slotOverrideCapacity(input.listing_extras, date, input.startTime);
  if (override == null) return scheduled;
  return override;
}

/** Date-specific slot capacity, including 0 when a supplier closed that departure. */
function slotOverrideCapacity(
  listingExtras: unknown,
  date: string,
  startTime?: string | null
): number | null {
  const extras =
    listingExtras != null && typeof listingExtras === 'object' && !Array.isArray(listingExtras)
      ? (listingExtras as { slotOverrides?: unknown })
      : null;
  const hmRaw = String(startTime ?? '').trim();
  const hmMatch = hmRaw.match(/^(\d{1,2}):(\d{2})/);
  const hm = hmMatch ? `${hmMatch[1].padStart(2, '0')}:${hmMatch[2]}` : '';
  if (!date || !hm || !Array.isArray(extras?.slotOverrides)) return null;
  for (const row of extras.slotOverrides) {
    if (!row || typeof row !== 'object') continue;
    const item = row as { date?: unknown; startTimeHm?: unknown; capacity?: unknown };
    const rowDate = String(item.date ?? '').slice(0, 10);
    const rowHm = String(item.startTimeHm ?? '').trim().slice(0, 5);
    if (rowDate !== date || rowHm !== hm || item.capacity == null || item.capacity === '') continue;
    const capacity = Math.floor(Number(item.capacity));
    if (!Number.isFinite(capacity) || capacity < 0) continue;
    return Math.min(99, capacity);
  }
  return null;
}

function legacyParticipantKind(name: string): 'adult' | 'reduced' | 'other' {
  const n = (name ?? '').trim();
  if (!n) return 'other';
  if (/\b(adults?|grown[-\s]?ups?)\b/i.test(n) && !/\b(child|children|kids?|infants?)\b/i.test(n)) {
    return 'adult';
  }
  if (/\b(child|children|kids?|infants?|toddlers?|youth|teen(?:ager)?s?|students?|seniors?)\b/i.test(n)) {
    return 'reduced';
  }
  return 'other';
}

function deriveCoalescedName(anchor: Option): string {
  const pickup = (anchor.pickupPlace ?? '').trim();
  if (/hotel\s*pick[\s-]?up/i.test(pickup) || /hotel\s*pick[\s-]?up/i.test(anchor.name)) {
    return 'Hotel pickup';
  }
  if (pickup.length >= 3 && pickup.length <= 56) return pickup;
  if ((anchor.startTime ?? '').trim()) return `Departure ${anchor.startTime!.trim()}`;
  if ((anchor.duration ?? '').trim()) return `${anchor.duration!.trim()} tour`;
  return 'Standard tour';
}

/** Adult/Child as separate options → one age_dependent option (mirrors src/lib/legacy-participant-options.ts). */
function coalesceLegacyParticipantTicketOptions(opts: Option[]): Option[] {
  if (opts.length < 2) return opts;
  if (opts.some((o) => o.pricingMode === 'age_dependent' && (o.priceCategories?.length ?? 0) > 0)) {
    return opts;
  }
  const kinds = opts.map((o) => legacyParticipantKind(o.name));
  if (kinds.some((k) => k === 'other')) return opts;
  if (!kinds.includes('adult') || !kinds.includes('reduced')) return opts;

  const adults = opts.filter((o) => legacyParticipantKind(o.name) === 'adult');
  const reduced = opts.filter((o) => legacyParticipantKind(o.name) === 'reduced');
  const anchor = adults.reduce((a, b) => (a.priceUsd >= b.priceUsd ? a : b), adults[0]);
  const ordered = [...adults, ...reduced].sort((a, b) => b.priceUsd - a.priceUsd);
  const priceCategories: PriceCat[] = ordered.map((o) => {
    const pk = legacyParticipantKind(o.name);
    const infant = /\binfants?\b|\btoddlers?\b/i.test(o.name);
    const youth = /\byouth\b|\bteen/i.test(o.name);
    const senior = /\bseniors?\b/i.test(o.name);
    let kind = 'child';
    if (pk === 'adult') kind = 'adult';
    else if (infant) kind = 'infant';
    else if (youth) kind = 'youth';
    else if (senior) kind = 'senior';
    return {
      id: o.id,
      label: o.name.trim() || 'Participant',
      kind,
      priceUsd: o.priceUsd,
      notPermitted: false,
      requiresAdult: kind !== 'adult' && kind !== 'senior',
      countsTowardCapacity: true,
    };
  });

  const minPersons = Math.min(...opts.map((o) => Math.max(1, o.minPersons || 1)));
  // Phase 1235: do not invent maxPersons as minPersons when legacy tickets omit a cap.
  const maxPersons =
    typeof anchor.maxPersons === 'number' && Number.isFinite(anchor.maxPersons) && anchor.maxPersons >= 1
      ? Math.floor(anchor.maxPersons)
      : 0;
  // Phase 1211: parity with client 1208 — do not invent capacity 8 on edge coalesce.
  const spotsRaw = anchor.maxSpotsPerSlot;
  const maxSpotsPerSlot =
    typeof spotsRaw === 'number' && Number.isFinite(spotsRaw) && spotsRaw >= 1
      ? Math.floor(spotsRaw)
      : undefined;
  // Phase 1851: parity with client Phase 1508 — inherit season bounds from any
  // legacy ticket. Adult rows often omit availabilityDateFrom while Child has it;
  // dropping Child's window made listingHasUpcomingBookableSeason fail-closed
  // at Stripe checkout while the PDP calendar still looked bookable.
  const seasonFroms = opts
    .map((o) => (o.availabilityDateFrom ?? '').trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const seasonTos = opts
    .map((o) => (o.availabilityDateTo ?? '').trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const anyOpenEndedTo = opts.some((o) => !(o.availabilityDateTo ?? '').trim());
  return [
    {
      ...anchor,
      name: deriveCoalescedName(anchor),
      priceUsd: anchor.priceUsd,
      minPersons,
      maxPersons,
      ...(maxSpotsPerSlot != null ? { maxSpotsPerSlot } : { maxSpotsPerSlot: undefined }),
      availabilityDateFrom: seasonFroms[0] || (anchor.availabilityDateFrom ?? ''),
      availabilityDateTo: anyOpenEndedTo
        ? ''
        : seasonTos[seasonTos.length - 1] || (anchor.availabilityDateTo ?? ''),
      pricingMode: 'age_dependent',
      priceCategories,
    },
  ];
}

function civilDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

function civilDayInRange(day: string, from: string | null, until: string | null): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  if (from && day < from) return false;
  if (until && day > until) return false;
  return true;
}

/**
 * Mirror of src/lib/offer-eligibility.ts offerApplies / offerDiscountPeriod.
 * Single Discount period: which departure / stay night / rental day is discounted.
 * Booking day is ignored. Prefer activity_* when present (older dual-window rows),
 * else valid_*, else book_*.
 */
function discountPeriod(d: DiscountRow): { from: string | null; until: string | null } {
  const activityFrom = civilDay(d.activity_from);
  if (activityFrom) {
    return { from: activityFrom, until: civilDay(d.activity_until) };
  }
  return {
    from: civilDay(d.valid_from) ?? civilDay(d.book_from),
    until: civilDay(d.valid_until) ?? civilDay(d.book_until),
  };
}

export function discountRowApplies(
  d: DiscountRow,
  optionId: string | null,
  activityDay: string,
  bookingDay?: string,
): boolean {
  void bookingDay;
  if (d.paused) return false;
  if (d.deleted_at) return false;
  const scope = (d.booking_option_id ?? '').trim();
  if (scope && scope !== (optionId ?? '')) return false;
  if (d.booking_limit != null && d.booking_limit > 0 && (d.redeemed_count ?? 0) >= d.booking_limit) return false;
  const period = discountPeriod(d);
  return civilDayInRange(activityDay, period.from, period.until);
}

function applyDiscount(price: number, d: DiscountRow): number {
  if (d.type === 'percent') return money(price * (1 - Number(d.value) / 100));
  return money(Math.max(0, price - Number(d.value)));
}

function bestOffer(base: number, discounts: DiscountRow[]): { price: number; id: string | null } {
  if (discounts.length === 0 || !(base > 0)) return { price: money(base), id: null };
  let min = base;
  let id: string | null = null;
  for (const d of discounts) {
    const p = applyDiscount(base, d);
    const cheaper = p < min - 0.0001;
    const tie =
      id != null &&
      Math.abs(p - min) <= 0.0001 &&
      p < base - 0.0001 &&
      (d.id ?? '') !== '' &&
      (d.id ?? '') < id;
    if (cheaper || tie) {
      min = p;
      id = p < base - 0.0001 ? (d.id ?? null) : null;
    }
  }
  return { price: money(min), id: min < base - 0.0001 ? id : null };
}

function applicable(
  discounts: DiscountRow[],
  optionId: string | null,
  activityDay: string,
  bookingDay: string,
): DiscountRow[] {
  return discounts.filter((d) => discountRowApplies(d, optionId, activityDay, bookingDay));
}

function optionRunsOnDate(option: Option, isoDate: string, startTime?: string | null): string | null {
  if (option.schedules && option.schedules.length > 0) {
    const ready = option.schedules.filter((s) => scheduleIsBookable(s) && scheduleAppliesOnDate(s, isoDate));
    if (ready.length === 0) return 'This option is not available on that date.';
    const time = (startTime ?? '').trim();
    if (time && !ready.some((s) => departureTimesForScheduleOnDate(s, isoDate).includes(time))) {
      return 'This option is not offered at that time on that date.';
    }
    return null;
  }
  const idx = weekdayIndexMondayFirst(isoDate);
  if (idx == null) return 'Choose a valid date.';
  if (option.weekdays.length >= 7 && !option.weekdays[idx]) {
    return 'This option is not offered on that day of the week. Pick another date.';
  }
  const from = option.availabilityDateFrom.trim();
  const to = option.availabilityDateTo.trim();
  // Phase 1507: empty season start must not quote (parity with scheduleIsBookable / traveler calendar).
  if (!from) return 'This option is missing a season start date and cannot be booked.';
  if (from && isoDate < from) return 'This option is not available yet on that date.';
  if (to && isoDate > to) return 'This option is no longer available on that date.';
  return null;
}

/** Phase 1228: null when group_size cannot be parsed — no invent 1–12. */
function parseGroupSize(groupSize: string | null): { min: number; max: number } | null {
  const m = (groupSize ?? '').match(/(\d+)\s*[-–]\s*(\d+)/);
  if (!m) return null;
  const min = Number.parseInt(m[1], 10);
  const max = Number.parseInt(m[2], 10);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 1 || max < min) return null;
  return { min: Math.max(1, min), max: Math.min(99, max) };
}

/**
 * Phase 1533: departure HM for paid-promote cutoff — frozen snapshot/start_time first,
 * else quote parity (option.startTime after schedule resolve when body omitted time).
 */
export function resolveTourDepartureHmForCutoff(input: {
  listingExtras: unknown;
  bookingDate: string;
  bookingOptionId?: string | null;
  frozenStartTimeHm?: string | null;
}): string {
  const frozen = (input.frozenStartTimeHm ?? '').trim().slice(0, 5);
  if (frozen) return frozen;
  const date = (input.bookingDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const opts = parseOptions(input.listingExtras);
  if (opts.length === 0) return '';
  const requestedId = (input.bookingOptionId ?? '').trim();
  let option: Option | undefined;
  if (requestedId) option = opts.find((o) => o.id === requestedId);
  else if (opts.length === 1) option = opts[0];
  if (!option) return '';
  if (option.schedules && option.schedules.length > 0) {
    const resolved = resolveScheduleForDate(option, date, null);
    if (resolved) option = applyScheduleToOption(option, resolved);
  }
  return (option.startTime ?? '').trim().slice(0, 5);
}

export function quoteListingBooking(input: {
  listing: ListingQuoteRow;
  discounts: DiscountRow[];
  bookingDate: string;
  guests: number;
  bookingOptionId?: string | null;
  todayIso?: string;
  checkoutDate?: string | null;
  stayParty?: StayGuestParty | null;
  stayExtras?: StayExtraSelection[] | null;
  /** Occupying reservations for the selected stay room type. */
  stayRoomReservations?: readonly StayRoomReservation[] | null;
  participantMix?: Record<string, number> | null;
  startTime?: string | null;
  nowMs?: number;
  /** Booking rows for this date. Confirmed paid on the resolved departure unlocks last-minute. */
  confirmedOccupancy?: Array<{
    status?: string | null;
    payment_status?: string | null;
    booking_date?: string | null;
    booking_option_id?: string | null;
    start_time?: string | null;
    purchase_snapshot?: unknown;
  }>;
  /** Live checkout hold already owns this seat. Cutoff does not cancel that hold. */
  existingHold?: boolean;
}): QuoteOk | QuoteErr {
  const date = (input.bookingDate ?? '').trim();
  let guests = Number(input.guests);
  const status = (input.listing.status ?? '').trim();
  // Phase 583: a falsy status (null/undefined/'') must never be treated
  // as bookable -- see src/lib/booking-quote.ts's isListingBookable for
  // the full explanation (migration-082 verification bypass).
  if (status !== 'published') {
    return { ok: false, error: 'This listing is not available to book.' };
  }
  const extrasObj =
    input.listing.listing_extras && typeof input.listing.listing_extras === 'object'
      ? (input.listing.listing_extras as {
          inventoryFamily?: unknown;
          stay?: Record<string, unknown>;
          bookingCutoffHoursBeforeStart?: unknown;
          departureTimezone?: unknown;
        })
      : null;
  const family = extrasObj?.inventoryFamily;
  if (family === 'experience' || family === 'package') {
    return { ok: false, error: 'This listing is not available to book yet.' };
  }
  const departureTimezone = resolveDepartureTimezone(extrasObj?.departureTimezone);
  // Phase 1531: cutoff uses live clock; todayIso is calendar-day only.
  const nowMs = input.nowMs ?? Date.now();
  const today = input.todayIso ?? experienceTodayIsoForListing(departureTimezone, nowMs);
  if (family === 'stay') {
    return quoteStayListing({
      listing: input.listing,
      checkIn: date,
      checkOut: (input.checkoutDate ?? '').trim(),
      guests,
      party: input.stayParty,
      selectedExtras: input.stayExtras,
      discounts: input.discounts,
      today,
      nowMs,
      timeZone: departureTimezone,
      roomTypeId: input.bookingOptionId,
      roomReservations: input.stayRoomReservations,
    });
  }
  if (!ISO_DATE.test(date)) return { ok: false, error: 'Choose a valid date.' };
  if (date < today) return { ok: false, error: 'Choose a date that is today or later.' };

  const opts = parseOptions(input.listing.listing_extras);
  const fallbackBase = Number(input.listing.price_starting_from ?? 0);
  const currency = (input.listing.price_currency ?? 'EUR').trim().toUpperCase() || 'EUR';
  const requestedId = (input.bookingOptionId ?? '').trim();

  if (opts.length > 0) {
    let option: Option | undefined;
    if (requestedId) {
      option = opts.find((o) => o.id === requestedId);
      if (!option) return { ok: false, error: 'That booking option is not available.' };
    } else if (opts.length === 1) {
      option = opts[0];
    } else {
      return { ok: false, error: 'Choose a booking option to continue.' };
    }
    const dayErr = optionRunsOnDate(option, date, input.startTime);
    if (dayErr) return { ok: false, error: dayErr };

    if (option.schedules && option.schedules.length > 0) {
      const requestedHm = (input.startTime ?? '').trim().slice(0, 5);
      if (requestedHm) {
        const offered = new Set<string>();
        for (const schedule of option.schedules) {
          if (!scheduleIsBookable(schedule) || !scheduleAppliesOnDate(schedule, date)) continue;
          for (const time of departureTimesForScheduleOnDate(schedule, date)) offered.add(time);
        }
        if (!offered.has(requestedHm)) {
          return { ok: false, error: 'That departure is not offered. Choose another time.' };
        }
      }
      const resolved = resolveScheduleForDate(option, date, input.startTime);
      if (!resolved) return { ok: false, error: 'Choose a departure time to continue.' };
      option = applyScheduleToOption(option, resolved, input.startTime);
    }

    // Phase 1235: missing/invalid option maxPersons → fail closed (assert 1233 parity).
    if (
      !Number.isFinite(option.maxPersons) ||
      option.maxPersons < 1 ||
      option.maxPersons < option.minPersons
    ) {
      return { ok: false, error: 'Guest capacity is unavailable for this tour.' };
    }

    const departureHm = (input.startTime ?? option.startTime ?? '').trim().slice(0, 5);
    if (departureHm) {
      const confirmedPaid = departureHasConfirmedPaidBooking(input.confirmedOccupancy ?? [], {
        date,
        startTimeHm: departureHm,
        optionId: option.id,
      });
      const cut = evaluateDepartureBookingWindow({
        bookingDate: date,
        startTimeHm: departureHm,
        cutoffHoursBeforeStart: effectiveBookingCutoffHours({
          listingExtras: input.listing.listing_extras,
          bookingOptionId: option.id,
          bookingDate: date,
          startTimeHm: departureHm,
        }),
        nowMs,
        timeZone: departureTimezone,
        lastMinuteEnabled: option.lastMinuteBookings === true,
        lastMinuteUntil: option.lastMinuteUntil,
        lastMinuteCutoffHours: option.lastMinuteCutoffHours,
        confirmedPaidOnDeparture: confirmedPaid,
        existingHold: input.existingHold === true,
      });
      if (!cut.ok) {
        return { ok: false, error: cut.error };
      }
    }

    if (option.chargeModel === 'flat_group' || (option.isPrivate && option.privatePricing === 'flat_group')) {
      if (!Number.isFinite(guests) || guests < 1 || guests > 99) {
        return { ok: false, error: 'Guest count must be between 1 and 99.' };
      }
      if (guests < option.minPersons) {
        return { ok: false, error: `At least ${option.minPersons} guests are required for this tour.` };
      }
      if (guests > option.maxPersons) {
        return { ok: false, error: `No more than ${option.maxPersons} guests allowed for this tour.` };
      }
      const flat = option.privateGroupPriceUsd ?? option.priceUsd;
      if (!(flat > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
      const flatOffer = bestOffer(flat, applicable(input.discounts, option.id, date, today));
      const unit = flatOffer.price;
      // Phase 584: every sibling pricing branch (age-dependent categories,
      // the standard per-guest option, and the no-option fallback)
      // re-checks the price for positivity AFTER discounts are applied --
      // this branch only checked the pre-discount `flat` price above and
      // returned ok:true unconditionally afterward, so a discount that
      // brings the flat group price to zero (e.g. a 100%-off promo) or
      // below (e.g. a misconfigured >100%-off value -- listing_discounts.value
      // has no upper bound at the schema level) silently produced ok:true
      // with a zero/negative totalAmount instead of the same clear
      // rejection every other branch gives.
      if (!(unit > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
      return {
        ok: true,
        currency,
        unitPrice: money(unit / Math.max(1, guests)),
        totalAmount: money(unit),
        optionId: option.id,
        optionLabel: option.name.trim() || 'Group booking',
        guests,
        appliedDiscountId: flatOffer.id,
      };
    }

    if (option.pricingMode === 'age_dependent' && (option.priceCategories?.length ?? 0) > 0) {
      const mix = input.participantMix ?? {};
      const cats = (option.priceCategories ?? []).filter((c) => !c.notPermitted);
      const lines = cats.map((c) => ({
        categoryId: c.id,
        label: c.label,
        kind: c.kind,
        quantity: Math.max(0, Math.floor(Number(mix[c.id] ?? 0) || 0)),
        unitPrice: c.priceUsd,
        requiresAdult: c.requiresAdult,
        countsTowardCapacity: c.countsTowardCapacity,
      }));
      const headcount = lines.reduce((s, l) => s + l.quantity, 0);
      const capacityGuests = lines.reduce((s, l) => s + (l.countsTowardCapacity ? l.quantity : 0), 0);
      if (headcount < 1) return { ok: false, error: 'Add at least one participant.' };
      if (capacityGuests < option.minPersons) {
        return { ok: false, error: `At least ${option.minPersons} guests are required for this tour.` };
      }
      if (capacityGuests > option.maxPersons) {
        return { ok: false, error: `No more than ${option.maxPersons} guests allowed for this tour.` };
      }
      const adults = lines
        .filter((l) => l.kind === 'adult' || l.kind === 'senior')
        .reduce((s, l) => s + l.quantity, 0);
      for (const line of lines) {
        if (line.quantity > 0 && line.requiresAdult && adults < 1) {
          return { ok: false, error: `${line.label} must be accompanied by an adult.` };
        }
      }
      guests = capacityGuests;
      const disc = applicable(input.discounts, option.id, date, today);
      let total = 0;
      let appliedDiscountId: string | null = null;
      let bestSave = 0;
      const breakdown: { categoryId: string; label: string; kind: string; quantity: number; unitPrice: number }[] = [];
      for (const line of lines) {
        if (line.quantity <= 0) continue;
        const offer = bestOffer(line.unitPrice, disc);
        const unit = offer.price;
        const save = line.unitPrice - unit;
        if (
          save > bestSave + 0.0001 ||
          (offer.id && Math.abs(save - bestSave) <= 0.0001 && (appliedDiscountId == null || offer.id < appliedDiscountId))
        ) {
          bestSave = save;
          appliedDiscountId = save > 0.0001 ? offer.id : null;
        }
        total += unit * line.quantity;
        breakdown.push({
          categoryId: line.categoryId,
          label: line.label,
          kind: line.kind,
          quantity: line.quantity,
          unitPrice: unit,
        });
      }
      total = money(total);
      if (!(total > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
      return {
        ok: true,
        currency,
        unitPrice: money(option.priceUsd > 0 ? option.priceUsd : breakdown[0]?.unitPrice ?? 0),
        totalAmount: total,
        optionId: option.id,
        optionLabel: option.name.trim() || 'Tour option',
        guests,
        guestBreakdown: breakdown,
        appliedDiscountId,
      };
    }

    if (!Number.isFinite(guests) || guests < 1 || guests > 99) {
      return { ok: false, error: 'Guest count must be between 1 and 99.' };
    }
    if (guests < option.minPersons) {
      return { ok: false, error: `At least ${option.minPersons} guests are required for this tour.` };
    }
    if (guests > option.maxPersons) {
      return { ok: false, error: `No more than ${option.maxPersons} guests allowed for this tour.` };
    }
    const base = option.priceUsd > 0 ? option.priceUsd : fallbackBase;
    if (!(base > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
    const personOffer = bestOffer(base, applicable(input.discounts, option.id, date, today));
    const unit = personOffer.price;
    if (!(unit > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
    return {
      ok: true,
      currency,
      unitPrice: unit,
      totalAmount: money(unit * guests),
      optionId: option.id,
      optionLabel: option.name.trim() || 'Tour option',
      guests,
      appliedDiscountId: personOffer.id,
    };
  }

  if (!Number.isFinite(guests) || guests < 1 || guests > 99) {
    return { ok: false, error: 'Guest count must be between 1 and 99.' };
  }
  const bounds = parseGroupSize(input.listing.group_size);
  if (!bounds) {
    return { ok: false, error: 'Guest capacity is unavailable for this tour.' };
  }
  if (guests < bounds.min) {
    return { ok: false, error: `At least ${bounds.min} guests are required for this tour.` };
  }
  if (guests > bounds.max) {
    return { ok: false, error: `No more than ${bounds.max} guests allowed for this tour.` };
  }
  if (!(fallbackBase > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
  const fallbackOffer = bestOffer(fallbackBase, applicable(input.discounts, null, date, today));
  const unit = fallbackOffer.price;
  if (!(unit > 0)) return { ok: false, error: 'This tour does not have a bookable price yet.' };
  return {
    ok: true,
    currency,
    unitPrice: unit,
    totalAmount: money(unit * guests),
    optionId: null,
    optionLabel: 'Standard tour',
    guests,
    appliedDiscountId: fallbackOffer.id,
  };
}
