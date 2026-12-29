import { listingTourCapacityFromOptions, capacitySpotsFromBookingOptions } from '../lib/availability-ops';
import { confirmedDepartureKey } from '../lib/last-minute-booking';
import { localYmd } from '../lib/local-ymd';
import { supabase } from '../lib/supabase';
import { createInflightCache } from '../lib/inflight-dedupe';
import { tourAvailabilityCheckMessages, tourPublicAvailabilityRemaining } from '../lib/tour-check-availability';

export type AvailabilityRow = {
  listing_id: string;
  available_date: string;
  capacity: number;
  booked: number;
};

/**
 * Short TTL coalesces TourDetails remount/dep churn (measured 3× duplicate RPCs on PDP open)
 * without long-lived stale inventory. Checkout still validates server-side.
 */
const listingAvailabilityCache = createInflightCache<AvailabilityRow[]>({ ttlMs: 5_000 });
const paidGuestsByDayCache = createInflightCache<Record<string, number>>({ ttlMs: 5_000 });
const paidGuestsBySlotCache = createInflightCache<Record<string, number>>({ ttlMs: 5_000 });
const confirmedDeparturesCache = createInflightCache<Set<string>>({ ttlMs: 5_000 });

export function invalidatePublishedTourOccupancyCache(listingId?: string): void {
  if (!listingId) {
    listingAvailabilityCache.invalidate();
    paidGuestsByDayCache.invalidate();
    paidGuestsBySlotCache.invalidate();
    confirmedDeparturesCache.invalidate();
    return;
  }
  paidGuestsByDayCache.invalidate(listingId);
  paidGuestsBySlotCache.invalidate(listingId);
  confirmedDeparturesCache.invalidate(listingId);
  listingAvailabilityCache.invalidate();
}

/**
 * Fetch availability rows for a listing.
 * Default window is today onward (traveler calendars). Pass fromDate/toDate for partner month grids.
 */
export async function fetchAvailabilityByListingId(
  listingId: string,
  opts?: { fromDate?: string; toDate?: string }
): Promise<AvailabilityRow[]> {
  const client = supabase;
  if (!client) return [];
  const from = opts?.fromDate ?? localYmd();
  const to = opts?.toDate ?? '';
  const cacheKey = `${listingId}|${from}|${to}`;
  return listingAvailabilityCache.get(cacheKey, async () => {
    let query = client
      .from('listing_availability')
      .select('*')
      .eq('listing_id', listingId)
      .gte('available_date', from);
    if (opts?.toDate) query = query.lte('available_date', opts.toDate);
    const { data, error } = await query.order('available_date', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as AvailabilityRow[];
  });
}

/**
 * Partner calendar was requesting availability once per listing.
 * One range query covers every visible listing, then seeds the per-listing cache.
 */
export async function fetchAvailabilityForListings(
  listingIds: string[],
  opts: { fromDate: string; toDate: string }
): Promise<Map<string, AvailabilityRow[]>> {
  const client = supabase;
  const ids = [...new Set(listingIds.filter(Boolean))];
  const grouped = new Map<string, AvailabilityRow[]>();
  for (const id of ids) grouped.set(id, []);
  if (!client || ids.length === 0) return grouped;
  const from = opts.fromDate;
  const to = opts.toDate;
  const { data, error } = await client
    .from('listing_availability')
    .select('listing_id, available_date, capacity, booked')
    .in('listing_id', ids)
    .gte('available_date', from)
    .lte('available_date', to)
    .order('available_date', { ascending: true });
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as AvailabilityRow[]) {
    const list = grouped.get(row.listing_id);
    if (list) list.push(row);
  }
  for (const [id, rows] of grouped) {
    listingAvailabilityCache.seed(`${id}|${from}|${to}`, rows);
  }
  return grouped;
}

/** Inventory-occupying guest counts per departure date (paid + live holds). Failed, expired, and refunded are omitted. */
export async function fetchPublishedTourPaidGuests(
  listingId: string
): Promise<Record<string, number>> {
  const client = supabase;
  if (!client) return {};
  return paidGuestsByDayCache.get(listingId, async () => {
    const { data, error } = await client.rpc('published_tour_paid_guests', {
      p_listing_id: listingId,
    });
    if (error) throw new Error(error.message);
    // Phase 1105: non-array payload ≠ empty occupancy (would invent open seats).
    if (!Array.isArray(data)) {
      throw new Error('Unexpected occupancy response from published_tour_paid_guests');
    }
    const out: Record<string, number> = {};
    for (const row of data as { departure?: unknown; paid_guests?: unknown }[]) {
      const day = String(row.departure ?? '').slice(0, 10);
      const n = Number(row.paid_guests ?? 0);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(n)) out[day] = n;
    }
    return out;
  });
}

/** Slot key: `YYYY-MM-DD|HH:MM` (or `YYYY-MM-DD|` when start_time is null). */
export function tourPaidSlotKey(dayIso: string, startTimeHm?: string | null): string {
  const day = dayIso.slice(0, 10);
  const hm = String(startTimeHm ?? '')
    .trim()
    .match(/^(\d{1,2}):(\d{2})/);
  if (!hm) return `${day}|`;
  return `${day}|${hm[1].padStart(2, '0')}:${hm[2]}`;
}

