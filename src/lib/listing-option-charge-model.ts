/**
 * One option = one charge model. Schedules inherit that model and must not mix
 * per-person and per-group pricing under the same option.
 */
import type { ListingBookingOption, ListingOptionSchedule } from '../types/listingExtras';
import { duplicateBookingOption } from './listing-option-scenes';

export function optionChargeModel(
  option: Pick<ListingBookingOption, 'chargeModel' | 'privatePricing' | 'isPrivate'>
): 'per_person' | 'flat_group' | null {
  if (option.chargeModel === 'per_person' || option.chargeModel === 'flat_group') {
    return option.chargeModel;
  }
  if (option.isPrivate && option.privatePricing === 'flat_group') return 'flat_group';
  if (option.isPrivate && option.privatePricing === 'per_person') return 'per_person';
  return null;
}

/** Strip or align schedule pricing fields so they cannot contradict the option charge model. */
export function normalizeScheduleToOptionChargeModel(
  schedule: ListingOptionSchedule,
  option: ListingBookingOption
): ListingOptionSchedule {
  const withStart =
    option.startMode === 'flexible' ? { ...schedule, startTime: '00:00' } : schedule;
  const model = optionChargeModel(option);
  if (model === 'flat_group') {
    return {
      ...withStart,
      pricingMode: 'uniform',
      priceCategories: undefined,
      isPrivate: true,
      privatePricing: 'flat_group',
      privateGroupPriceUsd:
        schedule.privateGroupPriceUsd && schedule.privateGroupPriceUsd > 0
          ? schedule.privateGroupPriceUsd
          : schedule.priceUsd > 0
            ? schedule.priceUsd
            : 0,
      priceUsd:
        schedule.privateGroupPriceUsd && schedule.privateGroupPriceUsd > 0
          ? schedule.privateGroupPriceUsd
          : schedule.priceUsd,
    };
  }
  if (model === 'per_person') {
    return {
      ...withStart,
      isPrivate: false,
      privatePricing: undefined,
      privateGroupPriceUsd: undefined,
    };
  }
  return withStart;
}

export function scheduleChargeModelConflict(
  schedule: ListingOptionSchedule,
  option: ListingBookingOption
): string | null {
  const model = optionChargeModel(option);
  if (!model) return 'Choose per person or per group pricing in Setup before saving schedules.';
  if (model === 'per_person' && schedule.privatePricing === 'flat_group') {
    return 'This option is priced per person. Create a separate option for per-group pricing.';
  }
  if (model === 'flat_group' && schedule.pricingMode === 'age_dependent') {
    return 'This option is priced per group. Age categories belong on a per-person option.';
  }
  return null;
}

export type ListingOptionChargeModelId = 'per_person' | 'flat_group';

export function chargeModelLabel(model: ListingOptionChargeModelId): string {
  return model === 'flat_group' ? 'per group' : 'per person';
}

export function optionHasSchedulesForChargeModelChange(option: ListingBookingOption): boolean {
  return Array.isArray(option.schedules) && option.schedules.length > 0;
}

export function chargeModelChangeConfirmCopy(input: {
  from: ListingOptionChargeModelId;
  to: ListingOptionChargeModelId;
  scheduleCount: number;
}): { title: string; description: string; confirmLabel: string; cancelLabel: string } {
  const count = Math.max(0, Math.trunc(input.scheduleCount));
  const scheduleWord = count === 1 ? 'schedule' : 'schedules';
  const fromLabel = input.from === 'flat_group' ? 'per-group' : 'per-person';
  const toLabel = input.to === 'flat_group' ? 'per-group' : 'per-person';
  return {
    title: 'Change pricing model?',
    description: `Changing from ${fromLabel} to ${toLabel} pricing will reset pricing and capacity settings across your ${count} existing ${scheduleWord}.\n\nYour schedule dates, operating days and departure times will be preserved. You will need to configure new prices and capacity before these schedules can accept bookings again.\n\nExisting confirmed bookings will remain unaffected.`,
    confirmLabel: 'Change pricing model',
    cancelLabel: 'Cancel',
  };
}

export const CHARGE_MODEL_CHANGE_BLOCKED_COPY =
  'This option has upcoming reservations that use its current pricing model. Create a duplicate option to use a different pricing model without affecting existing bookings.';

/** Keep dates, days, and times. Clear prices and capacity so the schedule cannot sell. */
export function resetScheduleForChargeModelChange(
  schedule: ListingOptionSchedule,
  nextModel: ListingOptionChargeModelId
): ListingOptionSchedule {
  return {
    ...schedule,
    status: 'draft',
    pricingMode: 'uniform',
    priceUsd: 0,
    priceCategories: undefined,
    isPrivate: nextModel === 'flat_group' ? true : false,
    privatePricing: nextModel === 'flat_group' ? 'flat_group' : undefined,
    privateGroupPriceUsd: nextModel === 'flat_group' ? 0 : undefined,
    minPersons: 1,
    maxPersons: 0,
    maxSpotsPerSlot: 0,
    maxGroupsPerSlot: undefined,
    needsConfiguration: true,
  };
}

export function applyChargeModelChangeToOption(
  option: ListingBookingOption,
  nextModel: ListingOptionChargeModelId
): ListingBookingOption {
  const schedules = Array.isArray(option.schedules)
    ? option.schedules.map((schedule) => resetScheduleForChargeModelChange(schedule, nextModel))
    : option.schedules;
  return {
    ...option,
    chargeModel: nextModel,
    pricingMode: 'uniform',
    priceUsd: 0,
    priceCategories: undefined,
    isPrivate: nextModel === 'flat_group',
    privatePricing: nextModel === 'flat_group' ? 'flat_group' : undefined,
    privateGroupPriceUsd: nextModel === 'flat_group' ? 0 : undefined,
    minPersons: 1,
    maxPersons: 0,
    maxSpotsPerSlot: 0,
    maxGroupsPerSlot: undefined,
    schedules,
  };
}

/** New option for a blocked pricing-model change. New ids, no bookings, and no sellable inventory. */
export function duplicateOptionForAlternateChargeModel(
  option: ListingBookingOption,
  nextId: string,
  nextModel: ListingOptionChargeModelId
): ListingBookingOption {
  return applyChargeModelChangeToOption(duplicateBookingOption(option, nextId), nextModel);
}

export function applyChargeModelWithoutReset(
  _option: ListingBookingOption,
  nextModel: ListingOptionChargeModelId
): Partial<ListingBookingOption> {
  if (nextModel === 'flat_group') {
    return {
      chargeModel: 'flat_group',
      privatePricing: 'flat_group',
      isPrivate: true,
    };
  }
  return {
    chargeModel: 'per_person',
    isPrivate: false,
    privatePricing: undefined,
    privateGroupPriceUsd: undefined,
  };
}
