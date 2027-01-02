/**
 * Retrieve Stripe Connect accounts and persist the reported capability status.
 * Never fabricates an active transfers status. Never moves money.
 *
 * Auth: financial cron secrets.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import Stripe from 'https://esm.sh/stripe@16.12.0?target=deno';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import { cronSecretAuthorized, FINANCIAL_CRON_SECRET_NAMES } from '../_shared/cron-secret-auth.ts';
import { recordFinancialJobRun } from '../_shared/financial-job-run.ts';
import { mirrorConnectAccount } from '../_shared/connect-account-mirror.ts';
import {
  ACCOUNTS_V2_STRIPE_VERSION,
  V2_RETRIEVE_INCLUDE,
  v2StripeTransfersStatus,
  type V2AccountSnapshot,
} from '../_shared/accounts-v2-config.ts';
import { applyAuthoritativeV2Status } from '../_shared/accounts-v2-webhook.ts';
import { readStripeBankLast4 } from '../_shared/stripe-bank-last4.ts';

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

  const started = new Date().toISOString();
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ success: false, error: 'Supabase env missing' }, 500);
  }
  const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
  if (!stripeMoney.ok) {
    return json({ success: false, error: stripeMoney.error }, stripeMoney.status);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const stripe = new Stripe(stripeMoney.secret);
  const body = (await req.json().catch(() => ({}))) as { limit?: number; supplier_id?: string };
  const limit = Math.min(Math.max(Number(body.limit) || 25, 1), 50);
  const supplierFilter = typeof body.supplier_id === 'string' ? body.supplier_id.trim() : '';

  let query = admin
    .from('supplier_profiles')
    .select('id, stripe_connected_account_id, connect_legacy_account_id, connect_account_livemode, connect_disabled_reason, archived_at, verification_submitted_at')
    .is('archived_at', null)
    .or('stripe_connected_account_id.not.is.null,verification_submitted_at.not.is.null')
    .order('connect_last_synced_at', { ascending: true, nullsFirst: true })
    .limit(limit);
  if (supplierFilter) query = query.eq('id', supplierFilter);

  const { data: rows, error } = await query;
  if (error) {
    await recordFinancialJobRun(admin, {
      jobName: 'sync-connect-accounts',
      ok: false,
      httpStatus: 500,
      liveMoney: false,
      errorMessage: error.message,
    });
    return json({ success: false, error: error.message }, 500);
  }

  const results: Array<Record<string, unknown>> = [];
  for (const row of rows ?? []) {
    const accountId = String(row.stripe_connected_account_id ?? '').trim();
    if (!accountId) {
      if (row.verification_submitted_at) {
        await admin
          .from('supplier_profiles')
          .update({
            connect_last_sync_error: 'Stripe submission is missing a connected account.',
            connect_disabled_reason:
              row.connect_disabled_reason === 'account_closed' ? 'account_closed' : 'sync_failed',
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        results.push({ supplier_id: row.id, error: 'connect_account_missing' });
      }
      continue;
    }
    if (row.connect_disabled_reason === 'account_closed') {
      results.push({ supplier_id: row.id, skipped: 'account_closed' });
      continue;
    }
    try {
      const account = await stripe.accounts.retrieve(accountId);
      const includePreview = V2_RETRIEVE_INCLUDE.map((item) => `include=${encodeURIComponent(item)}`).join('&');
      const preview = await fetch(`https://api.stripe.com/v2/core/accounts/${accountId}?${includePreview}`, {
        headers: {
          Authorization: `Bearer ${stripeMoney.secret}`,
          'Stripe-Version': ACCOUNTS_V2_STRIPE_VERSION,
        },
      });
      const previewV2 = preview.ok ? ((await preview.json()) as V2AccountSnapshot) : null;
      const accountLive = previewV2?.livemode === true || account.livemode === true;
      const accountTest = previewV2?.livemode === false || (account.livemode === false && previewV2?.livemode !== true);
      if (stripeMoney.mode === 'live' && accountTest && !accountLive) {
        results.push({ supplier_id: row.id, skipped: 'test_account_on_live' });
        continue;
      }
      if (stripeMoney.mode === 'test' && accountLive) {
        results.push({ supplier_id: row.id, skipped: 'live_account_on_test' });
        continue;
      }
      let mirror = mirrorConnectAccount(account as Parameters<typeof mirrorConnectAccount>[0]);
      let transfers = typeof account.capabilities?.transfers === 'string' ? account.capabilities.transfers : null;
      const include = V2_RETRIEVE_INCLUDE.map((item) => `include=${encodeURIComponent(item)}`).join('&');
      const response = await fetch(`https://api.stripe.com/v2/core/accounts/${accountId}?${include}`, {
        headers: {
          Authorization: `Bearer ${stripeMoney.secret}`,
          'Stripe-Version': ACCOUNTS_V2_STRIPE_VERSION,
        },
      });
      if (response.ok) {
        const v2 = (await response.json()) as V2AccountSnapshot;
        transfers = v2StripeTransfersStatus(v2);
        mirror = applyAuthoritativeV2Status(mirror, v2);
        if (typeof v2.livemode === 'boolean') {
          mirror = { ...mirror, connect_account_livemode: v2.livemode };
        }
      } else if (transfers) {
        mirror = { ...mirror, stripe_transfers_status: transfers };
      }
      const nowIso = new Date().toISOString();
      const bankLast4 = await readStripeBankLast4(stripe, accountId);
      const { error: updErr } = await admin
        .from('supplier_profiles')
        .update({
          ...mirror,
          ...(bankLast4 ? { payout_iban_last4: bankLast4 } : {}),
          connect_last_synced_at: nowIso,
          connect_last_sync_error: null,
          updated_at: nowIso,
        })
        .eq('id', row.id)
        .eq('stripe_connected_account_id', accountId);
      if (updErr) throw new Error(updErr.message);
      results.push({
        supplier_id: row.id,
        stripe_transfers_status: mirror.stripe_transfers_status,
        connect_onboarding_status: mirror.connect_onboarding_status,
        connect_payouts_enabled: mirror.connect_payouts_enabled,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'sync_failed';
      await admin
        .from('supplier_profiles')
        .update({
          connect_last_sync_error: message.slice(0, 240),
          connect_disabled_reason:
            row.connect_disabled_reason === 'account_closed' ? 'account_closed' : 'sync_failed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      results.push({
        supplier_id: row.id,
        error: message.slice(0, 180),
      });
    }
  }

  const failed = results.filter((row) => row.error).length;
  await recordFinancialJobRun(admin, {
    jobName: 'sync-connect-accounts',
    ok: failed === 0,
    httpStatus: 200,
    liveMoney: false,
    result: { considered: results.length, failed, started },
    errorMessage: failed ? `${failed} Connect sync failures` : null,
  });
  return json({ success: failed === 0, considered: results.length, failed, results, live_money: false });
});
