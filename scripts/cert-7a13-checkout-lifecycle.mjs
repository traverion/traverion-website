/**
 * Staging-only traveler checkout lifecycle and access-control certification.
 * Stripe TEST mode. Example.com identities are deleted afterward.
 * Refuses production.
 */
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const STAGING = 'gedktutbpfwnstcbffsc';
const PRODUCTION = 'xcopqllkulxfkpunetbc';
const RUN = randomUUID().slice(0, 8);

function loadFile(path) {
  const env = {};
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.includes('=') || line.trim().startsWith('#')) continue;
      const i = line.indexOf('=');
      env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  } catch {
    /* missing */
  }
  return env;
}

const partner = loadFile('/Users/mirovesterinen/Documents/traverion.com/.env.partner-demo.local');
const stripeEnv = loadFile('/Users/mirovesterinen/Documents/traverion.com/.env');
const SERVICE = partner.SUPABASE_SERVICE_ROLE_KEY;
const ANON = partner.VITE_SUPABASE_ANON_KEY || partner.SUPABASE_ANON_KEY;
const STRIPE = stripeEnv.STRIPE_SECRET_KEY || '';
const URL = `https://${STAGING}.supabase.co`;
if (!SERVICE || !ANON) throw new Error('staging service credentials missing');
if (!STRIPE.startsWith('sk_test_')) throw new Error('refusing non-test Stripe secret');
if (partner.CERT_SUPABASE_PROJECT_REF && partner.CERT_SUPABASE_PROJECT_REF !== STAGING) {
  throw new Error('partner env is not staging');
}

const report = { ok: false, project: STAGING, runId: RUN, steps: [], errors: [] };
function step(name, detail = {}) {
  report.steps.push({ name, ok: true, ...detail });
  console.log('ok', name);
}
function fail(name, err) {
  const msg = err instanceof Error ? err.message : String(err);
  report.steps.push({ name, ok: false, error: msg.slice(0, 500) });
  report.errors.push(`${name}: ${msg.slice(0, 500)}`);
  console.error('fail', name, msg.slice(0, 500));
}

function db(sql) {
  const r = spawnSync(
    'npx',
    ['supabase', 'db', 'query', `--remote=${STAGING}`, '--yes', '--output-format', 'json', sql],
    { encoding: 'utf8', cwd: resolve('.'), maxBuffer: 12 * 1024 * 1024 }
  );
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  if (text.includes(PRODUCTION)) throw new Error('ABORT production database');
  if (r.status !== 0) throw new Error(text.slice(-700));
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return { rows: [] };
  return JSON.parse(text.slice(start, end + 1));
}

async function stripeForm(path, params, idempotencyKey) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.append(k, String(v));
  const headers = { Authorization: `Bearer ${STRIPE}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(`https://api.stripe.com/v1${path}`, { method: 'POST', headers, body });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message || `stripe ${res.status}`);
  if (json.livemode) throw new Error('refusing live Stripe object');
  return json;
}

