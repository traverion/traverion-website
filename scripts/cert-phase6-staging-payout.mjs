#!/usr/bin/env node
/**
 * Phase 6 staging payout certification.
 * Staging gedktutbpfwnstcbffsc + Stripe TEST only.
 * Temporarily enables staging TEST transfer gates, then restores them.
 * Never prints secrets, full UUIDs, or emails.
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
if (!target.supabaseUrl.includes('gedktutbpfwnstcbffsc')) throw new Error('staging url refused');

const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const guestEmail = `cert-p6-guest-${RUN}@example.com`;
const supplierEmail = `cert-p6-supplier-${RUN}@example.com`;
const supplierBEmail = `cert-p6-supplier-b-${RUN}@example.com`;
const cronSecret = readFileSync('/tmp/traverion-staging-cron-secret', 'utf8').trim();
if (!cronSecret) throw new Error('staging cron secret missing');

const report = {
  ok: false,
  project: target.projectRef,
  runId: RUN,
  livemode: false,
  simulated: [],
  evidence: {},
  steps: [],
  errors: [],
};

function redact(text) {
  return String(text)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]')
    .replace(/sk_(?:test|live)_\w+/g, '[stripe-key]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => `${id.slice(0, 8)}…`)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .slice(0, 800);
}
function prefix(id) {
  return id ? `${String(id).slice(0, 8)}…` : null;
}
function step(name, detail = {}) {
  report.steps.push({ name, ok: true, ...detail });
  console.log('✓', name);
}
function fail(name, err) {
  const msg = redact(err instanceof Error ? err.message : String(err));
  report.steps.push({ name, ok: false, error: msg });
  report.errors.push(`${name}: ${msg}`);
  console.error('✗', name, msg.slice(-400));
}
function assertStagingWrite(label) {
  if (target.projectRef !== 'gedktutbpfwnstcbffsc') throw new Error(`refusing write ${label}`);
  if (!target.stripeSecret.startsWith('sk_test')) throw new Error('refusing non-TEST stripe');
}
function psql(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('/opt/homebrew/bin/psql', [target.databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.stderr.on('data', (buf) => { err += buf; });
    child.on('close', (code) => (code !== 0 ? reject(new Error(redact(err || out))) : resolve(out.trim())));
  });
}
async function stripeForm(path, params, stripeAccount) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value == null) continue;
    body.append(key, String(value));
  }
  const headers = {
    Authorization: `Bearer ${target.stripeSecret}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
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
async function createUser(email) {
  if (!email.endsWith('@example.com')) throw new Error('refusing non-example identity');
  const res = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
  });
  const json = await res.json();
  if (!json.id) throw new Error(json.msg || json.message || 'user not created');
  return json.id;
}
async function signIn(email) {
  const res = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!json.access_token) throw new Error(json.error_description || json.msg || 'sign-in failed');
  return json.access_token;
}
async function invokeFn(name, jwt, body) {
  const res = await fetch(`${target.supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      apikey: env.CERT_SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
async function invokeCron(name, body) {
  const res = await fetch(`${target.supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      apikey: env.CERT_SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
async function payListing(jwt, body) {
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
  const pm = await stripeForm('/payment_methods', {
    type: 'card',
    'card[token]': 'tok_visa',
    'billing_details[name]': 'CERT Guest',
    'billing_details[email]': guestEmail,
    'billing_details[address][country]': 'FI',
  });
  await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id,
    expected_amount: String(session.amount_total),
    expected_payment_method_type: 'card',
  });
  return { bookingId: checkout.bookingId, sessionId, amount: session.amount_total, paymentIntent: session.payment_intent };
}
async function waitPaid(bookingId) {
  for (let i = 0; i < 12; i += 1) {
    const row = await psql(`select coalesce(jsonb_build_object('status', status, 'payment', payment_status, 'amount', amount_paid, 'pi', payment_intent_id)::text, '') from public.bookings where id = '${bookingId}'::uuid`);
    const paid = row ? JSON.parse(row) : null;
    if (paid?.payment === 'paid') return paid;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function setTransferSecret(value) {
  await new Promise((resolve, reject) => {
    const args = value
      ? ['supabase', 'secrets', 'set', '--remote=gedktutbpfwnstcbffsc', '--yes', `STRIPE_CONNECT_TRANSFERS_ENABLED=${value}`]
      : ['supabase', 'secrets', 'unset', '--remote=gedktutbpfwnstcbffsc', '--yes', 'STRIPE_CONNECT_TRANSFERS_ENABLED'];
    const child = spawn('npx', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (buf) => { err += buf; });
    child.on('close', (code) => (code !== 0 ? reject(new Error(redact(err || `secret ${code}`))) : resolve()));
  });
}
async function setGates(enabled) {
  assertStagingWrite('gates');
  const value = enabled ? 1 : 0;
  await psql(`update public.commercial_runtime_config set value_int = ${value} where key in ('payout_execution_enabled','stripe_connect_transfers_enabled')`);
}

const listingIds = [];
const userIds = [];
let gatesWereEnabled = false;
let secretWasSet = false;
const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';
const description = `${'Certification description for staging payout lifecycle. '.repeat(12)}End.`;

try {
  const identity = await psql(`select current_database()`);
  const gates = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','payout_hold_hours')`));
  if (Number(gates.payout_execution_enabled) !== 0 || Number(gates.stripe_connect_transfers_enabled) !== 0) {
    throw new Error('staging money gates were not closed at start');
  }
  if (Number(gates.payout_hold_hours) !== 48) throw new Error(`hold hours ${gates.payout_hold_hours}`);
  const migrations = await psql(`select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations where version in ('353','354','355','356','357','358')`);
  if (migrations !== '353,354,355,356,357,358') throw new Error(`migrations ${migrations}`);
  step('staging_identity', { db: identity, gates, migrations });

  const unauth = await fetch(`${target.supabaseUrl}/functions/v1/execute-supplier-transfer-reversals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dry_run: true }),
  });
  if (unauth.status !== 401) throw new Error(`unauth reversal ${unauth.status}`);
  const refresh = await invokeCron('refresh-supplier-earnings', {});
  if (refresh.status !== 200 || refresh.json.success !== true) throw new Error(`refresh ${refresh.status} ${refresh.json.error || ''}`);
  const blockedTransfer = await invokeCron('execute-supplier-transfers', { dry_run: true, limit: 1 });
  if (blockedTransfer.status !== 503) throw new Error(`expected transfer kill switch, got ${blockedTransfer.status}`);
  step('jobs_auth_and_kill_switch', { overdue: refresh.json.overdue_tour_completions ?? null });

  const guestId = await createUser(guestEmail);
  const supplierId = await createUser(supplierEmail);
  const supplierBId = await createUser(supplierBEmail);
  userIds.push(guestId, supplierId, supplierBId);
  assertStagingWrite('profiles');
  await psql(`insert into public.supplier_profiles (id, display_name, company_legal_name, company_registration_number, business_type, address_country, address_city, address_street, address_postal_code, contact_phone, verification_status, payout_verification_status, tax_id)
    values
      ('${supplierId}'::uuid, 'CERT P6 Host', 'CERT P6 Host Oy', '1234567-1', 'company', 'FI', 'Helsinki', 'Mannerheimintie 1', '00100', '+35840${RUN.replace(/[a-f]/g, '1')}', 'verified', 'verified', '1234567-1'),
      ('${supplierBId}'::uuid, 'CERT P6 Host B', 'CERT P6 Host B Oy', '0737546-2', 'company', 'FI', 'Helsinki', 'Mannerheimintie 1', '00100', '+35850${RUN.replace(/[a-f]/g, '2')}', 'verified', 'pending', '0737546-2')
    on conflict (id) do update set verification_status = excluded.verification_status, company_registration_number = excluded.company_registration_number, address_country = 'FI'`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select s, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'phase6 staging cert'
    from unnest(array['${supplierId}'::uuid, '${supplierBId}'::uuid]) as s
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = s and t.status = 'active')`);
  const approvedOnly = JSON.parse(await psql(`select public.supplier_financial_readiness('${supplierBId}'::uuid)::text`));
  if (approvedOnly.financially_ready === true) throw new Error('Traverion approval alone marked supplier financially ready');
  step('supplier_not_ready_from_approval_alone', { reasons: approvedOnly.block_reasons ?? [] });
  await psql(`update public.supplier_profiles set payout_verification_status = 'verified' where id = '${supplierBId}'::uuid`);

  const supplierJwt = await signIn(supplierEmail);
  const guestJwt = await signIn(guestEmail);
  const ensure = await invokeFn('connect-supplier-onboarding', supplierJwt, { action: 'ensure_account' });
  if (ensure.status >= 400 || !ensure.json.account_id) {
    throw new Error(ensure.json.error || `ensure_account ${ensure.status}`);
  }
  const accountId = ensure.json.account_id;
  const tos = await invokeFn('connect-supplier-onboarding', supplierJwt, {
    action: 'accept_tos',
    tos_accepted: true,
    agreement_version: 'stripe-recipient-notice-2026-11-16',
  });
  if (tos.status >= 400) throw new Error(tos.json.error || `accept_tos ${tos.status}`);
  const business = await invokeFn('connect-supplier-onboarding', supplierJwt, {
    action: 'submit_business',
    business: {
      business_type: 'company',
      legal_name: 'CERT P6 Host Oy',
      registration_number: '1234567-1',
      tax_id: '1234567-1',
      phone: `+35840${RUN.replace(/[a-f]/g, '1')}`,
      url: 'https://traverion.com',
      address: { line1: 'Mannerheimintie 1', city: 'Helsinki', postal_code: '00100', country: 'FI' },
    },
  });
  if (business.status >= 400) throw new Error(business.json.error || `submit_business ${business.status}`);
  const representative = await invokeFn('connect-supplier-onboarding', supplierJwt, {
    action: 'submit_representative',
    representative: {
      first_name: 'Matti',
      last_name: 'Meikalainen',
      email: supplierEmail,
      phone: `+35840${RUN.replace(/[a-f]/g, '1')}`,
      dob: { day: 1, month: 1, year: 1980 },
      title: 'Director',
      relationship: { owner: true, executive: true, director: true, percent_ownership: 100 },
      address: { line1: 'Mannerheimintie 1', city: 'Helsinki', postal_code: '00100', country: 'FI' },
    },
  });
  if (representative.status >= 400) throw new Error(representative.json.error || `submit_representative ${representative.status}`);
  const personId = representative.json.person_id;
  if (personId) {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const form = new FormData();
    form.append('purpose', 'identity_document');
    form.append('file', new Blob([png], { type: 'image/png' }), 'cert-id.png');
    const fileRes = await fetch('https://files.stripe.com/v1/files', {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.stripeSecret}`, 'Stripe-Account': accountId },
      body: form,
    });
    const fileJson = await fileRes.json();
    if (fileJson.id) {
      const identity = await invokeFn('connect-supplier-onboarding', supplierJwt, {
        action: 'submit_identity_file',
        identity: { file_id: fileJson.id, person_id: personId, side: 'front' },
      });
      if (identity.status >= 400) report.simulated.push(`Identity document submit: ${identity.json.error || identity.status}`);
    } else {
      report.simulated.push(`Identity file upload: ${fileJson.error?.message || fileRes.status}`);
    }
  }
  const bankToken = await stripeForm('/tokens', {
    'bank_account[country]': 'FI',
    'bank_account[currency]': 'eur',
    'bank_account[account_holder_name]': 'CERT P6 Host Oy',
    'bank_account[account_holder_type]': 'company',
    'bank_account[account_number]': 'FI2112345600000785',
  });
  const bank = await invokeFn('connect-supplier-onboarding', supplierJwt, { action: 'attach_bank_token', bank_token: bankToken.id });
  if (bank.status >= 400) throw new Error(bank.json.error || `attach_bank ${bank.status}`);
  let connectStatus = null;
  for (let i = 0; i < 12; i += 1) {
    const refreshed = await invokeFn('connect-supplier-onboarding', supplierJwt, { action: 'refresh' });
    connectStatus = refreshed.json;
    const ready = JSON.parse(await psql(`select public.supplier_payable_connect_account('${supplierId}'::uuid)::text`));
    if (ready.ok === true) {
      connectStatus = { ...connectStatus, payable: true };
      break;
    }
    connectStatus = { ...connectStatus, payable: false, reasons: ready.reasons };
    await new Promise((r) => setTimeout(r, 3000));
  }
  const account = await stripeGet(`/accounts/${accountId}`);
  report.evidence.connect = {
    account: prefix(accountId),
    payouts_enabled: account.payouts_enabled === true,
    charges_enabled: account.charges_enabled === true,
    payable: connectStatus?.payable === true,
    reasons: connectStatus?.reasons ?? [],
  };
  if (!connectStatus?.payable) {
    const reqs = account.requirements || {};
    report.evidence.connectRequirements = {
      disabled_reason: reqs.disabled_reason ?? null,
      currently_due: reqs.currently_due ?? [],
      past_due: reqs.past_due ?? [],
      pending_verification: reqs.pending_verification ?? [],
    };
    report.simulated.push('Connect TEST account did not become payable in the wait window; transfer execution cannot be certified from fixtures.');
    throw new Error(`connect not payable: ${JSON.stringify({ reasons: connectStatus?.reasons, requirements: report.evidence.connectRequirements })}`);
  }
  step('stripe_test_onboarding', report.evidence.connect);

  const subtitle = 'A certification stay or tour used only on the isolated staging project for financial lifecycle evidence.';
  const listingId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, meeting_point, group_size, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT P6 tour ${RUN}', 'Certville', '1 day', 'adventure', 'published', 40, 'EUR', $json$${JSON.stringify({
      inventoryFamily: 'tour',
      departureTimezone: 'Europe/Helsinki',
      additionalLanguages: ['English'],
      bookingOptions: [{ id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 40, weekdays: [true, true, true, true, true, true, true], startTime: '10:00', minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 4, pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point', optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.', availabilityDateFrom: '2026-01-01', availabilityDateTo: '2036-12-31' }],
    })}$json$::jsonb, 'Certville', 'Testland', '${hero}', 'CERT meeting point', '1-4 guests', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(listingId);
  const listingB = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, meeting_point, group_size, description, listing_subtitle)
    values ('${supplierBId}'::uuid, 'CERT P6 tour B ${RUN}', 'Certville', '1 day', 'adventure', 'published', 40, 'EUR', $json$${JSON.stringify({
      inventoryFamily: 'tour',
      departureTimezone: 'Europe/Helsinki',
      additionalLanguages: ['English'],
      bookingOptions: [{ id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 40, weekdays: [true, true, true, true, true, true, true], startTime: '10:00', minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 4, pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point', optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.', availabilityDateFrom: '2026-01-01', availabilityDateTo: '2036-12-31' }],
    })}$json$::jsonb, 'Certville', 'Testland', '${hero}', 'CERT meeting point', '1-4 guests', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(listingB);
  step('listings_published');

  const pastDate = '2026-12-31';
  const futureDate = '2036-04-15';
  const paidTour = await payListing(guestJwt, { listingId, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  const paid = await waitPaid(paidTour.bookingId);
  if (!paid) throw new Error('tour booking was not paid');
  const futureTour = await payListing(guestJwt, { listingId, bookingDate: futureDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  const futurePaid = await waitPaid(futureTour.bookingId);
  if (!futurePaid) throw new Error('future tour booking was not paid');
  const otherTour = await payListing(guestJwt, { listingId: listingB, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  const otherPaid = await waitPaid(otherTour.bookingId);
  if (!otherPaid) throw new Error('second supplier booking was not paid');

  const snap = JSON.parse(await psql(`select coalesce(jsonb_build_object('gross', gross_minor, 'commission', commission_minor, 'supplier', supplier_minor, 'bps', commission_bps, 'currency', currency)::text, '{}') from public.booking_commercial_snapshots where booking_id = '${paidTour.bookingId}'::uuid`));
  const expectedCommission = Math.floor(Number(snap.gross) * 1500 / 10000);
  if (Number(snap.bps) !== 1500 || Number(snap.commission) !== expectedCommission) throw new Error(`commission mismatch ${JSON.stringify(snap)}`);
  const earning = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'amount', amount_minor, 'eligible_at', eligible_at, 'completed', service_completed_at)::text, '{}') from public.supplier_earning_items where booking_id = '${paidTour.bookingId}'::uuid`));
  if (earning.status !== 'pending') throw new Error(`earning should stay pending before completion: ${earning.status}`);
  step('payment_snapshot_pending_earning', { snap, earningStatus: earning.status, amount: paidTour.amount });

  const attest = await fetch(`${target.supabaseUrl}/rest/v1/rpc/supplier_attest_booking_service_fulfillment`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${supplierJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: paidTour.bookingId, p_status: 'completed', p_note: 'phase6 cert completion' }),
  });
  const attestJson = await attest.json();
  if (attestJson.ok !== true) throw new Error(attestJson.error || 'completion attest failed');
  const afterComplete = JSON.parse(await psql(`select coalesce(jsonb_build_object('fulfillment', b.service_fulfillment_status, 'fulfilled_at', b.service_fulfilled_at, 'earning', e.status, 'eligible_at', e.eligible_at, 'completed', e.service_completed_at, 'scheduled_end', public.booking_service_completion_at(b))::text, '{}') from public.bookings b join public.supplier_earning_items e on e.booking_id = b.id where b.id = '${paidTour.bookingId}'::uuid`));
  if (afterComplete.fulfillment !== 'completed') throw new Error('tour was not marked completed');
  if (afterComplete.earning === 'eligible') throw new Error('48-hour hold was skipped');
  const holdHours = afterComplete.fulfilled_at && afterComplete.eligible_at
    ? (Date.parse(afterComplete.eligible_at) - Date.parse(afterComplete.fulfilled_at)) / 36e5
    : null;
  if (holdHours == null || Math.abs(holdHours - 48) > 0.2) throw new Error(`hold was ${holdHours} hours ${JSON.stringify(afterComplete)}`);
  step('completion_and_48h_hold', { holdHours, earning: afterComplete.earning, holdStartsAt: 'supplier completion attestation' });

  const futureBlocked = await psql(`select public.booking_payout_include_blocked_reasons('${futureTour.bookingId}'::uuid)::text`);
  if (!futureBlocked) throw new Error('future booking had no eligibility block');
  step('future_service_blocked', { reasons: futureBlocked });

  assertStagingWrite('eligibility-fixture');
  await psql(`update public.bookings set service_fulfilled_at = now() - interval '49 hours' where id = '${paidTour.bookingId}'::uuid`);
  await psql(`update public.supplier_earning_items set service_completed_at = now() - interval '49 hours', eligible_at = now() - interval '1 hour' where booking_id = '${paidTour.bookingId}'::uuid`);
  const refreshEligible = await invokeCron('refresh-supplier-earnings', { now: new Date().toISOString() });
  if (refreshEligible.status !== 200) throw new Error(`eligibility refresh ${refreshEligible.status}`);
  const eligible = await psql(`select status from public.supplier_earning_items where booking_id = '${paidTour.bookingId}'::uuid`);
  if (eligible !== 'eligible') throw new Error(`expected eligible, got ${eligible}`);
  report.simulated.push('Eligibility used a controlled fixture that backdated completion by 49 hours. The 48-hour hold rule itself was verified on the live completion timestamp first.');
  step('controlled_eligibility', { status: eligible });

  const settlementNow = '2027-01-01T12:00:00.000Z';
  report.simulated.push('Monthly preparation used a controlled settlement timestamp of 2027-01-01 because monthly cadence only prepares on UTC day 1.');
  const prepare = await invokeCron('refresh-supplier-earnings', {
    prepare_payouts: 'manual',
    supplier_id: supplierId,
    now: settlementNow,
  });
  if (prepare.status !== 200) throw new Error(prepare.json.error || `prepare ${prepare.status}`);
  const periodRaw = await psql(`select coalesce(jsonb_build_object('id', id, 'status', status, 'amount', amount_minor, 'currency', currency, 'key', period_key)::text, '') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid order by created_at desc limit 1`);
  if (!periodRaw) {
    const blocked = await psql(`select coalesce(public.booking_payout_include_blocked_reasons('${paidTour.bookingId}'::uuid)::text, '')`);
    const earningNow = await psql(`select status || ' ' || coalesce(eligible_at::text, 'null') from public.supplier_earning_items where booking_id = '${paidTour.bookingId}'::uuid`);
    throw new Error(`prepare created no period: ${JSON.stringify({ prepare: prepare.json.prepare ?? prepare.json, blocked, earningNow })}`);
  }
  const period = JSON.parse(periodRaw);
  if (!period.id || !['ready', 'approved'].includes(period.status)) throw new Error(`prepare status ${JSON.stringify({ period, prepare: prepare.json.prepare })}`);
  const duplicatePrepare = await invokeCron('refresh-supplier-earnings', {
    prepare_payouts: 'manual',
    supplier_id: supplierId,
    now: settlementNow,
  });
  const periodCount = await psql(`select count(*)::text from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '${period.key}' and currency = '${period.currency}'`);
  if (periodCount !== '1') throw new Error(`duplicate period count ${periodCount}`);
  const readyPreflight = JSON.parse(await psql(`select public.supplier_connect_transfer_preflight('${supplierId}'::uuid, '${period.id}'::uuid)::text`));
  if (readyPreflight.ok === true) throw new Error('unapproved period passed transfer preflight');
  step('prepared_not_executable', { status: period.status, amount: period.amount, reasons: readyPreflight.reasons, duplicatePrepare: duplicatePrepare.status });

  const approved = JSON.parse(await psql(`select public.approve_supplier_payout_period('${period.id}'::uuid, '${supplierId}'::uuid, 'phase6 staging cert approval')::text`));
  if (approved.ok !== true) throw new Error(approved.error || JSON.stringify(approved));
  const approvedStatus = await psql(`select status from public.supplier_payout_periods where id = '${period.id}'::uuid`);
  if (approvedStatus !== 'approved') throw new Error(`approve status ${approvedStatus}`);
  step('owner_approval_recorded', { status: approvedStatus });

  const balanceBefore = await stripeGet('/balance');
  const availableBefore = balanceBefore.available.find((row) => row.currency === 'eur')?.amount ?? 0;
  report.evidence.insufficientFunds = {
    availableMinor: availableBefore,
    note: 'First execution attempt is expected to skip when available funds do not cover configured reserves.',
  };
  if (availableBefore < 160000) {
    const topUp = await stripeForm('/charges', {
      amount: '200000',
      currency: 'eur',
      source: 'tok_bypassPending',
      description: 'Phase 6 staging TEST liquidity for reserved transfer certification',
    });
    report.evidence.liquidityTopUp = { charge: prefix(topUp.id), amount: topUp.amount, paid: topUp.paid === true };
    report.simulated.push('Platform TEST available balance was topped up with tok_bypassPending so configured reserves could be respected during transfer certification.');
  }

  await setTransferSecret('test');
  secretWasSet = true;
  await new Promise((r) => setTimeout(r, 8000));
  await setGates(true);
  gatesWereEnabled = true;
  const dry = await invokeCron('execute-supplier-transfers', { dry_run: true, limit: 10, now: settlementNow });
  if (dry.status !== 200) throw new Error(dry.json.error || `dry transfer ${dry.status}`);
  const exec = await invokeCron('execute-supplier-transfers', {
    dry_run: false,
    create_bank_payouts: true,
    limit: 10,
    now: settlementNow,
  });
  if (exec.status !== 200) throw new Error(exec.json.error || `transfer ${exec.status}`);
  const ours = (exec.json.results ?? []).find((row) => row.payout_period_id === period.id) || (exec.json.results ?? [])[0];
  if (!ours || ours.status !== 'transfer_completed') throw new Error(`transfer result ${JSON.stringify(exec.json.results || exec.json)}`);
  const transferId = ours.stripe_transfer_id;
  const transfer = await stripeGet(`/transfers/${transferId}`);
  if (transfer.destination !== accountId) throw new Error('transfer destination mismatch');
  const connectedBalance = await stripeGet('/balance', accountId);
  const eurAvailable = connectedBalance.available.find((row) => row.currency === 'eur')?.amount ?? 0;
  const attempt = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'transfer', stripe_transfer_id)::text, '{}') from public.supplier_transfer_attempts where payout_period_id = '${period.id}'::uuid order by created_at desc limit 1`));
  if (attempt.transfer !== transferId) throw new Error('ledger missing stripe transfer id');
  const replay = await invokeCron('execute-supplier-transfers', { dry_run: false, limit: 10, now: settlementNow });
  const replayRow = (replay.json.results ?? []).find((row) => row.payout_period_id === period.id);
  if (replayRow && replayRow.status === 'transfer_completed' && replayRow.stripe_transfer_id && replayRow.stripe_transfer_id !== transferId) {
    throw new Error('duplicate execution created a second transfer');
  }
  const bankRow = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'payout', stripe_payout_id)::text, '{}') from public.supplier_bank_payout_attempts where payout_period_id = '${period.id}'::uuid order by created_at desc limit 1`));
  let bankPayout = null;
  if (bankRow.payout) bankPayout = await stripeGet(`/payouts/${bankRow.payout}`, accountId);
  let periodAfter = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'lifecycle', connect_lifecycle, 'paid_at', paid_at)::text, '{}') from public.supplier_payout_periods where id = '${period.id}'::uuid`));
  for (let i = 0; i < 8 && bankPayout?.status === 'paid' && periodAfter.status !== 'paid'; i += 1) {
    await invokeCron('execute-supplier-transfers', { dry_run: true, limit: 1, now: settlementNow });
    await new Promise((r) => setTimeout(r, 1500));
    periodAfter = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'lifecycle', connect_lifecycle, 'paid_at', paid_at)::text, '{}') from public.supplier_payout_periods where id = '${period.id}'::uuid`));
  }
  if (periodAfter.status === 'paid' && periodAfter.lifecycle !== 'bank_payout_paid') {
    throw new Error('period labelled paid without bank payout confirmation');
  }
  if (bankPayout?.status === 'paid' && periodAfter.status !== 'paid') {
    throw new Error(`bank payout paid in Stripe but Traverion period is ${periodAfter.status}/${periodAfter.lifecycle}`);
  }
  report.evidence.transfer = {
    transfer: prefix(transferId),
    amount: transfer.amount,
    destination: prefix(accountId),
    connectedAvailable: eurAvailable,
    attempt: attempt.status,
    bank: bankPayout ? { id: prefix(bankPayout.id), status: bankPayout.status } : bankRow,
    period: periodAfter,
    dryRunCount: (dry.json.results ?? []).length,
  };
  step('traverion_test_transfer', report.evidence.transfer);

  const refund = await stripeForm('/refunds', { payment_intent: paid.pi });
  let obligation = null;
  for (let i = 0; i < 12; i += 1) {
    const raw = await psql(`select coalesce(jsonb_build_object('status', status, 'outstanding', outstanding_minor, 'recovered', recovered_minor, 'exposure', platform_exposure_minor)::text, '') from public.supplier_recovery_obligations where booking_id = '${paidTour.bookingId}'::uuid`);
    if (raw) {
      obligation = JSON.parse(raw);
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  const queuedReversals = await psql(`select count(*)::text from public.supplier_transfer_reversal_attempts where booking_id = '${paidTour.bookingId}'::uuid`);
  const reversal = await invokeCron('execute-supplier-transfer-reversals', { dry_run: false, limit: 10 });
  const afterReversal = await psql(`select coalesce(jsonb_build_object('status', status, 'outstanding', outstanding_minor, 'recovered', recovered_minor, 'connected', connected_available_minor)::text, '') from public.supplier_recovery_obligations where booking_id = '${paidTour.bookingId}'::uuid`);
  const reversalRows = await psql(`select coalesce(jsonb_agg(jsonb_build_object('status', status, 'has_stripe', stripe_reversal_id is not null)), '[]'::jsonb)::text from public.supplier_transfer_reversal_attempts where booking_id = '${paidTour.bookingId}'::uuid`);
  report.evidence.recovery = {
    refund: prefix(refund.id),
    obligationBefore: obligation,
    queuedBeforeJob: Number(queuedReversals || 0),
    reversalStatus: reversal.status,
    reversalError: reversal.json.error ?? null,
    reversalSummary: reversal.json.summary ?? { succeeded: reversal.json.succeeded ?? null, failed: reversal.json.failed ?? null, queued: reversal.json.queued ?? null },
    reversalRows: reversalRows ? JSON.parse(reversalRows) : [],
    obligationAfter: afterReversal ? JSON.parse(afterReversal) : null,
  };
  if (Number(queuedReversals || 0) < 1) throw new Error('refund after transfer did not queue a reversal');
  if (report.evidence.recovery.obligationAfter?.status === 'recovered' && Number(report.evidence.recovery.obligationAfter.connected) < 0) {
    throw new Error('negative connected balance was marked recovered');
  }
  step('refund_after_payout_recovery', report.evidence.recovery);

  const concurrent = await Promise.all([
    invokeCron('execute-supplier-transfers', { dry_run: true, limit: 5 }),
    invokeCron('execute-supplier-transfers', { dry_run: true, limit: 5 }),
  ]);
  step('duplicate_and_concurrent_dry_run', { statuses: concurrent.map((row) => row.status) });

  report.ok = report.errors.length === 0;
} catch (err) {
  fail('phase6_staging_payout', err);
} finally {
  try {
    if (gatesWereEnabled) await setGates(false);
    else {
      await psql(`update public.commercial_runtime_config set value_int = 0 where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled')`);
    }
    if (secretWasSet) await setTransferSecret(null);
  } catch (err) {
    report.errors.push(`restore: ${redact(err instanceof Error ? err.message : String(err))}`);
  }
  try {
    for (const id of userIds) {
      await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY },
      });
    }
  } catch (err) {
    report.errors.push(`cleanup: ${redact(err instanceof Error ? err.message : String(err))}`);
  }
  const restored = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled')`).catch(() => '{}'));
  report.evidence.restoredGates = restored;
  writeFileSync('scripts/cert-phase6-staging-payout.report.json', JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}
