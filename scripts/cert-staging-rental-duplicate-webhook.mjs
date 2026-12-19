/**
 * Staging-only rental payment plus one duplicate checkout.session.completed
 * delivery to the staging webhook. Refuses production and live Stripe.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadCertEnv, resolveCertTarget, PRODUCTION_PROJECT_REF } from './cert-rental-target-guard.mjs';

const STAGING_ENDPOINT = 'we_1UbPBEC3BaJIHpM6GssBDmPY';
const env = loadCertEnv();
const target = resolveCertTarget(env);
if (target.projectRef !== 'gedktutbpfwnstcbffsc' || target.databaseUrl.includes(PRODUCTION_PROJECT_REF)) {
  throw new Error('staging project refused');
}
const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const guestEmail = `cert-rental-dup-guest-${RUN}@example.com`;
const supplierEmail = `cert-rental-dup-supplier-${RUN}@example.com`;
const report = { ok: false, project: target.projectRef, runId: RUN, livemode: false, evidence: {}, errors: [] };
let supplierId = '';
let guestId = '';
let listingId = '';
let bookingId = '';

function redact(text) {
  return String(text).replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]').replace(/sk_(?:test|live)_\w+/g, '[stripe-key]').slice(0, 500);
}
function psql(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('/opt/homebrew/bin/psql', [target.databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.stderr.on('data', (buf) => { err += buf; });
    child.on('close', (code) => (code !== 0 ? reject(new Error(redact(err || out))) : resolve(out.trim())));
  });
}
async function stripeForm(path, params) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) body.append(key, String(value));
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${target.stripeSecret}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `stripe ${res.status}`);
  if (json.livemode === true) throw new Error('refusing live stripe object');
  return json;
}
async function stripeGet(path) {
  const res = await fetch(`https://api.stripe.com/v1${path}`, { headers: { Authorization: `Bearer ${target.stripeSecret}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `stripe ${res.status}`);
  return json;
}

async function cleanup() {
  if (!supplierId && !guestId) return;
  if (listingId) {
    const bookings = `(select id from public.bookings where listing_id = '${listingId}'::uuid)`;
    await psql(`delete from public.supplier_earning_items where booking_id in ${bookings}`);
    await psql(`delete from public.booking_commercial_snapshots where booking_id in ${bookings}`);
    await psql(`delete from public.rental_inventory_holds where listing_id = '${listingId}'::uuid`);
    await psql(`delete from public.bookings where listing_id = '${listingId}'::uuid`);
    await psql(`delete from public.listings where id = '${listingId}'::uuid`);
  }
  if (supplierId) {
    await psql(`delete from public.supplier_commercial_terms where supplier_id = '${supplierId}'::uuid`);
    await psql(`delete from public.supplier_profiles where id = '${supplierId}'::uuid`);
  }
  const headers = { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY };
  for (const id of [guestId, supplierId].filter(Boolean)) {
    await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers });
  }
}

try {
  const endpoint = await stripeGet(`/webhook_endpoints/${STAGING_ENDPOINT}`);
  if (endpoint.livemode || endpoint.status !== 'enabled' || !endpoint.url.includes('gedktutbpfwnstcbffsc')) {
    throw new Error('staging webhook endpoint is not the enabled test endpoint');
  }
  const prodProbe = await fetch(`https://${PRODUCTION_PROJECT_REF}.supabase.co/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { apikey: env.VITE_SUPABASE_ANON_KEY || env.CERT_SUPABASE_ANON_KEY, Authorization: `Bearer ${env.VITE_SUPABASE_ANON_KEY || env.CERT_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ intent: 'rental_checkout_capability' }),
  });
  const prodJson = await prodProbe.json().catch(() => ({}));
  if (prodJson.rentalCheckoutEnabled === true) throw new Error('production rental checkout is enabled');

  const guestRes = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: guestEmail, password: PASSWORD, email_confirm: true }),
  });
  guestId = (await guestRes.json()).id;
  const supplierRes = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: supplierEmail, password: PASSWORD, email_confirm: true }),
  });
  supplierId = (await supplierRes.json()).id;
  if (!guestId || !supplierId) throw new Error('fixture users were not created');
  const signIn = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: guestEmail, password: PASSWORD }),
  });
  const guestJwt = (await signIn.json()).access_token;
  if (!guestJwt) throw new Error('fixture sign-in failed');
  await psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status) values ('${supplierId}'::uuid, 'verified', 'verified')`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select '${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'staging rental duplicate webhook'
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = '${supplierId}'::uuid and t.status = 'active')`);
  const bps = await psql(`select commission_bps::text from public.supplier_commercial_terms where supplier_id = '${supplierId}'::uuid and status = 'active' order by effective_from desc limit 1`);
  if (bps !== '1500') throw new Error(`fixture commission is ${bps || 'missing'}`);
  const subtitle = 'A certification rental used only on the isolated staging project for duplicate webhook evidence.';
  const description = `${'Certification description for the staging rental duplicate webhook. '.repeat(12)}End.`;
  const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';
  const extras = JSON.stringify({
    inventoryFamily: 'rental',
    departureTimezone: 'Europe/Helsinki',
    rental: {
      durationMode: 'daily', category: 'equipment', itemType: 'camera', pickupAddress: 'CERT desk', cancellationPreset: 'flexible_24h',
      variants: [{ id: 'cert-unit', name: 'Unit', quantity: 1, durationMode: 'daily', pricingOverride: { pricePerDayMinor: 2500 } }],
    },
  });
  listingId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT rental dup ${RUN}', 'Certville', '1 day', 'adventure', 'draft', 25, 'EUR', $json$${extras}$json$::jsonb, 'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);

  const checkoutRes = await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'CERT Guest', checkoutConsentAccepted: true, currency: 'EUR', guests: 1,
      successPath: '/booking-confirmed', cancelPath: '/cart?payment=cancelled', returnOrigin: 'http://127.0.0.1:5184',
      listingId, rental: { variantId: 'cert-unit', quantity: 1, pickupAt: '2038-06-10T09:00:00Z', returnAt: '2038-06-11T09:00:00Z', durationCount: 1, durationUnit: 'day' },
    }),
  });
  const checkout = await checkoutRes.json();
  const sessionId = checkout.checkoutSessionId || checkout.sessionId;
  bookingId = checkout.bookingId;
  if (!bookingId || !sessionId) throw new Error(checkout.error || checkout.message || `checkout ${checkoutRes.status}`);
  const session = await stripeGet(`/checkout/sessions/${sessionId}`);
  if (session.livemode) throw new Error('refusing live checkout session');
  const pm = await stripeForm('/payment_methods', {
    type: 'card', 'card[token]': 'tok_visa',
    'billing_details[name]': 'CERT Guest', 'billing_details[email]': guestEmail, 'billing_details[address][country]': 'FI',
  });
  await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id, expected_amount: String(session.amount_total), expected_payment_method_type: 'card',
  });
  let paid = null;
  for (let i = 0; i < 12; i += 1) {
    const row = await psql(`select coalesce(jsonb_build_object('payment', payment_status, 'pi', payment_intent_id)::text, '') from public.bookings where id = '${bookingId}'::uuid`);
    paid = row ? JSON.parse(row) : null;
    if (paid?.payment === 'paid') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (paid?.payment !== 'paid') throw new Error(`rental was not paid: ${paid?.payment || 'missing'}`);
  const events = await stripeGet('/events?type=checkout.session.completed&limit=20');
  const event = (events.data || []).find((row) => row.data?.object?.id === sessionId && row.livemode === false);
  if (!event) throw new Error('completed checkout event was not found');
  const resent = spawnSync('/opt/homebrew/bin/stripe', ['events', 'resend', event.id, '--webhook-endpoint', STAGING_ENDPOINT], {
    encoding: 'utf8',
    env: { ...process.env, STRIPE_API_KEY: target.stripeSecret },
  });
  if (resent.status !== 0) throw new Error(redact(resent.stderr || resent.stdout || 'resend failed'));
  await new Promise((r) => setTimeout(r, 4000));
  const after = JSON.parse(await psql(`select jsonb_build_object(
      'payment', (select payment_status from public.bookings where id = '${bookingId}'::uuid),
      'earnings', (select count(*) from public.supplier_earning_items where booking_id = '${bookingId}'::uuid),
      'holds', (select count(*) from public.rental_inventory_holds where booking_id = '${bookingId}'::uuid and status = 'confirmed')
    )::text`));
  if (after.payment !== 'paid' || Number(after.earnings) !== 1 || Number(after.holds) !== 1) {
    throw new Error(`duplicate webhook changed rental state ${JSON.stringify(after)}`);
  }
  report.ok = true;
  report.evidence = {
    bookingId,
    event: event.id,
    endpoint: STAGING_ENDPOINT,
    payment: after.payment,
    earnings: Number(after.earnings),
    confirmedHolds: Number(after.holds),
    amount: session.amount_total,
  };
  console.log('PASS', RUN, event.id);
} catch (err) {
  report.errors.push(redact(err instanceof Error ? err.message : String(err)));
  console.error('FAIL', report.errors.at(-1));
  process.exitCode = 1;
} finally {
  await cleanup().catch((err) => console.error('cleanup', redact(err instanceof Error ? err.message : String(err))));
  writeFileSync('scripts/cert-staging-rental-duplicate-webhook.report.json', JSON.stringify(report, null, 2));
}
