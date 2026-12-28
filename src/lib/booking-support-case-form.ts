/**
 * Traveler "Report a booking problem" validation and reason eligibility.
 * Length rules match open_booking_support_case: trim, then 20–4000 / optional 4000.
 * Operator no-show (and "not provided") wait until the applicable pickup,
 * departure, or check-in instant plus a 15-minute grace period.
 */

import { bookingIsRental, bookingIsStayNight } from './pickup-completeness';
import {
  displayDepartureTimezoneFromPurchase,
  displayStartTimeFromPurchase,
  displayStayCheckInTimeFromPurchase,
} from './purchase-snapshot';
import { parseRentalPurchaseSnapshot } from './rental-booking-domain';
import { resolveDepartureTimezone, wallTimeInZoneToUtcMs } from './tour-departure-cutoff';

/** Matches booking_support_cases_description_len and the open RPC. */
export const SUPPORT_CASE_DESCRIPTION_MIN = 20;
export const SUPPORT_CASE_DESCRIPTION_MAX = 4000;
/** Matches booking_support_cases_evidence_len. Optional; empty is allowed. */
export const SUPPORT_CASE_EVIDENCE_MAX = 4000;
/**
 * Permitted wait after the applicable pickup, departure, or check-in time
 * before a traveler may report that the operator did not arrive.
 * Aligns with the listing-ops example that a driver waits 15 minutes.
 */
export const SUPPORT_CASE_NO_SHOW_GRACE_MINUTES = 15;

export const SUPPORT_CASE_TIME_GATED_REASONS = ['operator_no_show', 'not_provided'] as const;

export type SupportCaseTimeGatedReason = (typeof SUPPORT_CASE_TIME_GATED_REASONS)[number];

export type SupportCaseEligibilityBooking = {
  booking_date?: string | null;
  start_time?: string | null;
  pickup_time?: string | null;
  check_out?: string | null;
  nights?: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
};

