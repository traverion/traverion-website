/**
 * Display helpers for the Availability schedule list in the option editor.
 * Keeps rows truthful: missing values render as "Not set", never fabricated zeros.
 */

import type { ListingBookingOption, ListingOptionSchedule } from '../types/listingExtras';
import { optionChargeModel } from './listing-option-charge-model';
import {
  formatScheduleDay,
  formatScheduleDayWithYear,
  formatScheduleDepartureSummary,
  formatScheduleWeekdays,
  listingLocalDateKey,
  LISTING_OPTION_SCHEDULES_MAX,
  scheduleHeadlineName,
  scheduleIsBookable,
  scheduleWizardIsComplete,
} from './listing-option-schedules';
import { activePriceCategories, optionPricingMode } from './price-categories';
import {
  schedulePeriodIssues,
  schedulePriceCapacityIssues,
} from './listing-schedule-wizard';

export { LISTING_OPTION_SCHEDULES_MAX };

export type ScheduleListStatus = 'draft' | 'incomplete' | 'completed' | 'active' | 'expired';

export type ScheduleListStatusContext = {
  listingPublished?: boolean;
  todayIso?: string;
};

export function scheduleListStatus(
  schedule: ListingOptionSchedule,
  startMode?: ListingBookingOption['startMode'],
  context?: ScheduleListStatusContext
): ScheduleListStatus {
  if (schedule.needsConfiguration === true) return 'incomplete';
  if (schedule.status === 'draft') return 'draft';
  const mode = { startMode };
  if (!(scheduleWizardIsComplete(schedule, mode) && scheduleIsBookable(schedule, mode))) {
    return 'incomplete';
  }
  const to = listingLocalDateKey(schedule.availabilityDateTo);
  if (context?.todayIso && to && to < context.todayIso) return 'expired';
  if (context?.listingPublished) return 'active';
  return 'completed';
}

export function scheduleListStatusLabel(status: ScheduleListStatus): string {
  if (status === 'active') return 'Active';
  if (status === 'completed') return 'Completed';
  if (status === 'expired') return 'Expired';
  if (status === 'draft') return 'Draft';
  return 'Needs configuration';
}

/** Date range for list rows — empty seasons are Not set (not “Ongoing”). */
export function formatScheduleListDates(from: string, to: string): string {
  const a = listingLocalDateKey(from);
  const b = listingLocalDateKey(to);
  if (!a && !b) return 'Not set';
  if (a && b) return `${formatScheduleDay(a)} – ${formatScheduleDay(b)}`;
  if (a) return `From ${formatScheduleDay(a)}`;
  return `Until ${formatScheduleDay(b)}`;
}

/** Date range for schedule Review — includes years on both ends. */
export function formatScheduleReviewDates(from: string, to: string): string {
  const a = listingLocalDateKey(from);
  const b = listingLocalDateKey(to);
  if (!a && !b) return 'Not set';
  if (a && b) return `${formatScheduleDayWithYear(a)} – ${formatScheduleDayWithYear(b)}`;
  if (a) return `From ${formatScheduleDayWithYear(a)}`;
  return `Until ${formatScheduleDayWithYear(b)}`;
}

export function formatScheduleListDays(weekdays: boolean[]): string {
  if (!Array.isArray(weekdays) || weekdays.length < 7) return 'Not set';
  if (!weekdays.some(Boolean)) return 'Not set';
  return formatScheduleWeekdays(weekdays);
}

export function formatScheduleListDeparture(
  schedule: ListingOptionSchedule,
  startMode?: ListingBookingOption['startMode']
): string {
  if (startMode === 'flexible') {
    return schedule.weekdays.some(Boolean) ? 'Flexible hours' : 'Not set';
  }
  const summary = formatScheduleDepartureSummary(schedule, startMode);
  return summary.trim() ? summary : 'Not set';
}

