import type { ListingBookingOption } from '../types/listingExtras';
import { optionRunsOnDate, tourBookableSellingDeparturesOnDate } from './booking-quote';
import { remainingCapacity } from './availability-ops';
import { bookingOccupiesInventory, type InventoryHoldRow } from './booking-hold';
import { tourSellingDeparturesOnDate } from './listing-option-schedules';
import { confirmedDepartureKey, evaluateDepartureBookingWindow } from './last-minute-booking';
import {
  findSlotOverride,
  resolveSlotCutoffHours,
  type ListingSlotOverride,
} from './listing-slot-overrides';
import { normalizeBookingCutoffHours, resolveDepartureTimezone } from './tour-departure-cutoff';

export type TourDayState =
  | 'past'
  | 'closed'
  | 'season'
  | 'started'
  | 'cutoff'
  | 'full'
  | 'unavailable'
  | 'available'
  | 'selected';

export type TourDayAvailabilityReason =
  | 'available'
  | 'past'
  | 'outside_season'
  | 'departure_started'
  | 'cutoff_passed'
  | 'fully_booked'
  | 'unavailable_departure';

export function tourDayState(params: {
  iso: string;
  todayIso: string;
  selected: string;
  options: ListingBookingOption[];
  soldOut?: boolean;
  reason?: TourDayAvailabilityReason | null;
}): TourDayState {
  if (params.iso < params.todayIso) return 'past';
  if (params.reason === 'outside_season') return 'season';
  if (params.reason === 'departure_started') return 'started';
  if (params.reason === 'cutoff_passed') return 'cutoff';
  if (params.reason === 'unavailable_departure') return 'unavailable';
  if (params.reason === 'fully_booked') return 'full';
  if (params.options.length === 0) {
    if (params.soldOut) return 'full';
    return params.selected === params.iso ? 'selected' : 'available';
  }
  const anyOpen = params.options.some((o) => optionRunsOnDate(o, params.iso) === null);
  // Ineligible before selected — a closed/full day must not keep selection chrome.
  if (!anyOpen) return 'closed';
  if (params.soldOut) return 'full';
  if (params.selected === params.iso) return 'selected';
  return 'available';
}

export function formatTourDayAria(iso: string, state: TourDayState): string {
  const human = new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  if (state === 'past') return `${human}, past`;
  if (state === 'closed') return `${human}, not offered`;
  if (state === 'season') return `${human}, outside season`;
  if (state === 'started') return `${human}, departure started`;
  if (state === 'cutoff') return `${human}, booking cutoff passed`;
  if (state === 'full') return `${human}, fully booked`;
  if (state === 'unavailable') return `${human}, unavailable`;
  if (state === 'selected') return `${human}, selected`;
  return `${human}, available`;
}

export function tourDayAvailabilityCopy(reason: TourDayAvailabilityReason | null | undefined): string | null {
  if (reason === 'past') return 'Choose a date that is today or later.';
  if (reason === 'outside_season') return 'This date is outside the tour season. Choose another date.';
  if (reason === 'departure_started') {
    return 'This departure has already started. Choose a later date or time.';
  }
  if (reason === 'cutoff_passed') {
    return 'Online booking for this date has closed. Choose a later date or time.';
  }
  if (reason === 'fully_booked') return 'This date is fully booked. Try another date or fewer guests.';
  if (reason === 'unavailable_departure') {
    return 'That departure is not offered. Choose another time.';
  }
  return null;
}

export function tourDayIsUnbookable(state: TourDayState): boolean {
  return (
    state === 'past' ||
    state === 'closed' ||
    state === 'season' ||
    state === 'started' ||
    state === 'cutoff' ||
    state === 'full' ||
    state === 'unavailable'
  );
}

/**
 * Authoritative public-calendar reason for a civil day.
 * Uses the same selling-departure, cutoff, and occupancy inputs as checkout quotes.
 */
