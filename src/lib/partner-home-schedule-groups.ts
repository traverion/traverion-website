import { partnerHomeDepartureStartHm } from './partner-home-capacity';
import type { PartnerHomeScheduleEvent } from './partner-home-schedule';
import { isPurchaseSnapshot } from './purchase-snapshot';
import type { PartnerScheduleBooking } from './trip-views';

export type PartnerHomeScheduleGroup<B extends PartnerScheduleBooking = PartnerScheduleBooking> = {
  key: string;
  ymd: string;
  kind: PartnerHomeScheduleEvent['kind'];
  timeHm: string | null;
  events: PartnerHomeScheduleEvent<B>[];
  bookings: B[];
};

export function partnerHomeScheduleEventTimeHm(event: PartnerHomeScheduleEvent): string | null {
  if (event.timeHm) return event.timeHm;
  if (event.kind !== 'tour') return event.timeHm;
  const booking = event.booking as PartnerScheduleBooking & {
    start_time?: string | null;
    pickup_time?: string | null;
    purchase_snapshot?: unknown;
  };
  return partnerHomeDepartureStartHm(booking) || null;
}

export function partnerHomeTourDepartureIdentity(
  booking: PartnerScheduleBooking & {
    listing_id?: string | null;
    booking_option_id?: string | null;
    booking_date?: string | null;
    start_time?: string | null;
    pickup_time?: string | null;
    purchase_snapshot?: unknown;
  },
  ymd?: string
): string {
  const snap = isPurchaseSnapshot(booking.purchase_snapshot) ? booking.purchase_snapshot : null;
  const optionId = String(snap?.optionId || booking.booking_option_id || '').trim();
  const scheduleId = String(snap?.scheduleId || '').trim();
  const start = String(snap?.startTimeHm || partnerHomeDepartureStartHm(booking) || '').trim();
  return [
    booking.listing_id ?? '',
    optionId,
    scheduleId,
    (ymd || booking.booking_date || '').trim(),
    start,
  ].join('|');
}

export function partnerHomeScheduleGroupKey(event: PartnerHomeScheduleEvent): string {
  const booking = event.booking as PartnerScheduleBooking & {
    listing_id?: string | null;
    booking_option_id?: string | null;
    booking_date?: string | null;
    start_time?: string | null;
    pickup_time?: string | null;
    purchase_snapshot?: unknown;
  };
  if (event.kind === 'tour') {
    return `tour|${partnerHomeTourDepartureIdentity(booking, event.ymd)}`;
  }
  return [
    booking.listing_id ?? '',
    event.ymd,
    event.kind,
    partnerHomeScheduleEventTimeHm(event) ?? '',
    booking.booking_option_id ?? '',
  ].join('|');
}

export function groupPartnerHomeScheduleEvents<B extends PartnerScheduleBooking>(
  events: PartnerHomeScheduleEvent<B>[]
): PartnerHomeScheduleGroup<B>[] {
  const groups: PartnerHomeScheduleGroup<B>[] = [];
  const index = new Map<string, PartnerHomeScheduleGroup<B>>();
  for (const event of events) {
    const key = partnerHomeScheduleGroupKey(event);
    const existing = index.get(key);
    if (existing) {
      existing.events.push(event);
      if (!existing.bookings.some((booking) => booking.id === event.booking.id)) {
        existing.bookings.push(event.booking);
      }
      continue;
    }
    const group = {
      key,
      ymd: event.ymd,
      kind: event.kind,
      timeHm: partnerHomeScheduleEventTimeHm(event),
      events: [event],
      bookings: [event.booking],
    };
    index.set(key, group);
    groups.push(group);
  }
  return groups;
}

export function partnerHomeParticipantBreakdown(
  bookings: Array<{
    guests?: number | null;
    guest_breakdown?: { kind?: string; label?: string; quantity?: number }[] | null;
  }>
): { total: number; adults: number; children: number } {
  let total = 0;
  let adults = 0;
  let children = 0;
  for (const booking of bookings) {
    const guests = Number(booking.guests);
    total += Number.isFinite(guests) && guests > 0 ? guests : 1;
    for (const row of booking.guest_breakdown ?? []) {
      const qty = Number(row.quantity);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const kind = String(row.kind ?? row.label ?? '').trim().toLowerCase();
      if (kind.includes('child')) children += qty;
      else if (kind.includes('adult')) adults += qty;
    }
  }
  return { total, adults, children };
}

export function partnerHomeParticipantLabel(breakdown: {
  total: number;
  adults: number;
  children: number;
}): string {
  const total = `${breakdown.total} participant${breakdown.total === 1 ? '' : 's'}`;
  if (breakdown.adults <= 0 && breakdown.children <= 0) return total;
  const parts = [
    breakdown.adults > 0 ? `${breakdown.adults} adult${breakdown.adults === 1 ? '' : 's'}` : null,
    breakdown.children > 0 ? `${breakdown.children} child${breakdown.children === 1 ? '' : 'ren'}` : null,
  ].filter(Boolean);
  return `${total} · ${parts.join(', ')}`;
}

export function partnerHomeBookingCountLabel(count: number): string {
  return `${count} booking${count === 1 ? '' : 's'}`;
}
