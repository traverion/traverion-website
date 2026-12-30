/** Tour completion operations. Duration alone never marks a tour completed. */

import { resolveDepartureTimezone, wallTimeInZoneToUtcMs } from './tour-departure-cutoff';

export function parseTourDurationHours(raw: string | null | undefined): number | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!value) return null;
  const minutes = value.match(/([0-9]+(?:[.][0-9]+)?)\s*min/);
  if (minutes) {
    const n = Number(minutes[1]);
    if (Number.isFinite(n) && n > 0) return Math.max(0.5, Math.min(n / 60, 24));
  }
  const hours = value.match(/([0-9]+(?:[.][0-9]+)?)\s*h/);
  if (hours) {
    const n = Number(hours[1]);
    if (Number.isFinite(n) && n > 0) return Math.max(0.5, Math.min(n, 24));
  }
  return null;
}

export function tourExpectedCompletionIso(input: {
  bookingDate?: string | null;
  startTimeHm?: string | null;
  duration?: string | null;
  timeZone?: string | null;
}): string | null {
  const date = String(input.bookingDate ?? '').trim();
  const startHm = String(input.startTimeHm ?? '').trim().slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startHm)) return null;
  const hours = parseTourDurationHours(input.duration);
  if (hours == null) return null;
  const startMs = wallTimeInZoneToUtcMs(date, startHm, resolveDepartureTimezone(input.timeZone));
  if (startMs == null) return null;
  return new Date(startMs + hours * 3600 * 1000).toISOString();
}

export function tourDepartureStartedAt(input: {
  bookingDate?: string | null;
  startTimeHm?: string | null;
  timeZone?: string | null;
  nowMs?: number;
}): boolean {
  const date = String(input.bookingDate ?? '').trim();
  const startHm = String(input.startTimeHm ?? '').trim().slice(0, 5);
  if (!date || !startHm) return false;
  const startMs = wallTimeInZoneToUtcMs(date, startHm, resolveDepartureTimezone(input.timeZone));
  return startMs != null && (input.nowMs ?? Date.now()) >= startMs;
}

export function tourCompletionIsOutstanding(input: {
  paymentStatus?: string | null;
  bookingStatus?: string | null;
  fulfillmentStatus?: string | null;
  departureStarted?: boolean;
}): boolean {
  const pay = String(input.paymentStatus ?? '').toLowerCase();
  const status = String(input.bookingStatus ?? '').toLowerCase();
  const fulfillment = String(input.fulfillmentStatus ?? 'scheduled').toLowerCase();
  if (!['paid', 'complete', 'succeeded'].includes(pay)) return false;
  if (['cancelled', 'refunded'].includes(status)) return false;
  if (['completed', 'no_show', 'disputed'].includes(fulfillment)) return false;
  return input.departureStarted === true;
}

export function tourCompletionOverdue(input: {
  paymentStatus?: string | null;
  bookingStatus?: string | null;
  fulfillmentStatus?: string | null;
  expectedCompletionAt?: string | null;
  nowIso?: string;
}): boolean {
  if (
    !tourCompletionIsOutstanding({
      paymentStatus: input.paymentStatus,
      bookingStatus: input.bookingStatus,
      fulfillmentStatus: input.fulfillmentStatus,
      departureStarted: true,
    })
  ) {
    return false;
  }
  if (!input.expectedCompletionAt) return false;
  const end = Date.parse(input.expectedCompletionAt);
  const now = Date.parse(input.nowIso ?? new Date().toISOString());
  return Number.isFinite(end) && Number.isFinite(now) && now >= end;
}

export function pendingEligibilityReason(input: {
  status?: string | null;
  fulfillmentStatus?: string | null;
  serviceCompletedAt?: string | null;
  eligibleAt?: string | null;
  held?: boolean;
  holdReason?: string | null;
  isTour?: boolean;
  nowIso?: string;
}): string {
  if (input.held) {
    return input.holdReason
      ? `Held: ${input.holdReason.replace(/_/g, ' ')}.`
      : 'A financial hold is blocking eligibility.';
  }
  const status = String(input.status ?? '').toLowerCase();
  if (status === 'eligible') return 'Cleared and eligible for the next prepared payout.';
  if (status === 'included') return 'Included in a prepared payout. This is not a bank payment.';
  if (status === 'paid') return 'Recorded against a confirmed payout.';
  if (status === 'reversed') return 'Reversed after cancellation or refund.';
  if (input.isTour && String(input.fulfillmentStatus ?? '').toLowerCase() !== 'completed') {
    return 'Waiting for the supplier to mark the tour completed. The scheduled duration alone does not release earnings.';
  }
  if (!input.serviceCompletedAt) return 'Waiting for service completion.';
  if (input.eligibleAt) {
    const eligible = Date.parse(input.eligibleAt);
    const now = Date.parse(input.nowIso ?? new Date().toISOString());
    if (Number.isFinite(eligible) && Number.isFinite(now) && now < eligible) {
      return `48-hour hold ends ${input.eligibleAt.slice(0, 16).replace('T', ' ')} UTC.`;
    }
  }
  return 'Waiting for the 48-hour financial hold after completion.';
}
