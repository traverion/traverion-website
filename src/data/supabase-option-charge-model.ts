import { supabase } from '../lib/supabase';
import { isListingUuid } from '../lib/listing-creation-persist';
import type { ListingOptionChargeModelId } from '../lib/listing-option-charge-model';
import { userFacingError } from '../lib/userFacingError';

export type ChargeModelChangeResult =
  | { ok: true }
  | { ok: false; blocked: boolean; error: string };

function occupyingStatus(status: string | null | undefined, paymentStatus: string | null | undefined): boolean {
  const s = (status ?? '').toLowerCase();
  const p = (paymentStatus ?? '').toLowerCase();
  if (s.includes('cancel') || s.includes('refund') || p.includes('fail') || p.includes('expired')) {
    return false;
  }
  return p.includes('paid') || p.includes('pending') || p.includes('authorized') || s.includes('confirm');
}

/** Upcoming reservations, pending payments, and live holds for this option. */
export async function optionHasUpcomingChargeModelCommitments(
  listingId: string,
  optionId: string
): Promise<boolean> {
  if (!supabase || !isListingUuid(listingId) || !optionId.trim()) return false;
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('bookings')
    .select('id, status, payment_status, hold_expires_at, booking_date, booking_option_id, purchase_snapshot')
    .eq('listing_id', listingId)
    .gte('booking_date', today)
    .limit(200);
  if (error || !data) return false;
  return data.some((row) => {
    const snap = row.purchase_snapshot as { optionId?: string; variantId?: string } | null;
    const matches =
      row.booking_option_id === optionId ||
      snap?.optionId === optionId ||
      snap?.variantId === optionId;
    if (!matches) return false;
    if (!occupyingStatus(row.status, row.payment_status)) return false;
    if (row.hold_expires_at && new Date(row.hold_expires_at).getTime() <= Date.now()) {
      const paid = (row.payment_status ?? '').toLowerCase().includes('paid');
      if (!paid) return false;
    }
    return true;
  });
}

export async function changeListingOptionChargeModel(input: {
  listingId: string;
  optionId: string;
  nextModel: ListingOptionChargeModelId;
  expectedModel: ListingOptionChargeModelId | null;
}): Promise<ChargeModelChangeResult> {
  if (!supabase) return { ok: false, blocked: false, error: 'Could not reach the server.' };
  if (!isListingUuid(input.listingId)) {
    return { ok: true };
  }
  const { data, error } = await supabase.rpc('change_listing_option_charge_model', {
    p_listing_id: input.listingId,
    p_option_id: input.optionId,
    p_next_model: input.nextModel,
    p_expected_model: input.expectedModel,
  });
  if (error) {
    const message = userFacingError(error.message, 'Could not change the pricing model.');
    const blocked = /upcoming reservations/i.test(error.message || '');
    if (/could not find the function|schema cache/i.test(message)) {
      const committed = await optionHasUpcomingChargeModelCommitments(input.listingId, input.optionId);
      if (committed) {
        return {
          ok: false,
          blocked: true,
          error:
            'This option has upcoming reservations that use its current pricing model. Create a duplicate option to use a different pricing model without affecting existing bookings.',
        };
      }
      return { ok: true };
    }
    return { ok: false, blocked, error: message };
  }
  const payload = data as { ok?: boolean; blocked?: boolean; error?: string } | null;
  if (payload && payload.ok === false) {
    return {
      ok: false,
      blocked: payload.blocked === true,
      error: payload.error || 'Could not change the pricing model.',
    };
  }
  return { ok: true };
}
