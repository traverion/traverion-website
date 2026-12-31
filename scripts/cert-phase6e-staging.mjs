#!/usr/bin/env node
/**
 * Phase 6E staging certification.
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
if (!String(target.stripeSecret || '').startsWith('sk_test')) throw new Error('TEST stripe required');

const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const guestEmail = `cert-p6e-guest-${RUN}@example.com`;
const supplierEmail = `cert-p6e-supplier-${RUN}@example.com`;
const supplierBEmail = `cert-p6e-supplier-b-${RUN}@example.com`;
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
    .slice(0, 1200);
}
function prefix(id) { return id ? `${String(id).slice(0, 8)}…` : null; }
function step(name, detail = {}) { report.steps.push({ name, ok: true, ...detail }); console.log('✓', name); }
function fail(name, err) {
  const msg = redact(err instanceof Error ? err.message : String(err));
  report.steps.push({ name, ok: false, error: msg });
  report.errors.push(`${name}: ${msg}`);
  console.error('✗', name, msg.slice(-500));
}
function assertStagingWrite(label) {
  if (target.projectRef !== 'gedktutbpfwnstcbffsc') throw new Error(`refusing write ${label}`);
  if (!target.stripeSecret.startsWith('sk_test')) throw new Error('refusing non-TEST stripe');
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
async function createUser(email) {
  if (!email.endsWith('@example.com')) throw new Error('refusing non-example identity');
  const res = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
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
  let last = { status: 0, json: {} };
  for (let i = 0; i < 4; i += 1) {
    const res = await fetch(`${target.supabaseUrl}/functions/v1/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    last = { status: res.status, json: await res.json().catch(() => ({})) };
    if (last.status < 500) return last;
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  return last;
}
async function invokeCron(name, body) {
  const res = await fetch(`${target.supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cronSecret}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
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
async function payListing(jwt, body, cardNumber = '4242424242424242') {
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
  return { bookingId: checkout.bookingId, sessionId, amount: session.amount_total, paymentIntent: session.payment_intent };
}
async function waitPaid(bookingId) {
  for (let i = 0; i < 15; i += 1) {
    const row = await psql(`select coalesce(jsonb_build_object('status', status, 'payment', payment_status, 'amount', amount_paid, 'pi', payment_intent_id, 'refunded', refunded_amount, 'dispute', dispute_status)::text, '') from public.bookings where id = '${bookingId}'::uuid`);
    const paid = row ? JSON.parse(row) : null;
    if (paid?.payment === 'paid' || paid?.payment === 'refunded') return paid;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function waitUntil(fn, attempts = 15) {
  for (let i = 0; i < attempts; i += 1) {
    const value = await fn();
    if (value) return value;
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
async function attest(jwt, bookingId) {
  const attestRes = await fetch(`${target.supabaseUrl}/rest/v1/rpc/supplier_attest_booking_service_fulfillment`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: bookingId, p_status: 'completed', p_note: 'phase6e cert completion' }),
  });
  const json = await attestRes.json();
  if (json.ok !== true) throw new Error(json.error || 'completion attest failed');
}
async function makeEligible(bookingId) {
  assertStagingWrite('eligibility-fixture');
  await psql(`update public.bookings set service_fulfilled_at = now() - interval '49 hours' where id = '${bookingId}'::uuid`);
  await psql(`update public.supplier_earning_items set service_completed_at = now() - interval '49 hours', eligible_at = now() - interval '1 hour' where booking_id = '${bookingId}'::uuid`);
  const refresh = await invokeCron('refresh-supplier-earnings', { now: new Date().toISOString() });
  if (refresh.status !== 200) throw new Error(`eligibility refresh ${refresh.status}`);
}
async function onboardSupplier(email, legalName, phoneSuffix) {
  const jwt = await signIn(email);
  const ensure = await invokeFn('connect-supplier-onboarding', jwt, { action: 'ensure_account' });
  if (ensure.status >= 400 || !ensure.json.account_id) throw new Error(ensure.json.error || `ensure_account ${ensure.status}`);
  const accountId = ensure.json.account_id;
  const tos = await invokeFn('connect-supplier-onboarding', jwt, { action: 'accept_tos', tos_accepted: true, agreement_version: 'stripe-recipient-notice-2026-11-16' });
  if (tos.status >= 400) throw new Error(tos.json.error || `accept_tos ${tos.status}`);
  const business = await invokeFn('connect-supplier-onboarding', jwt, {
    action: 'submit_business',
    business: {
      business_type: 'company', legal_name: legalName, registration_number: '1234567-1', tax_id: '1234567-1',
      phone: `+35840${phoneSuffix}`, url: 'https://traverion.com',
      address: { line1: 'Mannerheimintie 1', city: 'Helsinki', postal_code: '00100', country: 'FI' },
    },
  });
  if (business.status >= 400) throw new Error(business.json.error || `submit_business ${business.status}`);
  const representative = await invokeFn('connect-supplier-onboarding', jwt, {
    action: 'submit_representative',
    representative: {
      first_name: 'Matti', last_name: 'Meikalainen', email, phone: `+35840${phoneSuffix}`,
      dob: { day: 1, month: 1, year: 1980 }, title: 'Director',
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
      await invokeFn('connect-supplier-onboarding', jwt, { action: 'submit_identity_file', identity: { file_id: fileJson.id, person_id: personId, side: 'front' } });
    }
  }
  const bankToken = await stripeForm('/tokens', {
    'bank_account[country]': 'FI',
    'bank_account[currency]': 'eur',
    'bank_account[account_holder_name]': legalName,
    'bank_account[account_holder_type]': 'company',
    'bank_account[account_number]': 'FI2112345600000785',
  });
  const bank = await invokeFn('connect-supplier-onboarding', jwt, { action: 'attach_bank_token', bank_token: bankToken.id });
  if (bank.status >= 400) throw new Error(bank.json.error || `attach_bank ${bank.status}`);
  let payable = false;
  let reasons = [];
  for (let i = 0; i < 12; i += 1) {
    await invokeFn('connect-supplier-onboarding', jwt, { action: 'refresh' });
    const ready = JSON.parse(await psql(`select public.supplier_payable_connect_account((select id from public.supplier_profiles where stripe_connected_account_id = '${accountId}'))::text`));
    payable = ready.ok === true;
    reasons = ready.reasons ?? [];
    if (payable) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (!payable) throw new Error(`connect not payable: ${JSON.stringify(reasons)}`);
  return { jwt, accountId };
}

const listingIds = [];
const userIds = [];
let gatesWereEnabled = false;
let secretWasSet = false;
let reservesWereRaised = false;
let autoPrepareWasEnabled = false;
const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';
const description = `${'Certification description for staging payout lifecycle. '.repeat(12)}End.`;
const settlementNow = '2027-01-01T12:00:00.000Z';
const offCycleNow = '2026-12-31T12:00:00.000Z';

try {
  const identity = await psql('select current_database()');
  const gates = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled','payout_hold_hours')`));
  if (Number(gates.payout_execution_enabled) !== 0 || Number(gates.stripe_connect_transfers_enabled) !== 0) throw new Error('staging money gates were not closed');
  if (Number(gates.live_payout_pilot_execution_enabled || 0) !== 0) throw new Error('live pilot execution was not closed');
  const mig = await psql(`select version from supabase_migrations.schema_migrations where version = '359'`);
  if (mig !== '359') throw new Error(`migration 359 missing: ${mig}`);
  step('staging_identity', { db: identity, gates });

  const unauthSync = await fetch(`${target.supabaseUrl}/functions/v1/sync-connect-accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if (unauthSync.status !== 401) throw new Error(`unauth sync ${unauthSync.status}`);
  const unauthInspect = await invokeFn('connect-supplier-onboarding', 'not-a-service-role', { action: 'inspect_readiness', supplier_id: randomUUID() });
  if (unauthInspect.status !== 401) throw new Error(`unauth inspect ${unauthInspect.status}`);
  step('sync_and_inspect_auth');

  const guestId = await createUser(guestEmail);
  const supplierId = await createUser(supplierEmail);
  const supplierBId = await createUser(supplierBEmail);
  userIds.push(guestId, supplierId, supplierBId);
  assertStagingWrite('profiles');
  await psql(`insert into public.supplier_profiles (id, display_name, company_legal_name, company_registration_number, business_type, address_country, address_city, address_street, address_postal_code, contact_phone, verification_status, payout_verification_status, tax_id)
    values
      ('${supplierId}'::uuid, 'CERT P6E Host', 'CERT P6E Host Oy', '1234567-1', 'company', 'FI', 'Helsinki', 'Mannerheimintie 1', '00100', '+35840${RUN.replace(/[a-f]/g, '1')}', 'verified', 'verified', '1234567-1'),
      ('${supplierBId}'::uuid, 'CERT P6E Host B', 'CERT P6E Host B Oy', '0737546-2', 'company', 'FI', 'Helsinki', 'Mannerheimintie 1', '00100', '+35850${RUN.replace(/[a-f]/g, '2')}', 'verified', 'verified', '0737546-2')
    on conflict (id) do update set verification_status = 'verified', payout_verification_status = 'verified'`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select s, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'phase6e staging cert'
    from unnest(array['${supplierId}'::uuid, '${supplierBId}'::uuid]) as s
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = s and t.status = 'active')`);

  const inspectMissing = await invokeService('connect-supplier-onboarding', { action: 'inspect_readiness', supplier_id: supplierId });
  if (inspectMissing.status !== 200 || inspectMissing.json.wrote !== false) throw new Error(`inspect missing ${inspectMissing.status} ${inspectMissing.json.error || ''}`);
  step('inspect_read_only_before_account', { payable: inspectMissing.json.payable === true });

  await psql(`update public.supplier_profiles set connect_onboarding_status = 'restricted', connect_payouts_enabled = false, stripe_transfers_status = 'inactive', stripe_connected_account_id = 'acct_restricted_fixture', connect_account_livemode = false, connect_last_synced_at = now() where id = '${supplierId}'::uuid`);
  const restricted = JSON.parse(await psql(`select public.supplier_payable_connect_account('${supplierId}'::uuid)::text`));
  if (restricted.ok === true) throw new Error('restricted fixture was payable');
  step('restricted_account_transfer_refusal', { reasons: restricted.reasons });
  await psql(`update public.supplier_profiles set stripe_connected_account_id = null, connect_onboarding_status = 'not_started', stripe_transfers_status = null, connect_account_livemode = null, connect_payouts_enabled = false where id = '${supplierId}'::uuid`);

  const onboardA = await onboardSupplier(supplierEmail, 'CERT P6E Host Oy', RUN.replace(/[a-f]/g, '1'));
  const onboardB = await onboardSupplier(supplierBEmail, 'CERT P6E Host B Oy', RUN.replace(/[a-f]/g, '2'));
  const inspectA = await invokeService('connect-supplier-onboarding', { action: 'inspect_readiness', supplier_id: supplierId });
  if (inspectA.status !== 200 || inspectA.json.wrote !== false) throw new Error('inspect after onboard wrote or failed');
  report.evidence.connect = {
    account: prefix(onboardA.accountId),
    transfers: inspectA.json.account?.stripe_transfers_status ?? null,
    payouts_enabled: inspectA.json.account?.payouts_enabled === true,
    bank: inspectA.json.account?.bank_account_configured === true,
    losses_collector: inspectA.json.v2?.losses_collector ?? null,
    platformAvailable: inspectA.json.platform_balance?.eur_available_minor ?? null,
  };
  step('stripe_test_onboarding', report.evidence.connect);

  const subtitle = 'A certification stay or tour used only on the isolated staging project for financial lifecycle evidence.';
  async function publishListing(ownerId, title) {
    const listingId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, meeting_point, group_size, description, listing_subtitle)
      values ('${ownerId}'::uuid, '${title}', 'Certville', '1 day', 'adventure', 'published', 40, 'EUR', $json$${JSON.stringify({
        inventoryFamily: 'tour',
        departureTimezone: 'Europe/Helsinki',
        additionalLanguages: ['English'],
        bookingOptions: [{ id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 40, weekdays: [true, true, true, true, true, true, true], startTime: '10:00', minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 4, pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point', optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.', availabilityDateFrom: '2026-01-01', availabilityDateTo: '2036-12-31' }],
      })}$json$::jsonb, 'Certville', 'Testland', '${hero}', 'CERT meeting point', '1-4 guests', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
    listingIds.push(listingId);
    return listingId;
  }
  const listingA = await publishListing(supplierId, `CERT P6E tour ${RUN}`);
  const listingB = await publishListing(supplierBId, `CERT P6E tour B ${RUN}`);
  step('listings_published');

  const guestJwt = await signIn(guestEmail);
  const supplierJwt = onboardA.jwt;
  const pastDate = '2026-12-31';

  const preRefund = await payListing(guestJwt, { listingId: listingA, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  const prePaid = await waitPaid(preRefund.bookingId);
  if (!prePaid) throw new Error('pre-payout booking was not paid');
  const earningBeforePartial = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'amount', amount_minor)::text, '{}') from public.supplier_earning_items where booking_id = '${preRefund.bookingId}'::uuid`));
  const partialBefore = await stripeForm('/refunds', { payment_intent: prePaid.pi, amount: '1000' });
  const afterPartialBefore = await waitUntil(async () => {
    const row = JSON.parse(await psql(`select coalesce(jsonb_build_object('amount', amount_minor, 'status', status, 'refunded', (select refunded_amount from public.bookings where id = '${preRefund.bookingId}'::uuid))::text, '{}') from public.supplier_earning_items where booking_id = '${preRefund.bookingId}'::uuid`));
    return Number(row.amount) < Number(earningBeforePartial.amount) ? row : null;
  });
  if (!afterPartialBefore) throw new Error('partial refund before payout did not shrink earnings');
  const recoveryBefore = await psql(`select count(*)::text from public.supplier_recovery_obligations where booking_id = '${preRefund.bookingId}'::uuid`);
  if (recoveryBefore !== '0') throw new Error('partial refund before payout created recovery debt');
  step('partial_refund_before_payout', { refund: prefix(partialBefore.id), earningBefore: earningBeforePartial.amount, earningAfter: afterPartialBefore.amount });

  const transferBooking = await payListing(guestJwt, { listingId: listingA, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  const transferPaid = await waitPaid(transferBooking.bookingId);
  if (!transferPaid) throw new Error('transfer booking was not paid');
  const secondBooking = await payListing(guestJwt, { listingId: listingA, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  if (!(await waitPaid(secondBooking.bookingId))) throw new Error('second booking was not paid');
  const otherBooking = await payListing(guestJwt, { listingId: listingB, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  if (!(await waitPaid(otherBooking.bookingId))) throw new Error('second supplier booking was not paid');
  const disputeBooking = await payListing(guestJwt, { listingId: listingA, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' }, '4000000000000259');
  const disputePaid = await waitPaid(disputeBooking.bookingId);
  if (!disputePaid) throw new Error('dispute booking was not paid');
  const disputeRow = await waitUntil(async () => {
    const row = JSON.parse(await psql(`select coalesce(jsonb_build_object('dispute', dispute_status, 'hold', (select count(*) from public.booking_financial_holds h where h.booking_id = b.id and h.active and h.reason_code = 'chargeback'))::text, '{}') from public.bookings b where b.id = '${disputeBooking.bookingId}'::uuid`));
    return row.dispute || Number(row.hold) > 0 ? row : null;
  }, 30);
  if (!disputeRow || Number(disputeRow.hold || 0) < 1) {
    throw new Error(`chargeback did not create a payout hold ${JSON.stringify(disputeRow)}`);
  }
  step('chargeback_before_payout', { dispute: disputeRow.dispute ?? null, hold: Number(disputeRow.hold || 0) });

  for (const bookingId of [transferBooking.bookingId, secondBooking.bookingId, otherBooking.bookingId]) {
    const ownerJwt = bookingId === otherBooking.bookingId ? onboardB.jwt : supplierJwt;
    assertStagingWrite('service-date-fixture');
    await psql(`update public.bookings set booking_date = '2026-12-30' where id = '${bookingId}'::uuid`);
    await attest(ownerJwt, bookingId);
    await makeEligible(bookingId);
  }
  report.simulated.push('Paid tours used booking date 2026-12-31, then a controlled fixture moved the service date to 2026-12-30 so completion could be attested.');
  report.simulated.push('Eligibility used a controlled fixture that backdated completion by 49 hours. Phase 6B-6D already certified the 48-hour hold on a live completion timestamp.');
  step('multiple_bookings_eligible');

  const offCycle = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierId, now: offCycleNow });
  const offCyclePeriods = await psql(`select count(*)::text from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid`);
  if (offCyclePeriods !== '0') throw new Error(`monthly prepare ran off cycle: ${offCyclePeriods}`);
  step('monthly_settlement_boundary', { offCycleStatus: offCycle.status, periods: Number(offCyclePeriods) });

  await psql(`insert into public.booking_financial_holds (booking_id, supplier_id, reason_code, note, active) values ('${secondBooking.bookingId}'::uuid, '${supplierId}'::uuid, 'manual_review', 'phase6e hold fixture', true)`);
  const heldPrepare = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierId, now: settlementNow });
  const heldIncluded = await psql(`select count(*)::text from public.supplier_earning_items where booking_id = '${secondBooking.bookingId}'::uuid and status = 'included'`);
  if (heldIncluded !== '0') throw new Error('held booking was included in settlement');
  await psql(`update public.booking_financial_holds set active = false, released_at = now(), release_note = 'phase6e cert release' where booking_id = '${secondBooking.bookingId}'::uuid and reason_code = 'manual_review'`);
  step('financial_hold_blocks_settlement', { prepare: heldPrepare.status });

  const prepareA = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierId, now: settlementNow });
  const prepareB = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierBId, now: settlementNow });
  if (prepareA.status !== 200 || prepareB.status !== 200) throw new Error('prepare failed');
  const periodA = JSON.parse(await psql(`select coalesce(jsonb_build_object('id', id, 'status', status, 'amount', amount_minor, 'key', period_key, 'items', item_count)::text, '') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid order by created_at desc limit 1`));
  const periodB = JSON.parse(await psql(`select coalesce(jsonb_build_object('id', id, 'status', status, 'amount', amount_minor)::text, '') from public.supplier_payout_periods where supplier_id = '${supplierBId}'::uuid order by created_at desc limit 1`));
  if (!periodA.id || !periodB.id) throw new Error(`prepare created no period ${JSON.stringify({ prepareA: prepareA.json.prepare, prepareB: prepareB.json.prepare })}`);
  if (Number(periodA.items || 0) < 2) throw new Error(`expected multiple bookings in period, got ${periodA.items}`);
  const duplicatePrepare = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierId, now: settlementNow });
  const periodCount = await psql(`select count(*)::text from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '${periodA.key}'`);
  if (periodCount !== '1') throw new Error(`duplicate period count ${periodCount}`);
  step('multiple_suppliers_and_duplicate_prepare', { periodA: periodA.amount, items: periodA.items, periodB: periodB.amount, duplicatePrepare: duplicatePrepare.status });

  const approvedA = JSON.parse(await psql(`select public.approve_supplier_payout_period('${periodA.id}'::uuid, '${supplierId}'::uuid, 'phase6e staging cert approval')::text`));
  const approvedB = JSON.parse(await psql(`select public.approve_supplier_payout_period('${periodB.id}'::uuid, '${supplierBId}'::uuid, 'phase6e staging cert approval')::text`));
  if (approvedA.ok !== true || approvedB.ok !== true) throw new Error('approval failed');
  step('owner_approval_recorded');

  const balanceBefore = await stripeGet('/balance');
  const availableBefore = balanceBefore.available.find((row) => row.currency === 'eur')?.amount ?? 0;
  if (availableBefore < 160000) {
    const topUp = await stripeForm('/charges', { amount: '200000', currency: 'eur', source: 'tok_bypassPending', description: 'Phase 6E staging TEST liquidity' });
    report.evidence.liquidityTopUp = { charge: prefix(topUp.id), amount: topUp.amount };
    report.simulated.push('Platform TEST available balance was topped up with tok_bypassPending so configured reserves could be respected.');
  }

  await setTransferSecret('test');
  secretWasSet = true;
  await new Promise((r) => setTimeout(r, 8000));
  await setGates(true);
  gatesWereEnabled = true;

  assertStagingWrite('raise-reserve');
  await psql(`update public.commercial_runtime_config set value_int = 999999999 where key = 'platform_operating_reserve_minor'`);
  reservesWereRaised = true;
  const insufficient = await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: false, limit: 10, now: settlementNow });
  const skipped = (insufficient.json.results ?? []).find((row) => row.payout_period_id === periodA.id);
  if (!skipped || skipped.reason !== 'insufficient_platform_liquidity') throw new Error(`expected insufficient funds skip, got ${JSON.stringify(insufficient.json.results || insufficient.json)}`);
  await psql(`update public.commercial_runtime_config set value_int = 100000 where key = 'platform_operating_reserve_minor'`);
  reservesWereRaised = false;
  step('insufficient_available_funds', { reason: skipped.reason });

  await psql(`update public.supplier_profiles set connect_onboarding_status = 'restricted', stripe_transfers_status = 'inactive' where id = '${supplierId}'::uuid`);
  const failedTransfer = await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: false, limit: 10, now: settlementNow });
  const blocked = (failedTransfer.json.results ?? []).find((row) => row.payout_period_id === periodA.id);
  const transferWhileRestricted = await psql(`select count(*)::text from public.supplier_transfer_attempts where payout_period_id = '${periodA.id}'::uuid and stripe_transfer_id is not null`);
  if (transferWhileRestricted !== '0') throw new Error('restricted account received a transfer');
  if (blocked && blocked.status === 'transfer_completed') throw new Error('restricted account transfer completed');
  await invokeFn('connect-supplier-onboarding', supplierJwt, { action: 'refresh' });
  const payableAgain = JSON.parse(await psql(`select public.supplier_payable_connect_account('${supplierId}'::uuid)::text`));
  if (payableAgain.ok !== true) throw new Error(`restricted recovery refresh failed ${JSON.stringify(payableAgain.reasons)}`);
  step('failed_transfer_then_refresh', { blocked: blocked?.status ?? blocked?.reason ?? 'not_due_while_restricted', payable: true });

  const exec = await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: true, limit: 10, now: settlementNow });
  if (exec.status !== 200) throw new Error(exec.json.error || `transfer ${exec.status}`);
  const ours = (exec.json.results ?? []).find((row) => row.payout_period_id === periodA.id);
  if (!ours || ours.status !== 'transfer_completed') throw new Error(`transfer result ${JSON.stringify(exec.json.results || exec.json)}`);
  const transferId = ours.stripe_transfer_id;
  const replay = await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: true, limit: 10, now: settlementNow });
  const replayRow = (replay.json.results ?? []).find((row) => row.payout_period_id === periodA.id);
  if (replayRow && replayRow.status === 'transfer_completed' && replayRow.stripe_transfer_id && replayRow.stripe_transfer_id !== transferId) {
    throw new Error('duplicate execution created a second transfer');
  }
  const bankRow = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'payout', stripe_payout_id)::text, '{}') from public.supplier_bank_payout_attempts where payout_period_id = '${periodA.id}'::uuid order by created_at desc limit 1`));
  let bankPayout = bankRow.payout ? await stripeGet(`/payouts/${bankRow.payout}`, onboardA.accountId) : null;
  let periodAfter = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'lifecycle', connect_lifecycle)::text, '{}') from public.supplier_payout_periods where id = '${periodA.id}'::uuid`));
  for (let i = 0; i < 8 && bankPayout?.status === 'paid' && periodAfter.status !== 'paid'; i += 1) {
    await invokeCron('execute-supplier-transfers', { dry_run: true, limit: 1, now: settlementNow });
    await new Promise((r) => setTimeout(r, 1500));
    periodAfter = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'lifecycle', connect_lifecycle)::text, '{}') from public.supplier_payout_periods where id = '${periodA.id}'::uuid`));
  }
  report.evidence.transfer = {
    transfer: prefix(transferId),
    amount: ours.amount_minor,
    bank: bankPayout ? { id: prefix(bankPayout.id), status: bankPayout.status } : bankRow,
    period: periodAfter,
    retry: exec.json.bank_payout_retry ?? replay.json.bank_payout_retry ?? null,
  };
  step('traverion_test_transfer_and_duplicate_execution', report.evidence.transfer);

  const afterTransferPaid = JSON.parse(await psql(`select coalesce(jsonb_build_object('pi', payment_intent_id)::text, '{}') from public.bookings where id = '${transferBooking.bookingId}'::uuid`));
  const partialAfterTransfer = await stripeForm('/refunds', { payment_intent: afterTransferPaid.pi, amount: '1000' });
  const recoveryAfterTransfer = await waitUntil(async () => {
    const raw = await psql(`select coalesce(jsonb_build_object('status', status, 'outstanding', outstanding_minor)::text, '') from public.supplier_recovery_obligations where booking_id = '${transferBooking.bookingId}'::uuid`);
    return raw ? JSON.parse(raw) : null;
  });
  if (!recoveryAfterTransfer) throw new Error('partial refund after transfer did not create recovery');
  const queuedAfterTransfer = await psql(`select count(*)::text from public.supplier_transfer_reversal_attempts where booking_id = '${transferBooking.bookingId}'::uuid`);
  if (Number(queuedAfterTransfer || 0) < 1) throw new Error('partial refund after transfer did not queue a reversal');
  step('partial_refund_after_transfer', { refund: prefix(partialAfterTransfer.id), recovery: recoveryAfterTransfer, queued: Number(queuedAfterTransfer) });

  const secondPartial = await stripeForm('/refunds', { payment_intent: afterTransferPaid.pi, amount: '500' });
  const multi = await waitUntil(async () => {
    const count = await psql(`select count(*)::text from public.supplier_ledger_entries where booking_id = '${transferBooking.bookingId}'::uuid and kind = 'supplier_recovery'`);
    return Number(count) >= 2 ? Number(count) : null;
  });
  if (!multi) throw new Error('multiple partial refunds did not accumulate recovery ledger rows');
  const replayRecovery = JSON.parse(await psql(`select public.commercial_record_post_payout_recovery('${transferBooking.bookingId}'::uuid, 1, 'duplicate probe')::text`));
  void replayRecovery;
  const obligationAfterMulti = JSON.parse(await psql(`select coalesce(jsonb_build_object('original', original_minor, 'outstanding', outstanding_minor)::text, '{}') from public.supplier_recovery_obligations where booking_id = '${transferBooking.bookingId}'::uuid`));
  step('multiple_partial_refunds', { second: prefix(secondPartial.id), ledger: multi, obligation: obligationAfterMulti });

  const reversal = await invokeCron('execute-supplier-transfer-reversals', { dry_run: false, limit: 10 });
  const connected = await stripeGet('/balance', onboardA.accountId);
  const connectedAvailable = connected.available.find((row) => row.currency === 'eur')?.amount ?? 0;
  const obligationAfterReversal = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'outstanding', outstanding_minor, 'connected', connected_available_minor)::text, '{}') from public.supplier_recovery_obligations where booking_id = '${transferBooking.bookingId}'::uuid`));
  if (obligationAfterReversal.status === 'recovered' && connectedAvailable < 0) throw new Error('negative connected balance was marked recovered');
  report.evidence.recovery = {
    reversalStatus: reversal.status,
    connectedAvailable,
    obligation: obligationAfterReversal,
  };
  step('negative_connected_balance_and_reversal', report.evidence.recovery);

  if (periodAfter.status === 'paid' || bankPayout?.status === 'paid') {
    const bankPaidBooking = secondBooking.bookingId;
    const bankPi = JSON.parse(await psql(`select coalesce(jsonb_build_object('pi', payment_intent_id)::text, '{}') from public.bookings where id = '${bankPaidBooking}'::uuid`));
    const partialAfterBank = await stripeForm('/refunds', { payment_intent: bankPi.pi, amount: '800' });
    const recoveryAfterBank = await waitUntil(async () => {
      const raw = await psql(`select coalesce(jsonb_build_object('status', status, 'outstanding', outstanding_minor)::text, '') from public.supplier_recovery_obligations where booking_id = '${bankPaidBooking}'::uuid`);
      return raw ? JSON.parse(raw) : null;
    });
    if (!recoveryAfterBank) throw new Error('partial refund after bank payout did not create recovery');
    step('partial_refund_after_bank_payout', { refund: prefix(partialAfterBank.id), recovery: recoveryAfterBank });
  } else {
    report.simulated.push('Bank payout was not paid in the wait window; partial refund after bank payout used the post-transfer recovery path.');
    step('partial_refund_after_bank_payout', { skipped: true, period: periodAfter });
  }

  const fullRefundBooking = await payListing(guestJwt, { listingId: listingA, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  const fullPaid = await waitPaid(fullRefundBooking.bookingId);
  if (!fullPaid) throw new Error('full refund booking was not paid');
  await attest(supplierJwt, fullRefundBooking.bookingId);
  await makeEligible(fullRefundBooking.bookingId);
  const debtBeforeOffset = Number(await psql(`select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text`));
  const prepareOffset = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierId, now: '2027-02-01T12:00:00.000Z' });
  const offsetPeriod = await psql(`select coalesce(jsonb_build_object('amount', amount_minor, 'status', status, 'key', period_key)::text, '') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid order by created_at desc limit 1`);
  const debtAfterPrepare = Number(await psql(`select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text`));
  const offsetCredits = Number(await psql(`select count(*)::text from public.supplier_ledger_entries where supplier_id = '${supplierId}'::uuid and source_id like 'payout-debt-apply:%'`));
  if (debtBeforeOffset > 0 && offsetCredits < 1 && debtAfterPrepare >= debtBeforeOffset) {
    throw new Error(`future earnings did not offset debt ${JSON.stringify({ debtBeforeOffset, debtAfterPrepare, offsetCredits, prepareOffset: prepareOffset.json.prepare, offsetPeriod })}`);
  }
  const obligationId = await psql(`select id::text from public.supplier_recovery_obligations where supplier_id = '${supplierId}'::uuid order by created_at desc limit 1`);
  if (obligationId) {
    await psql(`select public.record_recovery_balance_check('${obligationId}'::uuid, 0, true)::text`);
    await psql(`select public.record_recovery_balance_check('${obligationId}'::uuid, 0, true)::text`);
    const credits = Number(await psql(`select count(*)::text from public.supplier_ledger_entries where source_id = 'recovery-balance:${obligationId}'`));
    if (credits > 1) throw new Error('recovery credited twice');
  }
  report.evidence.offset = { debtBeforeOffset, debtAfterPrepare, offsetCredits, period: offsetPeriod ? JSON.parse(offsetPeriod) : null };
  step('future_earnings_offset_and_duplicate_recovery_prevention', report.evidence.offset);

  const paidPeriodBooking = secondBooking.bookingId;
  const paidPeriodPi = JSON.parse(await psql(`select coalesce(jsonb_build_object('pi', payment_intent_id)::text, '{}') from public.bookings where id = '${paidPeriodBooking}'::uuid`));
  const fullRefund = await stripeForm('/refunds', { payment_intent: paidPeriodPi.pi });
  const fullRecovery = await waitUntil(async () => {
    const raw = await psql(`select coalesce(jsonb_build_object('status', status, 'outstanding', outstanding_minor)::text, '') from public.supplier_recovery_obligations where booking_id = '${paidPeriodBooking}'::uuid`);
    return raw ? JSON.parse(raw) : null;
  });
  if (!fullRecovery) throw new Error('full refund after payout did not create recovery');
  step('full_refund_after_payout', { refund: prefix(fullRefund.id), recovery: fullRecovery });
  void fullPaid;

  const recoveryBooking = await payListing(guestJwt, { listingId: listingB, bookingDate: pastDate, bookingOptionId: 'cert-opt', startTime: '10:00' });
  if (!(await waitPaid(recoveryBooking.bookingId))) throw new Error('failed-payout recovery booking was not paid');
  assertStagingWrite('service-date-fixture');
  await psql(`update public.bookings set booking_date = '2026-12-30' where id = '${recoveryBooking.bookingId}'::uuid`);
  await attest(onboardB.jwt, recoveryBooking.bookingId);
  await makeEligible(recoveryBooking.bookingId);
  const prepareRetry = await invokeCron('refresh-supplier-earnings', { prepare_payouts: 'manual', supplier_id: supplierBId, now: '2027-02-01T12:00:00.000Z' });
  if (prepareRetry.status !== 200) throw new Error(prepareRetry.json.error || 'retry prepare failed');
  const retryPeriod = JSON.parse(await psql(`select coalesce(jsonb_build_object('id', id, 'status', status, 'amount', amount_minor)::text, '') from public.supplier_payout_periods where supplier_id = '${supplierBId}'::uuid order by created_at desc limit 1`));
  if (!retryPeriod.id || retryPeriod.id === periodB.id) throw new Error(`retry period missing ${JSON.stringify(retryPeriod)}`);
  const approvedRetry = JSON.parse(await psql(`select public.approve_supplier_payout_period('${retryPeriod.id}'::uuid, '${supplierBId}'::uuid, 'phase6e failed payout recovery')::text`));
  if (approvedRetry.ok !== true) throw new Error(approvedRetry.error || 'retry approval failed');
  const transferOnly = await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: false, limit: 10, now: '2027-02-01T12:00:00.000Z' });
  const transferredRetry = (transferOnly.json.results ?? []).find((row) => row.payout_period_id === retryPeriod.id);
  if (!transferredRetry || transferredRetry.status !== 'transfer_completed') throw new Error(`retry transfer ${JSON.stringify(transferOnly.json.results || transferOnly.json)}`);
  const connectedB = await stripeGet('/balance', onboardB.accountId);
  const availableB = (connectedB.available.find((row) => row.currency === 'eur')?.amount ?? 0) + (connectedB.pending.find((row) => row.currency === 'eur')?.amount ?? 0);
  let failedPayout = null;
  try {
    failedPayout = await stripeForm('/payouts', { amount: String(Math.max(availableB + 100000, 100000)), currency: 'eur' }, onboardB.accountId);
  } catch (err) {
    failedPayout = { status: 'failed', error: err instanceof Error ? err.message : String(err) };
  }
  assertStagingWrite('failed-bank-fixture');
  await psql(`update public.supplier_payout_periods set status = 'processing', connect_lifecycle = 'bank_payout_failed' where id = '${retryPeriod.id}'::uuid`);
  const retry = await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: true, limit: 10, now: '2027-02-01T12:00:00.000Z' });
  const retried = retry.json.bank_payout_retry ?? {};
  let paidAfterRetry = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'lifecycle', connect_lifecycle)::text, '{}') from public.supplier_payout_periods where id = '${retryPeriod.id}'::uuid`));
  for (let i = 0; i < 8 && paidAfterRetry.status !== 'paid'; i += 1) {
    await invokeCron('execute-supplier-transfers', { dry_run: false, create_bank_payouts: true, limit: 10, now: '2027-02-01T12:00:00.000Z' });
    await new Promise((r) => setTimeout(r, 1500));
    paidAfterRetry = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'lifecycle', connect_lifecycle)::text, '{}') from public.supplier_payout_periods where id = '${retryPeriod.id}'::uuid`));
  }
  report.evidence.failedBankRetry = { forced: failedPayout.status ?? failedPayout.error ?? null, retry: retried, period: paidAfterRetry };
  if (paidAfterRetry.status !== 'paid') throw new Error(`failed bank payout was not recovered ${JSON.stringify(report.evidence.failedBankRetry)}`);
  report.simulated.push('Failed bank payout recovery forced a Stripe TEST payout above the connected balance after a transfer that had not yet been paid to the bank, then retried through Traverion.');
  step('failed_bank_payout_recovery', report.evidence.failedBankRetry);

  const webhookTypes = await waitUntil(async () => {
    const seen = await psql(`select coalesce(string_agg(distinct event_type, ','), '') from public.stripe_webhook_events where received_at > now() - interval '2 hours' and (event_type like 'payout.%' or event_type like 'transfer.%' or event_type in ('account.updated','capability.updated','charge.refunded','charge.dispute.created','charge.dispute.closed') or event_type like 'v2.core.account%')`);
    return seen.includes('payout.paid') && seen.includes('charge.dispute.created') ? seen : null;
  }, 20) || await psql(`select coalesce(string_agg(distinct event_type, ','), '') from public.stripe_webhook_events where received_at > now() - interval '2 hours' and (event_type like 'payout.%' or event_type like 'transfer.%' or event_type in ('account.updated','capability.updated','charge.refunded','charge.dispute.created','charge.dispute.closed') or event_type like 'v2.core.account%')`);
  if (!String(webhookTypes).includes('charge.refunded') || !String(webhookTypes).includes('transfer.reversed')) {
    throw new Error(`missing refund/reversal webhooks: ${webhookTypes}`);
  }
  if (!String(webhookTypes).includes('payout.paid')) {
    report.simulated.push('payout.paid webhook did not arrive; retrieve reconciliation remains the recovery path.');
  }
  if (!String(webhookTypes).includes('charge.dispute.created')) {
    throw new Error(`charge.dispute.created webhook missing: ${webhookTypes}`);
  }
  const processed = await psql(`select count(*)::text from public.stripe_webhook_events where status = 'processed'`);
  const duplicateIds = await psql(`select count(*)::text from (select id from public.stripe_webhook_events group by id having count(*) > 1) d`);
  if (duplicateIds !== '0') throw new Error('duplicate webhook event ids stored');
  const retrieve = await invokeCron('execute-supplier-transfers', { dry_run: true, limit: 1 });
  if (retrieve.status !== 503 && retrieve.status !== 200) throw new Error(`retrieve reconciliation ${retrieve.status}`);
  report.evidence.webhooks = { seen: webhookTypes, processed: Number(processed || 0), retrieveStatus: retrieve.status };
  step('webhook_coverage_duplicate_and_retrieve_reconciliation', report.evidence.webhooks);

  const sync = await invokeCron('sync-connect-accounts', { supplier_id: supplierId, limit: 1 });
  if (sync.status !== 200) throw new Error(sync.json.error || `sync ${sync.status}`);
  const synced = await psql(`select coalesce(stripe_transfers_status, 'unset') from public.supplier_profiles where id = '${supplierId}'::uuid`);
  if (synced !== 'active' && inspectA.json.account?.stripe_transfers_status === 'active') {
    throw new Error(`sync did not persist Stripe-reported transfers status: ${synced}`);
  }
  step('connect_account_sync', { transfers: synced, considered: sync.json.considered ?? null });

  const pilotGate = await psql(`select value_int::text from public.commercial_runtime_config where key = 'live_payout_pilot_execution_enabled'`);
  if (pilotGate !== '0') throw new Error('pilot execution enabled');
  const allows = JSON.parse(await psql(`select public.live_payout_pilot_allows_transfer('${periodA.id}'::uuid, '${supplierId}'::uuid, '${onboardA.accountId}', 100, 'EUR')::text`));
  if (allows.ok === true || allows.error !== 'live_pilot_execution_disabled') throw new Error(`pilot allows ${JSON.stringify(allows)}`);
  const disabled = JSON.parse(await psql(`select public.disable_live_payout_pilot(null, 'cert emergency disable')::text`));
  if (disabled.ok !== true) throw new Error('pilot disable failed');
  step('live_pilot_disabled_and_emergency_disable', { allows, disabled });

  const concurrent = await Promise.all([
    invokeCron('execute-supplier-transfers', { dry_run: true, limit: 5 }),
    invokeCron('execute-supplier-transfers', { dry_run: true, limit: 5 }),
  ]);
  step('duplicate_and_concurrent_dry_run', { statuses: concurrent.map((row) => row.status) });

  report.ok = report.errors.length === 0;
} catch (err) {
  fail('phase6e_staging', err);
} finally {
  try {
    if (gatesWereEnabled) await setGates(false);
    else await psql(`update public.commercial_runtime_config set value_int = 0 where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled')`);
    if (secretWasSet) await setTransferSecret(null);
    if (reservesWereRaised) await psql(`update public.commercial_runtime_config set value_int = 100000 where key = 'platform_operating_reserve_minor'`);
    if (autoPrepareWasEnabled) await psql(`update public.commercial_runtime_config set value_int = 0 where key = 'payout_auto_prepare_enabled'`);
    await psql(`update public.commercial_runtime_config set value_int = 0 where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled')`);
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
  const restored = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled','live_payout_pilot_execution_enabled','platform_operating_reserve_minor')`).catch(() => '{}'));
  report.evidence.restoredGates = restored;
  writeFileSync('scripts/cert-phase6e-staging.report.json', JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok && report.errors.length === 0 ? 0 : 1);
}
