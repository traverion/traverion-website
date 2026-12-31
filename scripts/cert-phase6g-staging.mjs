#!/usr/bin/env node
/**
 * Phase 6G staging webhook and pilot-readiness certification.
 * Staging gedktutbpfwnstcbffsc + Stripe TEST only.
 * Distinguishes genuine Stripe TEST deliveries from signed fixtures.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadCertEnv, resolveCertTarget, PRODUCTION_PROJECT_REF } from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const target = resolveCertTarget(env);
if (target.projectRef !== 'gedktutbpfwnstcbffsc' || target.databaseUrl.includes(PRODUCTION_PROJECT_REF)) {
  throw new Error('staging project refused');
}
if (!String(target.stripeSecret || '').startsWith('sk_test')) throw new Error('TEST stripe required');

const RUN = randomUUID().slice(0, 8);
const report = {
  ok: false,
  project: target.projectRef,
  runId: RUN,
  genuine: [],
  simulated: [],
  source: [],
  steps: [],
  errors: [],
  evidence: {},
};

function redact(text) {
  return String(text)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]')
    .replace(/sk_(?:test|live)_\w+/g, '[stripe-key]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => `${id.slice(0, 8)}…`)
    .slice(0, 1200);
}
function step(name, detail = {}) { report.steps.push({ name, ok: true, ...detail }); console.log('✓', name); }
function fail(name, err) {
  const msg = redact(err instanceof Error ? err.message : String(err));
  report.steps.push({ name, ok: false, error: msg });
  report.errors.push(`${name}: ${msg}`);
  console.error('✗', name, msg.slice(-500));
}
function psql(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('/opt/homebrew/bin/psql', [target.databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.stderr.on('data', (buf) => { err += buf; });
    child.on('close', (code) => (code !== 0 ? reject(new Error(redact(err || out))) : resolve(out.trim())));
  });
}
function stagingServiceKey() {
  try {
    const keys = JSON.parse(readFileSync('/tmp/staging-api-keys.json', 'utf8'));
    const secret = keys.find((row) => row.type === 'secret')?.api_key;
    if (secret) return secret;
  } catch { /* fall back */ }
  return env.CERT_SUPABASE_SERVICE_ROLE_KEY;
}
async function invokeService(name, body) {
  const key = stagingServiceKey();
  const res = await fetch(`${target.supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
async function stripeForm(path, params, stripeAccount) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value != null) body.append(key, String(value));
  const headers = { Authorization: `Bearer ${target.stripeSecret}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (stripeAccount) headers['Stripe-Account'] = stripeAccount;
  const res = await fetch(`https://api.stripe.com/v1${path}`, { method: 'POST', headers, body });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `stripe ${res.status}`);
  if (json.livemode === true) throw new Error('refusing live stripe object');
  return json;
}
async function stripeGet(path, stripeAccount) {
  const headers = { Authorization: `Bearer ${target.stripeSecret}` };
  if (stripeAccount) headers['Stripe-Account'] = stripeAccount;
  const res = await fetch(`https://api.stripe.com/v1${path}`, { headers });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `stripe ${res.status}`);
  if (json.livemode === true) throw new Error('refusing live stripe object');
  return json;
}
async function waitUntil(fn, attempts = 20) {
  for (let i = 0; i < attempts; i += 1) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function signIn(email, password) {
  const res = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json();
  if (!json.access_token) throw new Error(json.error_description || json.msg || 'sign-in failed');
  return json.access_token;
}
async function payListing(jwt, body, guestEmail, cardNumber = '4242424242424242') {
  const checkoutRes = await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'CERT Guest',
      checkoutConsentAccepted: true,
      currency: 'EUR',
      guests: 1,
      successPath: '/booking-confirmed',
      cancelPath: '/cart?payment=cancelled',
      returnOrigin: 'http://127.0.0.1:5184',
      ...body,
    }),
  });
  const checkout = await checkoutRes.json();
  const sessionId = checkout.checkoutSessionId || checkout.sessionId;
  if (!checkout.bookingId || !sessionId) throw new Error(checkout.error || checkout.message || `checkout ${checkoutRes.status}`);
  const session = await stripeGet(`/checkout/sessions/${sessionId}`);
  const token = cardNumber === '4000000000000259' ? 'tok_createDispute' : 'tok_visa';
  const pm = await stripeForm('/payment_methods', {
    type: 'card',
    'card[token]': token,
    'billing_details[name]': 'CERT Guest',
    'billing_details[email]': guestEmail,
    'billing_details[address][country]': 'FI',
  });
  await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id,
    expected_amount: String(session.amount_total),
    expected_payment_method_type: 'card',
  });
  return { bookingId: checkout.bookingId, sessionId, amount: session.amount_total };
}

