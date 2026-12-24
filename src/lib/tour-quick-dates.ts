import type { ListingDiscount } from '../data/supabase-discounts';
import type { ListingBookingOption } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';
import { addCalendarDays } from './stayOccupancy';
import { getDisplayPriceForTour } from './discount-display';
import { formatMoney, normalizeCurrency } from './money';
import {
  tourDayIsUnbookable,
  tourDayState,
  type TourDayAvailabilityReason,
} from './tour-calendar';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type TourQuickDate = {
  iso: string;
  weekday: string;
  dayLabel: string;
  priceLabel: string | null;
};

function reasonForDay(
  iso: string,
  dayReasons?: ReadonlyMap<string, TourDayAvailabilityReason> | Record<string, TourDayAvailabilityReason>
): TourDayAvailabilityReason | null {
  if (!dayReasons) return null;
  if (typeof (dayReasons as ReadonlyMap<string, TourDayAvailabilityReason>).get === 'function') {
    return (dayReasons as ReadonlyMap<string, TourDayAvailabilityReason>).get(iso) ?? null;
  }
  return (dayReasons as Record<string, TourDayAvailabilityReason>)[iso] ?? null;
}

function civilWeekday(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    timeZone: 'UTC',
  });
}

function civilDayLabel(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/** Date-specific starting price from existing catalog/schedule/discount helpers. Null when unknown. */
export function tourBrowseFromPriceLabel(params: {
  tour: TourPackage;
  discounts: Map<string, ListingDiscount[]> | null | undefined;
  dateIso: string;
  partySize?: number;
}): string | null {
  if (!params.discounts) return null;
  if (!ISO_DATE.test(params.dateIso)) return null;
  const priced = getDisplayPriceForTour(params.tour, params.discounts, {
    browseDateIso: params.dateIso,
    partySize: params.partySize,
  });
  if (!(priced.price > 0)) return null;
  return formatMoney(priced.price, normalizeCurrency(params.tour.price?.currency));
}

export function tourCalendarDayPriceLabels(params: {
  tour: TourPackage;
  discounts: Map<string, ListingDiscount[]> | null | undefined;
  days: readonly string[];
  partySize?: number;
}): Record<string, string> {
  const labels: Record<string, string> = {};
  if (!params.discounts) return labels;
  for (const iso of params.days) {
    const label = tourBrowseFromPriceLabel({
      tour: params.tour,
      discounts: params.discounts,
      dateIso: iso,
      partySize: params.partySize,
    });
    if (label) labels[iso] = label;
  }
  return labels;
}

/** Next bookable civil dates from existing calendar state. Never invents days. */
export function upcomingTourQuickDates(params: {
  todayIso: string;
  selected: string;
  options: ListingBookingOption[];
  soldOutDates?: ReadonlySet<string>;
  dayReasons?: ReadonlyMap<string, TourDayAvailabilityReason> | Record<string, TourDayAvailabilityReason>;
  horizonDays?: number;
  limit?: number;
  priceForDate?: (iso: string) => string | null;
}): TourQuickDate[] {
  if (!ISO_DATE.test(params.todayIso)) return [];
  const horizon = Math.max(1, params.horizonDays ?? 60);
  const limit = Math.max(1, params.limit ?? 8);
  const out: TourQuickDate[] = [];
  let cursor = params.todayIso;
  for (let i = 0; i < horizon && out.length < limit; i += 1) {
    const state = tourDayState({
      iso: cursor,
      todayIso: params.todayIso,
      selected: params.selected,
      options: params.options,
      soldOut: params.soldOutDates?.has(cursor),
      reason: reasonForDay(cursor, params.dayReasons),
    });
    if (!tourDayIsUnbookable(state)) {
      out.push({
        iso: cursor,
        weekday: civilWeekday(cursor),
        dayLabel: civilDayLabel(cursor),
        priceLabel: params.priceForDate?.(cursor) ?? null,
      });
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return out;
}
