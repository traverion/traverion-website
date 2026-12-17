/**
 * Administrator reset of one supplier payout account.
 *
 * Caller must be the sole Traverion admin, or the platform service role.
 * The Stripe secret stays in the function environment and is never returned.
 * confirmReset must be true before any Stripe closure or supplier archive.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { ACCOUNTS_V2_STRIPE_VERSION, V2_RETRIEVE_INCLUDE } from '../_shared/accounts-v2-config.ts';
import { closedConnectPatch } from '../_shared/accounts-v2-webhook.ts';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import {
  balanceDecision,
  closePlan,
  closureConfirmed,
  publicStripeFailure,
  resetRequestDecision,
  resetSafetyDecision,
  supplierAccountMatches,
  type BalanceSnapshot,
  type ResetSafety,
} from '../_shared/supplier-account-reset.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GATE_KEYS = [
  'live_custom_onboarding_enabled',
  'supplier_onboarding_mode',
  'payout_execution_enabled',
  'stripe_connect_transfers_enabled',
  'payout_auto_prepare_enabled',
  'payout_pilot_prepare_enabled',
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function sameSecret(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function gateSnapshot(admin: SupabaseClient): Promise<Record<string, number | null>> {
  const { data, error } = await admin.from('commercial_runtime_config').select('key, value_int').in('key', GATE_KEYS);
  if (error) throw new Error(error.message);
  const gates: Record<string, number | null> = {};
  for (const key of GATE_KEYS) gates[key] = null;
  for (const row of data ?? []) gates[String(row.key)] = row.value_int ?? null;
  return gates;
}

async function stripeCall(
  secret: string,
  method: string,
  path: string,
  accountHeader: string | null,
  body?: unknown,
  idempotencyKey?: string
): Promise<{ ok: boolean; status: number; payload: Record<string, unknown> }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${secret}` };
  if (path.startsWith('/v2/')) headers['Stripe-Version'] = ACCOUNTS_V2_STRIPE_VERSION;
  if (accountHeader) headers['Stripe-Account'] = accountHeader;
  if (body) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const response = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, payload };
}

function numericPaths(value: unknown, prefix = ''): Record<string, number> {
  const out: Record<string, number> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'number' && Number.isFinite(child)) out[path] = child;
    else if (child && typeof child === 'object') Object.assign(out, numericPaths(child, path));
  }
  return out;
}

function v2Path(accountId: string): string {
  const include = V2_RETRIEVE_INCLUDE.map((item) => `include=${encodeURIComponent(item)}`).join('&');
  return `/v2/core/accounts/${accountId}?${include}`;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Missing Supabase env' }, 500);
  const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
  if (!stripeMoney.ok) return json({ error: stripeMoney.error }, stripeMoney.status);
  if (stripeMoney.mode !== 'live') return json({ error: 'Supplier reset requires the live Stripe platform.' }, 503);

  const authHeader = req.headers.get('Authorization')?.trim() ?? '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) return json({ error: 'Missing or invalid Authorization' }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  let actorId: string | null = null;
  if (!sameSecret(bearer, serviceKey)) {
    const { data: userData, error } = await admin.auth.getUser(bearer);
    if (error || !userData.user) return json({ error: 'Unauthorized' }, 401);
    if (userData.user.app_metadata?.role !== 'admin') {
      return json({ error: 'Forbidden: Traverion admin role required.' }, 403);
    }
    const verifiedEmail = authUserVerifiedEmail(userData.user);
    if (!verifiedEmail) return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);
    const { data: admins, error: adminErr } = await admin.from('admin').select('email');
    if (adminErr) return json({ error: 'Admin configuration error' }, 500);
    if (!admins || admins.length !== 1) {
      return json({ error: 'Admin API misconfigured: public.admin must contain exactly one row.' }, 503);
    }
    const allowed = String(admins[0]?.email ?? '').trim().toLowerCase();
    if (!allowed || allowed !== verifiedEmail) return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
    actorId = userData.user.id;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  const decision = resetRequestDecision(body);
  if (decision.action === 'block') return json({ ok: false, blocker: decision.blocker }, 400);

  const { data: profile, error: profileErr } = await admin
    .from('supplier_profiles')
    .select('id, stripe_connected_account_id, connect_account_livemode, connect_disabled_reason, verification_status, archived_at, archive_released_email')
    .eq('id', decision.supplierId)
    .maybeSingle();
  if (profileErr) return json({ error: 'Supplier lookup failed' }, 500);
  const match = supplierAccountMatches({
    profileId: profile?.id ?? null,
    profileStripeAccountId: profile?.stripe_connected_account_id ?? null,
    requestedSupplierId: decision.supplierId,
    requestedStripeAccountId: decision.stripeAccountId,
  });
  if (!match.ok) return json({ ok: false, blocker: match.blocker }, 409);

  const gatesBefore = await gateSnapshot(admin);
  const { data: safetyRaw, error: safetyErr } = await admin.rpc('supplier_reset_safety', {
    p_supplier_id: decision.supplierId,
  });
  if (safetyErr || !safetyRaw || typeof safetyRaw !== 'object') {
    return json({ ok: false, blocker: 'financial_safety_unconfirmed' }, 409);
  }
  const safety = safetyRaw as ResetSafety;
  const safetyDecision = resetSafetyDecision(safety);
  const retrieved = await stripeCall(stripeMoney.secret, 'GET', v2Path(decision.stripeAccountId), null);
  if (!retrieved.ok) {
    const failure = publicStripeFailure(retrieved.payload);
    return json({ ok: false, blocker: 'stripe_account_unconfirmed', stripe_code: failure.code }, 409);
  }
  const plan = closePlan(retrieved.payload, decision.stripeAccountId);
  const balanceResponse = await stripeCall(stripeMoney.secret, 'GET', '/v1/balance', decision.stripeAccountId);
  const v2Balance = retrieved.payload.balance;
  const balance = balanceResponse.ok
    ? balanceDecision(balanceResponse.payload as BalanceSnapshot)
    : v2Balance && typeof v2Balance === 'object'
      ? balanceDecision(v2Balance as BalanceSnapshot)
      : {
        ok: false as const,
        blocker: 'balance_unconfirmed',
        availableMinor: null,
        pendingMinor: null,
        stripeCode: publicStripeFailure(balanceResponse.payload).code,
      };

  const preflight = {
    ok: match.ok && safetyDecision.ok && plan.action !== 'block' && balance.ok,
    supplierId: decision.supplierId,
    stripeAccountId: decision.stripeAccountId,
    stripeClosed: retrieved.payload.closed === true,
    balance,
    safety,
    close: plan.action === 'block' ? { action: 'block', blocker: plan.blocker } : { action: plan.action },
    archived: Boolean(profile?.archived_at),
    verificationStatus: profile?.verification_status ?? null,
    gates: gatesBefore,
    stripeAccountFields: Object.keys(retrieved.payload).sort(),
    stripeNumericFields: numericPaths(retrieved.payload),
  };
  if (!preflight.ok || decision.action === 'preflight') {
    const blocker = !safetyDecision.ok
      ? safetyDecision.blocker
      : plan.action === 'block'
        ? plan.blocker
        : !balance.ok
          ? balance.blocker
          : null;
    return json({ ...preflight, ok: preflight.ok && decision.action === 'preflight', blocker, executed: false }, preflight.ok ? 200 : 409);
  }

  const runId = crypto.randomUUID();
  const audit = async (phase: string, detail: Record<string, unknown>) => {
    const { error } = await admin.from('supplier_account_reset_events').insert({
      run_id: runId,
      supplier_id: decision.supplierId,
      stripe_account_id: decision.stripeAccountId,
      actor_id: actorId,
      phase,
      reason: decision.reason,
      detail,
    });
    if (error) throw new Error('audit_failed');
  };

  try {
    await audit('preflight_passed', {
      stripe_closed: retrieved.payload.closed === true,
      available_minor: balance.ok ? balance.availableMinor : null,
      pending_minor: balance.ok ? balance.pendingMinor : null,
    });
    let closedAccount = retrieved.payload;
    if (plan.action === 'close') {
      const closed = await stripeCall(
        stripeMoney.secret,
        'POST',
        `/v2/core/accounts/${decision.stripeAccountId}/close`,
        null,
        { applied_configurations: plan.configurations },
        `supplier-reset-${decision.supplierId}-${decision.stripeAccountId}`
      );
      if (!closed.ok) {
        const failure = publicStripeFailure(closed.payload);
        await audit('blocked', { stripe_code: failure.code });
        return json({ ok: false, blocker: 'stripe_close_failed', stripe_code: failure.code, executed: false }, 409);
      }
      const confirmed = await stripeCall(stripeMoney.secret, 'GET', v2Path(decision.stripeAccountId), null);
      if (!confirmed.ok || !closureConfirmed(confirmed.payload, decision.stripeAccountId)) {
        await audit('blocked', { blocker: 'stripe_closure_unconfirmed' });
        return json({ ok: false, blocker: 'stripe_closure_unconfirmed', executed: false }, 409);
      }
      closedAccount = confirmed.payload;
    } else if (!closureConfirmed(closedAccount, decision.stripeAccountId)) {
      await audit('blocked', { blocker: 'stripe_closure_unconfirmed' });
      return json({ ok: false, blocker: 'stripe_closure_unconfirmed', executed: false }, 409);
    }
    await audit('stripe_closed', { stripe_closed: true });

    const nowIso = new Date().toISOString();
    const { data: patched, error: patchErr } = await admin
      .from('supplier_profiles')
      .update({
        ...closedConnectPatch(nowIso),
        payout_wizard_draft: null,
        payout_wizard_draft_updated_at: null,
        setup_progress: null,
      })
      .eq('id', decision.supplierId)
      .eq('stripe_connected_account_id', decision.stripeAccountId)
      .select('id, stripe_connected_account_id, verification_status, connect_disabled_reason')
      .maybeSingle();
    if (patchErr || !patched || patched.stripe_connected_account_id !== decision.stripeAccountId) {
      await audit('blocked', { blocker: 'payout_reconcile_failed' });
      return json({ ok: false, blocker: 'payout_reconcile_failed', executed: false, recoverable: true }, 409);
    }
    if (patched.verification_status !== profile?.verification_status) {
      await audit('blocked', { blocker: 'verification_history_changed' });
      return json({ ok: false, blocker: 'verification_history_changed', executed: false }, 409);
    }
    await audit('payout_reconciled', {
      connect_disabled_reason: patched.connect_disabled_reason,
      verification_status: patched.verification_status,
      stripe_account_retained: patched.stripe_connected_account_id,
    });

    const { data: priorAuth } = await admin.auth.admin.getUserById(decision.supplierId);
    const priorEmail = priorAuth.user?.email ?? null;
    let archiveResult: Record<string, unknown> | null = null;
    if (!profile?.archived_at) {
      const { data: archived, error: archiveErr } = await admin.rpc('archive_supplier', {
        p_supplier_id: decision.supplierId,
        p_reason: decision.reason,
        p_actor: actorId,
      });
      if (archiveErr) {
        await audit('blocked', { blocker: 'archive_failed' });
        return json({
          ok: false,
          blocker: archiveErr.message || 'archive_failed',
          executed: false,
          recoverable: true,
          stripeClosed: true,
        }, 409);
      }
      archiveResult = (archived ?? {}) as Record<string, unknown>;
    }
    const { data: authUser, error: authErr } = await admin.auth.admin.getUserById(decision.supplierId);
    const archiveEmail = `archived+${decision.supplierId.replace(/-/g, '')}@archive.traverion.com`;
    if (authErr || authUser.user?.email !== archiveEmail || !authUser.user.banned_until) {
      await audit('blocked', { blocker: 'email_release_unconfirmed' });
      return json({ ok: false, blocker: 'email_release_unconfirmed', executed: false, recoverable: true }, 409);
    }
    const emailToFree = priorEmail && !priorEmail.startsWith('archived+')
      ? priorEmail
      : profile?.archive_released_email ?? null;
    if (!emailToFree) {
      await audit('blocked', { blocker: 'email_release_unconfirmed' });
      return json({ ok: false, blocker: 'email_release_unconfirmed', executed: false, recoverable: true }, 409);
    }
    const { data: emailInUse, error: emailErr } = await admin.rpc('supplier_reset_email_in_use', {
      p_email: emailToFree,
    });
    if (emailErr || emailInUse !== false) {
      await audit('blocked', { blocker: emailErr ? 'email_availability_unconfirmed' : 'email_still_in_use' });
      return json({ ok: false, blocker: emailErr ? 'email_availability_unconfirmed' : 'email_still_in_use' }, 409);
    }
    const gatesAfter = await gateSnapshot(admin);
    if (JSON.stringify(gatesBefore) !== JSON.stringify(gatesAfter)) {
      await audit('blocked', { blocker: 'gates_changed' });
      return json({ ok: false, blocker: 'gates_changed' }, 409);
    }
    await audit('completed', {
      stripe_account_retained: decision.stripeAccountId,
      email_released: true,
      archive: archiveResult,
    });
    return json({
      ok: true,
      executed: true,
      supplierId: decision.supplierId,
      stripeAccountId: decision.stripeAccountId,
      stripeClosed: closedAccount.closed === true,
      stripeAccountRetained: true,
      archived: true,
      emailReleased: true,
      verificationStatus: patched.verification_status,
      gates: gatesAfter,
      runId,
    });
  } catch {
    return json({ ok: false, blocker: 'reset_interrupted', recoverable: true }, 500);
  }
});
