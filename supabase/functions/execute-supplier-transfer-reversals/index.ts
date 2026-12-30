/**
 * P4: Execute queued Stripe Connect transfer reversals — TEST only.
 *
 * Kill switches (all required):
 * 1. Platform Stripe mode must be TEST (LIVE blocked)
 * 2. STRIPE_CONNECT_TRANSFERS_ENABLED must equal exactly "test"
 * 3. commercial_runtime_config.stripe_connect_transfers_enabled = 1
 *
 * Recovery is never marked settled here unless Stripe returns a reversal id
 * (confirm_connect_transfer_reversal). dry_run lists only.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import Stripe from 'https://esm.sh/stripe@16.12.0?target=deno';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import { cronSecretAuthorized, FINANCIAL_CRON_SECRET_NAMES } from '../_shared/cron-secret-auth.ts';
import { recordFinancialJobRun } from '../_shared/financial-job-run.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    });
  }
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);
  if (!cronSecretAuthorized(req, [...FINANCIAL_CRON_SECRET_NAMES])) {
    return json({ success: false, error: 'Unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const transfersFlag = (Deno.env.get('STRIPE_CONNECT_TRANSFERS_ENABLED') ?? '').trim().toLowerCase();

  if (!supabaseUrl || !serviceRoleKey) {
    return json({ success: false, error: 'Supabase env missing' }, 500);
  }

  const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
  if (!stripeMoney.ok) {
    return json({ success: false, error: stripeMoney.error, live_blocked: true }, stripeMoney.status);
  }
  if (stripeMoney.mode !== 'test') {
    return json({
      success: false,
      error: 'Connect transfer reversals remain TEST-only. LIVE not enabled.',
      live_blocked: true,
      live_money: false,
    }, 503);
  }
  if (transfersFlag !== 'test') {
    return json({
      success: false,
      error: 'Set STRIPE_CONNECT_TRANSFERS_ENABLED=test to run TEST reversals only.',
      transfers_enabled: false,
      live_money: false,
    }, 503);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const stripe = new Stripe(stripeMoney.secret);
  const body = (await req.json().catch(() => ({}))) as {
    limit?: number;
    dry_run?: boolean;
  };
  const limit = Math.min(Math.max(Number(body.limit) || 25, 1), 100);
  const dryRun = body.dry_run === true;

  const { data: cfgRow } = await admin
    .from('commercial_runtime_config')
    .select('value_int')
    .eq('key', 'stripe_connect_transfers_enabled')
    .maybeSingle();
  if (Number(cfgRow?.value_int ?? 0) !== 1) {
    return json({
      success: false,
      error: 'stripe_connect_transfers_enabled is 0 — reversals blocked',
      live_money: false,
    }, 503);
  }

  const { data: queued, error: listErr } = await admin.rpc('list_queued_connect_transfer_reversals', {
    p_limit: limit,
  });
  if (listErr) {
    return json({ success: false, error: listErr.message, stage: 'list_queued' }, 500);
  }

  const rows = Array.isArray(queued) ? queued : [];
  if (dryRun) {
    return json({
      success: true,
      dry_run: true,
      live_money: false,
      queued: rows.length,
      items: rows,
      note: 'Dry run — no Stripe createReversal',
    });
  }

  const results: Array<Record<string, unknown>> = [];
  let succeeded = 0;
  let failed = 0;
  let unavailable = 0;

  for (const row of rows) {
    const reversalId = row.id as string;
    const transferId = row.stripe_transfer_id as string;
    const amount = Number(row.amount_minor);
    const idempotencyKey = row.idempotency_key as string;

    await admin
      .from('supplier_transfer_reversal_attempts')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', reversalId)
      .eq('status', 'queued');

    try {
      const reversal = await stripe.transfers.createReversal(
        transferId,
        {
          amount,
          description: 'Traverion P4 TEST transfer reversal',
          metadata: {
            traverion_reversal_attempt_id: reversalId,
            traverion_booking_id: String(row.booking_id ?? ''),
          },
        },
        { idempotencyKey }
      );

      const { data: confirmed, error: confErr } = await admin.rpc('confirm_connect_transfer_reversal', {
        p_reversal_attempt_id: reversalId,
        p_stripe_reversal_id: reversal.id,
        p_amount_minor: amount,
        p_outcome: 'succeeded',
      });
      if (confErr) throw new Error(confErr.message);

      const destination = String(row.stripe_destination_account_id ?? '');
      let connectedAvailable: number | null = null;
      let recovered = false;
      if (destination) {
        const connectedBalance = await stripe.balance.retrieve({ stripeAccount: destination });
        const currency = String(row.currency ?? 'eur').toLowerCase();
        connectedAvailable =
          connectedBalance.available.find((item) => item.currency === currency)?.amount ??
          connectedBalance.available[0]?.amount ??
          0;
        const obligationId =
          confirmed && typeof confirmed === 'object' && confirmed !== null && 'obligation' in confirmed
            ? String((confirmed as { obligation?: { obligation_id?: string } }).obligation?.obligation_id ?? '')
            : '';
        if (obligationId) {
          const balanceCheck = await admin.rpc('record_recovery_balance_check', {
            p_obligation_id: obligationId,
            p_connected_available_minor: connectedAvailable,
            p_reversal_confirmed: true,
          });
          recovered = Boolean((balanceCheck.data as { recovered?: boolean } | null)?.recovered);
        }
      }

      succeeded += 1;
      results.push({
        reversal_attempt_id: reversalId,
        stripe_reversal_id: reversal.id,
        amount_minor: amount,
        confirmed,
        connected_available_minor: connectedAvailable,
        recovered,
        note: recovered
          ? 'Connected balance recovered after reversal'
          : 'Reversal confirmed; recovery remains outstanding until the connected balance is non-negative',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const code =
        typeof e === 'object' && e && 'code' in e ? String((e as { code?: string }).code ?? '') : '';
      const isUnavailable =
        /insufficient|balance|cannot.*revers/i.test(msg) ||
        code === 'balance_insufficient' ||
        code === 'transfer_reversible_amount_insufficient';

      await admin.rpc('confirm_connect_transfer_reversal', {
        p_reversal_attempt_id: reversalId,
        p_stripe_reversal_id: null,
        p_amount_minor: amount,
        p_outcome: isUnavailable ? 'unavailable' : 'failed',
      });

      await admin
        .from('supplier_transfer_reversal_attempts')
        .update({
          status: isUnavailable ? 'unavailable' : 'failed',
          error_code: code || (isUnavailable ? 'unavailable' : 'reversal_failed'),
          error_message: msg.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq('id', reversalId);

      if (isUnavailable) unavailable += 1;
      else failed += 1;
      results.push({
        reversal_attempt_id: reversalId,
        error: msg,
        outcome: isUnavailable ? 'unavailable' : 'failed',
      });
    }
  }

  const payload = {
    success: true,
    live_money: false,
    environment: 'test',
    queued: rows.length,
    succeeded,
    failed,
    unavailable,
    results,
    note: 'A Stripe reversal id confirms the reversal. Recovery is settled only after the connected balance is checked.',
  };
  await recordFinancialJobRun(admin, {
    jobName: 'execute-supplier-transfer-reversals',
    ok: failed === 0,
    httpStatus: 200,
    liveMoney: false,
    dryRun: false,
    result: { queued: rows.length, succeeded, failed, unavailable },
  });
  return json(payload);
});
