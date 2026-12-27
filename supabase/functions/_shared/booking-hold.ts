/** Stripe Checkout session expiry. A live Instant Book hold reserves inventory for this long. */
export const CHECKOUT_HOLD_MINUTES = 60;

export type InventoryHoldRow = {
  status?: string | null;
  payment_status?: string | null;
  hold_expires_at?: string | null;
  created_at?: string | null;
};

/**
 * True when this row must block Tour spots or Stay nights.
 * Instant Book pending occupies only while hold_expires_at is still in the future
 * (the same instant as the Stripe Checkout session). Expired, failed, and cancelled
 * rows release the seats. Request-to-Book authorized holds until the approval window ends.
 */
export function bookingOccupiesInventory(row: InventoryHoldRow, nowMs: number = Date.now()): boolean {
  if ((row.status ?? '').trim().toLowerCase() === 'cancelled') return false;
  const pay = (row.payment_status ?? 'pending').trim().toLowerCase();
  if (pay === 'paid' || pay === 'complete' || pay === 'succeeded' || pay === 'refunded') return true;
  if (pay === 'authorized' || pay === 'pending') {
    if (!row.hold_expires_at) {
      if (pay !== 'authorized') return false;
      const created = row.created_at ? Date.parse(row.created_at) : nowMs;
      return Number.isFinite(created) && created > nowMs - 24 * 60 * 60 * 1000;
    }
    const exp = Date.parse(row.hold_expires_at);
    return Number.isFinite(exp) && exp > nowMs;
  }
  return false;
}

/** Public stay calendar uses the same occupancy rule, including a live checkout hold. */
export function bookingOccupiesPublicStayCalendar(row: InventoryHoldRow, nowMs: number = Date.now()): boolean {
  return bookingOccupiesInventory(row, nowMs);
}

export type TourCheckoutOccupancyRow = InventoryHoldRow & {
  id?: string | null;
  booking_date?: string | null;
  guests?: number | null;
  start_time?: string | null;
  /** When present, inventory seats stay on purchased departure even if start_time was ops-edited. */
  purchase_snapshot?: unknown;
  booking_option_id?: string | null;
};

