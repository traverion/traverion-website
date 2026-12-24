/**
 * Traveler calendar download from genuine booking data.
 * Timed events convert the purchased local departure through the experience timezone.
 * Missing duration stays unpublished. DST gaps and overlaps fall back to an all-day event.
 */

import { bookingIsCancelledTrip, travelerBookingNeedsPayNow, bookingIsFailedCheckout } from './trip-views';
import { bookingPaymentWasCollected } from './payment-states';
import { scheduleTodayIsoForBooking } from './trip-views';
import {
  displayDepartureTimezoneFromPurchase,
  displayDurationFromPurchase,
  displayStartTimeFromPurchase,
} from './purchase-snapshot';
import { resolveLifecycleTimezone } from './booking-lifecycle-calendar';
import { parseExperienceDurationMinutes } from './review-experience-end';
import { wallTimeInZoneToUtcMs } from './tour-departure-cutoff';
import { travelerPickupPresentation } from './traveler-pickup-presentation';

export type BookingCalendarInput = {
  id?: string | null;
  status?: string | null;
  payment_status?: string | null;
  booking_date?: string | null;
  start_time?: string | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
  public_reference?: string | null;
  title: string;
  meetingPoint?: string | null;
};

function icsEscapeText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n/g, '\n')
    .replace(/\n/g, '\\n');
}

function formatIcsUtcStamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function addUtcMinutes(ms: number, minutes: number): Date {
  return new Date(ms + minutes * 60_000);
}

export function bookingCalendarEligible(
  booking: Pick<
    BookingCalendarInput,
    'status' | 'payment_status' | 'booking_date' | 'purchase_snapshot'
  >,
  nowMs: number = Date.now()
): boolean {
  if (bookingIsCancelledTrip(booking)) return false;
  if (bookingIsFailedCheckout(booking)) return false;
  if (travelerBookingNeedsPayNow(booking)) return false;
  if (!bookingPaymentWasCollected(booking.payment_status)) return false;
  const date = (booking.booking_date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const today = scheduleTodayIsoForBooking(booking, nowMs);
  return date >= today;
}

export function buildBookingIcs(params: BookingCalendarInput, now: Date = new Date()): string | null {
  const date = (params.booking_date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const title = params.title.trim() || 'Traverion booking';
  const timeZone =
    displayDepartureTimezoneFromPurchase(params.purchase_snapshot) ||
    resolveLifecycleTimezone(params.purchase_snapshot);
  const startHm = displayStartTimeFromPurchase(params.purchase_snapshot, params.start_time).slice(0, 5);
  const durationText = displayDurationFromPurchase(params.purchase_snapshot, null);
  const durationMinutes = parseExperienceDurationMinutes(durationText);
  const pickup = travelerPickupPresentation({
    purchaseSnapshot: params.purchase_snapshot,
    specialRequests: params.special_requests,
    meetingPoint: params.meetingPoint,
  });

  const descriptionLines = [
    params.public_reference ? `Booking reference: ${params.public_reference}` : '',
    startHm ? `Local departure: ${date} ${startHm} (${timeZone})` : `Local date: ${date}`,
    durationText ? `Duration: ${durationText}` : 'Duration was not published on this booking.',
    pickup.value ? `${pickup.heading}: ${pickup.value}` : '',
    pickup.detail ?? '',
  ].filter(Boolean);

  const yyyymmdd = date.replace(/-/g, '');
  const uid = `traverion-${params.id || yyyymmdd}@traverion.com`;
  const dtstamp = formatIcsUtcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Traverion//Booking//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtstamp}`,
  ];

  const startMs = startHm ? wallTimeInZoneToUtcMs(date, startHm, timeZone) : null;
  if (startMs != null) {
    lines.push(`DTSTART:${formatIcsUtcStamp(new Date(startMs))}`);
    if (durationMinutes != null) {
      lines.push(`DTEND:${formatIcsUtcStamp(addUtcMinutes(startMs, durationMinutes))}`);
    } else {
      lines.push(`DTEND:${formatIcsUtcStamp(new Date(startMs))}`);
    }
  } else {
    lines.push(`DTSTART;VALUE=DATE:${yyyymmdd}`);
    lines.push(`DTEND;VALUE=DATE:${yyyymmdd}`);
    if (startHm) {
      descriptionLines.push(
        `The local departure time ${startHm} could not be placed on an exact clock time in ${timeZone}.`
      );
    }
  }

  if (pickup.directionsQuery) {
    lines.push(`LOCATION:${icsEscapeText(pickup.directionsQuery)}`);
  } else if (pickup.kind === 'deferred' || pickup.kind === 'unconfirmed') {
    lines.push(`LOCATION:${icsEscapeText(pickup.value)}`);
  }

  lines.push(`SUMMARY:${icsEscapeText(title)}`);
  lines.push(`DESCRIPTION:${icsEscapeText(descriptionLines.join('\n'))}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function downloadBookingIcs(params: {
  title: string;
  dateIso: string;
  descriptionLines: string[];
}): void;
export function downloadBookingIcs(params: BookingCalendarInput): void;
export function downloadBookingIcs(
  params:
    | BookingCalendarInput
    | {
        title: string;
        dateIso: string;
        descriptionLines: string[];
      }
): void {
  const body =
    'dateIso' in params
      ? buildBookingIcs({
          title: params.title,
          booking_date: params.dateIso,
          purchase_snapshot: null,
        })
      : buildBookingIcs(params);
  if (!body) return;
  const date = ('dateIso' in params ? params.dateIso : params.booking_date) ?? 'booking';
  const blob = new Blob([body], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `traverion-booking-${date}.ics`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
