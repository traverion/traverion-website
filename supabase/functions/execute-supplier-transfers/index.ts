/**
 * Stripe Connect transfers and optional bank payouts.
 *
 * Live execution code is present. It cannot run while
 * LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED is false. After that approval,
 * both database gates and the live transfer flag must also be on.
 * Test batches still require the env flag to must equal exactly "test"
 * and the transfers gate.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import Stripe from 'https://esm.sh/stripe@16.12.0?target=deno';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import {
  LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED,
  classifySupplierTransferFailure,
  nextSupplierTransferAttemptNumber,
  supplierTransferCreateParams,
  supplierTransferExecutionDecision,
} from '../_shared/live-supplier-transfer-executor.ts';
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

async function reconcilePendingBankPayouts(
  admin: ReturnType<typeof createClient>,
  stripe: Stripe
): Promise<{ considered: number; marked_paid: number; failed: number }> {
  const { data: rows } = await admin
    .from('supplier_bank_payout_attempts')
    .select('id, payout_period_id, stripe_payout_id, transfer_attempt_id, status')
    .in('status', ['pending', 'in_transit', 'unknown'])
    .not('stripe_payout_id', 'is', null)
    .limit(40);
  let markedPaid = 0;
  let failed = 0;
  for (const row of rows ?? []) {
    try {
      let destination: string | null = null;
      if (row.transfer_attempt_id) {
        const { data: attempt } = await admin
          .from('supplier_transfer_attempts')
          .select('stripe_destination_account_id')
          .eq('id', row.transfer_attempt_id)
          .maybeSingle();
        destination = attempt?.stripe_destination_account_id ?? null;
      }
      if (!destination) {
        const { data: attempt } = await admin
          .from('supplier_transfer_attempts')
          .select('stripe_destination_account_id')
          .eq('payout_period_id', row.payout_period_id)
          .not('stripe_destination_account_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        destination = attempt?.stripe_destination_account_id ?? null;
      }
      if (!destination || !row.stripe_payout_id) continue;
      const payout = await stripe.payouts.retrieve(row.stripe_payout_id, { stripeAccount: destination });
      const bankStatus =
        payout.status === 'paid'
          ? 'paid'
          : payout.status === 'in_transit'
            ? 'in_transit'
            : payout.status === 'failed'
              ? 'failed'
              : payout.status === 'canceled'
                ? 'canceled'
                : 'pending';
      await admin
        .from('supplier_bank_payout_attempts')
        .update({
          status: bankStatus,
          arrival_date: payout.arrival_date
            ? new Date(payout.arrival_date * 1000).toISOString().slice(0, 10)
            : null,
          failure_code: payout.failure_code ?? null,
          failure_message: payout.failure_message ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      if (bankStatus === 'paid') {
        const marked = await admin.rpc('mark_payout_period_bank_paid', {
          p_period_id: row.payout_period_id,
          p_payment_reference: payout.id,
          p_paid_at: new Date().toISOString(),
        });
        const markedResult = marked.data as { ok?: boolean } | null;
        if (markedResult?.ok === true) markedPaid += 1;
      } else if (bankStatus === 'failed' || bankStatus === 'canceled') {
        failed += 1;
        await admin
          .from('supplier_payout_periods')
          .update({
            connect_lifecycle: 'bank_payout_failed',
            latest_bank_payout_attempt_id: row.id,
          })
          .eq('id', row.payout_period_id)
          .neq('status', 'paid');
      }
    } catch {
      failed += 1;
    }
  }
  return { considered: rows?.length ?? 0, marked_paid: markedPaid, failed };
}

async function retryFailedBankPayouts(
  admin: ReturnType<typeof createClient>,
  stripe: Stripe,
  limit: number
): Promise<{ considered: number; retried: number; paid: number; failed: number }> {
  const { data: periods } = await admin
    .from('supplier_payout_periods')
    .select('id, supplier_id, currency, amount_minor, status, connect_lifecycle')
    .eq('status', 'processing')
    .in('connect_lifecycle', ['transfer_completed', 'bank_payout_failed', 'bank_payout_pending'])
    .limit(limit);
  let retried = 0;
  let paid = 0;
  let failed = 0;
  for (const period of periods ?? []) {
    const { data: paidAttempt } = await admin
      .from('supplier_bank_payout_attempts')
      .select('id')
      .eq('payout_period_id', period.id)
      .eq('status', 'paid')
      .maybeSingle();
    if (paidAttempt?.id) continue;
    const { data: openAttempt } = await admin
      .from('supplier_bank_payout_attempts')
      .select('id, status')
      .eq('payout_period_id', period.id)
      .in('status', ['pending', 'in_transit', 'unknown'])
      .maybeSingle();
    if (openAttempt?.id) continue;
    const { data: transfer } = await admin
      .from('supplier_transfer_attempts')
      .select('id, stripe_destination_account_id, stripe_transfer_id, status')
      .eq('payout_period_id', period.id)
      .eq('status', 'transfer_completed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const destination = String(transfer?.stripe_destination_account_id ?? '').trim();
    if (!transfer?.id || !destination || !transfer.stripe_transfer_id) continue;
    const { count } = await admin
      .from('supplier_bank_payout_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('payout_period_id', period.id);
    const attemptNumber = Math.max(Number(count ?? 0) + 1, 1);
    const amount = Number(period.amount_minor) || 0;
    if (amount <= 0) continue;
    retried += 1;
    const { data: bankRow, error: bankInsErr } = await admin
      .from('supplier_bank_payout_attempts')
      .insert({
        transfer_attempt_id: transfer.id,
        payout_period_id: period.id,
        supplier_id: period.supplier_id,
        currency: String(period.currency || 'EUR').toUpperCase(),
        amount_minor: amount,
        status: 'pending',
        idempotency_key: `payout:${period.id}:${attemptNumber}`,
      })
      .select('id')
      .single();
    if (bankInsErr || !bankRow?.id) {
      failed += 1;
      continue;
    }
    try {
      const payout = await stripe.payouts.create(
        {
          amount,
          currency: String(period.currency || 'eur').toLowerCase(),
          metadata: {
            traverion_bank_payout_attempt_id: bankRow.id,
            traverion_payout_period_id: period.id,
            traverion_environment: 'retry',
          },
        },
        {
          stripeAccount: destination,
          idempotencyKey: `payout:${period.id}:${attemptNumber}`,
        }
      );
      let confirmed = payout;
      if (payout.status !== 'paid') {
        for (let i = 0; i < 6; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          confirmed = await stripe.payouts.retrieve(payout.id, { stripeAccount: destination });
          if (confirmed.status === 'paid' || confirmed.status === 'failed' || confirmed.status === 'canceled') break;
        }
      }
      const bankStatus =
        confirmed.status === 'paid'
          ? 'paid'
          : confirmed.status === 'in_transit'
            ? 'in_transit'
            : confirmed.status === 'failed'
              ? 'failed'
              : confirmed.status === 'canceled'
                ? 'canceled'
                : 'pending';
      await admin
        .from('supplier_bank_payout_attempts')
        .update({
          stripe_payout_id: confirmed.id,
          status: bankStatus,
          arrival_date: confirmed.arrival_date
            ? new Date(confirmed.arrival_date * 1000).toISOString().slice(0, 10)
            : null,
          failure_code: confirmed.failure_code ?? null,
          failure_message: confirmed.failure_message ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', bankRow.id);
      if (bankStatus === 'paid') {
        await admin.rpc('mark_payout_period_bank_paid', {
          p_period_id: period.id,
          p_payment_reference: confirmed.id,
          p_paid_at: new Date().toISOString(),
        });
        paid += 1;
      } else if (bankStatus === 'failed' || bankStatus === 'canceled') {
        failed += 1;
        await admin
          .from('supplier_payout_periods')
          .update({ connect_lifecycle: 'bank_payout_failed', latest_bank_payout_attempt_id: bankRow.id })
          .eq('id', period.id)
          .neq('status', 'paid');
      } else {
        await admin
          .from('supplier_payout_periods')
          .update({ connect_lifecycle: 'bank_payout_pending', latest_bank_payout_attempt_id: bankRow.id })
          .eq('id', period.id);
      }
    } catch (bankErr) {
      failed += 1;
      await admin
        .from('supplier_bank_payout_attempts')
        .update({
          status: 'failed',
          failure_message: bankErr instanceof Error ? bankErr.message : 'bank_payout_failed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', bankRow.id);
      await admin
        .from('supplier_payout_periods')
        .update({ connect_lifecycle: 'bank_payout_failed', latest_bank_payout_attempt_id: bankRow.id })
        .eq('id', period.id)
        .neq('status', 'paid');
    }
  }
  return { considered: periods?.length ?? 0, retried, paid, failed };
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
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const stripeSecret = stripeMoney.secret;
  const stripe = new Stripe(stripeSecret);
  // Retrieve existing TEST bank payouts even while execution is disabled.
  // This never creates a transfer or payout.
  // Retrieve existing bank payouts even while execution is disabled.
  // This never creates a transfer or payout.
  const bankReconciliation = await reconcilePendingBankPayouts(admin, stripe);
  // Live supplier payouts stay closed until the code approval constant is changed.
  if (stripeMoney.mode !== 'test' && !LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED) {
    return json({
      success: false,
      error: 'Stripe Connect transfers remain TEST-only. LIVE supplier payouts are not enabled.',
      live_blocked: true,
      live_money: false,
    }, 503);
  }
  if (stripeMoney.mode === 'test' && transfersFlag !== 'test') {
    return json({
      success: false,
      error: 'Stripe Connect transfers disabled. Set STRIPE_CONNECT_TRANSFERS_ENABLED=test to run TEST transfers only.',
      transfers_enabled: false,
      live_money: false,
      bank_payout_reconciliation: bankReconciliation,
    }, 503);
  }

  const { data: gateRows } = await admin
    .from('commercial_runtime_config')
    .select('key, value_int')
    .in('key', ['stripe_connect_transfers_enabled', 'payout_execution_enabled']);
  const gateValue = (key: string) =>
    Number((gateRows ?? []).find((row) => row.key === key)?.value_int ?? 0);
  const decision = supplierTransferExecutionDecision({
    platformMode: stripeMoney.mode,
    transfersFlag,
    dbTransfersEnabled: gateValue('stripe_connect_transfers_enabled'),
    dbPayoutExecutionEnabled: gateValue('payout_execution_enabled'),
  });
  if (!decision.allowed) {
    return json({
      success: false,
      error: decision.error,
      live_blocked: stripeMoney.mode !== 'test',
      live_money: false,
      transfers_enabled: false,
      bank_payout_reconciliation: bankReconciliation,
    }, decision.status);
  }
  const body = (await req.json().catch(() => ({}))) as {
    limit?: number;
    create_bank_payouts?: boolean;
    dry_run?: boolean;
    now?: string;
  };
  const nowIso =
    typeof body.now === 'string' && body.now.trim() ? body.now.trim() : new Date().toISOString();
  const limit = Math.min(Math.max(Number(body.limit) || 25, 1), 100);
  const createBankPayouts = body.create_bank_payouts === true;
  const dryRun = body.dry_run === true;
  const bankRetry = !dryRun && createBankPayouts
    ? await retryFailedBankPayouts(admin, stripe, limit)
    : { considered: 0, retried: 0, paid: 0, failed: 0 };

  // Snapshot platform balance → liquidity helper (never use raw available alone).
  const balance = await stripe.balance.retrieve();
  const eurAvailable =
    balance.available.find((b) => b.currency === 'eur')?.amount ??
    balance.available[0]?.amount ??
    0;
  const eurPending =
    balance.pending.find((b) => b.currency === 'eur')?.amount ??
    balance.pending[0]?.amount ??
    0;

  const reserveScope = stripeMoney.mode === 'live' ? 'live_pilot' : 'default';
  const { data: liquidity, error: liqErr } = await admin.rpc('compute_platform_transferable_minor', {
    p_currency: 'EUR',
    p_stripe_available_minor: eurAvailable,
    p_reserve_scope: reserveScope,
    p_stripe_pending_minor: eurPending,
  });
  if (liqErr) {
    return json({ success: false, error: liqErr.message, stage: 'liquidity' }, 500);
  }

  await admin.from('platform_liquidity_snapshots').insert({
    currency: 'EUR',
    stripe_available_minor: eurAvailable,
    stripe_pending_minor: eurPending,
    reserved_for_refunds_minor: Number((liquidity as { reserved_for_refunds_minor?: number })?.reserved_for_refunds_minor ?? 0),
    reserved_operating_minor: Number((liquidity as { reserved_operating_minor?: number })?.reserved_operating_minor ?? 0),
    transferable_minor: Number((liquidity as { transferable_minor?: number })?.transferable_minor ?? 0),
    outstanding_supplier_liability_minor: Number(
      (liquidity as { outstanding_supplier_liability_minor?: number })?.outstanding_supplier_liability_minor ?? 0
    ),
    note: `execute-supplier-transfers ${decision.environment} batch`,
  });

  const transferable = Number((liquidity as { transferable_minor?: number })?.transferable_minor ?? 0);
  let remainingAvailable = Math.max(eurAvailable, 0);
  // Per-period checks recompute transferable and exclude that period's own unpaid amount.
  let remainingLiquidity = remainingAvailable;

  const { data: batch, error: batchErr } = await admin
    .from('supplier_transfer_batches')
    .insert({
      scheduled_for: nowIso.slice(0, 10),
      status: 'running',
      environment: decision.environment,
      live_money_enabled: decision.liveMoney,
      note: dryRun ? 'dry_run' : `${decision.environment}_transfers`,
    })
    .select('id')
    .single();
  if (batchErr || !batch?.id) {
    return json({ success: false, error: batchErr?.message ?? 'batch_insert_failed' }, 500);
  }

  const { data: dueRows, error: dueErr } = await admin.rpc('list_due_connect_transfer_periods', {
    p_now: nowIso,
    p_limit: limit,
  });
  if (dueErr) {
    await admin
      .from('supplier_transfer_batches')
      .update({ status: 'failed', finished_at: new Date().toISOString(), note: dueErr.message })
      .eq('id', batch.id);
    return json({ success: false, error: dueErr.message, stage: 'list_due' }, 500);
  }

  const results: Array<Record<string, unknown>> = [];
  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (const row of (dueRows ?? []) as Array<{
    payout_period_id: string;
    supplier_id: string;
    currency: string;
    amount_minor: number;
    stripe_connected_account_id: string;
  }>) {
    attempted += 1;
    const amount = Number(row.amount_minor) || 0;

    const { data: rowLiquidity, error: rowLiqErr } = await admin.rpc('compute_platform_transferable_minor', {
      p_currency: row.currency || 'EUR',
      p_stripe_available_minor: remainingAvailable,
      p_reserve_scope: reserveScope,
      p_exclude_payout_period_id: row.payout_period_id,
      p_stripe_pending_minor: eurPending,
    });
    if (rowLiqErr) {
      failed += 1;
      results.push({
        payout_period_id: row.payout_period_id,
        status: 'skipped',
        reason: 'liquidity_unavailable',
      });
      continue;
    }
    const rowTransferable = Number((rowLiquidity as { transferable_minor?: number })?.transferable_minor ?? 0);
    if (amount > rowTransferable || amount > remainingAvailable || amount > remainingLiquidity) {
      failed += 1;
      await admin.from('supplier_payout_exceptions').insert({
        supplier_id: row.supplier_id,
        payout_period_id: row.payout_period_id,
        reason_code: 'insufficient_platform_liquidity',
        detail: `Need ${amount}, transferable remaining ${Math.min(rowTransferable, remainingLiquidity)}, available remaining ${remainingAvailable}`,
      });
      results.push({
        payout_period_id: row.payout_period_id,
        status: 'skipped',
        reason: 'insufficient_platform_liquidity',
      });
      continue;
    }

    if (dryRun) {
      results.push({
        payout_period_id: row.payout_period_id,
        status: 'dry_run_ok',
        amount_minor: amount,
      });
      continue;
    }

    const { data: priorAttempts } = await admin
      .from('supplier_transfer_attempts')
      .select('attempt_number, status')
      .eq('payout_period_id', row.payout_period_id);
    const attemptNumber = nextSupplierTransferAttemptNumber(
      (priorAttempts ?? []) as Array<{ attempt_number?: number | null; status?: string | null }>
    );

    const { data: reserved, error: resErr } = await admin.rpc('reserve_supplier_transfer_attempt', {
      p_batch_id: batch.id,
      p_payout_period_id: row.payout_period_id,
      p_attempt_number: attemptNumber,
    });
    if (resErr || !(reserved as { ok?: boolean })?.ok) {
      failed += 1;
      const reason =
        (reserved as { error?: string })?.error ??
        resErr?.message ??
        'reserve_failed';
      if (reason !== 'duplicate_active_transfer' && reason !== 'preflight_failed') {
        await admin.from('supplier_payout_exceptions').insert({
          supplier_id: row.supplier_id,
          payout_period_id: row.payout_period_id,
          reason_code: reason,
          detail: JSON.stringify(reserved ?? {}),
        });
      }
      results.push({ payout_period_id: row.payout_period_id, status: 'skipped', reason, reserved });
      continue;
    }

    const attemptId = (reserved as { transfer_attempt_id: string }).transfer_attempt_id;
    const idempotency = (reserved as { idempotency_key: string }).idempotency_key;
    const destination = (reserved as { destination: string }).destination;

    try {
      if (!destination || destination !== row.stripe_connected_account_id) {
        throw Object.assign(new Error('Transfer destination does not match the supplier payable account'), {
          code: 'connected_account_mismatch',
        });
      }
      const { data: profile } = await admin
        .from('supplier_profiles')
        .select('stripe_connected_account_id, connect_account_livemode, archived_at, suspended_at, connect_disabled_reason')
        .eq('id', row.supplier_id)
        .maybeSingle();
      const expectedLivemode = stripeMoney.mode === 'live';
      if (
        !profile ||
        profile.stripe_connected_account_id !== destination ||
        profile.archived_at ||
        profile.suspended_at ||
        profile.connect_disabled_reason === 'account_closed' ||
        profile.connect_disabled_reason === 'application_deauthorized' ||
        profile.connect_account_livemode !== expectedLivemode
      ) {
        throw Object.assign(new Error('Supplier payable identity changed before transfer'), {
          code: 'connected_account_not_payable',
        });
      }
      const destinationAccount = await stripe.accounts.retrieve(destination);
      const disabled = destinationAccount.requirements?.disabled_reason ?? '';
      const due = destinationAccount.requirements?.currently_due ?? [];
      const pastDue = destinationAccount.requirements?.past_due ?? [];
      if (
        destinationAccount.id !== destination ||
        Boolean(disabled) ||
        due.length > 0 ||
        pastDue.length > 0 ||
        destinationAccount.payouts_enabled !== true
      ) {
        throw Object.assign(new Error('Connected account is not currently payable'), {
          code: 'connected_account_not_payable',
        });
      }
      try {
        const include = 'include=configuration.recipient&include=requirements';
        const v2Res = await fetch(`https://api.stripe.com/v2/core/accounts/${destination}?${include}`, {
          headers: {
            Authorization: `Bearer ${stripeSecret}`,
            'Stripe-Version': '2026-10-28.preview',
          },
        });
        if (v2Res.ok) {
          const v2 = await v2Res.json() as {
            configuration?: { recipient?: { capabilities?: { stripe_balance?: { stripe_transfers?: { status?: string } } } } };
          };
          const transfers = v2.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? 'missing';
          if (transfers !== 'active') {
            throw Object.assign(new Error('Connected account transfers are not active'), {
              code: 'stripe_transfers_inactive',
            });
          }
        }
      } catch (v2Err) {
        if (v2Err && typeof v2Err === 'object' && 'code' in v2Err) throw v2Err;
      }
      if (stripeMoney.mode === 'live') {
        const { data: pilot } = await admin.rpc('live_payout_pilot_allows_transfer', {
          p_payout_period_id: row.payout_period_id,
          p_supplier_id: row.supplier_id,
          p_connected_account_id: destination,
          p_amount_minor: amount,
          p_currency: row.currency,
        });
        if (!(pilot as { ok?: boolean } | null)?.ok) {
          throw Object.assign(new Error((pilot as { error?: string } | null)?.error || 'live_pilot_not_authorized'), {
            code: (pilot as { error?: string } | null)?.error || 'live_pilot_not_authorized',
          });
        }
      }
    } catch (accountErr) {
      failed += 1;
      const msg = accountErr instanceof Error ? accountErr.message : 'connected_account_not_payable';
      const reasonCode =
        accountErr && typeof accountErr === 'object' && 'code' in accountErr && typeof accountErr.code === 'string'
          ? accountErr.code
          : 'connected_account_not_payable';
      await admin
        .from('supplier_transfer_attempts')
        .update({
          status: 'transfer_failed',
          error_code: reasonCode,
          error_message: msg.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq('id', attemptId);
      await admin.from('supplier_payout_exceptions').insert({
        supplier_id: row.supplier_id,
        payout_period_id: row.payout_period_id,
        transfer_attempt_id: attemptId,
        reason_code: reasonCode,
        detail: msg.slice(0, 500),
      });
      results.push({
        payout_period_id: row.payout_period_id,
        status: 'blocked',
        reason: 'connected_account_not_payable',
      });
      continue;
    }

    await admin
      .from('supplier_transfer_attempts')
      .update({ status: 'transfer_pending', updated_at: new Date().toISOString() })
      .eq('id', attemptId);

    try {
      const existing = await stripe.transfers.list({
        transfer_group: `period_${row.payout_period_id}`,
        destination,
        limit: 10,
      });
      const already = existing.data.find(
        (item) =>
          item.metadata?.traverion_payout_period_id === row.payout_period_id &&
          item.metadata?.traverion_transfer_attempt_id === attemptId
      );
      if (already?.id) {
        await admin
          .from('supplier_transfer_attempts')
          .update({
            status: 'transfer_completed',
            stripe_transfer_id: already.id,
            transferred_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', attemptId);
        await admin
          .from('supplier_payout_periods')
          .update({
            connect_lifecycle: 'transfer_completed',
            latest_transfer_attempt_id: attemptId,
            status: 'processing',
          })
          .eq('id', row.payout_period_id);
        remainingLiquidity -= amount;
        remainingAvailable -= amount;
        succeeded += 1;
        if (stripeMoney.mode === 'live') {
          const { data: pilot } = await admin.rpc('live_payout_pilot_allows_transfer', {
            p_payout_period_id: row.payout_period_id,
            p_supplier_id: row.supplier_id,
            p_connected_account_id: destination,
            p_amount_minor: amount,
            p_currency: row.currency,
          });
          const authorizationId = (pilot as { authorization_id?: string } | null)?.authorization_id;
          if (authorizationId) {
            await admin.rpc('consume_live_payout_pilot', {
              p_authorization_id: authorizationId,
              p_payout_period_id: row.payout_period_id,
            });
          }
        }
        results.push({
          payout_period_id: row.payout_period_id,
          status: 'transfer_completed',
          stripe_transfer_id: already.id,
          amount_minor: amount,
          reconciled_existing: true,
        });
        continue;
      }

      const transfer = await stripe.transfers.create(
        supplierTransferCreateParams({
          amountMinor: amount,
          currency: row.currency || 'eur',
          destination,
          payoutPeriodId: row.payout_period_id,
          transferAttemptId: attemptId,
          supplierId: row.supplier_id,
          environment: decision.environment,
        }),
        { idempotencyKey: idempotency }
      );

      await admin
        .from('supplier_transfer_attempts')
        .update({
          status: 'transfer_completed',
          stripe_transfer_id: transfer.id,
          stripe_balance_transaction_id:
            typeof transfer.balance_transaction === 'string'
              ? transfer.balance_transaction
              : transfer.balance_transaction?.id ?? null,
          transferred_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', attemptId);

      await admin
        .from('supplier_payout_periods')
        .update({
          connect_lifecycle: 'transfer_completed',
          latest_transfer_attempt_id: attemptId,
          status: 'processing',
        })
        .eq('id', row.payout_period_id);

      remainingLiquidity -= amount;
      remainingAvailable -= amount;
      succeeded += 1;
      if (stripeMoney.mode === 'live') {
        const { data: pilot } = await admin.rpc('live_payout_pilot_allows_transfer', {
          p_payout_period_id: row.payout_period_id,
          p_supplier_id: row.supplier_id,
          p_connected_account_id: destination,
          p_amount_minor: amount,
          p_currency: row.currency,
        });
        const authorizationId = (pilot as { authorization_id?: string } | null)?.authorization_id;
        if (authorizationId) {
          await admin.rpc('consume_live_payout_pilot', {
            p_authorization_id: authorizationId,
            p_payout_period_id: row.payout_period_id,
          });
        }
      }

      let bankPayoutId: string | null = null;
      if (createBankPayouts) {
        // Prefer automatic connected-account schedule; optional explicit TEST payout create.
        const bankIdempotency = `payout:${row.payout_period_id}:1`;
        const { data: bankRow, error: bankInsErr } = await admin
          .from('supplier_bank_payout_attempts')
          .insert({
            transfer_attempt_id: attemptId,
            payout_period_id: row.payout_period_id,
            supplier_id: row.supplier_id,
            currency: (row.currency || 'EUR').toUpperCase(),
            amount_minor: amount,
            status: 'pending',
            idempotency_key: bankIdempotency,
          })
          .select('id')
          .single();
        if (!bankInsErr && bankRow?.id) {
          try {
            const payout = await stripe.payouts.create(
              {
                amount,
                currency: (row.currency || 'eur').toLowerCase(),
                metadata: {
                  traverion_bank_payout_attempt_id: bankRow.id,
                  traverion_payout_period_id: row.payout_period_id,
                  traverion_environment: decision.environment,
                },
              },
              {
                stripeAccount: destination,
                idempotencyKey: bankIdempotency,
              }
            );
            bankPayoutId = payout.id;
            let confirmedPayout = payout;
            if (payout.status !== 'paid') {
              for (let i = 0; i < 6; i += 1) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
                confirmedPayout = await stripe.payouts.retrieve(payout.id, { stripeAccount: destination });
                if (confirmedPayout.status === 'paid' || confirmedPayout.status === 'failed' || confirmedPayout.status === 'canceled') {
                  break;
                }
              }
            }
            const bankStatus =
              confirmedPayout.status === 'paid'
                ? 'paid'
                : confirmedPayout.status === 'in_transit'
                  ? 'in_transit'
                  : confirmedPayout.status === 'failed'
                    ? 'failed'
                    : confirmedPayout.status === 'canceled'
                      ? 'canceled'
                      : 'pending';
            await admin
              .from('supplier_bank_payout_attempts')
              .update({
                stripe_payout_id: confirmedPayout.id,
                status: bankStatus,
                arrival_date: confirmedPayout.arrival_date
                  ? new Date(confirmedPayout.arrival_date * 1000).toISOString().slice(0, 10)
                  : null,
                updated_at: new Date().toISOString(),
              })
              .eq('id', bankRow.id);
            if (bankStatus === 'paid') {
              await admin.rpc('mark_payout_period_bank_paid', {
                p_period_id: row.payout_period_id,
                p_payment_reference: confirmedPayout.id,
                p_paid_at: new Date().toISOString(),
              });
            }
            await admin
              .from('supplier_payout_periods')
              .update({
                connect_lifecycle:
                  bankStatus === 'paid' ? 'bank_payout_paid' : bankStatus === 'failed' || bankStatus === 'canceled' ? 'bank_payout_failed' : 'bank_payout_pending',
                latest_bank_payout_attempt_id: bankRow.id,
              })
              .eq('id', row.payout_period_id);
          } catch (bankErr) {
            await admin
              .from('supplier_bank_payout_attempts')
              .update({
                status: 'failed',
                failure_message: bankErr instanceof Error ? bankErr.message : 'bank_payout_failed',
                updated_at: new Date().toISOString(),
              })
              .eq('id', bankRow.id);
            await admin
              .from('supplier_payout_periods')
              .update({ connect_lifecycle: 'bank_payout_failed' })
              .eq('id', row.payout_period_id);
            await admin.from('supplier_payout_exceptions').insert({
              supplier_id: row.supplier_id,
              payout_period_id: row.payout_period_id,
              transfer_attempt_id: attemptId,
              reason_code: 'bank_payout_failed',
              detail: bankErr instanceof Error ? bankErr.message : 'unknown',
            });
          }
        }
      }

      results.push({
        payout_period_id: row.payout_period_id,
        status: 'transfer_completed',
        stripe_transfer_id: transfer.id,
        amount_minor: amount,
        bank_payout_id: bankPayoutId,
      });
    } catch (err) {
      failed += 1;
      const msg = err instanceof Error ? err.message : 'transfer_failed';
      const stripeCode =
        typeof err === 'object' && err && 'code' in err
          ? String((err as { code?: string }).code ?? 'stripe_error')
          : 'stripe_error';
      const code = classifySupplierTransferFailure(stripeCode);
      await admin
        .from('supplier_transfer_attempts')
        .update({
          status: 'transfer_failed',
          error_code: stripeCode,
          error_message: msg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', attemptId);
      await admin
        .from('supplier_payout_periods')
        .update({ connect_lifecycle: 'failed' })
        .eq('id', row.payout_period_id);
      await admin.from('supplier_payout_exceptions').insert({
        supplier_id: row.supplier_id,
        payout_period_id: row.payout_period_id,
        transfer_attempt_id: attemptId,
        reason_code: code,
        detail: msg,
      });
      results.push({
        payout_period_id: row.payout_period_id,
        status: 'transfer_failed',
        error: msg,
        code,
      });
    }
  }

  const batchStatus =
    failed > 0 && succeeded > 0 ? 'partial' : failed > 0 && succeeded === 0 ? 'failed' : 'completed';
  await admin
    .from('supplier_transfer_batches')
    .update({
      status: batchStatus,
      suppliers_considered: (dueRows ?? []).length,
      transfers_attempted: attempted,
      transfers_succeeded: succeeded,
      transfers_failed: failed,
      finished_at: new Date().toISOString(),
    })
    .eq('id', batch.id);

  const payload = {
    success: true,
    environment: decision.environment,
    live_money: decision.liveMoney,
    dry_run: dryRun,
    batch_id: batch.id,
    liquidity,
    stripe_available_minor: eurAvailable,
    transferable_minor: transferable,
    results,
    summary: { attempted, succeeded, failed },
    bank_payout_retry: bankRetry,
  };
  await recordFinancialJobRun(admin, {
    jobName: 'execute-supplier-transfers',
    ok: failed === 0,
    httpStatus: 200,
    liveMoney: decision.liveMoney,
    dryRun,
    result: { attempted, succeeded, failed, environment: decision.environment },
  });
  return json(payload);
});