export function formatScheduleListPrice(
  schedule: ListingOptionSchedule,
  option: ListingBookingOption,
  formatAmount: (n: number) => string
): { model: string; price: string } {
  const charge = optionChargeModel(option);
  if (charge === 'flat_group') {
    const flat = schedule.privateGroupPriceUsd ?? schedule.priceUsd;
    return {
      model: 'Whole group',
      price: typeof flat === 'number' && flat > 0 ? formatAmount(flat) : 'Not set',
    };
  }
  if (charge === 'per_person') {
    if (optionPricingMode(schedule) === 'age_dependent') {
      const cats = activePriceCategories(schedule).filter((c) => c.priceUsd > 0);
      if (cats.length === 0) {
        return { model: 'Per person', price: 'Not set' };
      }
      return {
        model: 'Per person',
        price: cats.map((c) => `${c.label.trim()} ${formatAmount(c.priceUsd)}`).join(' · '),
      };
    }
    return {
      model: 'Per person',
      price: schedule.priceUsd > 0 ? formatAmount(schedule.priceUsd) : 'Not set',
    };
  }
  return { model: 'Not set', price: 'Not set' };
}

export function formatScheduleListCapacity(
  schedule: ListingOptionSchedule,
  option: ListingBookingOption
): string {
  const charge = optionChargeModel(option);
  const seats = schedule.maxSpotsPerSlot >= 1 ? schedule.maxSpotsPerSlot : null;
  const minOk = schedule.minPersons >= 1;
  const maxOk = schedule.maxPersons >= 1 && schedule.maxPersons >= schedule.minPersons;

  if (charge === 'flat_group') {
    const parts: string[] = [];
    if (maxOk) {
      parts.push(`Up to ${schedule.maxPersons} guests per group`);
    }
    if (typeof schedule.maxGroupsPerSlot === 'number' && schedule.maxGroupsPerSlot >= 1) {
      parts.push(
        `${schedule.maxGroupsPerSlot} group${schedule.maxGroupsPerSlot === 1 ? '' : 's'} per departure`
      );
    }
    if (parts.length === 0 && seats != null) parts.push(`${seats} seats per departure`);
    return parts.length > 0 ? parts.join(' · ') : 'Not set';
  }

  const parts: string[] = [];
  if (seats != null) parts.push(`${seats} seats per departure`);
  if (minOk && maxOk) parts.push(`${schedule.minPersons}–${schedule.maxPersons} guests per booking`);
  return parts.length > 0 ? parts.join(' · ') : 'Not set';
}

export function scheduleListNextIssue(
  schedule: ListingOptionSchedule,
  option: ListingBookingOption,
  context?: ScheduleListStatusContext
): string | null {
  const status = scheduleListStatus(schedule, option.startMode, context);
  if (status === 'completed' || status === 'active') return null;
  if (status === 'expired') {
    return 'This season has ended. Extend the end date to keep it available.';
  }
  return (
    schedulePeriodIssues(schedule, { startMode: option.startMode })[0] ??
    schedulePriceCapacityIssues(schedule, option)[0] ??
    (status === 'draft'
      ? 'Saved as draft — finish this schedule before it can be used.'
      : 'Finish required fields.')
  );
}

export function scheduleListRowModel(
  schedule: ListingOptionSchedule,
  option: ListingBookingOption,
  index: number,
  formatAmount: (n: number) => string,
  context?: ScheduleListStatusContext
) {
  const status = scheduleListStatus(schedule, option.startMode, context);
  const pricing = formatScheduleListPrice(schedule, option, formatAmount);
  return {
    id: schedule.id,
    name: scheduleHeadlineName(schedule, index),
    status,
    statusLabel: scheduleListStatusLabel(status),
    dates: formatScheduleReviewDates(schedule.availabilityDateFrom, schedule.availabilityDateTo),
    days: formatScheduleListDays(schedule.weekdays),
    departure: formatScheduleListDeparture(schedule, option.startMode),
    pricingModel: pricing.model,
    price: pricing.price,
    capacity: formatScheduleListCapacity(schedule, option),
    nextIssue: scheduleListNextIssue(schedule, option, context),
  };
}

export function canAddOptionSchedule(option: ListingBookingOption): {
  ok: boolean;
  reason: string | null;
} {
  const count = Array.isArray(option.schedules) ? option.schedules.length : 0;
  if (count >= LISTING_OPTION_SCHEDULES_MAX) {
    return {
      ok: false,
      reason: `This option already has ${LISTING_OPTION_SCHEDULES_MAX} schedules.`,
    };
  }
  return { ok: true, reason: null };
}