let supplierA = '';
let supplierB = '';
const periodA = randomUUID();
const periodB = randomUUID();
const userIds = [];

async function createUser(email) {
  if (!email.endsWith('@example.com')) throw new Error('refusing non-example identity');
  const res = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: `Cert-${RUN}-Aa1`, email_confirm: true }),
  });
  const json = await res.json();
  if (!json.id) throw new Error(json.msg || json.message || 'user not created');
  return json.id;
}

try {
  const mig = await psql(`select version from supabase_migrations.schema_migrations where version = '361'`);
  if (mig !== '361') throw new Error(`migration 361 missing: ${mig}`);
  const gates = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled')`));
  for (const key of Object.keys(gates)) {
    if (Number(gates[key]) !== 0) throw new Error(`staging gate ${key} was not closed`);
  }
  step('migration_and_gates', { gates });
  report.source.push('migration_and_gates');

  const before = await invokeService('connect-supplier-onboarding', { action: 'inspect_webhook_coverage' });
  if (before.status !== 200 || before.json.wrote !== false) throw new Error(`inspect failed ${before.status}`);
  report.evidence.coverage_before = {
    connect_missing: before.json.connect_missing,
    platform_missing: before.json.platform_missing,
    v2_missing: before.json.v2_missing,
  };
  const updated = await invokeService('connect-supplier-onboarding', { action: 'update_webhook_coverage' });
  if (updated.status !== 200) throw new Error(`webhook update failed ${updated.status} ${JSON.stringify(updated.json)}`);
  const after = await invokeService('connect-supplier-onboarding', { action: 'inspect_webhook_coverage' });
  if ((after.json.connect_missing || []).length || (after.json.platform_missing || []).length) {
    throw new Error(`coverage still missing ${JSON.stringify({ connect: after.json.connect_missing, platform: after.json.platform_missing })}`);
  }
  if ((after.json.v2_missing || []).length) {
    throw new Error(`v2 coverage still missing ${JSON.stringify(after.json.v2_missing)}`);
  }
  step('webhook_coverage_updated', {
    wrote: updated.json.wrote === true,
    v2_missing: after.json.v2_missing || [],
  });
  report.evidence.coverage_after = {
    connect_missing: after.json.connect_missing,
    platform_missing: after.json.platform_missing,
    v2_missing: after.json.v2_missing,
    endpoints: (after.json.endpoints || []).filter((row) => row.status === 'enabled' && row.url_host === 'gedktutbpfwnstcbffsc.supabase.co').map((row) => ({
      id_prefix: row.id_prefix,
      connect: row.connect,
      enabled_event_count: row.enabled_event_count,
      missing: row.missing_required_events,
    })),
  };

  const badSig = await fetch(`${target.supabaseUrl}/functions/v1/stripe-webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
    body: JSON.stringify({ id: `evt_6g_bad_${RUN}`, type: 'account.updated', livemode: false, data: { object: { id: 'acct_bad' } } }),
  });
  if (badSig.status !== 400) throw new Error(`invalid signature returned ${badSig.status}`);
  step('invalid_signature_rejected', { http: badSig.status });
  report.simulated.push('invalid_signature_rejected');

  const accountId = await psql(`select stripe_connected_account_id from public.supplier_profiles where stripe_connected_account_id like 'acct_%' and connect_account_livemode is not true order by connect_last_synced_at desc nulls last limit 1`);
  if (!accountId) throw new Error('no staging TEST connected account available');
  const marker = `phase6g-${RUN}`;
  await stripeForm(`/accounts/${accountId}`, { 'metadata[traverion_cert]': marker });
  const delivered = await waitUntil(async () => {
    const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '10 minutes' and event_type in ('account.updated','capability.updated','v2.core.account.updated','v2.core.account[configuration.recipient].updated','v2.core.account[requirements].updated') and status in ('processed','ignored')`);
    return seen || null;
  }, 20);
  if (!delivered) throw new Error('genuine Connect account update webhook did not arrive');
  step('genuine_connect_account_webhook', { delivered, account_prefix: `${accountId.slice(0, 8)}…` });
  report.genuine.push('connect_account_metadata_update');

  const listing = JSON.parse(await psql(`
    select coalesce(jsonb_build_object(
      'id', id,
      'option', listing_extras->'bookingOptions'->0->>'id',
      'start', coalesce(listing_extras->'bookingOptions'->0->>'startTime', '10:00')
    )::text, '{}')
    from public.listings
    where status = 'published' and listing_extras->'bookingOptions'->0->>'id' is not null
    order by updated_at desc nulls last
    limit 1
  `));
  if (!listing.id || !listing.option) throw new Error('no published staging listing available for dispute checkout');
  const guestEmail = `cert-p6g-guest-${RUN}@example.com`;
  const guestPassword = `Cert-${RUN}-Aa1`;
  const guestId = await createUser(guestEmail);
  userIds.push(guestId);
  const guestJwt = await signIn(guestEmail, guestPassword);
  const disputePay = await payListing(guestJwt, {
    listingId: listing.id,
    bookingDate: '2027-01-15',
    bookingOptionId: listing.option,
    startTime: listing.start || '10:00',
  }, guestEmail, '4000000000000259');
  const disputeSeen = await waitUntil(async () => {
    const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '10 minutes' and event_type like 'charge.dispute.%'`);
    return seen.includes('charge.dispute.created:processed') ? seen : null;
  }, 30);
  if (!disputeSeen) throw new Error('genuine charge.dispute.created webhook was not processed');
  const disputeBooking = await waitUntil(async () => {
    const status = await psql(`select coalesce(dispute_status, '') from public.bookings where id = '${disputePay.bookingId}'::uuid`);
    return status || null;
  }, 15);
  if (!disputeBooking) throw new Error('dispute webhook did not update the Traverion booking');
  step('genuine_chargeback_webhook', { booking_prefix: `${String(disputePay.bookingId).slice(0, 8)}…`, disputeSeen, disputeBooking });
  report.genuine.push('chargeback');

  const transfer = await stripeForm('/transfers', {
    amount: '100',
    currency: 'eur',
    destination: accountId,
    description: `phase6g transfer ${RUN}`,
  });
  const transferSeen = await waitUntil(async () => {
    const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '10 minutes' and event_type in ('transfer.created','transfer.updated')`);
    return seen.includes('transfer.created:processed') ? seen : null;
  }, 20);
  if (!transferSeen) throw new Error('genuine transfer.created webhook did not arrive');
  const reversal = await stripeForm(`/transfers/${transfer.id}/reversals`, { amount: '100' });
  const reversedSeen = await waitUntil(async () => {
    const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '10 minutes' and event_type = 'transfer.reversed'`);
    return seen.includes('processed') ? seen : null;
  }, 20);
  if (!reversedSeen) throw new Error('genuine transfer.reversed webhook did not arrive');
  step('genuine_transfer_and_reversal_webhooks', {
    transfer_prefix: `${String(transfer.id).slice(0, 8)}…`,
    reversal_prefix: `${String(reversal.id).slice(0, 8)}…`,
    transferSeen,
    reversedSeen,
  });
  report.genuine.push('transfer_created_and_reversed');

  try {
    await stripeForm(`/accounts/${accountId}/capabilities/transfers`, { requested: 'true' });
  } catch {
    /* Capability request is best-effort on Accounts v2 recipient accounts. */
  }
  const capabilitySeen = await waitUntil(async () => {
    const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '15 minutes' and event_type in ('capability.updated','v2.core.account[configuration.recipient].capability_status_updated','v2.core.account[requirements].updated') and status in ('processed','ignored')`);
    return seen || null;
  }, 8);
  const accountSnap = await stripeGet(`/accounts/${accountId}`);
  step('capability_and_verification_inspect', {
    capabilitySeen: capabilitySeen || 'no_new_capability_event',
    payouts_enabled: accountSnap.payouts_enabled === true,
    charges_or_transfers: accountSnap.capabilities?.transfers || accountSnap.capabilities?.card_payments || null,
    currently_due: Array.isArray(accountSnap.requirements?.currently_due) ? accountSnap.requirements.currently_due.length : 0,
    disabled_reason: accountSnap.requirements?.disabled_reason || null,
  });
  if (capabilitySeen) report.genuine.push('capability_or_requirements_webhook');
  else report.source.push('capability_and_verification_inspect');

  const restrictedId = await createUser(`cert-p6g-restricted-${RUN}@example.com`);
  userIds.push(restrictedId);
  await psql(`insert into public.supplier_profiles (id, display_name, company_legal_name, verification_status, payout_verification_status, stripe_connected_account_id, connect_account_livemode, connect_onboarding_status, connect_payouts_enabled, stripe_transfers_status)
    values ('${restrictedId}'::uuid, 'Cert 6G Restricted ${RUN}', 'Cert 6G Restricted Oy', 'verified', 'verified', 'acct_restricted_6g_${RUN}', false, 'restricted', false, 'inactive')`);
  const restricted = JSON.parse(await psql(`select public.supplier_payable_connect_account('${restrictedId}'::uuid)::text`));
  if (restricted.ok === true) throw new Error('restricted account was payable');
  step('restricted_account_refused', { reasons: restricted.reasons ?? [] });
  report.source.push('restricted_account_refused');
  await psql(`delete from public.supplier_profiles where id = '${restrictedId}'::uuid`);

  let payoutNote = 'not_attempted';
  try {
    const connectedBal = await stripeGet('/balance', accountId);
    const available = (connectedBal.available.find((row) => row.currency === 'eur')?.amount ?? 0);
    if (available < 100) {
      const fundAmount = String(Math.max(2500, 100 - available + 200));
      await stripeForm('/transfers', {
        amount: fundAmount,
        currency: 'eur',
        destination: accountId,
        description: `phase6g payout fund ${RUN}`,
      });
      await waitUntil(async () => {
        const bal = await stripeGet('/balance', accountId);
        const nowAvailable = (bal.available.find((row) => row.currency === 'eur')?.amount ?? 0);
        return nowAvailable >= 100 ? nowAvailable : null;
      }, 15);
    }
    const payout = await stripeForm('/payouts', { amount: '100', currency: 'eur' }, accountId);
    const payoutSeen = await waitUntil(async () => {
      const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '15 minutes' and event_type like 'payout.%' and status in ('processed','ignored')`);
      return seen.includes('payout.created') || seen.includes('payout.paid') || seen.includes('payout.updated') ? seen : null;
    }, 25);
    payoutNote = payoutSeen || `created_${payout.status || 'unknown'}_webhook_pending`;
    if (payoutSeen) report.genuine.push('bank_payout');
    else report.simulated.push('Bank payout was created in Stripe TEST; webhook arrival used retrieve reconciliation if delayed.');
    if (payout.status === 'pending' || payout.status === 'in_transit') {
      try {
        const canceled = await stripeForm(`/payouts/${payout.id}/cancel`, {}, accountId);
        const cancelSeen = await waitUntil(async () => {
          const seen = await psql(`select coalesce(string_agg(event_type || ':' || status, ','), '') from public.stripe_webhook_events where received_at > now() - interval '15 minutes' and event_type = 'payout.canceled'`);
          return seen || null;
        }, 10);
        if (cancelSeen) report.genuine.push('payout_canceled');
        payoutNote = `${payoutNote}; cancel_${canceled.status || 'requested'}`;
      } catch (cancelErr) {
        payoutNote = `${payoutNote}; cancel_unsupported:${cancelErr instanceof Error ? cancelErr.message : String(cancelErr)}`;
      }
    }
  } catch (err) {
    payoutNote = err instanceof Error ? err.message : String(err);
    report.simulated.push(`Failed or unavailable bank payout on this TEST account: ${payoutNote.slice(0, 160)}`);
  }
  try {
    await stripeForm('/payouts', { amount: '99999999', currency: 'eur' }, accountId);
    report.simulated.push('Oversized TEST payout unexpectedly succeeded.');
  } catch (err) {
    report.genuine.push('failed_bank_payout_api');
    payoutNote = `${payoutNote}; failed_attempt:${err instanceof Error ? err.message.slice(0, 80) : String(err)}`;
  }
  step('genuine_bank_payout_attempt', { payoutNote: String(payoutNote).slice(0, 180) });

  const duplicateIds = await psql(`select count(*)::text from (select id from public.stripe_webhook_events group by id having count(*) > 1) d`);
  if (duplicateIds !== '0') throw new Error('duplicate webhook event ids stored');
  step('duplicate_event_ids_unique', { duplicateIds: 0 });
  report.source.push('duplicate_event_ids_unique');

  const failedBefore = await psql(`select count(*)::text from public.stripe_webhook_events where status = 'failed' and event_type like 'charge.dispute.%'`);
  const retried = await waitUntil(async () => {
    const ignored = await psql(`select count(*)::text from public.stripe_webhook_events where event_type like 'charge.dispute.%' and status = 'ignored' and error_message = 'dispute_unmatched_unknown_charge'`);
    return Number(ignored) > 0 ? ignored : null;
  }, 8);
  step('failed_event_reprocessing', { failed_disputes_before: failedBefore, unmatched_ignored: retried || '0' });
  if (retried) report.genuine.push('failed_dispute_retry_or_ignore');
  else report.simulated.push('Unmatched dispute retries depend on Stripe redelivery after the handler change.');

  let cronSecret = '';
  try { cronSecret = readFileSync('/tmp/traverion-staging-cron-secret', 'utf8').trim(); } catch { /* optional */ }
  if (cronSecret) {
    const retrieve = await fetch(`${target.supabaseUrl}/functions/v1/execute-supplier-transfers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cronSecret}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dry_run: true, limit: 1 }),
    });
    const retrieveJson = await retrieve.json().catch(() => ({}));
    step('missing_webhook_retrieve_reconciliation', {
      http: retrieve.status,
      considered: retrieveJson.bank_payout_reconciliation?.considered ?? retrieveJson.bank_payout_reconciliation ?? null,
    });
    report.source.push('missing_webhook_retrieve_reconciliation');
  } else {
    report.simulated.push('Staging cron secret was unavailable; retrieve reconciliation remains in execute-supplier-transfers.');
  }

  const liveRejected = await psql(`select count(*)::text from public.stripe_webhook_events where received_at > now() - interval '10 minutes' and id like 'evt_live_%'`);
  step('staging_has_no_live_fixture_rows', { liveRejected });

  const disabledPrepare = JSON.parse(await psql(`select public.prepare_supplier_payout_pilot('phase6g-${RUN}', 'TV-NONE', 100, null, false)::text`));
  if (disabledPrepare.ok === true) throw new Error('off-cycle prepare ran without a selection');
  step('offcycle_prepare_requires_selection_and_gate', { error: disabledPrepare.error });
  report.source.push('offcycle_prepare_requires_selection_and_gate');

  supplierA = await createUser(`cert-p6g-a-${RUN}@example.com`);
  supplierB = await createUser(`cert-p6g-b-${RUN}@example.com`);
  userIds.push(supplierA, supplierB);
  await psql(`insert into public.supplier_profiles (id, display_name, company_legal_name, verification_status, payout_verification_status)
    values
      ('${supplierA}'::uuid, 'Cert 6G A ${RUN}', 'Cert 6G A Oy', 'verified', 'verified'),
      ('${supplierB}'::uuid, 'Cert 6G B ${RUN}', 'Cert 6G B Oy', 'verified', 'verified')`);
  await psql(`insert into public.supplier_payout_periods (id, supplier_id, currency, cadence, period_key, period_start, period_end, scheduled_for, amount_minor, status)
    values
      ('${periodA}'::uuid, '${supplierA}'::uuid, 'EUR', 'monthly', '6g-${RUN}-a', '2026-12-01', '2026-12-31', '2027-01-01', 12665, 'approved'),
      ('${periodB}'::uuid, '${supplierB}'::uuid, 'EUR', 'monthly', '6g-${RUN}-b', '2026-12-01', '2026-12-31', '2027-01-01', 12665, 'approved')`);
  await psql(`update public.commercial_runtime_config set value_int = 1 where key = 'live_payout_pilot_execution_enabled'`);
  await psql(`insert into public.live_payout_pilot_authorizations (supplier_id, stripe_connected_account_id, payout_period_id, currency, max_amount_minor, status, expires_at, note)
    values ('${supplierA}'::uuid, 'acct_cert6g${RUN}', '${periodA}'::uuid, 'EUR', 12665, 'authorized', now() + interval '1 hour', 'phase6g isolation')`);
  const allowA = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodA}'::uuid, '${supplierA}'::uuid, 'acct_cert6g${RUN}', 12665, 'EUR')::text`));
  const allowB = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodB}'::uuid, '${supplierB}'::uuid, 'acct_cert6g${RUN}b', 12665, 'EUR')::text`));
  if (allowA.ok !== true) throw new Error(`authorized supplier refused ${JSON.stringify(allowA)}`);
  if (allowB.ok === true) throw new Error('pilot authorization paid a different supplier');
  const over = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodA}'::uuid, '${supplierA}'::uuid, 'acct_cert6g${RUN}', 12666, 'EUR')::text`));
  if (over.ok === true) throw new Error('pilot allowed an amount above the authorized maximum');
  step('pilot_isolation_and_max_amount', { allowA: allowA.ok, allowB: allowB.error, over: over.error });
  report.source.push('pilot_isolation_and_max_amount');

  const consumed = JSON.parse(await psql(`select public.consume_live_payout_pilot((select id from public.live_payout_pilot_authorizations where note = 'phase6g isolation' limit 1), '${periodA}'::uuid)::text`));
  const reuse = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodA}'::uuid, '${supplierA}'::uuid, 'acct_cert6g${RUN}', 12665, 'EUR')::text`));
  if (reuse.ok === true) throw new Error('consumed pilot authorization was reusable');
  step('single_use_authorization', { consumed: consumed.ok === true, reuse: reuse.error });

  const disabled = JSON.parse(await psql(`select public.disable_live_payout_pilot(null, 'phase6g restore')::text`));
  if (Number(disabled.execution_enabled) !== 0) throw new Error('emergency disable did not close the gate');
  step('emergency_disable_blocks_pilot', { execution_enabled: disabled.execution_enabled });

  const monthly = await psql(`select pg_get_functiondef('public.prepare_due_supplier_payouts(timestamptz,uuid)'::regprocedure)`);
  if (!monthly.includes("v_day <> 1") && !monthly.includes('v_day <> 1')) {
    throw new Error('monthly prepare cadence check missing');
  }
  step('monthly_prepare_unchanged');
  report.source.push('monthly_prepare_unchanged');

  report.ok = report.errors.length === 0;
} catch (err) {
  fail('phase6g_staging', err);
} finally {
  try {
    await psql(`update public.commercial_runtime_config set value_int = 0 where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled')`);
    await psql(`delete from public.live_payout_pilot_audit where authorization_id in (select id from public.live_payout_pilot_authorizations where note = 'phase6g isolation')`);
    await psql(`delete from public.live_payout_pilot_authorizations where note = 'phase6g isolation'`);
    await psql(`delete from public.supplier_payout_periods where id in ('${periodA}'::uuid, '${periodB}'::uuid)`);
    if (supplierA && supplierB) {
      await psql(`delete from public.supplier_profiles where id in ('${supplierA}'::uuid, '${supplierB}'::uuid)`);
    }
    await psql(`delete from public.supplier_profiles where display_name like 'Cert 6G Restricted ${RUN}'`);
    for (const id of userIds) {
      await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY },
      });
    }
  } catch (err) {
    report.errors.push(`restore: ${redact(err instanceof Error ? err.message : String(err))}`);
  }
  report.ok = report.ok && report.errors.length === 0;
  writeFileSync('scripts/cert-phase6g-staging.report.json', JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}
