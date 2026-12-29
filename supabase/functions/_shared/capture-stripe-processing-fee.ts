/**
 * Record the actual Stripe processing fee from the charge balance transaction.
 * Missing fee data stays pending. It is never stored as zero.
 * Supplier earnings and commission are not changed.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { recordStripeProcessingFee } from './stripe-processing-fee.ts';

type CaptureResult = {
  ok: boolean;
  pending?: boolean;
  recorded?: boolean;
  feeMinor?: number | null;
  reason?: string;
};

async function stripeGet(stripeKey: string, path: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${stripeKey}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as Record<string, unknown>;
}

export async function captureStripeProcessingFee(
  admin: SupabaseClient,
  bookingId: string,
  stripeKey: string
): Promise<CaptureResult> {
  try {
    return await captureStripeProcessingFeeUnsafe(admin, bookingId, stripeKey);
  } catch (error) {
    console.error(
      JSON.stringify({
        source: 'capture-stripe-processing-fee',
        bookingId,
        error: error instanceof Error ? error.message : 'fee_capture_failed',
      })
    );
    return { ok: false, pending: true, reason: 'fee_capture_failed' };
  }
}

async function captureStripeProcessingFeeUnsafe(
  admin: SupabaseClient,
  bookingId: string,
  stripeKey: string
): Promise<CaptureResult> {
  const key = stripeKey.trim();
  if (!key) return { ok: false, reason: 'stripe_key_missing' };

  const { data: booking } = await admin
    .from('bookings')
    .select('id, payment_intent_id, payment_status, currency')
    .eq('id', bookingId)
    .maybeSingle();
  if (!booking) return { ok: false, reason: 'booking_not_found' };
  const paymentIntentId = String(booking.payment_intent_id ?? '').trim();
  if (!paymentIntentId) return { ok: true, pending: true, reason: 'payment_not_attached' };

  const { data: snapshot } = await admin
    .from('booking_commercial_snapshots')
    .select('currency, remaining_commission_minor, commission_minor')
    .eq('booking_id', bookingId)
    .maybeSingle();
  if (!snapshot) return { ok: true, pending: true, reason: 'snapshot_not_ready' };

  const intent = await stripeGet(
    key,
    `payment_intents/${encodeURIComponent(paymentIntentId)}?expand[]=latest_charge.balance_transaction`
  );
  if (!intent) return { ok: false, pending: true, reason: 'stripe_payment_unavailable' };

  const charge = intent.latest_charge && typeof intent.latest_charge === 'object'
    ? (intent.latest_charge as Record<string, unknown>)
    : null;
  let balance = charge?.balance_transaction && typeof charge.balance_transaction === 'object'
    ? (charge.balance_transaction as Record<string, unknown>)
    : null;
  if (!balance && typeof charge?.balance_transaction === 'string') {
    balance = await stripeGet(key, `balance_transactions/${encodeURIComponent(charge.balance_transaction)}`);
  }
  const feeMinor = typeof balance?.fee === 'number' ? balance.fee : null;
  const feeCurrency = typeof balance?.currency === 'string' ? balance.currency : null;
  if (feeMinor == null || !feeCurrency) {
    return { ok: true, pending: true, feeMinor: null, reason: 'balance_transaction_pending' };
  }

  let refundFeeReturnedMinor = 0;
  const feeDetails = Array.isArray(balance?.fee_details)
    ? (balance.fee_details as Array<{ amount?: number; currency?: string; description?: string; type?: string }>).map((detail) => ({
        amount: Number(detail.amount ?? 0),
        currency: String(detail.currency ?? feeCurrency),
        description: detail.description ?? null,
        type: detail.type ?? null,
      }))
    : [];

  const chargeId = typeof charge?.id === 'string' ? charge.id : null;
  if (chargeId) {
    const refunds = await stripeGet(key, `refunds?charge=${encodeURIComponent(chargeId)}&limit=20`);
    for (const refund of (refunds?.data as Array<Record<string, unknown>> | undefined) ?? []) {
      const btId = typeof refund.balance_transaction === 'string'
        ? refund.balance_transaction
        : (refund.balance_transaction as { id?: string } | null)?.id;
      if (!btId) continue;
      const bt = await stripeGet(key, `balance_transactions/${encodeURIComponent(btId)}`);
      if (typeof bt?.fee === 'number') refundFeeReturnedMinor += bt.fee;
    }
  }

  const recordedFee = recordStripeProcessingFee({
    chargeCurrency: String(intent.currency ?? snapshot.currency ?? booking.currency ?? ''),
    chargeAmountMinor: Number(intent.amount ?? 0),
    commissionMinor: Number(snapshot.remaining_commission_minor ?? snapshot.commission_minor ?? 0),
    feeMinor,
    feeCurrency,
    settlementAmountMinor: typeof balance?.amount === 'number' ? balance.amount : null,
    settlementNetMinor: typeof balance?.net === 'number' ? balance.net : null,
    exchangeRate: typeof balance?.exchange_rate === 'number' ? balance.exchange_rate : null,
    balanceTransactionId: typeof balance?.id === 'string' ? balance.id : null,
    feeDetails,
    refundFeeReturnedMinor,
  });

  const recorded = await admin.from('booking_stripe_processing_fees').upsert({
    booking_id: bookingId,
    currency: recordedFee.chargeCurrency,
    charge_currency: recordedFee.chargeCurrency,
    fee_currency: recordedFee.feeCurrency,
    charge_amount_minor: recordedFee.chargeAmountMinor,
    stripe_fee_minor: recordedFee.stripeFeeMinor,
    commission_minor: recordedFee.commissionMinor,
    platform_revenue_after_fee_minor: recordedFee.platformRevenueAfterFeeMinor,
    settlement_amount_minor: recordedFee.settlementAmountMinor,
    settlement_net_minor: recordedFee.settlementNetMinor,
    exchange_rate: recordedFee.exchangeRate,
    balance_transaction_id: recordedFee.balanceTransactionId,
    fee_details: recordedFee.feeDetails,
    refund_fee_returned_minor: recordedFee.refundFeeReturnedMinor,
    currencies_aligned: recordedFee.currenciesAligned,
    conversion_required: recordedFee.conversionRequired,
    recorded_at: new Date().toISOString(),
  });
  if (recorded.error) return { ok: false, reason: 'fee_not_recorded' };
  return { ok: true, recorded: true, pending: false, feeMinor };
}

export async function captureMissingStripeProcessingFees(
  admin: SupabaseClient,
  stripeKey: string,
  limit = 25
): Promise<{ attempted: number; recorded: number; pending: number }> {
  const { data: paid } = await admin
    .from('bookings')
    .select('id')
    .in('payment_status', ['paid', 'complete', 'succeeded', 'refunded'])
    .not('payment_intent_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(200);
  const ids = (paid ?? []).map((row) => String(row.id));
  if (ids.length === 0) return { attempted: 0, recorded: 0, pending: 0 };
  const { data: existing } = await admin
    .from('booking_stripe_processing_fees')
    .select('booking_id, balance_transaction_id')
    .in('booking_id', ids);
  const recordedIds = new Set(
    (existing ?? [])
      .filter((row) => row.balance_transaction_id)
      .map((row) => String(row.booking_id))
  );
  const missing = ids.filter((id) => !recordedIds.has(id)).slice(0, limit);
  let recorded = 0;
  let pending = 0;
  for (const bookingId of missing) {
    const result = await captureStripeProcessingFee(admin, bookingId, stripeKey);
    if (result.recorded) recorded += 1;
    else pending += 1;
  }
  return { attempted: missing.length, recorded, pending };
}
