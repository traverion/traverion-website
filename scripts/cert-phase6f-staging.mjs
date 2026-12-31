#!/usr/bin/env node
/**
 * Phase 6F staging reserve certification.
 * Staging gedktutbpfwnstcbffsc + Stripe TEST only.
 * Does not enable live payouts. Restores gates and conservative defaults.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadCertEnv, resolveCertTarget, PRODUCTION_PROJECT_REF } from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const target = resolveCertTarget(env);
if (target.projectRef !== 'gedktutbpfwnstcbffsc' || target.databaseUrl.includes(PRODUCTION_PROJECT_REF)) {
  throw new Error('staging project refused');
}
if (!String(target.stripeSecret || '').startsWith('sk_test')) throw new Error('TEST stripe required');

const RUN = randomUUID().slice(0, 8);
const report = { ok: false, project: target.projectRef, runId: RUN, steps: [], errors: [], evidence: {} };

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
function psql(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('/opt/homebrew/bin/psql', [target.databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.stderr.on('data', (buf) => { err += buf; });
    child.on('close', (code) => (code !== 0 ? reject(new Error(redact(err || out))) : resolve(out.trim())));
  });
}

let supplierA = '';
let supplierB = '';
const periodA = randomUUID();
const periodB = randomUUID();
const userIds = [];

try {
  const mig = await psql(`select version from supabase_migrations.schema_migrations where version = '360'`);
  if (mig !== '360') throw new Error(`migration 360 missing: ${mig}`);
  const reserves = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('platform_refund_reserve_minor','platform_operating_reserve_minor','live_payout_pilot_refund_reserve_minor','live_payout_pilot_operating_reserve_minor','payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','live_payout_pilot_execution_enabled')`));
  if (Number(reserves.platform_refund_reserve_minor) !== 50000 || Number(reserves.platform_operating_reserve_minor) !== 100000) {
    throw new Error(`conservative defaults missing ${JSON.stringify(reserves)}`);
  }
  if (Number(reserves.live_payout_pilot_refund_reserve_minor) !== 0 || Number(reserves.live_payout_pilot_operating_reserve_minor) !== 0) {
    throw new Error(`pilot reserves are not zero ${JSON.stringify(reserves)}`);
  }
  if (Number(reserves.payout_execution_enabled) !== 0 || Number(reserves.live_payout_pilot_execution_enabled) !== 0) {
    throw new Error('staging money gates were not closed');
  }
  step('reserve_defaults_and_gates', { reserves });

  const obligations = JSON.parse(await psql(`select public.compute_platform_outstanding_obligations_minor('EUR', null)::text`));
  const defaultLiq = JSON.parse(await psql(`select public.compute_platform_transferable_minor('EUR', 200000, null, null, 'default', null, 0)::text`));
  const pilotLiq = JSON.parse(await psql(`select public.compute_platform_transferable_minor('EUR', 200000, null, null, 'live_pilot', null, 0)::text`));
  const expectedDefault = Math.max(200000 - 50000 - 100000 - Number(obligations.outstanding_obligations_minor || 0), 0);
  const expectedPilot = Math.max(200000 - Number(obligations.outstanding_obligations_minor || 0), 0);
  if (Number(defaultLiq.transferable_minor) !== expectedDefault) throw new Error(`default transferable ${defaultLiq.transferable_minor} != ${expectedDefault}`);
  if (Number(pilotLiq.transferable_minor) !== expectedPilot) throw new Error(`pilot transferable ${pilotLiq.transferable_minor} != ${expectedPilot}`);
  if (Number(defaultLiq.reserved_for_refunds_minor) !== 50000 || Number(pilotLiq.reserved_for_refunds_minor) !== 0) {
    throw new Error('reserve scope mismatch');
  }
  step('zero_reserve_pilot_vs_conservative_default', {
    obligations: obligations.outstanding_obligations_minor,
    defaultTransferable: defaultLiq.transferable_minor,
    pilotTransferable: pilotLiq.transferable_minor,
  });

  const tiny = JSON.parse(await psql(`select public.compute_platform_transferable_minor('EUR', 50, null, null, 'live_pilot', null, 0)::text`));
  if (Number(tiny.transferable_minor) > 50) throw new Error('zero reserve overdrew available');
  if (Number(tiny.transferable_minor) >= 100) throw new Error('insufficient available was treated as fundable');
  const zero = JSON.parse(await psql(`select public.compute_platform_transferable_minor('EUR', 0, null, null, 'live_pilot', null, 0)::text`));
  if (Number(zero.transferable_minor) !== 0) throw new Error('zero available produced transferable funds');
  step('insufficient_balance_and_no_overdraft', { tiny: tiny.transferable_minor, zero: zero.transferable_minor });

  supplierA = await createUser(`cert-p6f-a-${RUN}@example.com`);
  supplierB = await createUser(`cert-p6f-b-${RUN}@example.com`);
  userIds.push(supplierA, supplierB);
  await psql(`insert into public.supplier_profiles (id, display_name, company_legal_name, verification_status, payout_verification_status)
    values
      ('${supplierA}'::uuid, 'Cert 6F A ${RUN}', 'Cert 6F A Oy', 'verified', 'verified'),
      ('${supplierB}'::uuid, 'Cert 6F B ${RUN}', 'Cert 6F B Oy', 'verified', 'verified')`);
  await psql(`insert into public.supplier_payout_periods (id, supplier_id, currency, cadence, period_key, period_start, period_end, scheduled_for, amount_minor, status)
    values
      ('${periodA}'::uuid, '${supplierA}'::uuid, 'EUR', 'monthly', '6f-${RUN}-a', '2026-12-01', '2026-12-31', '2027-01-01', 100, 'approved'),
      ('${periodB}'::uuid, '${supplierB}'::uuid, 'EUR', 'monthly', '6f-${RUN}-b', '2026-12-01', '2026-12-31', '2027-01-01', 100, 'approved')`);
  await psql(`update public.commercial_runtime_config set value_int = 1 where key = 'live_payout_pilot_execution_enabled'`);
  await psql(`insert into public.live_payout_pilot_authorizations (supplier_id, stripe_connected_account_id, payout_period_id, currency, max_amount_minor, status, expires_at, note)
    values ('${supplierA}'::uuid, 'acct_cert6f${RUN}', '${periodA}'::uuid, 'EUR', 100, 'authorized', now() + interval '1 hour', 'phase6f isolation')`);
  const allowA = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodA}'::uuid, '${supplierA}'::uuid, 'acct_cert6f${RUN}', 100, 'EUR')::text`));
  const allowB = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodB}'::uuid, '${supplierB}'::uuid, 'acct_cert6f${RUN}b', 100, 'EUR')::text`));
  if (allowA.ok !== true) throw new Error(`authorized supplier refused ${JSON.stringify(allowA)}`);
  if (allowB.ok === true) throw new Error('pilot authorization paid a different supplier');
  step('pilot_supplier_isolation', { allowA: allowA.ok, allowB: allowB.error });

  const disabled = JSON.parse(await psql(`select public.disable_live_payout_pilot(null, 'phase6f restore')::text`));
  if (disabled.execution_enabled !== 0) throw new Error('pilot disable did not close the gate');
  const afterDisable = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodA}'::uuid, '${supplierA}'::uuid, 'acct_cert6f${RUN}', 100, 'EUR')::text`));
  if (afterDisable.ok === true) throw new Error('disabled pilot still allowed a transfer');
  step('emergency_disable_blocks_pilot', { error: afterDisable.error });

  const bal = await fetch('https://api.stripe.com/v1/balance', { headers: { Authorization: `Bearer ${target.stripeSecret}` } }).then((r) => r.json());
  if (bal.livemode === true) throw new Error('refusing live stripe balance');
  const available = (bal.available || []).find((row) => row.currency === 'eur')?.amount ?? 0;
  const pending = (bal.pending || []).find((row) => row.currency === 'eur')?.amount ?? 0;
  const livePilotNow = JSON.parse(await psql(`select public.compute_platform_transferable_minor('EUR', ${Number(available)}, null, null, 'live_pilot', null, ${Number(pending)})::text`));
  if (Number(livePilotNow.transferable_minor) > Number(available)) throw new Error('pilot transferable exceeded TEST available');
  step('stripe_test_balance_cap', { available, pending, transferable: livePilotNow.transferable_minor });

  report.ok = report.errors.length === 0;
} catch (err) {
  fail('phase6f_staging', err);
} finally {
  try {
    await psql(`update public.commercial_runtime_config set value_int = 0 where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled')`);
    await psql(`update public.commercial_runtime_config set value_int = 50000 where key = 'platform_refund_reserve_minor'`);
    await psql(`update public.commercial_runtime_config set value_int = 100000 where key = 'platform_operating_reserve_minor'`);
    await psql(`update public.commercial_runtime_config set value_int = 0 where key in ('live_payout_pilot_refund_reserve_minor','live_payout_pilot_operating_reserve_minor')`);
    await psql(`delete from public.live_payout_pilot_audit where authorization_id in (select id from public.live_payout_pilot_authorizations where note = 'phase6f isolation')`);
    await psql(`delete from public.live_payout_pilot_authorizations where note = 'phase6f isolation'`);
    await psql(`delete from public.supplier_payout_periods where id in ('${periodA}'::uuid, '${periodB}'::uuid)`);
    if (supplierA && supplierB) {
      await psql(`delete from public.supplier_profiles where id in ('${supplierA}'::uuid, '${supplierB}'::uuid)`);
    }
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
  writeFileSync('scripts/cert-phase6f-staging.report.json', JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}
