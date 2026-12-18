/**
 * Rental free-cancellation clock.
 * The deadline is the scheduled pickup instant minus the preset hours.
 * Pickup is an absolute timestamp, or a wall-clock date and time in the listing timezone.
 * The window is open only while now is strictly before that deadline.
 * Missing, ambiguous, or nonexistent local times (DST gap or overlap) fail closed.
 */

import { resolveDepartureTimezone, wallTimeInZoneToUtcMs } from './tour-departure-cutoff';

const PRESET_HOURS = {
  flexible_24h: 24,
  moderate_72h: 72,
  firm_7d: 168,
} as const;

export type RentalCancelPresetId = keyof typeof PRESET_HOURS;

const OFFSET_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const LOCAL_INSTANT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/;

export function rentalFreeCancelHours(preset: string | null | undefined): number | null {
  const id = (preset ?? '').trim();
  if (id in PRESET_HOURS) return PRESET_HOURS[id as RentalCancelPresetId];
  return null;
}

export function rentalPickupInstantMs(
  pickupAt: string | null | undefined,
  timeZone?: string | null,
): number | null {
  const raw = (pickupAt ?? '').trim();
  if (!raw) return null;
  if (OFFSET_INSTANT.test(raw)) {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }
  const local = LOCAL_INSTANT.exec(raw);
  if (!local) return null;
  return wallTimeInZoneToUtcMs(local[1], local[2], resolveDepartureTimezone(timeZone));
}

export function rentalCancelWindow(input: {
  preset: string | null | undefined;
  pickupAt: string | null | undefined;
  timeZone?: string | null;
  nowMs: number;
}): {
  withinWindow: boolean;
  freeHours: number | null;
  pickupMs: number | null;
  deadlineMs: number | null;
  error: string | null;
} {
  const freeHours = rentalFreeCancelHours(input.preset);
  const closed = 'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.';
  if (freeHours == null) {
    return {
      withinWindow: false,
      freeHours: null,
      pickupMs: null,
      deadlineMs: null,
      error: 'This rental does not have a recognized cancellation policy. Contact the operator from Messages to discuss your booking.',
    };
  }
  const pickupMs = rentalPickupInstantMs(input.pickupAt, input.timeZone);
  if (pickupMs == null) {
    return {
      withinWindow: false,
      freeHours,
      pickupMs: null,
      deadlineMs: null,
      error: closed,
    };
  }
  const deadlineMs = pickupMs - freeHours * 60 * 60 * 1000;
  const withinWindow = input.nowMs < deadlineMs;
  return {
    withinWindow,
    freeHours,
    pickupMs,
    deadlineMs,
    error: withinWindow ? null : closed,
  };
}