const HM = /^\d{2}:\d{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function supportCaseTrimmedLength(value: string): number {
  return value.trim().length;
}

export function supportCaseDescriptionMoreRequired(value: string): number {
  return Math.max(0, SUPPORT_CASE_DESCRIPTION_MIN - supportCaseTrimmedLength(value));
}

export function supportCaseDescriptionValid(value: string): boolean {
  const length = supportCaseTrimmedLength(value);
  return length >= SUPPORT_CASE_DESCRIPTION_MIN && length <= SUPPORT_CASE_DESCRIPTION_MAX;
}

export function supportCaseEvidenceValid(value: string): boolean {
  return supportCaseTrimmedLength(value) <= SUPPORT_CASE_EVIDENCE_MAX;
}

export function supportCaseReasonIsTimeGated(reason: string): reason is SupportCaseTimeGatedReason {
  return (SUPPORT_CASE_TIME_GATED_REASONS as readonly string[]).includes(reason);
}

function hmFromClock(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  const hm = raw.length >= 5 ? raw.slice(0, 5) : raw;
  return HM.test(hm) ? hm : null;
}

function snapshotRecord(snapshot: unknown): Record<string, unknown> | null {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  return snapshot as Record<string, unknown>;
}

function snapshotHm(snapshot: unknown, key: string): string | null {
  const rec = snapshotRecord(snapshot);
  if (!rec) return null;
  return hmFromClock(typeof rec[key] === 'string' ? rec[key] : null);
}

function rentalPickupInstantMs(snapshot: unknown, timeZone: string): number | null {
  const rental = parseRentalPurchaseSnapshot(snapshot);
  const pickupAt = rental?.pickupAt?.trim() ?? '';
  if (!pickupAt) return null;
  if (/[Zz]$/.test(pickupAt) || /[+-]\d{2}:\d{2}$/.test(pickupAt)) {
    const ms = Date.parse(pickupAt);
    return Number.isFinite(ms) ? ms : null;
  }
  const local = pickupAt.replace(' ', 'T').slice(0, 16);
  const date = local.slice(0, 10);
  const hm = local.slice(11, 16);
  return wallTimeInZoneToUtcMs(date, hm, timeZone);
}

export type SupportCaseServiceClock = {
  instantMs: number;
  kind: 'pickup' | 'departure' | 'check_in';
};

/**
 * Applicable clock for a no-show / not-provided report.
 * Recorded pickup time wins for tours. Stays use check-in (default 16:00).
 * Rentals use the purchased pickup instant.
 */
export function supportCaseApplicableServiceClock(
  booking: SupportCaseEligibilityBooking
): SupportCaseServiceClock | null {
  const date = (booking.booking_date ?? '').trim();
  const timeZone = resolveDepartureTimezone(
    displayDepartureTimezoneFromPurchase(booking.purchase_snapshot)
  );

  if (bookingIsRental(booking)) {
    const rentalMs = rentalPickupInstantMs(booking.purchase_snapshot, timeZone);
    if (rentalMs != null) return { instantMs: rentalMs, kind: 'pickup' };
  }

  if (!ISO_DATE.test(date)) return null;

  if (bookingIsStayNight(booking)) {
    const checkIn =
      hmFromClock(displayStayCheckInTimeFromPurchase(booking.purchase_snapshot, null)) ?? '16:00';
    const ms = wallTimeInZoneToUtcMs(date, checkIn, timeZone);
    return ms == null ? null : { instantMs: ms, kind: 'check_in' };
  }

  const pickupHm = hmFromClock(booking.pickup_time);
  if (pickupHm) {
    const ms = wallTimeInZoneToUtcMs(date, pickupHm, timeZone);
    if (ms != null) return { instantMs: ms, kind: 'pickup' };
  }

  const purchasedStart = hmFromClock(
    displayStartTimeFromPurchase(booking.purchase_snapshot, booking.start_time)
  );
  const cancelRef = snapshotHm(booking.purchase_snapshot, 'cancelReferenceStartHm');
  const liveStart = hmFromClock(booking.start_time);
  const startHm = purchasedStart ?? cancelRef ?? liveStart ?? '00:00';
  const ms = wallTimeInZoneToUtcMs(date, startHm, timeZone);
  return ms == null ? null : { instantMs: ms, kind: 'departure' };
}

export function supportCaseNoShowEligibleAtMs(booking: SupportCaseEligibilityBooking): number | null {
  const clock = supportCaseApplicableServiceClock(booking);
  if (!clock) return null;
  return clock.instantMs + SUPPORT_CASE_NO_SHOW_GRACE_MINUTES * 60 * 1000;
}

export function supportCaseReasonEligibilityMessage(reason: string): string | null {
  if (reason === 'operator_no_show') {
    return 'Operator did not arrive can be reported after the pickup or departure time, plus a 15-minute wait.';
  }
  if (reason === 'not_provided') {
    return 'Activity or accommodation not provided can be reported after the pickup, departure, or check-in time, plus a 15-minute wait.';
  }
  return null;
}

export function supportCaseReasonEligible(
  reason: string,
  booking: SupportCaseEligibilityBooking,
  nowMs: number = Date.now()
): boolean {
  if (!supportCaseReasonIsTimeGated(reason)) return true;
  const readyAt = supportCaseNoShowEligibleAtMs(booking);
  if (readyAt == null) return false;
  return nowMs >= readyAt;
}

export function supportCaseSubmitBlockReason(input: {
  description: string;
  evidence: string;
  reason: string;
  booking: SupportCaseEligibilityBooking;
  busy?: boolean;
  nowMs?: number;
}): string | null {
  if (input.busy) return 'Submitting your report…';
  if (!supportCaseReasonEligible(input.reason, input.booking, input.nowMs ?? Date.now())) {
    return (
      supportCaseReasonEligibilityMessage(input.reason) ??
      'This reason is not available yet for this booking.'
    );
  }
  const more = supportCaseDescriptionMoreRequired(input.description);
  if (more > 0) {
    return more === 1
      ? '1 more character required in the description.'
      : `${more} more characters required in the description.`;
  }
  if (!supportCaseDescriptionValid(input.description)) {
    return `Description can be at most ${SUPPORT_CASE_DESCRIPTION_MAX} characters.`;
  }
  if (!supportCaseEvidenceValid(input.evidence)) {
    return `Supporting details can be at most ${SUPPORT_CASE_EVIDENCE_MAX} characters.`;
  }
  return null;
}
