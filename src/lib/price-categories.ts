/**
 * Price categories live under a booking OPTION (product variant).
 * They are NOT options themselves — Adult/Child are participant types with quantities.
 */

import type {
  ListingBookingOption,
  ListingPriceCategory,
  ListingPriceCategoryKind,
  ListingPricingMode,
} from '../types/listingExtras';

export const PRICE_CATEGORY_KIND_PRESETS: {
  kind: ListingPriceCategoryKind;
  label: string;
  ageMin: number;
  ageMax: number;
}[] = [
  { kind: 'adult', label: 'Adult', ageMin: 13, ageMax: 99 },
  { kind: 'youth', label: 'Youth', ageMin: 13, ageMax: 17 },
  { kind: 'child', label: 'Child', ageMin: 4, ageMax: 12 },
  { kind: 'infant', label: 'Infant', ageMin: 0, ageMax: 3 },
  { kind: 'senior', label: 'Senior', ageMin: 65, ageMax: 99 },
];

export function newPriceCategoryId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `cat-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createPriceCategory(
  partial: Partial<ListingPriceCategory> & Pick<ListingPriceCategory, 'label' | 'kind'>
): ListingPriceCategory {
  const preset = PRICE_CATEGORY_KIND_PRESETS.find((p) => p.kind === partial.kind);
  return {
    id: partial.id?.trim() || newPriceCategoryId(),
    label: partial.label.trim() || preset?.label || 'Participant',
    kind: partial.kind,
    ageMin: partial.ageMin === undefined ? preset?.ageMin ?? null : partial.ageMin,
    ageMax: partial.ageMax === undefined ? preset?.ageMax ?? null : partial.ageMax,
    priceUsd: typeof partial.priceUsd === 'number' && Number.isFinite(partial.priceUsd)
      ? Math.max(0, partial.priceUsd)
      : 0,
    notPermitted: Boolean(partial.notPermitted),
    countsTowardCapacity: partial.countsTowardCapacity !== false,
    requiresAdult: Boolean(partial.requiresAdult),
  };
}

/** Default Adult + Child starter set for age-dependent pricing. */
export function defaultAgeDependentCategories(adultPrice = 0, childPrice = 0): ListingPriceCategory[] {
  return [
    createPriceCategory({
      kind: 'adult',
      label: 'Adult',
      ageMin: 13,
      ageMax: 99,
      priceUsd: adultPrice,
    }),
    createPriceCategory({
      kind: 'child',
      label: 'Child',
      ageMin: 4,
      ageMax: 12,
      priceUsd: childPrice,
      requiresAdult: true,
    }),
  ];
}

export function formatPriceCategoryAgeRange(c: Pick<ListingPriceCategory, 'ageMin' | 'ageMax'>): string {
  const min = c.ageMin;
  const max = c.ageMax;
  if (min == null && max == null) return '';
  if (min != null && max == null) return `Age ${min}+`;
  if (min == null && max != null) return `Up to age ${max}`;
  if (min === max) return `Age ${min}`;
  return `Age ${min}–${max}`;
}

/** Pricing fields shared by a bookable option and a seasonal schedule. */
export type PricedBookingShape = Pick<
  ListingBookingOption,
  | 'pricingMode'
  | 'priceUsd'
  | 'priceCategories'
  | 'isPrivate'
  | 'privatePricing'
  | 'privateGroupPriceUsd'
  | 'chargeModel'
  | 'maxPersons'
>;

export function optionUsesGroupCharge(option: PricedBookingShape): boolean {
  return option.chargeModel === 'flat_group' || Boolean(option.isPrivate && option.privatePricing === 'flat_group');
}

/** Traveler-facing unit label: "€149 per person" or "€899 per group, up to 8 guests". */
export function travelerChargePriceLabel(
  option: PricedBookingShape,
  formatAmount: (n: number) => string
): string {
  const amount = optionHeadlineUnitPrice(option);
  if (!(amount > 0)) return 'Price not set';
  if (optionUsesGroupCharge(option)) {
    const max = typeof option.maxPersons === 'number' && option.maxPersons >= 1 ? option.maxPersons : null;
    return max
      ? `${formatAmount(amount)} per group, up to ${max} guest${max === 1 ? '' : 's'}`
      : `${formatAmount(amount)} per group`;
  }
  return `${formatAmount(amount)} per person`;
}

export function activePriceCategories(option: PricedBookingShape): ListingPriceCategory[] {
  if (option.pricingMode !== 'age_dependent') return [];
  return (option.priceCategories ?? []).filter((c) => !c.notPermitted && c.label.trim());
}

export function optionPricingMode(option: PricedBookingShape): ListingPricingMode {
  return option.pricingMode === 'age_dependent' ? 'age_dependent' : 'uniform';
}

/**
 * Catalog / legacy unit price: adult (or first priced) category when age-dependent;
 * otherwise option.priceUsd.
 */
export function optionHeadlineUnitPrice(option: PricedBookingShape): number {
  if (option.chargeModel === 'flat_group' || (option.isPrivate && option.privatePricing === 'flat_group')) {
    const flat = option.privateGroupPriceUsd ?? option.priceUsd ?? 0;
    if (flat > 0) return flat;
  }
  if (optionPricingMode(option) === 'age_dependent') {
    const cats = activePriceCategories(option);
    const adult = cats.find((c) => c.kind === 'adult' && c.priceUsd > 0);
    if (adult) return adult.priceUsd;
    const priced = cats.filter((c) => c.priceUsd > 0).sort((a, b) => b.priceUsd - a.priceUsd);
    if (priced[0]) return priced[0].priceUsd;
  }
  return typeof option.priceUsd === 'number' && option.priceUsd > 0 ? option.priceUsd : 0;
}

/** Keep priceUsd in sync for checkout / catalog until mixed-pax quotes ship. */
export function syncOptionHeadlinePrice(option: ListingBookingOption): ListingBookingOption {
  const headline = optionHeadlineUnitPrice(option);
  if (headline > 0 && option.priceUsd !== headline) {
    return { ...option, priceUsd: headline };
  }
  return option;
}

export function listingShapeHasBookablePrice(option: PricedBookingShape): boolean {
  return optionHeadlineUnitPrice(option) > 0;
}

export function priceCategoryValidationMessages(option: PricedBookingShape): string[] {
  const msg: string[] = [];
  if (option.isPrivate && option.privatePricing === 'flat_group') {
    const flat = option.privateGroupPriceUsd ?? 0;
    if (flat <= 0) msg.push('Set a group price greater than zero.');
    return msg;
  }

  if (optionPricingMode(option) === 'uniform') {
    if (option.priceUsd <= 0) msg.push('Enter a price greater than zero.');
    return msg;
  }

  const cats = option.priceCategories ?? [];
  const usable = cats.filter((c) => !c.notPermitted);
  if (usable.length === 0) {
    msg.push('Add at least one age category travelers can book (for example Adult).');
    return msg;
  }
  for (const c of usable) {
    if (!c.label.trim()) msg.push('Every age category needs a label.');
    if (c.priceUsd < 0) msg.push(`“${c.label || 'Category'}” cannot have a negative price.`);
    if (c.ageMin != null && c.ageMax != null && c.ageMin > c.ageMax) {
      msg.push(`“${c.label || 'Category'}” age range is invalid (min above max).`);
    }
  }
  if (!usable.some((c) => c.priceUsd > 0) && !usable.every((c) => c.priceUsd === 0)) {
    msg.push('Set a price for at least one age category (use 0 only when that category is free).');
  }
  if (!usable.some((c) => c.priceUsd > 0) && usable.every((c) => c.priceUsd === 0)) {
    // All free is unusual but allowed for e.g. infants-only add-on — require adult-priced for sellable tours
    msg.push('Enter a price greater than zero for at least one age category.');
  }
  return msg;
}

export type TravelerPriceFact = {
  label: string;
  amountLabel: string;
  ages: string | null;
};

/** Traveler-facing option price. Identical label+price rows collapse so raw category records are not repeated. */
export function travelerOptionPriceFacts(
  option: PricedBookingShape,
  formatAmount: (n: number) => string
): { lead: string; facts: TravelerPriceFact[] } {
  if (optionUsesGroupCharge(option)) {
    return {
      lead: travelerChargePriceLabel(option, formatAmount),
      facts: [],
    };
  }
  if (optionPricingMode(option) === 'age_dependent') {
    const cats = activePriceCategories(option);
    const seen = new Set<string>();
    const facts: TravelerPriceFact[] = [];
    for (const c of cats) {
      const label = c.label.trim();
      const key = `${label.toLowerCase()}|${c.priceUsd}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ages = formatPriceCategoryAgeRange(c).replace(/^Age /, 'Ages ') || null;
      facts.push({ label, amountLabel: formatAmount(c.priceUsd), ages });
    }
    const priced = cats.filter((c) => c.priceUsd > 0).map((c) => c.priceUsd);
    const from = priced.length ? Math.min(...priced) : 0;
    return {
      lead: from > 0 ? `From ${formatAmount(from)}` : facts[0]?.amountLabel ?? 'Price not set',
      facts,
    };
  }
  return {
    lead: option.priceUsd > 0 ? `${formatAmount(option.priceUsd)} per person` : 'Price not set',
    facts: [],
  };
}

export function summarizeOptionPricing(
  option: PricedBookingShape,
  formatAmount: (n: number) => string
): string {
  if (optionUsesGroupCharge(option)) {
    const flat = option.privateGroupPriceUsd ?? option.priceUsd;
    return flat > 0 ? travelerChargePriceLabel(option, formatAmount) : 'Per group — set price';
  }
  if (optionPricingMode(option) === 'age_dependent') {
    const cats = activePriceCategories(option);
    if (cats.length === 0) return 'Age pricing — add categories';
    return cats
      .map((c) => `${c.label.trim()} ${formatAmount(c.priceUsd)}`)
      .join(' · ');
  }
  return option.priceUsd > 0 ? travelerChargePriceLabel(option, formatAmount) : 'Set price';
}
