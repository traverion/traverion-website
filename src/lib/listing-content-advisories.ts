import { durationToMinutes } from '../data/listings';

/**
 * Non-blocking supplier notices. These never rewrite listing content and never
 * block publish. Stored supplier copy stays as the supplier wrote it.
 */
export function durationConsistencyAdvisories(input: {
  listingDuration?: string | null;
  optionDuration?: string | null;
  description?: string | null;
}): string[] {
  const out: string[] = [];
  const listingMin = durationToMinutes(input.listingDuration ?? '');
  const optionMin = durationToMinutes(input.optionDuration ?? '');
  if (listingMin > 0 && optionMin > 0 && listingMin !== optionMin) {
    out.push(
      'The listing duration and this option’s duration are different. Travelers can see both, so confirm which length is accurate.'
    );
  }
  const described = durationRangeHours(input.description ?? '');
  const shown = optionMin > 0 ? optionMin : listingMin;
  if (described && shown > 0) {
    const shownHours = shown / 60;
    const low = Math.min(described.from, described.to);
    const high = Math.max(described.from, described.to);
    if (shownHours < low || shownHours > high) {
      out.push(
        `The description says ${low}–${high} hours, which does not include the duration shown to travelers.`
      );
    } else if (low !== high) {
      out.push(
        `The description says this can last ${low}–${high} hours, while the duration travelers see is a fixed length. Confirm that fixed duration is what you sell.`
      );
    }
  }
  return out;
}

export function capacityCopyAdvisories(input: {
  optionInfo?: string | null;
  maxPersons?: number | null;
  maxSpotsPerSlot?: number | null;
}): string[] {
  const stated = statedGuestLimit(input.optionInfo ?? '');
  if (stated == null) return [];
  const persons = Math.floor(Number(input.maxPersons ?? 0));
  const spots = Math.floor(Number(input.maxSpotsPerSlot ?? 0));
  const limits = [persons, spots].filter((n) => n >= 1);
  if (limits.length === 0 || limits.includes(stated)) return [];
  return [
    'The option description mentions a different guest limit than the capacity set for this option. Confirm the number travelers should rely on.',
  ];
}

function durationRangeHours(text: string): { from: number; to: number } | null {
  const match = text.match(/\b(\d{1,2})\s*(?:–|—|-|to)\s*(\d{1,2})\s*hours?\b/i);
  if (!match) return null;
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < 1) return null;
  return { from, to };
}

function statedGuestLimit(text: string): number | null {
  const match = text.match(/\b(?:maximum of|max(?:imum)? guests of|up to)\s+(\d{1,3})\b/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 1 ? n : null;
}
