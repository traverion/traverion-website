/**
 * Traveler participant mix under a selected booking OPTION.
 * Age categories are not options — quantities are chosen after the option is selected.
 */

import type { ListingBookingOption, ListingPriceCategory } from '../types/listingExtras';
import { activePriceCategories, formatPriceCategoryAgeRange, optionPricingMode } from './price-categories';

export type ParticipantMixLine = {
  categoryId: string;
  label: string;
  kind: ListingPriceCategory['kind'];
  quantity: number;
  unitPrice: number;
  ageMin: number | null;
  ageMax: number | null;
  requiresAdult: boolean;
  countsTowardCapacity: boolean;
};

export type ParticipantMixSelection = Record<string, number>; // categoryId → qty

export function optionUsesFlatGroupPrice(option: ListingBookingOption | null | undefined): boolean {
  if (!option) return false;
  return option.chargeModel === 'flat_group' || Boolean(option.isPrivate && option.privatePricing === 'flat_group');
}

export function optionUsesAgePricing(option: ListingBookingOption | null | undefined): boolean {
  if (!option) return false;
  if (optionUsesFlatGroupPrice(option)) return false;
  return optionPricingMode(option) === 'age_dependent' && activePriceCategories(option).length > 0;
}

export function optionUsesPrivateFlatPrice(option: ListingBookingOption | null | undefined): boolean {
  return Boolean(option?.isPrivate && option.privatePricing === 'flat_group');
}

export function buildParticipantMixLines(
  option: ListingBookingOption,
  selection: ParticipantMixSelection
): ParticipantMixLine[] {
  return activePriceCategories(option).map((c) => ({
    categoryId: c.id,
    label: c.label.trim() || 'Participant',
    kind: c.kind,
    quantity: Math.max(0, Math.floor(Number(selection[c.id] ?? 0) || 0)),
    unitPrice: c.priceUsd,
    ageMin: c.ageMin,
    ageMax: c.ageMax,
    requiresAdult: Boolean(c.requiresAdult),
    countsTowardCapacity: c.countsTowardCapacity !== false,
  }));
}

export function totalGuestsFromMix(lines: ParticipantMixLine[]): number {
  return lines.reduce((sum, l) => sum + (l.countsTowardCapacity ? l.quantity : 0), 0);
}

