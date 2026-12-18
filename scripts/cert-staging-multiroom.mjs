/**
 * Staging-only multi-room cancellation, inventory, settlement, and duplicate webhook.
 * Refuses production. Does not move live money.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadCertEnv, resolveCertTarget, PRODUCTION_PROJECT_REF } from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const target = resolveCertTarget(env);
if (target.projectRef !== 'gedktutbpfwnstcbffsc' || target.databaseUrl.includes(PRODUCTION_PROJECT_REF)) {
  throw new Error('staging project refused');
}
const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const report = { ok: false, project: target.projectRef, runId: RUN, livemode: false, evidence: {}, steps: [], errors: [] };
const listingIds = [];
const userIds = [];
let supplierId = '';
let guestId = '';

function redact(text) {
  return String(text).replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]').replace(/sk_(?:test|live)_\w+/g, '[stripe-key]').replace(/[\w.+-]+@[\w.-]+/g, '[email]').slice(0, 400);
}
function step(name, detail = {}) {
  report.steps.push({ name, ok: true, ...detail });
  console.log('✓', name);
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
  if (!res.ok || json.livemode === true) throw new Error(json.error?.message || 'stripe refused');
  return json;
}
async function stripeGet(path) {
  const res = await fetch(`https://api.stripe.com/v1${path}`, { headers: { Authorization: `Bearer ${target.stripeSecret}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || 'stripe read failed');
  return json;
}
async function pay(jwt, email, body) {
  const checkoutRes = await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerName: 'CERT Guest', checkoutConsentAccepted: true, currency: 'EUR', guests: 2, successPath: '/booking-confirmed', cancelPath: '/cart', returnOrigin: 'https://staging.traverion.com', ...body }),
  });
  const checkout = await checkoutRes.json();
  const sessionId = checkout.checkoutSessionId || checkout.sessionId;
  if (!checkout.bookingId || !sessionId) throw new Error(checkout.error || checkout.message || `checkout ${checkoutRes.status}`);
  const session = await stripeGet(`/checkout/sessions/${sessionId}`);
  if (session.livemode) throw new Error('refusing live checkout session');
  const pm = await stripeForm('/payment_methods', {
    type: 'card', 'card[token]': 'tok_visa',
    'billing_details[name]': 'CERT Guest', 'billing_details[email]': email, 'billing_details[address][country]': 'FI',
  });
  await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id, expected_amount: String(session.amount_total), expected_payment_method_type: 'card',
  });
  const after = await stripeGet(`/checkout/sessions/${sessionId}`);
  const paymentIntent = typeof after.payment_intent === 'string' ? after.payment_intent : after.payment_intent?.id;
  return { bookingId: checkout.bookingId, sessionId, paymentIntent };
}
async function waitPayment(bookingId, expected) {
  for (let i = 0; i < 12; i += 1) {
    const payment = await psql(`select payment_status from public.bookings where id = '${bookingId}'::uuid`);
    if (payment === expected) return payment;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return await psql(`select payment_status from public.bookings where id = '${bookingId}'::uuid`);
}

const subtitle = 'A certification multi-room stay used only on the isolated staging project for cancellation and settlement evidence.';
const description = `${'Certification description for the staging multi-room lifecycle. '.repeat(12)}End.`;
const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';

try {
  const domains = await fetch('https://api.mail.tm/domains').then((res) => res.json());
  const mailDomain = domains['hydra:member']?.[0]?.domain;
  if (!mailDomain) throw new Error('controlled inbox unavailable');
  const guestEmail = `cert-multi-${RUN}@${mailDomain}`;
  const supplierEmail = `cert-multi-host-${RUN}@example.com`;
  const createdInbox = await fetch('https://api.mail.tm/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: guestEmail, password: PASSWORD }),
  }).then((res) => res.json());
  if (!createdInbox.address) throw new Error('controlled inbox was not created');
  const inboxToken = await fetch('https://api.mail.tm/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: guestEmail, password: PASSWORD }),
  }).then((res) => res.json());
  if (!inboxToken.token) throw new Error('controlled inbox token missing');
  const signup = await fetch(`${target.supabaseUrl}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: guestEmail, password: PASSWORD, data: { full_name: 'CERT Traveler' } }),
  });
  const signupJson = await signup.json();
  report.evidence.signup = { status: signup.status, user: Boolean(signupJson.user?.id || signupJson.id) };
  if (!signup.ok || !(signupJson.user?.id || signupJson.id)) throw new Error(`public signup ${signup.status}`);
  guestId = signupJson.user?.id || signupJson.id;
  userIds.push(guestId);
  if (!signupJson.access_token && !signupJson.session?.access_token) {
    let link = '';
    for (let i = 0; i < 15 && !link; i += 1) {
      const messages = await fetch('https://api.mail.tm/messages', { headers: { Authorization: `Bearer ${inboxToken.token}` } }).then((res) => res.json());
      const first = (messages['hydra:member'] || [])[0];
      if (first?.id) {
        const full = await fetch(`https://api.mail.tm/messages/${first.id}`, { headers: { Authorization: `Bearer ${inboxToken.token}` } }).then((res) => res.json());
        const blob = `${full.text || ''} ${full.html || ''}`;
        link = (blob.match(/https:\/\/[^\s"'<>]+verify[^\s"'<>]+/) || [])[0] || '';
      }
      if (!link) await new Promise((r) => setTimeout(r, 2000));
    }
    if (!link) throw new Error('confirmation link was not in the inbox');
    await fetch(link.replace(/&amp;/g, '&'), { redirect: 'manual' });
  }
  const session = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: guestEmail, password: PASSWORD }),
  }).then((res) => res.json());
  if (!session.access_token) throw new Error('traveler sign-in failed');
  const guestJwt = session.access_token;
  step('traveler_session');

  const supplierRes = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: supplierEmail, password: PASSWORD, email_confirm: true }),
  });
  const supplierJson = await supplierRes.json();
  if (!supplierJson.id) throw new Error('supplier was not created');
  supplierId = supplierJson.id;
  userIds.push(supplierId);
  await psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status) values ('${supplierId}'::uuid, 'verified', 'verified') on conflict (id) do update set verification_status = 'verified'`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select '${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'staging multi-room cert'
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = '${supplierId}'::uuid and t.status = 'active')`);
  const extras = JSON.stringify({
    inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki',
    stay: { accommodationMode: 'multi', nightlyPriceUsd: 90, maxGuests: 4, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00', options: [
      { id: 'double', name: 'Double', quantity: 1, maxGuests: 2, nightlyPrice: 90, minNights: 1, archived: false },
    ] },
  });
  const listingId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT multi ${RUN}', 'Certville', '2 nights', 'stay', 'draft', 90, 'EUR', $json$${extras}$json$::jsonb, 'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(listingId);
  await psql(`insert into public.listing_stay_private (listing_id, check_in_address) values ('${listingId}'::uuid, 'CERT street multi')`);
  await psql(`update public.listings set status = 'published' where id = '${listingId}'::uuid`);
  writeFileSync('.local/cert-multiroom-ui.json', JSON.stringify({ supplierEmail, password: PASSWORD, runId: RUN, listingId }));
  step('multi_listing_published');

  const settle = await pay(guestJwt, guestEmail, { listingId, bookingDate: '2037-08-02', checkoutDate: '2037-08-04', bookingOptionId: 'double' });
  if (await waitPayment(settle.bookingId, 'paid') !== 'paid') throw new Error('settlement booking was not paid');
  const cancelTarget = await pay(guestJwt, guestEmail, { listingId, bookingDate: '2037-09-02', checkoutDate: '2037-09-04', bookingOptionId: 'double' });
  if (await waitPayment(cancelTarget.bookingId, 'paid') !== 'paid') throw new Error('cancellation booking was not paid');
  report.evidence.bookings = { settle, cancel: cancelTarget };
  step('two_multi_room_payments');

  const events = await stripeGet('/events?type=checkout.session.completed&limit=20');
  const event = (events.data ?? []).find((row) => row.data?.object?.id === cancelTarget.sessionId);
  if (!event) throw new Error('checkout event was not listed');
  const resent = spawnSync('/opt/homebrew/bin/stripe', ['events', 'resend', event.id, '--webhook-endpoint', 'we_1UbPBEC3BaJIHpM6GssBDmPY'], {
    encoding: 'utf8', env: { ...process.env, STRIPE_API_KEY: target.stripeSecret },
  });
  if (resent.status !== 0) throw new Error('duplicate event resend failed');
  const earnings = Number(await psql(`select count(*)::text from public.supplier_earning_items where booking_id = '${cancelTarget.bookingId}'::uuid`));
  const stillPaid = await psql(`select payment_status from public.bookings where id = '${cancelTarget.bookingId}'::uuid`);
  if (earnings !== 1 || stillPaid !== 'paid') throw new Error(`duplicate webhook changed the booking (${stillPaid}, ${earnings})`);
  report.evidence.duplicateWebhook = { event: event.id, earnings, payment: stillPaid };
  step('duplicate_webhook');

  const snap = JSON.parse(await psql(`select jsonb_build_object('gross', gross_minor, 'supplier', supplier_minor)::text from public.booking_commercial_snapshots where booking_id = '${settle.bookingId}'::uuid`));
  const earning = await psql(`update public.supplier_earning_items set status = 'eligible', eligible_at = '2037-08-10T00:00:00Z', service_completed_at = '2037-08-05T00:00:00Z' where booking_id = '${settle.bookingId}'::uuid returning status`);
  if (!earning.startsWith('eligible')) throw new Error('multi earning was not eligible');
  const prepared = JSON.parse(await psql(`select public.prepare_due_supplier_payouts('2037-09-01T12:00:00Z'::timestamptz, '${supplierId}'::uuid)::text`));
  const period = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'payable', amount_minor)::text, '{}') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '2037-09-01'`));
  report.evidence.settlement = { snap, prepare: prepared, period };
  if (prepared.stripe_transfer !== false || Number(period.payable) !== Number(snap.supplier)) {
    throw new Error(`multi settlement ${JSON.stringify(period)} expected ${snap.supplier}`);
  }
  step('multi_settlement_without_transfer', { payable: period.payable });

  const cancel = await fetch(`${target.supabaseUrl}/rest/v1/rpc/cancel_booking_as_traveler`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: cancelTarget.bookingId, p_refund_choice: 'full_refund' }),
  });
  const cancelJson = await cancel.json();
  if (!cancel.ok || cancelJson.ok === false) throw new Error(cancelJson.message || cancelJson.error || 'multi cancel failed');
  const refund = await fetch(`${target.supabaseUrl}/functions/v1/execute-booking-refund`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: cancelTarget.bookingId }),
  });
  const refundJson = await refund.json();
  const after = await waitPayment(cancelTarget.bookingId, 'refunded');
  const status = await psql(`select status from public.bookings where id = '${cancelTarget.bookingId}'::uuid`);
  const rebook = await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ listingId, bookingDate: '2037-09-02', checkoutDate: '2037-09-04', bookingOptionId: 'double', guests: 2, customerName: 'CERT Guest', checkoutConsentAccepted: true, currency: 'EUR', successPath: '/booking-confirmed', cancelPath: '/cart', returnOrigin: 'https://staging.traverion.com' }),
  }).then((res) => res.json());
  report.evidence.cancellation = { refundOk: refundJson.success === true, payment: after, status, rebooked: Boolean(rebook.bookingId), rebookError: rebook.error || null };
  if (status !== 'cancelled' || after !== 'refunded' || !rebook.bookingId) throw new Error(`inventory ${status} ${after} ${rebook.error || 'no rebook'}`);
  if (rebook.bookingId) {
    await psql(`delete from public.bookings where id = '${rebook.bookingId}'::uuid and payment_status <> 'paid'`);
  }
  step('multi_cancel_restores_inventory');
  report.ok = true;
  console.log('PASS', RUN);
} catch (err) {
  report.errors.push(redact(err instanceof Error ? err.message : String(err)));
  console.error('✗', report.errors.at(-1));
} finally {
  writeFileSync('scripts/cert-staging-multiroom.report.json', JSON.stringify(report, null, 2));
  if (report.ok && process.env.CERT_RETAIN !== '1') {
    const ids = listingIds.map((id) => `'${id}'`).join(',');
    if (ids) {
      const bookings = `select id from public.bookings where listing_id in (${ids})`;
      await psql(`delete from public.supplier_payout_period_items where booking_id in (${bookings})`);
      await psql(`delete from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid`);
      await psql(`delete from public.supplier_earning_items where booking_id in (${bookings})`);
      await psql(`delete from public.bookings where listing_id in (${ids})`);
      await psql(`delete from public.listings where id in (${ids})`);
    }
    for (const id of userIds) {
      await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY } });
    }
  }
}
if (!report.ok) process.exit(1);
