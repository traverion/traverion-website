export function customerCountLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function bookingCountsTowardCustomer(booking: {
  status?: string | null;
  payment_status?: string | null;
}): boolean {
  const payment = String(booking.payment_status ?? '').trim().toLowerCase();
  if (payment === 'failed' || payment === 'payment_failed') return false;
  return String(booking.status ?? '').trim().toLowerCase() === 'confirmed';
}

export function bookingSpendMajor(booking: {
  status?: string | null;
  payment_status?: string | null;
  amount_paid?: number | string | null;
  refunded_amount?: number | string | null;
}): number {
  const payment = String(booking.payment_status ?? '').trim().toLowerCase();
  if (payment === 'failed' || payment === 'payment_failed' || payment === 'unpaid') return 0;
  const paid = Number(booking.amount_paid ?? 0);
  const refunded = Number(booking.refunded_amount ?? 0);
  if (!Number.isFinite(paid) || paid <= 0) return 0;
  return Math.max(0, paid - (Number.isFinite(refunded) ? refunded : 0));
}

export function isInternalCustomerAccount(input: {
  email?: string | null;
  displayName?: string | null;
  hasLegitimateBooking?: boolean;
}): boolean {
  if (input.hasLegitimateBooking) return false;
  const email = String(input.email ?? '').trim().toLowerCase();
  const name = String(input.displayName ?? '').trim().toLowerCase();
  return email === 'info.traverion@gmail.com' || email.endsWith('@traverion.invalid') || name === 'traverion admin';
}

export function guestPhoneFromNotes(notes: string | null | undefined): string | null {
  const match = String(notes ?? '').match(/Guest phone:\s*([^\n]+)/i);
  return match?.[1]?.trim() || null;
}

export function countryFromNotes(notes: string | null | undefined): string | null {
  const place = String(notes ?? '').match(/Place of stay:\s*([^\n]+)/i)?.[1] ?? '';
  if (/finland/i.test(place)) return 'Finland';
  return null;
}