export function tourDayAvailabilityReason(params: {
  iso: string;
  todayIso: string;
  options: ListingBookingOption[];
  cutoffHoursBeforeStart?: number | null;
  timeZone?: string | null;
  nowMs?: number;
  confirmedDepartureKeys?: ReadonlySet<string>;
  slotOverrides?: ListingSlotOverride[] | null;
  paidByDay?: Record<string, number>;
  paidBySlot?: Record<string, number>;
  dayCapacity?: number | null;
  fallbackCapacity?: number | null;
  slotKey?: (day: string, startTimeHm: string) => string;
}): TourDayAvailabilityReason {
  if (params.iso < params.todayIso) return 'past';
  if (params.options.length === 0) return 'available';
  const anyOpen = params.options.some((o) => optionRunsOnDate(o, params.iso) === null);
  if (!anyOpen) {
    const afterSeason = params.options.every((o) => {
      const to = String(o.availabilityDateTo ?? '').trim();
      return Boolean(to) && params.iso > to;
    });
    const beforeSeason = params.options.every((o) => {
      const from = String(o.availabilityDateFrom ?? '').trim();
      return Boolean(from) && params.iso < from;
    });
    if (afterSeason || beforeSeason) return 'outside_season';
    return 'unavailable_departure';
  }

  const selling = tourSellingDeparturesOnDate(params.options, params.iso, params.slotOverrides);
  if (selling.length < 1) return 'unavailable_departure';

  const listingCutoff = normalizeBookingCutoffHours(params.cutoffHoursBeforeStart);
  const timeZone = resolveDepartureTimezone(params.timeZone);
  const byId = new Map(params.options.map((o) => [o.id, o]));
  const windowResults = selling.map((d) => {
    const hm = d.startTime.trim();
    const option = byId.get(d.optionId);
    const optionCutoff = normalizeBookingCutoffHours(option?.bookingCutoffHoursBeforeStart);
    const baseline = optionCutoff > 0 ? optionCutoff : listingCutoff;
    const cutoff = resolveSlotCutoffHours({
      baselineCutoffHours: baseline,
      override: findSlotOverride(params.slotOverrides ?? undefined, params.iso, hm),
    });
    if (!hm) {
      return cutoff <= 0
        ? ({ ok: true } as const)
        : ({ ok: false, code: 'cutoff' as const, error: 'cutoff' });
    }
    return evaluateDepartureBookingWindow({
      bookingDate: params.iso,
      startTimeHm: hm,
      cutoffHoursBeforeStart: cutoff,
      nowMs: params.nowMs,
      timeZone,
      lastMinuteEnabled: option?.lastMinuteBookings === true,
      lastMinuteUntil: option?.lastMinuteUntil,
      confirmedPaidOnDeparture:
        params.confirmedDepartureKeys?.has(confirmedDepartureKey(params.iso, hm, d.optionId)) === true,
    });
  });

  const stillOpen = windowResults.filter((r) => r.ok);
  if (stillOpen.length < 1) {
    if (windowResults.every((r) => !r.ok && r.code === 'past_start')) return 'departure_started';
    if (windowResults.some((r) => !r.ok && (r.code === 'cutoff' || r.code === 'past_start'))) {
      return 'cutoff_passed';
    }
    return 'unavailable_departure';
  }

  const bookable = tourBookableSellingDeparturesOnDate(params.options, params.iso, {
    cutoffHoursBeforeStart: params.cutoffHoursBeforeStart,
    timeZone: params.timeZone,
    nowMs: params.nowMs,
    confirmedDepartureKeys: params.confirmedDepartureKeys,
    slotOverrides: params.slotOverrides,
  });
  if (bookable.length < 1) return 'cutoff_passed';

  const dayCap =
    typeof params.dayCapacity === 'number' && Number.isFinite(params.dayCapacity)
      ? Math.max(0, Math.floor(params.dayCapacity))
      : null;
  if (dayCap != null && dayCap < 1) return 'fully_booked';
  const dayPaid = params.paidByDay?.[params.iso] ?? 0;
  const dayLeft = dayCap != null ? Math.max(0, dayCap - dayPaid) : null;
  if (dayLeft != null && dayLeft < 1) return 'fully_booked';

  if (params.paidBySlot && params.slotKey) {
    const anySeat = bookable.some((d) => {
      const paid = params.paidBySlot![params.slotKey!(params.iso, d.startTime)] ?? 0;
      const slotLeft = Math.max(0, d.maxSpotsPerSlot - paid);
      const left = dayLeft != null ? Math.min(slotLeft, dayLeft) : slotLeft;
      return left >= 1;
    });
    return anySeat ? 'available' : 'fully_booked';
  }

  if (dayCap != null) {
    return remainingCapacity(dayCap, dayPaid) < 1 ? 'fully_booked' : 'available';
  }
  if (
    params.fallbackCapacity != null &&
    Number.isFinite(params.fallbackCapacity) &&
    params.fallbackCapacity >= 1 &&
    remainingCapacity(params.fallbackCapacity, dayPaid) < 1
  ) {
    return 'fully_booked';
  }
  return 'available';
}