/** Confirmed paid departures. Holds and unpaid checkout are not included. Missing RPC fails closed. */
export async function fetchPublishedTourConfirmedDepartureKeys(listingId: string): Promise<Set<string>> {
  const client = supabase;
  if (!client) return new Set();
  return confirmedDeparturesCache.get(listingId, async () => {
    const { data, error } = await client.rpc('published_tour_confirmed_departures', {
      p_listing_id: listingId,
    });
    if (error || !Array.isArray(data)) return new Set();
    const out = new Set<string>();
    for (const row of data as { departure?: unknown; start_time_hm?: unknown; booking_option_id?: unknown }[]) {
      const day = String(row.departure ?? '').slice(0, 10);
      const optionId = String(row.booking_option_id ?? '').trim();
      const hm = String(row.start_time_hm ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !optionId || !hm) continue;
      out.add(confirmedDepartureKey(day, hm, optionId));
    }
    return out;
  });
}

/** Occupying guests per date+startTime (paid + live holds). */
export async function fetchPublishedTourPaidGuestsBySlot(
  listingId: string
): Promise<Record<string, number>> {
  const client = supabase;
  if (!client) return {};
  return paidGuestsBySlotCache.get(listingId, async () => {
    const { data, error } = await client.rpc('published_tour_paid_guests_by_slot', {
      p_listing_id: listingId,
    });
    // Phase 1101: missing/failed slot RPC ≠ empty occupancy (every departure looked open).
    if (error) throw new Error(error.message);
    // Phase 1105: non-array payload ≠ empty occupancy.
    if (!Array.isArray(data)) {
      throw new Error('Unexpected occupancy response from published_tour_paid_guests_by_slot');
    }
    const out: Record<string, number> = {};
    for (const row of data as { departure?: unknown; start_time_hm?: unknown; paid_guests?: unknown }[]) {
      const day = String(row.departure ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const n = Number(row.paid_guests ?? 0);
      if (!Number.isFinite(n)) continue;
      const key = tourPaidSlotKey(day, row.start_time_hm == null ? null : String(row.start_time_hm));
      out[key] = n;
    }
    return out;
  });
}

async function fetchTourOptionCapacity(listingId: string): Promise<number | null> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('listings')
    .select('listing_extras')
    .eq('id', listingId)
    .maybeSingle();
  // Phase 1105: listing load failure must not invent default capacity 8.
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Listing not found');
  const extras = data.listing_extras as {
    bookingOptions?: Array<{
      maxSpotsPerSlot?: unknown;
      schedules?: Array<{ maxSpotsPerSlot?: unknown; status?: string } | null> | null;
    }>;
  } | null;
  // Phase 1163: empty option spots → null (callers fail closed; no invent-8).
  return listingTourCapacityFromOptions(capacitySpotsFromBookingOptions(extras?.bookingOptions ?? []));
}

export type AvailabilityCheckOption = {
  id: string;
  title: string;
  description: string;
  selectable: boolean;
};

