/**
 * Staging-only inventory races and one tour test payment.
 * Refuses production. Deletes the fixture supplier, listings, and bookings.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadCertEnv, resolveCertTarget, PRODUCTION_PROJECT_REF } from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const target = resolveCertTarget(env);
if (target.projectRef === PRODUCTION_PROJECT_REF || target.databaseUrl.includes(PRODUCTION_PROJECT_REF)) {
  throw new Error('production refused');
}
const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const report = { ok: false, project: target.projectRef, runId: RUN, livemode: false, steps: [], errors: [] };

function step(name, detail = {}) {
  report.steps.push({ name, ok: true, ...detail });
  console.log('✓', name);
}
function fail(name, err) {
  const msg = err instanceof Error ? err.message : String(err);
  report.steps.push({ name, ok: false, error: msg.slice(0, 500) });
  report.errors.push(`${name}: ${msg.slice(0, 500)}`);
  console.error('✗', name, msg.slice(-400));
}

function psql(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      '/opt/homebrew/bin/psql',
      [target.databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (buf) => { out += buf; });
    child.stderr.on('data', (buf) => { err += buf; });
    child.on('close', (code) => {
      if (code !== 0) reject(new Error((err || out).slice(-700)));
      else resolve(out.trim());
    });
  });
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
  if (!res.ok) throw new Error(json.msg || json.message || 'create user');
  return json.id;
}
async function deleteUser(id) {
  if (!id) return;
  await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY,
    },
  });
}
async function signIn(email) {
  const res = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(json.error_description || 'sign-in');
  return json.access_token;
}

function claim(listingId, email, guests, date, checkOut, optionId, startTime) {
  const out = checkOut ? `'${checkOut}'::date` : 'null';
  const start = startTime ? `'${startTime}'::time` : 'null';
  const opt = optionId ? `'${optionId}'` : 'null';
  return psql(`select public.claim_pending_checkout_booking(
    '${listingId}'::uuid, '${email}', 'CERT', ${guests}, '${date}'::date, ${out},
    null, 30, 'EUR', null, ${opt}, ${checkOut ? 2 : 'null'}, ${checkOut ? 100 : 'null'},
    ${checkOut ? 0 : 'null'}, now() + interval '30 minutes', ${start}
  )::text`);
}

const supplierEmail = `cert-race-supplier-${RUN}@example.com`;
const guestEmail = `cert-race-guest-${RUN}@example.com`;
let supplierId;
let guestId;
const listingIds = [];

const subtitle = 'A certification stay or tour used only on the isolated staging project for inventory races and checkout.';
const description = `${'Certification description for staging inventory. '.repeat(16)}End.`;
const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';

try {
  const gates = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text
    from public.commercial_runtime_config
    where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled')`));
  if (Number(gates.payout_execution_enabled) !== 0 || Number(gates.stripe_connect_transfers_enabled) !== 0) {
    throw new Error(`refusing to continue; staging money gates are not closed: ${JSON.stringify(gates)}`);
  }
  step('staging_money_gates_closed', gates);

  supplierId = await createUser(supplierEmail);
  guestId = await createUser(guestEmail);
  await psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status)
    values ('${supplierId}'::uuid, 'verified', 'verified')
    on conflict (id) do update set verification_status = 'verified';`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select '${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'staging race'
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = '${supplierId}'::uuid and t.status = 'active');`);
  step('fixture_supplier');

  const tourExtras = JSON.stringify({
    inventoryFamily: 'tour',
    departureTimezone: 'Europe/Helsinki',
    bookingOptions: [{
      id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 30,
      weekdays: [true, true, true, true, true, true, true], startTime: '10:00',
      minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 1,
      pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point',
      optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.',
      availabilityDateFrom: '2026-01-01', availabilityDateTo: '2036-12-31',
    }],
  });
  const tourId = await psql(`insert into public.listings (
      supplier_id, title, destination, duration, style, status, price_starting_from, price_currency,
      listing_extras, city, country, image, meeting_point, group_size, description, listing_subtitle
    ) values (
      '${supplierId}'::uuid, 'CERT race tour ${RUN}', 'Certville', '2 hours', 'adventure', 'published',
      30, 'EUR', $json$${tourExtras}$json$::jsonb, 'Certville', 'Testland', '${hero}',
      'CERT meeting point', '1-4 guests', $json$${description}$json$, $json$${subtitle}$json$
    ) returning id::text`);
  listingIds.push(tourId);
  const race = await Promise.allSettled([
    claim(tourId, `a-${RUN}@example.com`, 1, '2035-05-12', null, 'cert-opt', '10:00'),
    claim(tourId, `b-${RUN}@example.com`, 1, '2035-05-12', null, 'cert-opt', '10:00'),
  ]);
  const tourWins = race.filter((r) => r.status === 'fulfilled').length;
  const tourLoss = race.find((r) => r.status === 'rejected');
  if (tourWins !== 1 || !tourLoss) throw new Error(`tour race wins=${tourWins}`);
  if (!/capacity|booked|spot|seat/i.test(tourLoss.reason?.message || '')) {
    throw new Error(`unexpected tour rejection: ${(tourLoss.reason?.message || '').slice(-180)}`);
  }
  step('tour_last_seat_race', { wins: tourWins });

  const winner = race.find((r) => r.status === 'fulfilled').value;
  await psql(`update public.bookings set hold_expires_at = now() - interval '5 minutes' where id = '${winner}'::uuid`);
  const afterExpiry = await claim(tourId, `c-${RUN}@example.com`, 1, '2035-05-12', null, 'cert-opt', '10:00');
  step('expired_hold_releases_seat', { booking: afterExpiry.slice(0, 8) });
  await psql(`update public.bookings set status = 'cancelled', payment_status = 'failed' where listing_id = '${tourId}'::uuid`);
  const restored = await claim(tourId, `d-${RUN}@example.com`, 1, '2035-05-12', null, 'cert-opt', '10:00');
  step('cancelled_booking_restores_seat', { booking: restored.slice(0, 8) });

  const stay = {
    accommodationMode: 'single', nightlyPriceUsd: 100, maxGuests: 4, minNights: 1,
    checkInTime: '15:00', checkOutTime: '11:00',
  };
  const stayId = await psql(`insert into public.listings (
      supplier_id, title, destination, duration, style, status, price_starting_from, price_currency,
      listing_extras, city, country, image, description, listing_subtitle
    ) values (
      '${supplierId}'::uuid, 'CERT race stay ${RUN}', 'Certville', '1 night', 'stay', 'draft',
      100, 'EUR', $json$${JSON.stringify({ inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki', stay })}$json$::jsonb,
      'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$
    ) returning id::text`);
  listingIds.push(stayId);
  await psql(`insert into public.listing_stay_private (listing_id, check_in_address)
    values ('${stayId}'::uuid, 'CERT street 1') on conflict (listing_id) do update set check_in_address = excluded.check_in_address`);
  await psql(`update public.listings set status = 'published' where id = '${stayId}'::uuid`);
  const stayRace = await Promise.allSettled([
    claim(stayId, `s1-${RUN}@example.com`, 2, '2035-06-01', '2035-06-03', null, null),
    claim(stayId, `s2-${RUN}@example.com`, 2, '2035-06-02', '2035-06-04', null, null),
  ]);
  if (stayRace.filter((r) => r.status === 'fulfilled').length !== 1) throw new Error('stay overlap was not exclusive');
  const adjacent = await claim(stayId, `s3-${RUN}@example.com`, 2, '2035-06-04', '2035-06-06', null, null);
  step('single_stay_overlap_and_checkout_day_free', { adjacent: adjacent.slice(0, 8) });

  const rooms = {
    accommodationMode: 'multi', nightlyPriceUsd: 80, maxGuests: 4, minNights: 1,
    checkInTime: '15:00', checkOutTime: '11:00',
    options: [
      { id: 'double', name: 'Double', quantity: 1, maxGuests: 2, nightlyPrice: 90, minNights: 1, archived: false },
      { id: 'family', name: 'Family', quantity: 1, maxGuests: 4, nightlyPrice: 140, minNights: 1, archived: false },
    ],
  };
  const multiId = await psql(`insert into public.listings (
      supplier_id, title, destination, duration, style, status, price_starting_from, price_currency,
      listing_extras, city, country, image, description, listing_subtitle
    ) values (
      '${supplierId}'::uuid, 'CERT race rooms ${RUN}', 'Certville', '1 night', 'stay', 'draft',
      90, 'EUR', $json$${JSON.stringify({ inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki', stay: rooms })}$json$::jsonb,
      'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$
    ) returning id::text`);
  listingIds.push(multiId);
  await psql(`insert into public.listing_stay_private (listing_id, check_in_address)
    values ('${multiId}'::uuid, 'CERT street 2') on conflict (listing_id) do update set check_in_address = excluded.check_in_address`);
  await psql(`update public.listings set status = 'published' where id = '${multiId}'::uuid`);
  const different = await Promise.allSettled([
    claim(multiId, `m1-${RUN}@example.com`, 2, '2035-07-01', '2035-07-03', 'double', null),
    claim(multiId, `m2-${RUN}@example.com`, 2, '2035-07-01', '2035-07-03', 'family', null),
  ]);
  if (different.some((r) => r.status === 'rejected')) {
    throw new Error(`room types blocked each other: ${different.find((r) => r.status === 'rejected').reason.message.slice(-180)}`);
  }
  const same = await Promise.allSettled([
    claim(multiId, `m3-${RUN}@example.com`, 2, '2035-07-10', '2035-07-12', 'double', null),
    claim(multiId, `m4-${RUN}@example.com`, 2, '2035-07-10', '2035-07-12', 'double', null),
  ]);
  if (same.filter((r) => r.status === 'fulfilled').length !== 1) throw new Error('same room type was not exclusive');
  step('multi_room_independent_types_and_last_room');

  const rentalExtras = {
    inventoryFamily: 'rental',
    departureTimezone: 'Europe/Helsinki',
    rental: {
      durationMode: 'daily', category: 'equipment', itemType: 'camera',
      pickupAddress: 'CERT desk', cancellationPreset: 'flexible_24h',
      variants: [{ id: 'cert-last-unit', name: 'Last', quantity: 1, durationMode: 'daily', pricingOverride: { pricePerDayMinor: 2500 } }],
    },
  };
  const rentalId = await psql(`insert into public.listings (
      supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras
    ) values (
      '${supplierId}'::uuid, 'CERT race rental ${RUN}', 'Certville', '1 day', 'adventure', 'draft',
      25, 'EUR', $json$${JSON.stringify(rentalExtras)}$json$::jsonb
    ) returning id::text`);
  listingIds.push(rentalId);
  const pickup = '2035-08-10T09:00:00+00:00';
  const ret = '2035-08-11T09:00:00+00:00';
  const snap = JSON.stringify({
    inventoryFamily: 'rental', variantId: 'cert-last-unit', quantity: 1, pickupAt: pickup, returnAt: ret,
    cancellationPreset: 'flexible_24h',
  });
  async function rentalClaim(email, key) {
    return psql(`select public.claim_rental_checkout_booking(
      '${rentalId}'::uuid, 'cert-last-unit', 1, '${pickup}'::timestamptz, '${ret}'::timestamptz,
      '${email}', 'CERT', '${guestId}'::uuid, 25, 'EUR', $json$${snap}$json$::jsonb,
      '${key}', now() + interval '30 minutes', 60
    )::text`);
  }
  const rentalClaims = await Promise.all([
    rentalClaim(`r1-${RUN}@example.com`, `race-${RUN}-a`),
    rentalClaim(`r2-${RUN}@example.com`, `race-${RUN}-b`),
  ]);
  const rentalIds = rentalClaims.map((raw) => JSON.parse(raw).booking_id).filter(Boolean);
  if (rentalIds.length !== 2) throw new Error(`rental claims did not both open: ${rentalClaims.join(' | ').slice(0, 300)}`);
  const confirms = await Promise.all(rentalIds.map((id) => psql(`select public.confirm_rental_checkout_paid('${id}'::uuid)::text`)));
  const confirmJson = confirms.map((raw) => JSON.parse(raw));
  const rentalWins = confirmJson.filter((row) => row.ok === true).length;
  if (rentalWins !== 1) throw new Error(`rental last unit wins=${rentalWins} ${JSON.stringify(confirmJson).slice(0, 300)}`);
  step('rental_last_unit_confirm_race', { wins: rentalWins });

  const debt = await psql(`
    insert into public.supplier_ledger_entries (supplier_id, kind, amount, currency, reason, source_id, policy_id)
    values
      ('${supplierId}'::uuid, 'supplier_recovery', -100, 'EUR', 'cert debt', 'cert-debt-${RUN}', 'cert'),
      ('${supplierId}'::uuid, 'supplier_recovery', 40, 'EUR', 'cert applied', 'cert-apply-${RUN}', 'cert');
    select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text;
  `);
  if (debt !== '6000') throw new Error(`remaining recovery debt was ${debt}, expected 6000 minor`);
  step('negative_balance_remainder_stays_on_ledger', { remainingMinor: 6000 });

  const jwt = await signIn(guestEmail);
  const checkoutRes = await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      apikey: env.CERT_SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      listingId: tourId,
      customerName: 'CERT Tour Guest',
      checkoutConsentAccepted: true,
      currency: 'EUR',
      bookingDate: '2035-09-15',
      guests: 1,
      bookingOptionId: 'cert-opt',
      startTime: '10:00',
      successPath: '/booking-confirmed',
      cancelPath: '/cart?payment=cancelled',
      returnOrigin: 'http://127.0.0.1:5184',
    }),
  });
  const checkoutJson = await checkoutRes.json();
  if (!checkoutJson.bookingId || !(checkoutJson.checkoutSessionId || checkoutJson.sessionId)) {
    throw new Error(checkoutJson.error || checkoutJson.message || `checkout ${checkoutRes.status}`);
  }
  const sessionId = checkoutJson.checkoutSessionId || checkoutJson.sessionId;
  const sessionRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
    headers: { Authorization: `Bearer ${target.stripeSecret}` },
  });
  const session = await sessionRes.json();
  if (session.livemode) throw new Error('refusing live checkout session');
  const form = async (path, params) => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) body.append(k, String(v));
    const res = await fetch(`https://api.stripe.com/v1${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.stripeSecret}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error?.message || `stripe ${res.status}`);
    return json;
  };
  const pm = await form('/payment_methods', {
    type: 'card',
    'card[token]': 'tok_visa',
    'billing_details[name]': 'CERT Tour Guest',
    'billing_details[email]': guestEmail,
    'billing_details[address][country]': 'FI',
  });
  const confirmed = await form(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id,
    expected_amount: String(session.amount_total),
    expected_payment_method_type: 'card',
  });
  if (confirmed.payment_status !== 'paid' && confirmed.status !== 'complete') {
    throw new Error(`payment not complete: ${confirmed.payment_status || confirmed.status}`);
  }
  step('tour_stripe_test_payment', { amount: session.amount_total, livemode: false });

  let paid = null;
  for (let i = 0; i < 8; i += 1) {
    const row = await psql(`select coalesce(jsonb_build_object('status', status, 'payment', payment_status, 'amount', amount_paid)::text, '')
      from public.bookings where id = '${checkoutJson.bookingId}'::uuid`);
    paid = row ? JSON.parse(row) : null;
    if (paid?.payment === 'paid') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (paid?.payment !== 'paid') {
    const reconcile = await fetch(`${target.supabaseUrl}/functions/v1/reconcile-checkout-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    const again = await psql(`select coalesce(jsonb_build_object('status', status, 'payment', payment_status, 'amount', amount_paid)::text, '')
      from public.bookings where id = '${checkoutJson.bookingId}'::uuid`);
    paid = again ? JSON.parse(again) : null;
    step('tour_promoted_by_reconcile', { http: reconcile.status, paid });
  } else {
    step('tour_promoted_by_webhook', paid);
  }
  if (paid?.payment !== 'paid') throw new Error(`booking not paid: ${JSON.stringify(paid)}`);

  const mail = await psql(`select coalesce(jsonb_agg(jsonb_build_object('template', template_key, 'status', status, 'provider', provider_message_id is not null)), '[]'::jsonb)::text
    from public.transactional_email_log where entity_id::text = '${checkoutJson.bookingId}'`);
  step('tour_email_log', { rows: JSON.parse(mail) });

  const earn = await psql(`select coalesce(jsonb_agg(jsonb_build_object('status', status, 'amount_minor', amount_minor, 'currency', currency)), '[]'::jsonb)::text
    from public.supplier_earning_items where booking_id = '${checkoutJson.bookingId}'::uuid`);
  step('tour_earning_items', { rows: JSON.parse(earn) });

  report.ok = report.errors.length === 0;
} catch (err) {
  fail('staging_races', err);
} finally {
  try {
    if (supplierId && !target.databaseUrl.includes(PRODUCTION_PROJECT_REF)) {
      await psql(`delete from public.supplier_ledger_entries where supplier_id = '${supplierId}'::uuid and source_id like 'cert-%${RUN}';`);
      if (listingIds.length) {
        const ids = listingIds.map((id) => `'${id}'::uuid`).join(',');
        await psql(`delete from public.bookings where listing_id in (${ids});`);
        await psql(`delete from public.listings where id in (${ids});`);
      }
    }
  } catch (err) {
    fail('cleanup', err);
  }
  await deleteUser(guestId);
  await deleteUser(supplierId);
  writeFileSync('scripts/cert-staging-booking-races.report.json', JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}
