/**
 * Compare a Stripe payment with the booking ledger and list open discrepancies.
 * A service-role caller may run the comparison. A staff caller must be the sole admin.
 * This function does not charge, refund, transfer, or pay out.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { isAuthorizedServiceRoleRequest } from '../_shared/notify-customer-booking-auth.ts';
import { adminMfaChallengeSatisfied, jwtAssuranceLevel } from '../_shared/admin-mfa.ts';
import { reconcileStripeToTraverion, type StripeReconcileCode } from '../_shared/stripe-traverion-reconcile.ts';
import { recordStripeProcessingFee } from '../_shared/stripe-processing-fee.ts';
import { captureMissingStripeProcessingFees, captureStripeProcessingFee } from '../_shared/capture-stripe-processing-fee.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return json({ error: 'Supabase is not configured.' }, 500);

  const authHeader = req.headers.get('Authorization')?.trim() ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return json({ error: 'Missing or invalid Authorization' }, 401);
  }
  const jwt = authHeader.slice(7).trim();
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const serviceRole = await isAuthorizedServiceRoleRequest({
    authHeader,
    serviceRoleKey: serviceKey,
    supabaseUrl: url,
    anonKey: Deno.env.get('SUPABASE_ANON_KEY'),
  });
  let actorId: string | null = null;
  if (!serviceRole) {
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData.user) return json({ error: 'Unauthorized' }, 401);
    actorId = userData.user.id;
    if (!adminMfaChallengeSatisfied({ enforcement: Deno.env.get('ADMIN_MFA_ENFORCEMENT'), aal: jwtAssuranceLevel(jwt) })) {
      return json({ error: 'Multi-factor authentication is required.' }, 403);
    }
    if (userData.user.app_metadata?.role !== 'admin') {
      return json({ error: 'Forbidden: Traverion admin role required.' }, 403);
    }
    const email = authUserVerifiedEmail(userData.user);
    if (!email) return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);
    const { data: adminRows, error: adminError } = await admin.from('admin').select('email');
    if (adminError) return json({ error: 'Admin configuration error' }, 500);
    if (!adminRows || adminRows.length !== 1) {
      return json({ error: 'Admin API misconfigured: public.admin must contain exactly one row.' }, 503);
    }
    const allowed = String((adminRows[0] as { email?: string | null }).email ?? '').trim().toLowerCase();
    if (!allowed || allowed !== email) return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
  }

  const body = (await req.json().catch(() => ({}))) as { bookingId?: string; action?: string };
  const bookingId = String(body.bookingId ?? '').trim();
  if (body.action === 'sync_processing_fees') {
    const stripeKey = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').trim();
    const synced = await captureMissingStripeProcessingFees(admin, stripeKey);
    return json({ ok: true, ...synced, note: 'Fee sync records Stripe balance-transaction costs only. It does not move money.' });
  }
  if (body.action === 'capture_processing_fee' && bookingId) {
    const stripeKey = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').trim();
    const captured = await captureStripeProcessingFee(admin, bookingId, stripeKey);
    return json(captured);
  }
  let comparison: Record<string, unknown> | null = null;
  if (bookingId) {
    comparison = await compareBookingToStripe(admin, bookingId);
    const audited = await admin.from('financial_audit_log').insert({
      actor_id: actorId,
      action: 'stripe_reconcile_compare',
      booking_id: comparison.error === 'booking_not_found' ? null : bookingId,
      amount_minor: typeof comparison.amountMinor === 'number' ? comparison.amountMinor : null,
      currency: typeof comparison.currency === 'string' ? comparison.currency : null,
      reason: 'read_only_compare',
      provider_ref: typeof comparison.paymentIntentId === 'string' ? comparison.paymentIntentId : null,
      after_state: {
        ok: comparison.ok ?? null,
        pending: comparison.pending ?? null,
        feePending: comparison.feePending ?? null,
        codes: comparison.codes ?? [],
        error: comparison.error ?? null,
        livemode: comparison.livemode ?? null,
        requestedBookingId: bookingId,
      },
    });
    if (audited.error) return json({ error: 'Audit log was not recorded.' }, 500);
  }

  const { data, error } = await admin
    .from('booking_stripe_reconcile_findings')
    .select('id, booking_id, code, detail, stripe_amount_minor, traverion_amount_minor, created_at')
    .is('resolved_at', null)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    const message = error.message ?? '';
    const missing = /does not exist|schema cache|booking_stripe_reconcile_findings/i.test(message);
    if (missing) {
      return json({
        installed: false,
        findings: [],
        note: 'Stripe comparison is not installed on this database. Payout execution stays off.',
      });
    }
    return json({ error: 'Could not load Stripe discrepancies.' }, 500);
  }

  const fees = await admin
    .from('booking_stripe_processing_fees')
    .select('booking_id, currency, charge_currency, fee_currency, stripe_fee_minor, commission_minor, platform_revenue_after_fee_minor, exchange_rate, conversion_required, refund_fee_returned_minor, recorded_at')
    .order('recorded_at', { ascending: false })
    .limit(100);

  return json({
    installed: true,
    findings: data ?? [],
    comparison,
    processingFees: fees.error ? null : (fees.data ?? []),
    processingFeesUnavailable: Boolean(fees.error),
    note: 'An unresolved discrepancy blocks that booking from settlement. This view does not move money. Stripe fees are recorded separately and are not deducted from supplier earnings.',
  });
});

async function compareBookingToStripe(admin: SupabaseClient, bookingId: string): Promise<Record<string, unknown>> {
  const stripeKey = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').trim();
  const projectUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const liveKey = stripeKey.startsWith('sk_live_');
  const testKey = stripeKey.startsWith('sk_test_');
  if (!liveKey && !testKey) return { ok: false, error: 'Stripe key is not configured' };
  if (projectUrl.includes('xcopqllkulxfkpunetbc') && !liveKey) {
    return { ok: false, error: 'production reconciliation requires the live Stripe key' };
  }
  if (projectUrl.includes('gedktutbpfwnstcbffsc') && !testKey) {
    return { ok: false, error: 'staging reconciliation requires the test Stripe key' };
  }

  const { data: booking } = await admin
    .from('bookings')
    .select('id, payment_intent_id, payment_status, currency')
    .eq('id', bookingId)
    .maybeSingle();
  if (!booking) return { ok: false, error: 'booking_not_found' };
  const paymentIntentId = String(booking.payment_intent_id ?? '').trim();
  if (!paymentIntentId) return { pending: true, reason: 'payment_not_attached' };

  const { data: snapshot } = await admin
    .from('booking_commercial_snapshots')
    .select('currency, gross_minor, remaining_gross_minor, remaining_commission_minor, remaining_supplier_minor, commission_bps')
    .eq('booking_id', bookingId)
    .maybeSingle();
  if (!snapshot) return { pending: true, reason: 'snapshot_not_ready' };
  const { data: storedFee } = await admin
    .from('booking_stripe_processing_fees')
    .select('stripe_fee_minor, fee_currency')
    .eq('booking_id', bookingId)
    .maybeSingle();

  const intentRes = await fetch(
    `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntentId)}?expand[]=latest_charge.balance_transaction`,
    { headers: { Authorization: `Bearer ${stripeKey}` } },
  );
  const intent = await intentRes.json();
  if (!intentRes.ok) return { ok: false, error: 'stripe_payment_unavailable' };
  if (intent.livemode === true && !liveKey) return { ok: false, error: 'refusing live payment on a test key' };
  if (intent.livemode !== true && liveKey) return { ok: false, error: 'refusing test payment on a live key' };
  const charge = intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  const balance = charge?.balance_transaction && typeof charge.balance_transaction === 'object'
    ? charge.balance_transaction
    : null;
  const feeMinor = typeof balance?.fee === 'number' ? balance.fee : null;
  const feeCurrency = typeof balance?.currency === 'string' ? balance.currency : null;
  const refunded = typeof charge?.amount_refunded === 'number' ? charge.amount_refunded : 0;
  const captured = typeof charge?.amount_captured === 'number' ? charge.amount_captured : Number(intent.amount_received ?? 0);
  const compared = reconcileStripeToTraverion(
    {
      currency: String(intent.currency ?? ''),
      chargeAmountMinor: Number(intent.amount ?? 0),
      capturedAmountMinor: captured,
      refundedAmountMinor: refunded,
      feeMinor,
      transferAmountMinor: null,
      reversalAmountMinor: null,
    },
    {
      currency: String(snapshot.currency ?? ''),
      grossMinor: Number(snapshot.gross_minor ?? 0),
      remainingGrossMinor: Number(snapshot.remaining_gross_minor ?? 0),
      commissionMinor: Number(snapshot.remaining_commission_minor ?? 0),
      supplierMinor: Number(snapshot.remaining_supplier_minor ?? 0),
      commissionBps: snapshot.commission_bps == null ? null : Number(snapshot.commission_bps),
      feeMinor: storedFee?.stripe_fee_minor == null ? null : Number(storedFee.stripe_fee_minor),
      transferAmountMinor: null,
      reversalAmountMinor: null,
    },
  );

  const { data: openRows } = await admin
    .from('booking_stripe_reconcile_findings')
    .select('id, code')
    .eq('booking_id', bookingId)
    .is('resolved_at', null);
  const open = new Set((openRows ?? []).map((row: { code: string }) => row.code));
  for (const code of compared.codes) {
    if (open.has(code)) continue;
    const inserted = await admin.from('booking_stripe_reconcile_findings').insert({
      booking_id: bookingId,
      code,
      detail: liveKey ? 'Stripe live comparison' : 'Stripe test-mode comparison',
      stripe_amount_minor: code === 'refund_amount_mismatch' ? refunded : Number(intent.amount ?? 0),
      traverion_amount_minor: Number(snapshot.remaining_gross_minor ?? 0),
    });
    if (inserted.error && !/duplicate|unique/i.test(inserted.error.message)) {
      return { ok: false, error: 'finding_not_recorded', codes: compared.codes };
    }
  }
  const stale = [...open].filter((code) => !compared.codes.includes(code as StripeReconcileCode));
  if (stale.length) {
    await admin
      .from('booking_stripe_reconcile_findings')
      .update({ resolved_at: new Date().toISOString() })
      .eq('booking_id', bookingId)
      .in('code', stale)
      .is('resolved_at', null);
  }

  const commissionMinor = Number(snapshot.remaining_commission_minor ?? 0);
  let recordedFee = null as ReturnType<typeof recordStripeProcessingFee> | null;
  if (feeMinor != null && feeCurrency) {
    let refundFeeReturnedMinor = 0;
    const chargeId = typeof charge?.id === 'string' ? charge.id : null;
    if (chargeId) {
      const refundsRes = await fetch(
        `https://api.stripe.com/v1/refunds?charge=${encodeURIComponent(chargeId)}&limit=20`,
        { headers: { Authorization: `Bearer ${stripeKey}` } },
      );
      const refundsBody = await refundsRes.json();
      for (const refund of refundsBody?.data ?? []) {
        const btId = typeof refund.balance_transaction === 'string' ? refund.balance_transaction : refund.balance_transaction?.id;
        if (!btId) continue;
        const btRes = await fetch(`https://api.stripe.com/v1/balance_transactions/${encodeURIComponent(btId)}`, {
          headers: { Authorization: `Bearer ${stripeKey}` },
        });
        const bt = await btRes.json();
        if (typeof bt?.fee === 'number') refundFeeReturnedMinor += bt.fee;
      }
    }
    recordedFee = recordStripeProcessingFee({
      chargeCurrency: String(intent.currency ?? snapshot.currency ?? ''),
      chargeAmountMinor: Number(intent.amount ?? 0),
      commissionMinor,
      feeMinor,
      feeCurrency,
      settlementAmountMinor: typeof balance?.amount === 'number' ? balance.amount : null,
      settlementNetMinor: typeof balance?.net === 'number' ? balance.net : null,
      exchangeRate: typeof balance?.exchange_rate === 'number' ? balance.exchange_rate : null,
      balanceTransactionId: typeof balance?.id === 'string' ? balance.id : null,
      feeDetails: Array.isArray(balance?.fee_details)
        ? balance.fee_details.map((detail: { amount?: number; currency?: string; description?: string; type?: string }) => ({
            amount: Number(detail.amount ?? 0),
            currency: String(detail.currency ?? feeCurrency),
            description: detail.description ?? null,
            type: detail.type ?? null,
          }))
        : [],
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
    if (recorded.error && !/does not exist|schema cache/i.test(recorded.error.message)) {
      return { ok: false, error: 'fee_not_recorded', codes: compared.codes, feeMinor };
    }
  }
  const platformRevenueAfterFeeMinor = recordedFee?.platformRevenueAfterFeeMinor ?? null;

  return {
    ok: compared.ok,
    codes: compared.codes,
    paymentIntentId,
    chargeId: typeof charge?.id === 'string' ? charge.id : null,
    currency: intent.currency ?? null,
    amountMinor: intent.amount ?? null,
    refundedMinor: refunded,
    feeMinor,
    feeCurrency,
    chargeCurrency: intent.currency ?? null,
    exchangeRate: recordedFee?.exchangeRate ?? null,
    conversionRequired: recordedFee?.conversionRequired ?? null,
    commissionMinor,
    supplierMinor: Number(snapshot.remaining_supplier_minor ?? 0),
    platformRevenueAfterFeeMinor,
    feePending: feeMinor == null,
    livemode: intent.livemode === true,
    pending: feeMinor == null,
  };
}