export function buildTourDayAvailabilityReasons(params: {
  days: Iterable<string>;
  todayIso: string;
  options: ListingBookingOption[];
  cutoffHoursBeforeStart?: number | null;
  timeZone?: string | null;
  nowMs?: number;
  confirmedDepartureKeys?: ReadonlySet<string>;
  slotOverrides?: ListingSlotOverride[] | null;
  paidByDay: Record<string, number>;
  paidBySlot?: Record<string, number>;
  capByDay: Map<string, number>;
  fallbackCapacity: number | null;
  slotKey?: (day: string, startTimeHm: string) => string;
}): Map<string, TourDayAvailabilityReason> {
  const out = new Map<string, TourDayAvailabilityReason>();
  for (const iso of params.days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    out.set(
      iso,
      tourDayAvailabilityReason({
        iso,
        todayIso: params.todayIso,
        options: params.options,
        cutoffHoursBeforeStart: params.cutoffHoursBeforeStart,
        timeZone: params.timeZone,
        nowMs: params.nowMs,
        confirmedDepartureKeys: params.confirmedDepartureKeys,
        slotOverrides: params.slotOverrides,
        paidByDay: params.paidByDay,
        paidBySlot: params.paidBySlot,
        dayCapacity: params.capByDay.has(iso) ? (params.capByDay.get(iso) as number) : null,
        fallbackCapacity: params.fallbackCapacity,
        slotKey: params.slotKey,
      })
    );
  }
  return out;
}

/** Empty-month copy for the public tour calendar — do not call sold-out months “no departures”. */
export function tourMonthAvailabilityNote(states: TourDayState[]): string | null {
  const offered = states.filter(
    (s) => s === 'available' || s === 'selected' || s === 'full' || s === 'started' || s === 'cutoff'
  );
  if (offered.length === 0) return 'No departures this month. Try the next month.';
  const bookable = offered.some((s) => s === 'available' || s === 'selected');
  if (!bookable) {
    if (offered.every((s) => s === 'full')) {
      return 'All departures this month are fully booked. Try another month.';
    }
    if (offered.every((s) => s === 'started' || s === 'cutoff')) {
      return 'Online booking for this month has closed. Try another month.';
    }
    return 'No bookable departures left this month. Try another month.';
  }
  return null;
}

/** Public tour sold-out: paid + live checkout holds (matches RPC / assert_checkout_inventory). Refunded, failed, expired, cancelled do not fill a day. */
export function bookingCountsTowardPublicTourSoldOut(row: InventoryHoldRow, nowMs: number = Date.now()): boolean {
  return bookingOccupiesInventory(row, nowMs);
}

export function publicTourPaidGuestsByDeparture(
  rows: Array<InventoryHoldRow & { booking_date?: string | null; guests?: number | null }>,
  nowMs: number = Date.now()
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    if (!bookingCountsTowardPublicTourSoldOut(row, nowMs)) continue;
    const day = String(row.booking_date ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const n = Math.floor(Number(row.guests ?? 0));
    if (!Number.isFinite(n) || n < 1) continue;
    out[day] = (out[day] ?? 0) + n;
  }
  return out;
}

/** Catalog date filter: hide tours when no capacity remains for the party.
 * Day-level listing_availability is a shared day budget; with slot data remaining is
 * min(slot_left, day_left) (Phase 1113). Without slot data, day override is day-wide.
 * Without slot data and no day override: do not hide (avoid false morning-fill sell-outs).
 */
