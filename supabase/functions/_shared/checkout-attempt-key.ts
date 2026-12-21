/**
 * Identity of one checkout attempt.
 * The same traveler, listing, date, departure, party, price and pickup is one
 * attempt. Changing any of those is a different attempt and may become its own
 * booking. Repeating the same attempt must not.
 */
export type CheckoutAttemptInput = {
  userId: string;
  listingId: string;
  bookingDate: string;
  optionId: string;
  startTime: string;
  checkOut: string;
  guests: number;
  participantMix: Record<string, number> | null;
  totalMinor: number;
  currency: string;
  /** `deferred`, `none`, or `place:<google place id>`. Coordinates are not part of the key. */
  pickup: string;
};

export async function checkoutAttemptKey(input: CheckoutAttemptInput): Promise<string> {
  const mix = Object.entries(input.participantMix ?? {})
    .map(([id, qty]) => [id.trim(), Math.floor(Number(qty))] as const)
    .filter(([id, qty]) => id.length > 0 && qty > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, qty]) => `${id}=${qty}`)
    .join(',');
  const payload = [
    input.userId.trim(),
    input.listingId.trim(),
    input.bookingDate.trim(),
    input.optionId.trim(),
    input.startTime.trim(),
    input.checkOut.trim(),
    String(Math.floor(input.guests)),
    mix,
    String(Math.round(input.totalMinor)),
    input.currency.trim().toUpperCase(),
    input.pickup.trim(),
  ].join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