const AVAILABILITY_CHECK_TIMEOUT_MS = 12_000;

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Availability check timed out.')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** Check if a date has capacity. Public remaining matches checkout: paid + live pending holds. */
export async function checkAvailability(
  listingId: string,
  date: string,
  guests: number,
  opts?: {
    /** HH:MM — when set with slotMaxSpots, counts paid guests for that departure only. */
    startTimeHm?: string | null;
    slotMaxSpots?: number | null;
  }
): Promise<{
  available: boolean;
  remaining?: number;
  error?: string;
  options: AvailabilityCheckOption[];
}> {
  if (!supabase) {
    return {
      available: true,
      options: [
        {
          id: 'offline',
          title: 'Request this date',
          description: 'Availability will be confirmed by the provider.',
          selectable: true,
        },
      ],
    };
  }
  const { data, error } = await withDeadline(
    Promise.resolve(
      supabase
        .from('listing_availability')
        .select('capacity, booked')
        .eq('listing_id', listingId)
        .eq('available_date', date)
        .maybeSingle()
    ),
    AVAILABILITY_CHECK_TIMEOUT_MS
  );
  if (error) {
    return {
      available: false,
      error: error.message,
      options: [
        {
          id: 'error',
          title: 'Could not check availability',
          description: error.message,
          selectable: false,
        },
      ],
    };
  }
  let paidByDay: Record<string, number>;
  let fallbackCap: number | null;
  let paidSlot = 0;
  const startHm = (opts?.startTimeHm ?? '').trim();
  try {
    const occupancy = await withDeadline(
      (async () => {
        const [paidByDayResult, fallbackCapResult, paidBySlotResult] = await Promise.all([
          fetchPublishedTourPaidGuests(listingId),
          fetchTourOptionCapacity(listingId),
          startHm ? fetchPublishedTourPaidGuestsBySlot(listingId) : Promise.resolve(null),
        ]);
        return { paidByDayResult, fallbackCapResult, paidBySlotResult };
      })(),
      AVAILABILITY_CHECK_TIMEOUT_MS
    );
    paidByDay = occupancy.paidByDayResult;
    fallbackCap = occupancy.fallbackCapResult;
    if (startHm && occupancy.paidBySlotResult) {
      paidSlot = occupancy.paidBySlotResult[tourPaidSlotKey(date, startHm)] ?? 0;
    }
  } catch (e) {
    // Phase 1192: occupancy/capacity RPC failure → error path (not unhandled reject / sold-out UX).
    const message = e instanceof Error ? e.message : 'Could not check availability';
    return {
      available: false,
      error: message,
      options: [
        {
          id: 'error',
          title: 'Could not check availability',
          description: message,
          selectable: false,
        },
      ],
    };
  }
  const dayOverride =
    data && typeof data.capacity === 'number' && Number.isFinite(Number(data.capacity))
      ? Number(data.capacity)
      : null;

  const { available, remaining, scope } = tourPublicAvailabilityRemaining({
    date,
    guests,
    dayCapacityOverride: dayOverride,
    paidGuestsDay: paidByDay[date] ?? 0,
    fallbackDayCapacity: fallbackCap,
    startTimeHm: startHm || null,
    slotMaxSpots: opts?.slotMaxSpots ?? null,
    paidGuestsSlot: paidSlot,
  });

  if (!available) {
    // Phase 1190: unknown listing-wide fallback is not “fully booked” (1163 / 1191–1192).
    const slotResolved =
      Boolean(startHm) &&
      typeof opts?.slotMaxSpots === 'number' &&
      Number.isFinite(opts.slotMaxSpots) &&
      opts.slotMaxSpots >= 0;
    const capacityUnknown =
      dayOverride == null &&
      !slotResolved &&
      (fallbackCap == null || !Number.isFinite(fallbackCap) || fallbackCap < 1);
    if (capacityUnknown) {
      return {
        available: false,
        remaining: 0,
        error: 'Listing capacity is not configured.',
        options: [
          {
            id: 'capacity-unknown',
            title: 'Could not verify capacity',
            description: 'This tour does not have a configured capacity for this date. Try another date or contact the operator.',
            selectable: false,
          },
        ],
      };
    }
    const msg = tourAvailabilityCheckMessages(remaining, guests, scope, startHm || null);
    return {
      available: false,
      remaining,
      options: [
        {
          id: 'full',
          title: msg.title,
          description: msg.description,
          selectable: false,
        },
      ],
    };
  }
  const msg = tourAvailabilityCheckMessages(remaining, guests, scope, startHm || null);
  return {
    available: true,
    remaining,
    options: [
      {
        id: 'slot',
        title: msg.title,
        description: msg.description,
        selectable: true,
      },
    ],
  };
}

/** Occupancy is paid + live holds. Do not mutate listing_availability.booked (stale footgun). */
export async function incrementAvailabilityBooked(
  listingId: string,
  date: string,
  guests = 1
): Promise<boolean> {
  void listingId;
  void date;
  void guests;
  return true;
}

/** Occupancy is paid + live holds. Do not mutate listing_availability.booked (stale footgun). */
export async function decrementAvailabilityBooked(
  listingId: string,
  date: string,
  guests = 1
): Promise<boolean> {
  void listingId;
  void date;
  void guests;
  return true;
}

/**
 * Supplier: upsert availability for a listing (set capacity for dates).
 * Always writes booked: 0 — occupancy uses paid + live holds; leaving a stale booked
 * value would fail booked_lte_capacity when blocking (capacity 0) or lowering a cap.
 */
export async function upsertAvailability(
  listingId: string,
  entries: { available_date: string; capacity: number }[]
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  if (entries.length === 0) return { success: true };
  const { error } = await supabase.from('listing_availability').upsert(
    entries.map((e) => ({
      listing_id: listingId,
      available_date: e.available_date,
      capacity: e.capacity,
      booked: 0,
    })),
    { onConflict: 'listing_id,available_date' }
  );
  if (error) return { success: false, error: error.message };
  invalidatePublishedTourOccupancyCache(listingId);
  return { success: true };
}

export async function deleteAvailability(
  listingId: string,
  date: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const { error } = await supabase
    .from('listing_availability')
    .delete()
    .eq('listing_id', listingId)
    .eq('available_date', date);
  if (error) return { success: false, error: error.message };
  invalidatePublishedTourOccupancyCache(listingId);
  return { success: true };
}

/** Supplier: clear capacity overrides for a date range (returns nights/days to weekday defaults). */
export async function deleteAvailabilityRange(
  listingId: string,
  dates: string[]
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  if (dates.length === 0) return { success: true };
  const { error } = await supabase
    .from('listing_availability')
    .delete()
    .eq('listing_id', listingId)
    .in('available_date', dates);
  if (error) return { success: false, error: error.message };
  invalidatePublishedTourOccupancyCache(listingId);
  return { success: true };
}
