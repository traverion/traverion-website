/**
 * Staging certification for migration 321.
 * Test-mode payments only. Refuses production and live Stripe objects.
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
const guestEmail = `cert-fee-guest-${RUN}@example.com`;
const supplierEmail = `cert-fee-supplier-${RUN}@example.com`;
const report = { ok: false, project: target.projectRef, runId: RUN, livemode: false, evidence: {}, errors: [] };
let guestId = '';
let supplierId = '';
const listingIds = [];

function redact(text) {
  return String(text).replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]').replace(/sk_(?:test|live)_\w+/g, '[stripe-key]').slice(0, 600);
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
async function reconcile(bookingId) {
  const res = await fetch(`${target.supabaseUrl}/functions/v1/admin-stripe-reconcile`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.CERT_SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ bookingId }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `reconcile ${res.status}`);
  return json;
}
async function snapshot(bookingId) {
  return JSON.parse(await psql(`select jsonb_build_object(
    'gross', gross_minor, 'remaining', remaining_gross_minor,
    'commission', remaining_commission_minor, 'supplier', remaining_supplier_minor,
    'originalCommission', commission_minor, 'originalSupplier', supplier_minor, 'bps', commission_bps, 'currency', currency
  )::text from public.booking_commercial_snapshots where booking_id = '${bookingId}'::uuid`));
}
async function feeRow(bookingId) {
  const raw = await psql(`select coalesce(jsonb_build_object('fee', stripe_fee_minor, 'commission', commission_minor, 'net', platform_revenue_after_fee_minor, 'currency', currency)::text, 'null') from public.booking_stripe_processing_fees where booking_id = '${bookingId}'::uuid`);
  return raw === 'null' ? null : JSON.parse(raw);
}

async function cleanup() {
  if (listingIds.length) {
    const ids = listingIds.map((id) => `'${id}'::uuid`).join(',');
    const bookings = `(select id from public.bookings where listing_id in (${ids}))`;
    await psql(`delete from public.booking_stripe_processing_fees where booking_id in ${bookings}`);
    await psql(`delete from public.financial_audit_log where booking_id in ${bookings} and action = 'stripe_reconcile_compare'`);
    await psql(`delete from public.booking_stripe_reconcile_findings where booking_id in ${bookings}`);
    await psql(`delete from public.supplier_earning_items where booking_id in ${bookings}`);
    await psql(`delete from public.booking_commercial_snapshots where booking_id in ${bookings}`);
    await psql(`delete from public.bookings where listing_id in (${ids})`);
    await psql(`update public.listings set status = 'draft' where id in (${ids})`);
    await psql(`delete from public.listing_stay_private where listing_id in (${ids})`);
    await psql(`delete from public.listings where id in (${ids})`);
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
  const version = await psql(`select coalesce(string_agg(version, ',' order by version), '') from supabase_migrations.schema_migrations where version in ('319','320','321')`);
  if (!version.includes('321')) throw new Error(`migration 321 is not recorded (${version})`);
  const unauth = await fetch(`${target.supabaseUrl}/functions/v1/admin-stripe-reconcile`, { method: 'POST', body: '{}' });
  if (unauth.status !== 401) throw new Error(`unauthenticated reconcile returned ${unauth.status}`);

  const headers = { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' };
  guestId = (await (await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify({ email: guestEmail, password: PASSWORD, email_confirm: true }) })).json()).id;
  supplierId = (await (await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify({ email: supplierEmail, password: PASSWORD, email_confirm: true }) })).json()).id;
  const guestJwt = (await (await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: guestEmail, password: PASSWORD }) })).json()).access_token;
  if (!guestId || !supplierId || !guestJwt) throw new Error('fixture account failed');
  await psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status) values ('${supplierId}'::uuid, 'verified', 'verified')`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select '${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'staging fee certification'
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = '${supplierId}'::uuid and t.status = 'active')`);

  const subtitle = 'A certification listing used only on the isolated staging project for Stripe fee accounting evidence.';
  const description = `${'Certification description for staging Stripe fee accounting and refunds. '.repeat(12)}End.`;
  const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';
  const tourId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, meeting_point, group_size, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT fee tour ${RUN}', 'Certville', '1 day', 'adventure', 'published', 30, 'EUR', $json$${JSON.stringify({ inventoryFamily: 'tour', departureTimezone: 'Europe/Helsinki', bookingOptions: [{ id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 30, weekdays: [true, true, true, true, true, true, true], startTime: '10:00', minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 4, pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point', optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.', availabilityDateFrom: '2026-01-01', availabilityDateTo: '2038-12-31' }] })}$json$::jsonb, 'Certville', 'Testland', '${hero}', 'CERT meeting point', '1-4 guests', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(tourId);
  const stayId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT fee stay ${RUN}', 'Certville', '1 day', 'stay', 'draft', 47.05, 'EUR', $json$${JSON.stringify({ inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki', stay: { accommodationMode: 'single', nightlyPriceUsd: 47.05, maxGuests: 2, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00' } })}$json$::jsonb, 'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(stayId);
  await psql(`insert into public.listing_stay_private (listing_id, check_in_address) values ('${stayId}'::uuid, 'CERT street 1')`);
  await psql(`update public.listings set status = 'published' where id = '${stayId}'::uuid`);

  async function pay(body) {
    const checkout = await (await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerName: 'CERT Guest', checkoutConsentAccepted: true, currency: 'EUR', guests: 1, successPath: '/booking-confirmed', cancelPath: '/cart?payment=cancelled', returnOrigin: 'http://127.0.0.1:5184', ...body }),
    })).json();
    const sessionId = checkout.checkoutSessionId || checkout.sessionId;
    if (!checkout.bookingId || !sessionId) throw new Error(checkout.error || 'checkout failed');
    const session = await stripeGet(`/checkout/sessions/${sessionId}`);
    if (session.livemode) throw new Error('live session');
    const pm = await stripeForm('/payment_methods', { type: 'card', 'card[token]': 'tok_visa', 'billing_details[name]': 'CERT Guest', 'billing_details[email]': guestEmail, 'billing_details[address][country]': 'FI' });
    await stripeForm(`/payment_pages/${session.id}/confirm`, { payment_method: pm.id, expected_amount: String(session.amount_total), expected_payment_method_type: 'card' });
    for (let i = 0; i < 12; i += 1) {
      const payment = await psql(`select payment_status from public.bookings where id = '${checkout.bookingId}'::uuid`);
      if (payment === 'paid') return { bookingId: checkout.bookingId, sessionId, amount: session.amount_total };
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error('payment was not confirmed');
  }

  const tour = await pay({ listingId: tourId, bookingDate: '2038-04-15', bookingOptionId: 'cert-opt', startTime: '10:00' });
  const stay = await pay({ listingId: stayId, bookingDate: '2038-05-10', checkoutDate: '2038-05-11', guests: 1 });
  let first = await reconcile(tour.bookingId);
  let polls = 1;
  const sawFeePending = first.comparison?.feePending === true;
  if (sawFeePending) {
    const pendingFee = await feeRow(tour.bookingId);
    if (pendingFee) throw new Error('fee row was written before Stripe posted the fee');
  }
  while (first.comparison?.feePending && polls < 8) {
    await new Promise((r) => setTimeout(r, 2000));
    first = await reconcile(tour.bookingId);
    polls += 1;
  }
  const tourSnap = await snapshot(tour.bookingId);
  const tourFee = await feeRow(tour.bookingId);
  if (tourSnap.currency !== 'EUR' || tourSnap.gross !== 3000 || tourSnap.bps !== 1500 || tourSnap.originalCommission !== 450 || tourSnap.originalSupplier !== 2550) {
    throw new Error(`tour split ${JSON.stringify(tourSnap)}`);
  }
  if (!tourFee || tourFee.fee !== first.comparison.feeMinor || tourFee.net !== tourFee.commission - tourFee.fee || tourFee.commission !== 450) {
    throw new Error(`tour fee ${JSON.stringify({ tourFee, comparison: first.comparison })}`);
  }
  if (tourSnap.originalSupplier !== 2550) throw new Error('supplier earnings changed by the fee');
  const second = await reconcile(tour.bookingId);
  const feeCount = Number(await psql(`select count(*)::text from public.booking_stripe_processing_fees where booking_id = '${tour.bookingId}'::uuid`));
  const auditCount = Number(await psql(`select count(*)::text from public.financial_audit_log where booking_id = '${tour.bookingId}'::uuid and action = 'stripe_reconcile_compare'`));
  if (feeCount !== 1 || auditCount < 2 || second.comparison?.ok !== true) throw new Error(`duplicate compare fee=${feeCount} audit=${auditCount}`);

  const events = await stripeGet('/events?type=checkout.session.completed&limit=20');
  const event = (events.data || []).find((row) => row.data?.object?.id === tour.sessionId && row.livemode === false);
  if (!event) throw new Error('tour event missing');
  const resent = spawnSync('/opt/homebrew/bin/stripe', ['events', 'resend', event.id, '--webhook-endpoint', STAGING_ENDPOINT], {
    encoding: 'utf8',
    env: { ...process.env, STRIPE_API_KEY: target.stripeSecret },
  });
  if (resent.status !== 0) throw new Error(redact(resent.stderr || resent.stdout || 'resend failed'));
  await new Promise((r) => setTimeout(r, 3000));
  const earnings = Number(await psql(`select count(*)::text from public.supplier_earning_items where booking_id = '${tour.bookingId}'::uuid`));
  if (earnings !== 1 || Number(await psql(`select count(*)::text from public.booking_stripe_processing_fees where booking_id = '${tour.bookingId}'::uuid`)) !== 1) {
    throw new Error('duplicate webhook changed earnings or fees');
  }

  await stripeForm('/refunds', { payment_intent: (await psql(`select payment_intent_id from public.bookings where id = '${stay.bookingId}'::uuid`)), amount: '1000' });
  let staySnap = null;
  for (let i = 0; i < 12; i += 1) {
    staySnap = await snapshot(stay.bookingId);
    if (staySnap.remaining === 3705) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const stayCompare = await reconcile(stay.bookingId);
  const stayFee = await feeRow(stay.bookingId);
  if (staySnap.remaining !== 3705 || staySnap.commission !== 555 || staySnap.supplier !== 3150 || stayCompare.comparison?.ok !== true) {
    throw new Error(`partial refund ${JSON.stringify({ staySnap, comparison: stayCompare.comparison })}`);
  }
  if (!stayFee || stayFee.commission !== 555 || stayFee.net !== stayFee.commission - stayFee.fee) throw new Error(`partial fee ${JSON.stringify(stayFee)}`);

  await stripeForm('/refunds', { payment_intent: (await psql(`select payment_intent_id from public.bookings where id = '${tour.bookingId}'::uuid`)) });
  let refunded = '';
  for (let i = 0; i < 12; i += 1) {
    refunded = await psql(`select payment_status from public.bookings where id = '${tour.bookingId}'::uuid`);
    if (refunded === 'refunded') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const fullSnap = await snapshot(tour.bookingId);
  const fullCompare = await reconcile(tour.bookingId);
  const fullFee = await feeRow(tour.bookingId);
  if (refunded !== 'refunded' || fullSnap.remaining !== 0 || fullSnap.commission !== 0 || fullSnap.supplier !== 0 || fullCompare.comparison?.ok !== true) {
    throw new Error(`full refund ${JSON.stringify({ refunded, fullSnap, comparison: fullCompare.comparison })}`);
  }
  if (!fullFee || fullFee.commission !== 0 || fullFee.net !== 0 - fullFee.fee) throw new Error(`full fee ${JSON.stringify(fullFee)}`);

  const listedRes = await fetch(`${target.supabaseUrl}/functions/v1/admin-stripe-reconcile`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.CERT_SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action: 'list' }),
  });
  const listed = await listedRes.json();
  const listedFees = (listed.processingFees || []).filter((row) => row.booking_id === tour.bookingId || row.booking_id === stay.bookingId);
  if (!listedRes.ok || listed.installed !== true || listedFees.length !== 2) {
    throw new Error(`admin list missing fee rows ${listedFees.length}`);
  }
  const missing = await reconcile('00000000-0000-4000-8000-000000000001');
  if (missing.comparison?.error !== 'booking_not_found') throw new Error(`missing booking ${JSON.stringify(missing.comparison)}`);
  const missingAudit = Number(await psql(`select count(*)::text from public.financial_audit_log where action = 'stripe_reconcile_compare' and booking_id is null and after_state->>'requestedBookingId' = '00000000-0000-4000-8000-000000000001'`));
  if (missingAudit < 1) throw new Error('missing booking was not audited');
  await psql(`delete from public.financial_audit_log where action = 'stripe_reconcile_compare' and booking_id is null and after_state->>'requestedBookingId' = '00000000-0000-4000-8000-000000000001'`);
  report.ok = true;
  report.evidence = {
    unauthorized: 401,
    pollsUntilFee: polls,
    sawFeePending,
    adminFeeRows: listedFees.map((row) => ({ bookingId: row.booking_id, fee: row.stripe_fee_minor, commission: row.commission_minor, net: row.platform_revenue_after_fee_minor, currency: row.currency })),
    missingBookingAudited: true,
    tour: { bookingId: tour.bookingId, gross: 3000, commission: 450, supplier: 2550, fee: tourFee.fee, net: tourFee.net, currency: tourFee.currency, event: event.id },
    duplicate: { earnings, feeRows: 1, auditRows: auditCount },
    partial: { bookingId: stay.bookingId, remaining: 3705, commission: 555, supplier: 3150, fee: stayFee.fee, net: stayFee.net },
    fullRefund: { remaining: 0, commission: 0, supplier: 0, fee: fullFee.fee, net: fullFee.net },
    listInstalled: listed.installed === true,
  };
  console.log('PASS', RUN);
} catch (err) {
  report.errors.push(redact(err instanceof Error ? err.message : String(err)));
  console.error('FAIL', report.errors.at(-1));
  process.exitCode = 1;
} finally {
  await cleanup().catch((err) => console.error('cleanup', redact(err instanceof Error ? err.message : String(err))));
  writeFileSync('scripts/cert-staging-fee-accounting.report.json', JSON.stringify(report, null, 2));
}