export function tourDateLacksCapacityForParty(params: {
  paidGuestsThatDay: number;
  dayCapacity: number | undefined;
  /** Phase 1163: null = unknown listing-wide fallback (unused when day/slot data exists). */
  fallbackCapacity: number | null;
  partySize?: number;
  paidBySlot?: Record<string, number>;
  departures?: Array<{ startTimeHm: string; maxSpots: number }>;
  slotKey?: (startTimeHm: string) => string;
}): boolean {
  const need = Math.max(1, Math.floor(params.partySize ?? 1));
  const dayCap =
    typeof params.dayCapacity === 'number' && Number.isFinite(params.dayCapacity)
      ? Math.max(0, Math.floor(params.dayCapacity))
      : null;
  if (dayCap != null && dayCap < 1) return true;
  // Caller passed an explicit departure list that is empty (e.g. all past cutoff).
  if (Array.isArray(params.departures) && params.departures.length === 0) return true;
  const deps = params.departures ?? [];
  if (deps.length >= 1 && params.paidBySlot && params.slotKey) {
    const dayLeft = dayCap != null ? Math.max(0, dayCap - params.paidGuestsThatDay) : null;
    const anyOpen = deps.some((d) => {
      const paid = params.paidBySlot![params.slotKey!(d.startTimeHm)] ?? 0;
      const slotLeft = Math.max(0, d.maxSpots - paid);
      const left = dayLeft != null ? Math.min(slotLeft, dayLeft) : slotLeft;
      return left >= need;
    });
    return !anyOpen;
  }
  if (dayCap != null) {
    return remainingCapacity(dayCap, params.paidGuestsThatDay) < need;
  }
  // Phase 1189: unknown listing-wide fallback → lack capacity (Packages date filter / 1163).
  // Known fallback without a day override: do not hide (avoid false morning-fill sell-outs).
  if (
    params.fallbackCapacity == null ||
    !Number.isFinite(params.fallbackCapacity) ||
    params.fallbackCapacity < 1
  ) {
    return true;
  }
  return false;
}

/**
 * Public calendar sold-out markers.
 * With slot data: day is full when every departure has min(slot_left, day_left) < 1
 * (Phase 1113). Without slot data, fall back to day-wide paid vs day/fallback cap.
 */
export function tourSoldOutDates(params: {
  paidByDay: Record<string, number>;
  capByDay: Map<string, number>;
  /** Phase 1163: null = unknown listing-wide fallback (do not invent 8). */
  fallbackCapacity: number | null;
  paidBySlot?: Record<string, number>;
  departuresForDay?: (day: string) => Array<{ startTimeHm: string; maxSpots: number }>;
  slotKey?: (day: string, startTimeHm: string) => string;
  /**
   * Extra civil days to evaluate (e.g. today → horizon). Needed so cutoff-closed
   * days without a capacity row still mark unavailable — not only paid/cap keys.
   */
  extraDays?: Iterable<string>;
}): Set<string> {
  const next = new Set<string>();
  const days = new Set<string>([
    ...params.capByDay.keys(),
    ...Object.keys(params.paidByDay),
    ...(params.extraDays ?? []),
  ]);
  for (const day of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const dayCap = params.capByDay.has(day) ? (params.capByDay.get(day) as number) : null;
    if (dayCap != null && dayCap < 1) {
      next.add(day);
      continue;
    }
    // When the caller supplies bookable departures (cutoff-filtered), an empty
    // list means nothing is bookable — never fall through to raw day capacity.
    if (typeof params.departuresForDay === 'function') {
      const departures = params.departuresForDay(day) ?? [];
      if (departures.length < 1) {
        next.add(day);
        continue;
      }
      if (params.paidBySlot && params.slotKey) {
        const dayPaid = params.paidByDay[day] ?? 0;
        const dayLeft = dayCap != null ? Math.max(0, dayCap - dayPaid) : null;
        if (dayLeft != null && dayLeft < 1) {
          next.add(day);
          continue;
        }
        const allFull = departures.every((d) => {
          const paid = params.paidBySlot![params.slotKey!(day, d.startTimeHm)] ?? 0;
          const slotLeft = Math.max(0, d.maxSpots - paid);
          const left = dayLeft != null ? Math.min(slotLeft, dayLeft) : slotLeft;
          return left < 1;
        });
        if (allFull) next.add(day);
        continue;
      }
    }
    if (dayCap != null) {
      if (remainingCapacity(dayCap, params.paidByDay[day] ?? 0) < 1) next.add(day);
      continue;
    }
    // Phase 1163: no day row and no known fallback → do not invent sold-out from cap 8.
    if (
      params.fallbackCapacity != null &&
      Number.isFinite(params.fallbackCapacity) &&
      params.fallbackCapacity >= 1 &&
      remainingCapacity(params.fallbackCapacity, params.paidByDay[day] ?? 0) < 1
    ) {
      next.add(day);
    }
  }
  return next;
}