async function createUser(email) {
  const res = await fetch(`${URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: `Cert-${RUN}-pass`, email_confirm: true }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message || json.msg || 'create user');
  if (!email.endsWith('@example.com')) throw new Error('refusing non-example identity');
  return json.id;
}
async function signIn(email) {
  const res = await fetch(`${URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: `Cert-${RUN}-pass` }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(json.error_description || 'sign-in');
  return json.access_token;
}
async function deleteUser(id) {
  if (!id) return;
  await fetch(`${URL}/auth/v1/admin/users/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE },
  });
}
async function checkout(jwt, listingId) {
  const res = await fetch(`${URL}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      listingId,
      customerName: 'CERT Launch Guest',
      checkoutConsentAccepted: true,
      currency: 'EUR',
      bookingDate: '2034-06-13',
      guests: 1,
      bookingOptionId: 'cert-opt',
      startTime: '10:00',
      successPath: '/booking-confirmed',
      cancelPath: '/cart?payment=cancelled',
      returnOrigin: 'http://127.0.0.1:5184',
    }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const supplierEmail = `7a13-supplier-${RUN}@example.com`;
const guestEmail = `7a13-guest-${RUN}@example.com`;
const otherEmail = `7a13-other-${RUN}@example.com`;
let supplierId;
let guestId;
let otherId;
let listingId;
let bookingId;

try {
  const closed = await fetch(`${URL}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ intent: 'traveler_checkout_capability' }),
  });
  const closedJson = await closed.json();
  if (closedJson.travelerCheckoutMode !== 'closed' || closedJson.travelerCheckoutAllowed !== false) {
    throw new Error(`expected closed capability ${JSON.stringify(closedJson)}`);
  }
  step('capability_closed');

  supplierId = await createUser(supplierEmail);
  guestId = await createUser(guestEmail);
  otherId = await createUser(otherEmail);
  const guestJwt = await signIn(guestEmail);
  const otherJwt = await signIn(otherEmail);
  db(`insert into public.supplier_profiles (id, verification_status, payout_verification_status)
    values ('${supplierId}'::uuid, 'verified', 'verified')
    on conflict (id) do update set verification_status = excluded.verification_status;`);
  db(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    values ('${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', '7a13 lifecycle')
    on conflict do nothing;`);
  const subtitle = 'Certification tour used only to verify staging checkout, payment, fee capture, inventory, emails, and refund.'.replace(/'/g, "''");
  const description = (
    'Certification tour used only to verify the staging traveler booking lifecycle against production-equivalent application code. '
    + 'The fixture covers discovery, availability, pricing, meeting point selection, Stripe TEST payment, booking confirmation, inventory deduction, Stripe fee capture, commission, supplier earnings, confirmation email logging, cancellation, and refund. '
    + 'This listing is not a customer product and is deleted after the certification run. '
    + 'Travelers must not be able to pay while checkout is closed, and only an allowlisted traveler may pay while checkout is restricted.'
  ).replace(/'/g, "''");
  const extras = JSON.stringify({
    inventoryFamily: 'tour',
    departureTimezone: 'Europe/Helsinki',
    additionalLanguages: ['English'],
    bookingOptions: [{
      id: 'cert-opt',
      name: 'CERT departure',
      duration: '2 hours',
      priceUsd: 40,
      weekdays: [true, true, true, true, true, true, true],
      startTime: '10:00',
      minPersons: 1,
      maxPersons: 4,
      maxSpotsPerSlot: 4,
      pickupPlace: 'CERT meeting point',
      fulfillment: 'meeting_point',
      optionInfo: 'Certification option only',
      travelerStartInstructions: 'Meet at the certification point.',
      availabilityDateFrom: '2026-01-01',
      availabilityDateTo: '2036-12-31',
    }],
  }).replace(/'/g, "''");
  const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';
  const listing = db(`insert into public.listings (
      supplier_id, title, destination, duration, style, status, price_starting_from, price_currency,
      listing_subtitle, description, listing_extras, city, country, image, meeting_point, group_size, experience_kind
    ) values (
      '${supplierId}'::uuid, 'CERT launch ${RUN}', 'Certville', '2 hours', 'adventure', 'published',
      40, 'EUR', '${subtitle}', '${description}', '${extras}'::jsonb, 'Certville', 'Testland', '${hero}', 'CERT meeting point', '1-4 guests', 'tour'
    ) returning id::text as id, status;`);
  listingId = listing.rows?.[0]?.id;
  if (!listingId) throw new Error(`listing not created ${JSON.stringify(listing).slice(0, 300)}`);
  step('published_listing_while_checkout_closed', { listingId, status: listing.rows[0].status });

  const denied = await checkout(guestJwt, listingId);
  if (denied.status !== 403) throw new Error(`closed checkout status ${denied.status} ${denied.json.error || ''}`);
  step('closed_checkout_refused');

  db(`update public.commercial_runtime_config set value_int = 1, updated_at = now() where key = 'traveler_checkout_mode';`);
  const restrictedDenied = await checkout(guestJwt, listingId);
  if (restrictedDenied.status !== 403) throw new Error(`restricted unauthorized status ${restrictedDenied.status}`);
  step('restricted_unauthorized_refused');

  db(`insert into public.traveler_checkout_allowlist (user_id, email, note)
    values ('${guestId}'::uuid, '${guestEmail}', '7a13 cert')
    on conflict (user_id) do update set email = excluded.email;`);
  const opened = await checkout(guestJwt, listingId);
  bookingId = opened.json.bookingId;
  const sessionId = opened.json.checkoutSessionId || opened.json.sessionId || opened.json.id;
  if (opened.status >= 400 || !bookingId || !sessionId) {
    throw new Error(`authorized checkout failed ${opened.status} ${opened.json.error || ''}`);
  }
  const otherStillDenied = await checkout(otherJwt, listingId);
  if (otherStillDenied.status !== 403) throw new Error('other traveler was allowed in restricted mode');
  const resumeDenied = await fetch(`${URL}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${otherJwt}`, apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, checkoutConsentAccepted: true, returnOrigin: 'http://127.0.0.1:5184' }),
  });
  if (resumeDenied.status !== 403) throw new Error(`restricted resume status ${resumeDenied.status}`);
  step('restricted_authorized_checkout', { bookingId });
  step('restricted_resume_unauthorized_refused');

  const sessionRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
    headers: { Authorization: `Bearer ${STRIPE}` },
  });
  const session = await sessionRes.json();
  if (!sessionRes.ok || session.livemode) throw new Error(session.error?.message || 'live or missing session');
  const pm = await stripeForm('/payment_methods', {
    type: 'card',
    'card[token]': 'tok_visa',
    'billing_details[name]': 'CERT Launch Guest',
    'billing_details[email]': guestEmail,
    'billing_details[address][country]': 'FI',
  });
  const confirmed = await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id,
    expected_amount: String(session.amount_total),
    expected_payment_method_type: 'card',
  });
  if (confirmed.payment_status !== 'paid' && confirmed.status !== 'complete') {
    throw new Error(`payment not complete ${confirmed.payment_status || confirmed.status}`);
  }
  step('test_payment', { amountMinor: session.amount_total, currency: session.currency });

  await fetch(`${URL}/functions/v1/reconcile-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  let financial = null;
  for (let i = 0; i < 6; i += 1) {
    financial = db(`select jsonb_build_object(
      'status', b.status,
      'payment_status', b.payment_status,
      'amount_paid', b.amount_paid,
      'currency', b.currency,
      'gross_minor', s.gross_minor,
      'commission_minor', s.commission_minor,
      'supplier_minor', s.supplier_minor,
      'earning_minor', e.amount_minor,
      'fee_minor', f.stripe_fee_minor,
      'emails', (select count(*) from public.transactional_email_log m where m.entity_id = b.id::text and m.status = 'sent'),
      'paid_guests', (
        select coalesce(sum(p.guests), 0)
        from public.bookings p
        where p.listing_id = b.listing_id
          and p.booking_date = b.booking_date
          and lower(coalesce(p.payment_status, '')) in ('paid', 'complete', 'succeeded')
          and lower(coalesce(p.status, '')) not in ('cancelled', 'canceled')
      )
    ) as financial
    from public.bookings b
    left join public.booking_commercial_snapshots s on s.booking_id = b.id
    left join public.supplier_earning_items e on e.booking_id = b.id
    left join public.booking_stripe_processing_fees f on f.booking_id = b.id
    where b.id = '${bookingId}'::uuid`).rows?.[0]?.financial;
    if (financial?.payment_status === 'paid' && financial?.fee_minor != null) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (financial?.payment_status !== 'paid' || financial?.status !== 'confirmed') {
    throw new Error(`not confirmed ${JSON.stringify(financial)}`);
  }
  if (Number(financial.commission_minor) !== Math.round(Number(financial.gross_minor) * 0.15)) {
    throw new Error(`commission mismatch ${JSON.stringify(financial)}`);
  }
  if (Number(financial.earning_minor) !== Number(financial.supplier_minor)) {
    throw new Error(`earning mismatch ${JSON.stringify(financial)}`);
  }
  if (financial.fee_minor == null) throw new Error(`fee missing ${JSON.stringify(financial)}`);
  if (Number(financial.paid_guests) < 1) throw new Error(`inventory not deducted ${JSON.stringify(financial)}`);
  if (Number(financial.emails) < 1) throw new Error(`confirmation email not logged ${JSON.stringify(financial)}`);
  step('paid_financials', financial);

  const pi = db(`select payment_intent_id from public.bookings where id = '${bookingId}'::uuid`).rows?.[0]?.payment_intent_id;
  if (!pi) throw new Error('missing payment intent');
  const refund = await stripeForm('/refunds', { payment_intent: pi }, `7a13:${bookingId}`);
  const replay = await stripeForm('/refunds', { payment_intent: pi }, `7a13:${bookingId}`);
  if (refund.id !== replay.id) throw new Error('refund idempotency failed');
  let refunded = null;
  for (let i = 0; i < 8; i += 1) {
    refunded = db(`select status, payment_status, refunded_amount from public.bookings where id = '${bookingId}'::uuid`).rows?.[0];
    if (String(refunded?.payment_status || '').toLowerCase() === 'refunded') break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (String(refunded?.payment_status || '').toLowerCase() !== 'refunded') {
    throw new Error(`refund webhook did not reconcile ${JSON.stringify(refunded)}`);
  }
  step('test_refund_reconciled', { status: refund.status, payment_status: refunded.payment_status, booking_status: refunded.status });

  db(`update public.commercial_runtime_config set value_int = 2, updated_at = now() where key = 'traveler_checkout_mode';`);
  const publicProbe = await fetch(`${URL}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${otherJwt}`, apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ intent: 'traveler_checkout_capability' }),
  });
  const publicJson = await publicProbe.json();
  if (publicJson.travelerCheckoutMode !== 'public' || publicJson.travelerCheckoutAllowed !== true) {
    throw new Error(`public capability ${JSON.stringify(publicJson)}`);
  }
  step('public_capability_allows_any_signed_in_traveler');

  db(`update public.commercial_runtime_config set value_int = 0, updated_at = now() where key = 'traveler_checkout_mode';`);
  db(`delete from public.traveler_checkout_allowlist where user_id = '${guestId}'::uuid;`);
  const restored = db(`select public.traveler_checkout_mode() as mode`).rows?.[0];
  if (Number(restored?.mode) !== 0) throw new Error('checkout mode was not restored to closed');
  step('checkout_restored_closed');
  report.ok = true;
} catch (err) {
  fail('lifecycle', err);
} finally {
  try {
    db(`update public.commercial_runtime_config set value_int = 0, updated_at = now() where key = 'traveler_checkout_mode';`);
    if (guestId) db(`delete from public.traveler_checkout_allowlist where user_id = '${guestId}'::uuid;`);
    if (listingId) {
      db(`delete from public.bookings where listing_id = '${listingId}'::uuid;`);
      db(`delete from public.listings where id = '${listingId}'::uuid;`);
    }
  } catch (err) {
    fail('cleanup', err);
  }
  await deleteUser(guestId);
  await deleteUser(otherId);
  await deleteUser(supplierId);
  writeFileSync('.tmp/phase-7a13/reports/lifecycle.json', JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}
