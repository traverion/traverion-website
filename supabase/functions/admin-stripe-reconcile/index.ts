/**
 * Compare a staging test payment with the booking ledger and list open discrepancies.
 * A service-role caller may run the comparison. A staff caller must be the sole admin.
 * This function does not charge, refund, transfer, or pay out.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { isAuthorizedServiceRoleRequest } from '../_shared/notify-customer-booking-auth.ts';
import { reconcileStripeToTraverion, type StripeReconcileCode } from '../_shared/stripe-traverion-reconcile.ts';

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
  if (!serviceRole) {
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData.user) return json({ error: 'Unauthorized' }, 401);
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

  const body = (await req.json().catch(() => ({}))) as { bookingId?: string };
  const bookingId = String(body.bookingId ?? '').trim();
  let comparison: Record<string, unknown> | null = null;
  if (bookingId) {
    comparison = await compareBookingToStripe(admin, bookingId);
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

  return json({
    installed: true,
    findings: data ?? [],
    comparison,
    note: 'An unresolved discrepancy blocks that booking from settlement. This view does not move money.',
  });
});

async function compareBookingToStripe(admin: SupabaseClient, bookingId: string): Promise<Record<string, unknown>> {
  const stripeKey = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').trim();
  const projectUrl = Deno.env.get('SUPABASE_URL') ?? '';
  if (projectUrl.includes('xcopqllkulxfkpunetbc') || stripeKey.startsWith('sk_live_')) {
    return { ok: false, error: 'refusing live reconciliation' };
  }
  if (!stripeKey.startsWith('sk_test_')) return { ok: false, error: 'Stripe test key is not configured' };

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

  const intentRes = await fetch(
    `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntentId)}?expand[]=latest_charge.balance_transaction`,
    { headers: { Authorization: `Bearer ${stripeKey}` } },
  );
  const intent = await intentRes.json();
  if (!intentRes.ok || intent.livemode === true) {
    return { ok: false, error: intent.livemode ? 'refusing live payment' : 'stripe_payment_unavailable' };
  }
  const charge = intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  const balance = charge?.balance_transaction && typeof charge.balance_transaction === 'object'
    ? charge.balance_transaction
    : null;
  const feeMinor = typeof balance?.fee === 'number' ? balance.fee : null;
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
      feeMinor: null,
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
      detail: 'Stripe test-mode comparison',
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

  return {
    ok: compared.ok,
    codes: compared.codes,
    paymentIntentId,
    chargeId: typeof charge?.id === 'string' ? charge.id : null,
    currency: intent.currency ?? null,
    amountMinor: intent.amount ?? null,
    refundedMinor: refunded,
    feeMinor,
    livemode: false,
    pending: false,
  };
}