/** Normalize HH:MM / HH:MM:SS to HH:MM for departure-slot matching. */
export function normalizeTourStartTimeHm(raw: string | null | undefined): string {
  const t = String(raw ?? '').trim();
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/**
 * Inventory departure slot for a booking row.
 * Prefer purchase_snapshot.startTimeHm (sold seat); fall back to live start_time.
 */
export function inventoryStartTimeHmFromBooking(row: {
  start_time?: string | null;
  purchase_snapshot?: unknown;
}): string {
  const snap = row.purchase_snapshot;
  if (snap && typeof snap === 'object') {
    const hm = (snap as { startTimeHm?: unknown }).startTimeHm;
    if (typeof hm === 'string') {
      const fromSnap = normalizeTourStartTimeHm(hm);
      if (fromSnap) return fromSnap;
    }
  }
  return normalizeTourStartTimeHm(row.start_time);
}

/**
 * Checkout tour occupancy: paid, live Instant Book holds, and authorized Request-to-Book.
 * When startTime is set, only count bookings on that departure slot (multi-schedule same day).
 * Slot match uses purchased startTimeHm when present so ops edits cannot move sold seats.
 */
export function tourCheckoutOccupiedGuests(
  rows: TourCheckoutOccupancyRow[],
  departure: string,
  excludeBookingId?: string | null,
  nowMs: number = Date.now(),
  startTime?: string | null
): number {
  const slot = normalizeTourStartTimeHm(startTime);
  let n = 0;
  for (const row of rows) {
    if (excludeBookingId && String(row.id ?? '') === excludeBookingId) continue;
    if (!bookingOccupiesInventory(row, nowMs)) continue;
    if (String(row.booking_date ?? '').slice(0, 10) !== departure) continue;
    if (slot) {
      const rowSlot = inventoryStartTimeHmFromBooking(row);
      if (rowSlot !== slot) continue;
    }
    const g = Math.floor(Number(row.guests ?? 0));
    if (Number.isFinite(g) && g >= 1) n += g;
  }
  return n;
}

/** One occupying booking consumes one group inventory unit. */
export function tourCheckoutOccupiedGroups(
  rows: TourCheckoutOccupancyRow[],
  departure: string,
  excludeBookingId?: string | null,
  nowMs: number = Date.now(),
  startTime?: string | null,
  optionId?: string | null
): number {
  const slot = normalizeTourStartTimeHm(startTime);
  const wanted = (optionId ?? '').trim();
  let n = 0;
  for (const row of rows) {
    if (excludeBookingId && String(row.id ?? '') === excludeBookingId) continue;
    if (!bookingOccupiesInventory(row, nowMs)) continue;
    if (String(row.booking_date ?? '').slice(0, 10) !== departure) continue;
    if (slot) {
      const rowSlot = inventoryStartTimeHmFromBooking(row);
      if (rowSlot !== slot) continue;
    }
    if (wanted) {
      const snap = row.purchase_snapshot && typeof row.purchase_snapshot === 'object'
        ? (row.purchase_snapshot as { optionId?: unknown; variantId?: unknown })
        : null;
      const rowOption =
        String(row.booking_option_id ?? '').trim() ||
        String(snap?.optionId ?? '').trim() ||
        String(snap?.variantId ?? '').trim();
      if (rowOption && rowOption !== wanted) continue;
    }
    n += 1;
  }
  return n;
}

export function checkoutHoldExpiresAtIso(fromMs: number = Date.now()): string {
  return new Date(fromMs + CHECKOUT_HOLD_MINUTES * 60 * 1000).toISOString();
}

export function checkoutHoldExpiresAtUnix(fromMs: number = Date.now()): number {
  return Math.floor(fromMs / 1000) + CHECKOUT_HOLD_MINUTES * 60;
}

/**
 * True when an unpaid Instant Book checkout is still inside the Stripe session window.
 * A live window is also an inventory hold. Use bookingOccupiesInventory for seats.
 */
export function unpaidCheckoutSessionIsLive(
  row: InventoryHoldRow,
  nowMs: number = Date.now()
): boolean {
  if ((row.status ?? '').trim().toLowerCase() === 'cancelled') return false;
  const pay = (row.payment_status ?? 'pending').trim().toLowerCase();
  if (pay !== 'pending') return false;
  if (row.hold_expires_at) {
    const exp = Date.parse(row.hold_expires_at);
    return Number.isFinite(exp) && exp > nowMs;
  }
  const created = row.created_at ? Date.parse(row.created_at) : NaN;
  return Number.isFinite(created) && created > nowMs - CHECKOUT_HOLD_MINUTES * 60 * 1000;
}

/** True when an unpaid Instant Book row still has a live inventory hold. */
export function partnerUnpaidCheckoutHoldsInventory(
  row: InventoryHoldRow,
  nowMs: number = Date.now()
): boolean {
  if ((row.status ?? '').trim().toLowerCase() === 'cancelled') return false;
  const pay = (row.payment_status ?? 'pending').trim().toLowerCase();
  if (pay !== 'pending') return false;
  return bookingOccupiesInventory(row, nowMs);
}

/**
 * Partner-facing label for unpaid Instant Book checkout rows.
 * Null when not an unpaid pending checkout.
 */
export function formatPartnerCheckoutHoldLabel(
  row: InventoryHoldRow,
  nowMs: number = Date.now()
): string | null {
  if ((row.status ?? '').trim().toLowerCase() === 'cancelled') return null;
  const pay = (row.payment_status ?? 'pending').trim().toLowerCase();
  if (pay !== 'pending') return null;
  if (unpaidCheckoutSessionIsLive(row, nowMs)) {
    return 'Checkout hold';
  }
  return 'Checkout expired · seats released';
}