export function totalHeadcountFromMix(lines: ParticipantMixLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

export function mixLineAmount(line: ParticipantMixLine): number {
  return Math.round(line.unitPrice * line.quantity * 100) / 100;
}

export function mixSubtotal(lines: ParticipantMixLine[]): number {
  return Math.round(lines.reduce((sum, l) => sum + mixLineAmount(l), 0) * 100) / 100;
}

/** “2 Adults · 1 Child” — supplier labels stay verbatim when already plural / irregular. */
export function formatParticipantQuantityLabel(quantity: number, label: string): string {
  const trimmed = (label || 'Participant').trim() || 'Participant';
  if (quantity === 1) return `${quantity} ${trimmed}`;
  const lower = trimmed.toLowerCase();
  if (lower.endsWith('s')) return `${quantity} ${trimmed}`;
  if (lower === 'child') return `${quantity} Children`;
  if (lower === 'person') return `${quantity} People`;
  return `${quantity} ${trimmed}s`;
}

export function formatMixSummary(lines: ParticipantMixLine[]): string {
  const parts = lines
    .filter((l) => l.quantity > 0)
    .map((l) => formatParticipantQuantityLabel(l.quantity, l.label));
  return parts.join(' · ');
}

export function formatParticipantAgeSuffix(
  ages: Pick<ParticipantMixLine, 'ageMin' | 'ageMax'>
): string {
  const range = formatPriceCategoryAgeRange(ages).replace(/^Age /, '').replace(/^Up to age /, 'up to ');
  return range ? ` (${range})` : '';
}

export function formatMixSummaryCompact(lines: ParticipantMixLine[]): string {
  const parts = lines
    .filter((l) => l.quantity > 0)
    .map((l) => `${formatParticipantQuantityLabel(l.quantity, l.label)}${formatParticipantAgeSuffix(l)}`);
  return parts.join(' · ');
}

/** Human label for a booking row: prefers guest_breakdown, then Participants: note, then guest count. */
export function formatBookingParticipantsLabel(
  booking: {
    guests?: number | null;
    guest_breakdown?: { label?: string; quantity?: number; categoryId?: string }[] | null;
    special_requests?: string | null;
  },
  categories?: Array<{ id: string; ageMin?: number | null; ageMax?: number | null }> | null
): string {
  const fromCol = (booking.guest_breakdown ?? [])
    .filter((r) => r && typeof r.quantity === 'number' && r.quantity > 0 && r.label)
    .map((r) => {
      const cat = categories?.find((c) => c.id === r.categoryId);
      return `${formatParticipantQuantityLabel(r.quantity!, String(r.label))}${
        cat ? formatParticipantAgeSuffix({ ageMin: cat.ageMin ?? null, ageMax: cat.ageMax ?? null }) : ''
      }`;
    });
  if (fromCol.length > 0) return fromCol.join(' · ');
  const notes = booking.special_requests ?? '';
  for (const line of notes.split(/\n+/)) {
    const m = line.trim().match(/^Participants:\s*(.+)$/i);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  const n = typeof booking.guests === 'number' ? booking.guests : 0;
  if (n <= 0) return '—';
  return `${n} ${n === 1 ? 'guest' : 'guests'}`;
}

export function emptyMixSelection(option: ListingBookingOption): ParticipantMixSelection {
  const sel: ParticipantMixSelection = {};
  for (const c of activePriceCategories(option)) {
    sel[c.id] = c.kind === 'adult' ? 1 : 0;
  }
  return sel;
}

/** Keep traveler counts when category ids differ between options that share the same kinds. */
export function remapMixToOption(
  nextOption: ListingBookingOption,
  previousOption: ListingBookingOption | null,
  previous: ParticipantMixSelection
): ParticipantMixSelection {
  const seeded = emptyMixSelection(nextOption);
  if (Object.keys(previous).length === 0) return seeded;
  const qtyByKind = new Map<string, number>();
  if (previousOption) {
    for (const line of buildParticipantMixLines(previousOption, previous)) {
      qtyByKind.set(line.kind, (qtyByKind.get(line.kind) ?? 0) + line.quantity);
    }
  }
  for (const category of activePriceCategories(nextOption)) {
    if (typeof previous[category.id] === 'number') seeded[category.id] = previous[category.id];
    else if (qtyByKind.has(category.kind)) seeded[category.id] = qtyByKind.get(category.kind)!;
  }
  return seeded;
}

/**
 * Per-category stepper ceiling when inventory has limited spots left.
 * Each category shares one capacity pool (partyMax), not independent caps.
 */
export function participantCategoryQuantityMax(params: {
  option: ListingBookingOption;
  categoryId: string;
  selection: ParticipantMixSelection;
  partyMax: number;
}): number {
  const { option, categoryId, selection, partyMax } = params;
  const cat = activePriceCategories(option).find((c) => c.id === categoryId);
  if (!cat) return 0;
  const lines = buildParticipantMixLines(option, selection);
  const otherCapacity = lines
    .filter((l) => l.categoryId !== categoryId && l.countsTowardCapacity)
    .reduce((sum, l) => sum + l.quantity, 0);
  const otherHeadcount = lines
    .filter((l) => l.categoryId !== categoryId)
    .reduce((sum, l) => sum + l.quantity, 0);
  if (cat.countsTowardCapacity === false) {
    return Math.max(0, Math.floor(option.maxPersons - otherHeadcount));
  }
  const roomInventory = Math.floor(partyMax) - otherCapacity;
  const roomOption = Math.floor(option.maxPersons) - otherCapacity;
  return Math.max(0, Math.min(roomInventory, roomOption));
}

export function validateParticipantMix(
  option: ListingBookingOption,
  selection: ParticipantMixSelection
): string | null {
  if (!optionUsesAgePricing(option)) return null;
  const lines = buildParticipantMixLines(option, selection);
  const capacityGuests = totalGuestsFromMix(lines);
  const headcount = totalHeadcountFromMix(lines);
  if (headcount < 1) return 'Add at least one participant.';
  if (capacityGuests < option.minPersons) {
    return option.minPersons === 1
      ? 'At least 1 guest is required.'
      : `At least ${option.minPersons} guests are required for this option.`;
  }
  if (capacityGuests > option.maxPersons) {
    return `No more than ${option.maxPersons} guests allowed for this option.`;
  }
  const adults = lines
    .filter((l) => l.kind === 'adult' || l.kind === 'senior')
    .reduce((s, l) => s + l.quantity, 0);
  for (const line of lines) {
    if (line.quantity > 0 && line.requiresAdult && adults < 1) {
      return `${line.label} must be accompanied by an adult.`;
    }
  }
  if (!lines.some((l) => l.quantity > 0 && l.unitPrice > 0) && mixSubtotal(lines) === 0) {
    // Allow all-free only if at least one free ticket selected (rare); still require headcount
    if (lines.every((l) => l.unitPrice === 0)) return null;
  }
  return null;
}

export type GuestBreakdownRow = {
  categoryId: string;
  label: string;
  kind: string;
  quantity: number;
  unitPrice: number;
};

export function guestBreakdownFromLines(lines: ParticipantMixLine[]): GuestBreakdownRow[] {
  return lines
    .filter((l) => l.quantity > 0)
    .map((l) => ({
      categoryId: l.categoryId,
      label: l.label,
      kind: l.kind,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
    }));
}

export function parseGuestBreakdown(raw: unknown): GuestBreakdownRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x) => x != null && typeof x === 'object')
    .map((x) => {
      const o = x as Record<string, unknown>;
      return {
        categoryId: typeof o.categoryId === 'string' ? o.categoryId : '',
        label: typeof o.label === 'string' ? o.label : 'Guest',
        kind: typeof o.kind === 'string' ? o.kind : 'participant',
        quantity: typeof o.quantity === 'number' ? Math.max(0, Math.floor(o.quantity)) : 0,
        unitPrice: typeof o.unitPrice === 'number' && Number.isFinite(o.unitPrice) ? Math.max(0, o.unitPrice) : 0,
      };
    })
    .filter((r) => r.quantity > 0);
}
