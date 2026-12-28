import { nightsOccupiedByStay } from './stayOccupancy';
import {
  cancellationDepartureGroups,
  cancellationDepartureKey,
  type CancellationCandidate,
} from './supplier-cancellation-workflow';

export type CancellationInventoryPlan = {
  tourSlots: Array<{ listingId: string; date: string; startHm: string }>;
  stayNights: Array<{ listingId: string; date: string }>;
  rentalBlocks: Array<{ listingId: string; variantId: string; startsAt: string; endsAt: string }>;
};

const EMPTY_PLAN: CancellationInventoryPlan = {
  tourSlots: [],
  stayNights: [],
  rentalBlocks: [],
};

function stayNightsFor(row: CancellationCandidate): string[] {
  if (!row.date) return [];
  const checkOut = row.endDate && row.endDate > row.date ? row.endDate : '';
  if (!checkOut) return [row.date];
  return nightsOccupiedByStay(row.date, checkOut);
}

function eligibleOnListing(
  pool: readonly CancellationCandidate[],
  listingId: string,
  family: CancellationCandidate['family']
): CancellationCandidate[] {
  return pool.filter((row) => (
    row.listingId === listingId
    && row.family === family
    && (row.eligiblePaid || row.eligibleUnpaid)
  ));
}

/** Preview the automatic close. The server repeats this check in the cancel transaction. */
export function planCancellationInventoryBlocks(input: {
  pool: readonly CancellationCandidate[];
  succeededIds: readonly string[];
  closeFullDepartures: boolean;
}): CancellationInventoryPlan {
  if (!input.closeFullDepartures) return EMPTY_PLAN;

  const succeeded = new Set(input.succeededIds);
  const cancelled = input.pool.filter((row) => succeeded.has(row.id));
  const tourSlots: CancellationInventoryPlan['tourSlots'] = [];
  const stayNights: CancellationInventoryPlan['stayNights'] = [];
  const rentalBlocks: CancellationInventoryPlan['rentalBlocks'] = [];
  const seenTour = new Set<string>();
  const seenStay = new Set<string>();
  const seenRental = new Set<string>();

  for (const group of cancellationDepartureGroups(cancelled.filter((row) => row.family === 'tour'))) {
    const sample = cancelled.find((row) => cancellationDepartureKey(row) === group.key);
    if (!sample?.date || !sample.startHm) continue;
    const remaining = eligibleOnListing(input.pool, sample.listingId, 'tour').some((row) => (
      cancellationDepartureKey(row) === group.key && !succeeded.has(row.id)
    ));
    if (remaining) continue;
    const key = `${sample.listingId}|${sample.date}|${sample.startHm}`;
    if (seenTour.has(key)) continue;
    seenTour.add(key);
    tourSlots.push({ listingId: sample.listingId, date: sample.date, startHm: sample.startHm });
  }

  for (const row of cancelled.filter((item) => item.family === 'stay')) {
    for (const night of stayNightsFor(row)) {
      const stillOccupied = eligibleOnListing(input.pool, row.listingId, 'stay').some((other) => (
        !succeeded.has(other.id) && stayNightsFor(other).includes(night)
      ));
      if (stillOccupied) continue;
      const key = `${row.listingId}|${night}`;
      if (seenStay.has(key)) continue;
      seenStay.add(key);
      stayNights.push({ listingId: row.listingId, date: night });
    }
  }

  for (const row of cancelled.filter((item) => item.family === 'rental')) {
    if (!row.rentalStartsAt || !row.rentalEndsAt) continue;
    const stillOccupied = eligibleOnListing(input.pool, row.listingId, 'rental').some((other) => {
      if (succeeded.has(other.id)) return false;
      if (row.optionId && other.optionId && row.optionId !== other.optionId) return false;
      return Boolean(other.rentalStartsAt && other.rentalEndsAt)
        && other.rentalStartsAt < row.rentalEndsAt
        && other.rentalEndsAt > row.rentalStartsAt;
    });
    if (stillOccupied) continue;
    const key = `${row.listingId}|${row.optionId}|${row.rentalStartsAt}|${row.rentalEndsAt}`;
    if (seenRental.has(key)) continue;
    seenRental.add(key);
    rentalBlocks.push({
      listingId: row.listingId,
      variantId: row.optionId,
      startsAt: row.rentalStartsAt,
      endsAt: row.rentalEndsAt,
    });
  }

  return { tourSlots, stayNights, rentalBlocks };
}

export function cancellationInventorySummary(
  plan: CancellationInventoryPlan,
  closeFullDepartures: boolean
): string {
  if (!closeFullDepartures) {
    return 'These places will be released. The departure stays open for new bookings.';
  }
  const parts: string[] = [];
  if (plan.tourSlots.length) {
    parts.push(
      `${plan.tourSlots.length} departure${plan.tourSlots.length === 1 ? '' : 's'}`
    );
  }
  if (plan.stayNights.length) {
    parts.push(`${plan.stayNights.length} stay night${plan.stayNights.length === 1 ? '' : 's'}`);
  }
  if (plan.rentalBlocks.length) {
    parts.push(`${plan.rentalBlocks.length} rental period${plan.rentalBlocks.length === 1 ? '' : 's'}`);
  }
  if (parts.length === 0) {
    return 'A departure stays open while another booking on it is still active.';
  }
  return `New bookings will be blocked immediately for ${parts.join(', ')}, including while refunds are processing. You can reopen them in Calendar.`;
}

export function cancellationClosedInventoryNote(input: {
  closeFullDepartures: boolean;
  closed?: {
    tourSlots?: number;
    stayNights?: number;
    rentalBlocks?: number;
  } | null;
}): string {
  if (!input.closeFullDepartures) {
    return 'Cancelled places were released. The departure stays open for new bookings.';
  }
  const closed = (input.closed?.tourSlots ?? 0)
    + (input.closed?.stayNights ?? 0)
    + (input.closed?.rentalBlocks ?? 0);
  if (closed === 0) {
    return 'Bookings were cancelled. A departure stayed open because another booking on it is still active.';
  }
  return 'Affected departures are closed to new bookings. Reopen them in Calendar when you are ready.';
}

export function cancellationDepartureLabel(row: Pick<CancellationCandidate, 'listingTitle' | 'optionLabel' | 'date' | 'startHm'>): string {
  return [row.listingTitle, row.optionLabel, row.date, row.startHm].filter(Boolean).join(' · ');
}

export { cancellationDepartureKey };
