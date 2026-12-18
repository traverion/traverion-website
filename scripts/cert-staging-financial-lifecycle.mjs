/**
 * Staging-only financial certification. Refuses production.
 * Retains booking, Stripe, provider, finding, and settlement ids in the report
 * before deleting fixture rows.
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
const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const guestEmail = `cert-fin-guest-${RUN}@example.com`;
const supplierEmail = `cert-fin-supplier-${RUN}@example.com`;
const report = {
  ok: false,
  project: target.projectRef,
  runId: RUN,
  livemode: false,
  evidence: {},
  steps: [],
  errors: [],
  webhookCorrections: [],
};
const listingIds = [];
let supplierId = '';
let guestId = '';

function redact(text) {
  return String(text).replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]').replace(/sk_(?:test|live)_\w+/g, '[stripe-key]').slice(0, 500);
}
function step(name, detail = {}) {
  report.steps.push({ name, ok: true, ...detail });
  console.log('✓', name);
}
function fail(name, err) {
  const msg = redact(err instanceof Error ? err.message : String(err));
  report.steps.push({ name, ok: false, error: msg });
  report.errors.push(`${name}: ${msg}`);
  console.error('✗', name, msg.slice(-300));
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
    method: params ? 'POST' : 'GET',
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
async function payListing(jwt, body) {
  const checkoutRes = await fetch(`${target.supabaseUrl}/functions/v1/create-booking-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerName: 'CERT Guest', checkoutConsentAccepted: true, currency: 'EUR', guests: 1, successPath: '/booking-confirmed', cancelPath: '/cart?payment=cancelled', returnOrigin: 'http://127.0.0.1:5184', ...body }),
  });
  const checkout = await checkoutRes.json();
  const sessionId = checkout.checkoutSessionId || checkout.sessionId;
  if (!checkout.bookingId || !sessionId) throw new Error(checkout.error || checkout.message || `checkout ${checkoutRes.status}`);
  const session = await stripeGet(`/checkout/sessions/${sessionId}`);
  if (session.livemode) throw new Error('refusing live checkout session');
  const pm = await stripeForm('/payment_methods', {
    type: 'card', 'card[token]': body.cardToken || 'tok_visa',
    'billing_details[name]': 'CERT Guest', 'billing_details[email]': guestEmail, 'billing_details[address][country]': 'FI',
  });
  const confirmed = await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id, expected_amount: String(session.amount_total), expected_payment_method_type: 'card',
  });
  return { bookingId: checkout.bookingId, sessionId, amount: session.amount_total, paymentIntent: session.payment_intent, confirmedStatus: confirmed.payment_status || confirmed.status };
}
async function waitPaid(bookingId) {
  for (let i = 0; i < 10; i += 1) {
    const row = await psql(`select coalesce(jsonb_build_object('status', status, 'payment', payment_status, 'amount', amount_paid, 'pi', payment_intent_id)::text, '') from public.bookings where id = '${bookingId}'::uuid`);
    const paid = row ? JSON.parse(row) : null;
    if (paid?.payment === 'paid') return paid;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function waitMail(bookingId, template) {
  for (let i = 0; i < 12; i += 1) {
    const raw = await psql(`select coalesce(jsonb_agg(jsonb_build_object('template', template_key, 'status', status, 'provider', provider_message_id, 'entity', entity_id::text) order by created_at), '[]'::jsonb)::text
      from public.transactional_email_log where entity_id::text = '${bookingId}' and template_key = '${template}'`);
    const rows = JSON.parse(raw || '[]');
    if (rows.length) return rows;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return [];
}

const subtitle = 'A certification stay or tour used only on the isolated staging project for financial lifecycle evidence.';
const description = `${'Certification description for staging financial lifecycle. '.repeat(12)}End.`;
const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';

try {
  const endpoints = await stripeGet('/webhook_endpoints?limit=100');
  for (const endpoint of endpoints.data ?? []) {
    const host = new URL(endpoint.url).host;
    const productionHost = host.includes(PRODUCTION_PROJECT_REF);
    report.webhookCorrections.push({
      id: endpoint.id,
      livemode: endpoint.livemode === true,
      status: endpoint.status,
      host: productionHost ? 'production-project' : host.includes('gedktutbpfwnstcbffsc') ? 'staging-project' : 'other',
      correction: productionHost && endpoint.livemode === false ? 'disable or retarget this test-mode endpoint away from production' : null,
      applied: false,
    });
  }
  if ((endpoints.data ?? []).some((endpoint) => endpoint.livemode === true)) throw new Error('live webhook endpoint present on the test key');
  step('stripe_webhook_audit', { endpoints: report.webhookCorrections.length, productionHostTestMode: report.webhookCorrections.filter((row) => row.correction).length });

  const migrations = await psql(`select coalesce(jsonb_agg(version order by version), '[]'::jsonb)::text from supabase_migrations.schema_migrations where version in ('319','320')`);
  if (migrations !== '["319", "320"]' && migrations !== '["319","320"]') throw new Error(`migrations ${migrations}`);
  step('migrations_319_320');

  const gates = JSON.parse(await psql(`select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)::text from public.commercial_runtime_config where key in ('payout_execution_enabled','stripe_connect_transfers_enabled','payout_auto_prepare_enabled','payout_pilot_prepare_enabled')`));
  if (Number(gates.payout_execution_enabled) !== 0 || Number(gates.stripe_connect_transfers_enabled) !== 0) throw new Error('money gates are not closed');
  step('staging_money_gates_closed', gates);

  const signup = await fetch(`${target.supabaseUrl}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: guestEmail, password: PASSWORD }),
  });
  const signupJson = await signup.json();
  report.evidence.publicSignup = { status: signup.status, accepted: Boolean(signupJson.user?.id || signupJson.id) };
  guestId = await createUser(guestEmail);
  const guestJwt = await signIn(guestEmail);
  step('traveler_account', { publicSignup: report.evidence.publicSignup.status });

  supplierId = await createUser(supplierEmail);
  await psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status) values ('${supplierId}'::uuid, 'verified', 'verified') on conflict (id) do update set verification_status = 'verified'`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select '${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'staging financial cert'
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = '${supplierId}'::uuid and t.status = 'active')`);
  step('fixture_supplier');

  async function publish(title, style, price, extras, address) {
    const id = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, meeting_point, group_size, description, listing_subtitle)
      values ('${supplierId}'::uuid, '${title}', 'Certville', '1 day', '${style}', '${address ? 'draft' : 'published'}', ${price}, 'EUR', $json$${extras}$json$::jsonb, 'Certville', 'Testland', '${hero}', 'CERT meeting point', '1-4 guests', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
    listingIds.push(id);
    if (address) {
      await psql(`insert into public.listing_stay_private (listing_id, check_in_address) values ('${id}'::uuid, '${address}')`);
      await psql(`update public.listings set status = 'published' where id = '${id}'::uuid`);
    }
    return id;
  }

  const tourId = await publish(`CERT fin tour ${RUN}`, 'adventure', 30, JSON.stringify({
    inventoryFamily: 'tour', departureTimezone: 'Europe/Helsinki',
    bookingOptions: [{ id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 30, weekdays: [true, true, true, true, true, true, true], startTime: '10:00', minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 4, pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point', optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.', availabilityDateFrom: '2026-01-01', availabilityDateTo: '2036-12-31' }],
  }));
  const stayId = await publish(`CERT fin stay ${RUN}`, 'stay', 47.05, JSON.stringify({
    inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki',
    stay: { accommodationMode: 'single', nightlyPriceUsd: 47.05, maxGuests: 2, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00' },
  }), 'CERT street 1');
  const multiId = await publish(`CERT fin rooms ${RUN}`, 'stay', 90, JSON.stringify({
    inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki',
    stay: { accommodationMode: 'multi', nightlyPriceUsd: 90, maxGuests: 4, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00', options: [
      { id: 'double', name: 'Double', quantity: 1, maxGuests: 2, nightlyPrice: 90, minNights: 1, archived: false },
      { id: 'family', name: 'Family', quantity: 1, maxGuests: 4, nightlyPrice: 140, minNights: 1, archived: false },
    ] },
  }), 'CERT street 2');
  const rentalId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT fin rental ${RUN}', 'Certville', '1 day', 'adventure', 'draft', 25, 'EUR', $json$${JSON.stringify({ inventoryFamily: 'rental', departureTimezone: 'Europe/Helsinki', rental: { durationMode: 'daily', category: 'equipment', itemType: 'camera', pickupAddress: 'CERT desk', cancellationPreset: 'flexible_24h', variants: [{ id: 'cert-unit', name: 'Unit', quantity: 1, durationMode: 'daily', pricingOverride: { pricePerDayMinor: 2500 } }] } })}$json$::jsonb, 'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(rentalId);
  step('listings_published', { tour: tourId.slice(0, 8), stay: stayId.slice(0, 8), multi: multiId.slice(0, 8), rental: rentalId.slice(0, 8) });

  const tour = await payListing(guestJwt, { listingId: tourId, bookingDate: '2036-04-15', bookingOptionId: 'cert-opt', startTime: '10:00' });
  const tourPaid = await waitPaid(tour.bookingId);
  if (!tourPaid) throw new Error('tour booking was not paid');
  const stay = await payListing(guestJwt, { listingId: stayId, bookingDate: '2036-01-10', checkoutDate: '2036-01-11', guests: 1 });
  const stayPaid = await waitPaid(stay.bookingId);
  if (!stayPaid) throw new Error('stay booking was not paid');
  const multi = await payListing(guestJwt, { listingId: multiId, bookingDate: '2036-06-02', checkoutDate: '2036-06-04', guests: 2, bookingOptionId: 'double' });
  const multiPaid = await waitPaid(multi.bookingId);
  if (!multiPaid) throw new Error('multi-room booking was not paid');
  const rental = await payListing(guestJwt, { listingId: rentalId, rental: { variantId: 'cert-unit', quantity: 1, pickupAt: '2036-02-10T09:00:00Z', returnAt: '2036-02-11T09:00:00Z', durationCount: 1, durationUnit: 'day' } });
  const rentalPaid = await waitPaid(rental.bookingId);
  if (!rentalPaid) throw new Error('rental booking was not paid');
  report.evidence.bookings = {
    tour: { ...tour, ...tourPaid },
    stay: { ...stay, ...stayPaid },
    multi: { ...multi, ...multiPaid },
    rental: { ...rental, ...rentalPaid },
  };
  step('four_test_payments', { tour: tour.amount, stay: stay.amount, multi: multi.amount, rental: rental.amount });

  const supplierJwt = await signIn(supplierEmail);
  const visible = await fetch(`${target.supabaseUrl}/rest/v1/bookings?id=eq.${tour.bookingId}&select=id,payment_status`, {
    headers: { Authorization: `Bearer ${supplierJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY },
  });
  const visibleRows = await visible.json();
  if (!Array.isArray(visibleRows) || visibleRows.length !== 1) throw new Error('supplier cannot see the paid tour');
  step('supplier_visibility');

  const snaps = JSON.parse(await psql(`select coalesce(jsonb_object_agg(booking_id::text, jsonb_build_object('gross', gross_minor, 'commission', commission_minor, 'supplier', supplier_minor, 'bps', commission_bps)), '{}'::jsonb)::text from public.booking_commercial_snapshots where booking_id in ('${tour.bookingId}'::uuid, '${stay.bookingId}'::uuid, '${multi.bookingId}'::uuid, '${rental.bookingId}'::uuid)`));
  report.evidence.snapshots = snaps;
  for (const [id, snap] of Object.entries(snaps)) {
    const expected = Math.floor(Number(snap.gross) * 1500 / 10000);
    if (Number(snap.bps) !== 1500 || Number(snap.commission) !== expected) throw new Error(`commission mismatch ${id.slice(0, 8)}`);
  }
  step('commission_15_percent', { count: Object.keys(snaps).length });

  const tourMail = await waitMail(tour.bookingId, 'booking_confirmed_paid');
  const supplierMail = await waitMail(tour.bookingId, 'new_booking');
  report.evidence.tourMail = { customer: tourMail, supplier: supplierMail };
  if (tourMail.filter((row) => row.status === 'sent' && row.provider).length !== 1) throw new Error(`customer confirmation ${JSON.stringify(tourMail)}`);
  if (supplierMail.filter((row) => row.status === 'sent' && row.provider).length !== 1) throw new Error(`supplier confirmation ${JSON.stringify(supplierMail)}`);
  const replay = await fetch(`${target.supabaseUrl}/functions/v1/notify-customer-booking`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerEmail: guestEmail, bookingId: tour.bookingId, emailKind: 'booking_confirmed_paid', idempotencyKey: `customer:booking_confirmed_paid:${tour.bookingId}` }),
  });
  const replayJson = await replay.json();
  if (replayJson.reason !== 'already_sent' && replayJson.skipped !== true) throw new Error(`confirmation replay was not deduped`);
  step('booking_emails_once', { customerProvider: tourMail[0].provider, supplierProvider: supplierMail[0].provider });

  const declined = await payListing(guestJwt, { listingId: tourId, bookingDate: '2036-04-16', bookingOptionId: 'cert-opt', startTime: '10:00', cardToken: 'tok_chargeDeclined' }).catch((err) => ({ error: err.message }));
  const failedRow = declined.bookingId ? await psql(`select payment_status from public.bookings where id = '${declined.bookingId}'::uuid`) : 'no-booking';
  if (failedRow === 'paid') throw new Error('declined card was stored as paid');
  step('failed_payment', { result: declined.error ? 'rejected' : failedRow });

  async function reconcile(bookingId) {
    const res = await fetch(`${target.supabaseUrl}/functions/v1/admin-stripe-reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `reconcile ${res.status}`);
    return json;
  }
  const before = await reconcile(stay.bookingId);
  const again = await reconcile(stay.bookingId);
  if (!before.comparison?.ok || before.comparison.codes?.includes('fee_mismatch')) throw new Error(`clean compare ${JSON.stringify(before.comparison)}`);
  const openCount = async () => Number(await psql(`select count(*)::text from public.booking_stripe_reconcile_findings where booking_id = '${stay.bookingId}'::uuid and resolved_at is null`));
  if (await openCount() !== 0 || (again.comparison?.codes ?? []).length !== 0) throw new Error('retry created a finding');
  await psql(`insert into public.booking_stripe_reconcile_findings (booking_id, code, detail) values ('${stay.bookingId}'::uuid, 'currency_mismatch', 'controlled staging discrepancy')`);
  const blocked = await psql(`select public.booking_payout_include_blocked_reasons('${stay.bookingId}'::uuid)::text`);
  if (!blocked.includes('stripe_discrepancy')) throw new Error(`discrepancy did not block: ${blocked}`);
  const resolved = await reconcile(stay.bookingId);
  const unblocked = await psql(`select public.booking_payout_include_blocked_reasons('${stay.bookingId}'::uuid)::text`);
  if (unblocked.includes('stripe_discrepancy') || await openCount() !== 0) throw new Error(`discrepancy remained: ${unblocked}`);
  report.evidence.reconciliation = { paymentIntent: before.comparison.paymentIntentId, charge: before.comparison.chargeId, feeMinor: before.comparison.feeMinor, currency: before.comparison.currency, resolved: resolved.comparison?.ok === true };
  step('reconciliation_blocks_and_clears', report.evidence.reconciliation);

  const fullRefund = await stripeForm('/refunds', { payment_intent: tourPaid.pi });
  const partialRefund = await stripeForm('/refunds', { payment_intent: multiPaid.pi, amount: '2000' });
  report.evidence.refunds = { full: fullRefund.id, partial: partialRefund.id, partialAmount: 2000 };
  let tourRefunded = null;
  let multiPartial = null;
  for (let i = 0; i < 10; i += 1) {
    tourRefunded = JSON.parse(await psql(`select coalesce(jsonb_build_object('payment', payment_status)::text, '{}') from public.bookings where id = '${tour.bookingId}'::uuid`));
    multiPartial = JSON.parse(await psql(`select coalesce(jsonb_build_object('payment', payment_status, 'remaining', remaining_gross_minor)::text, '{}') from public.bookings b left join public.booking_commercial_snapshots s on s.booking_id = b.id where b.id = '${multi.bookingId}'::uuid`));
    if (tourRefunded.payment === 'refunded' && Number(multiPartial.remaining) === Number(snaps[multi.bookingId].gross) - 2000) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (tourRefunded.payment !== 'refunded') throw new Error(`tour refund status ${tourRefunded.payment}`);
  const afterRefund = await reconcile(multi.bookingId);
  if (!afterRefund.comparison?.ok) throw new Error(`partial refund compare ${JSON.stringify(afterRefund.comparison)}`);
  step('refunds_recorded', { tour: tourRefunded.payment, multiRemaining: multiPartial.remaining });

  const rentalDecision = JSON.parse(await psql(`select public.rental_traveler_cancel_decision(b)::text from public.bookings b where b.id = '${rental.bookingId}'::uuid`));
  if (rentalDecision.within_window !== true || rentalDecision.free_hours !== 24) throw new Error(`open rental window ${JSON.stringify(rentalDecision)}`);
  const originalSnap = await psql(`select purchase_snapshot::text from public.bookings where id = '${rental.bookingId}'::uuid`);
  await psql(`update public.bookings set purchase_snapshot = purchase_snapshot || '{"pickupAt":"2026-12-18T12:00:00Z","cancellationPreset":"firm_7d"}'::jsonb where id = '${rental.bookingId}'::uuid`);
  const closed = JSON.parse(await psql(`select public.rental_traveler_cancel_decision(b)::text from public.bookings b where b.id = '${rental.bookingId}'::uuid`));
  await psql(`update public.bookings set purchase_snapshot = $json$${originalSnap}$json$::jsonb where id = '${rental.bookingId}'::uuid`);
  if (closed.within_window !== false || closed.free_hours !== 168) throw new Error(`closed rental window ${JSON.stringify(closed)}`);
  step('rental_cancel_deadlines', { openHours: 24, closedHours: 168 });

  const staySupplier = Number(snaps[stay.bookingId].supplier);
  if (staySupplier !== 4000) throw new Error(`stay supplier earning was ${staySupplier}, expected 4000 minor`);
  const stayEarning = await psql(`update public.supplier_earning_items set status = 'eligible', eligible_at = '2036-01-20T00:00:00Z', service_completed_at = '2036-01-12T00:00:00Z' where booking_id = '${stay.bookingId}'::uuid returning status || ' ' || coalesce(service_completed_at::text, 'null') || ' ' || coalesce(eligible_at::text, 'null')`);
  if (!stayEarning.startsWith('eligible')) throw new Error(`stay earning not eligible: ${stayEarning || 'missing row'}`);
  await psql(`insert into public.supplier_ledger_entries (supplier_id, kind, amount, currency, reason, source_id, policy_id) values ('${supplierId}'::uuid, 'supplier_recovery', -100, 'EUR', 'cert opening debt', 'cert-debt-${RUN}', 'cert')`);
  const openingDebt = await psql(`select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text`);
  if (openingDebt !== '10000') throw new Error(`opening debt ${openingDebt}`);
  const firstPrepareRaw = await psql(`select public.prepare_due_supplier_payouts('2036-02-01T12:00:00Z'::timestamptz, '${supplierId}'::uuid)::text`);
  const firstPrepare = firstPrepareRaw ? JSON.parse(firstPrepareRaw) : {};
  const firstDebt = await psql(`select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text`);
  const firstPeriodRaw = await psql(`select coalesce(jsonb_build_object('status', status, 'payable', amount_minor, 'via', paid_via)::text, '{}') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '2036-02-01'`);
  const firstPeriod = firstPeriodRaw ? JSON.parse(firstPeriodRaw) : {};
  const stayGate = await psql(`select coalesce(public.booking_payout_include_blocked_reasons('${stay.bookingId}'::uuid)::text, '')`);
  if (firstPeriod.status !== 'settled_zero' || Number(firstPeriod.payable) !== 0 || firstDebt !== '6000') {
    throw new Error(`first settlement ${JSON.stringify(firstPeriod)} debt ${firstDebt} prepare ${JSON.stringify(firstPrepare)} gate ${stayGate}`);
  }
  const secondPrepareSameDay = JSON.parse(await psql(`select public.prepare_due_supplier_payouts('2036-02-01T12:00:00Z'::timestamptz, '${supplierId}'::uuid)::text`));
  const debtAfterDuplicate = await psql(`select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text`);
  if (debtAfterDuplicate !== '6000') throw new Error(`duplicate prepare changed debt to ${debtAfterDuplicate}`);
  await psql(`update public.supplier_earning_items set status = 'eligible', eligible_at = '2036-02-20T00:00:00Z', service_completed_at = '2036-02-12T00:00:00Z' where booking_id = '${rental.bookingId}'::uuid`);
  const rentalSupplier = Number(await psql(`select amount_minor::text from public.supplier_earning_items where booking_id = '${rental.bookingId}'::uuid`));
  const secondPrepare = JSON.parse(await psql(`select public.prepare_due_supplier_payouts('2036-03-01T12:00:00Z'::timestamptz, '${supplierId}'::uuid)::text`));
  const carried = Number(await psql(`select public.supplier_outstanding_recovery_minor('${supplierId}'::uuid, 'EUR')::text`));
  const secondPeriod = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'payable', amount_minor)::text, '{}') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '2036-03-01'`));
  const expectedCarry = 6000 - rentalSupplier;
  if (secondPeriod.status !== 'settled_zero' || Number(secondPeriod.payable) !== 0 || carried !== expectedCarry || carried <= 0) {
    throw new Error(`carry forward ${JSON.stringify(secondPeriod)} debt ${carried} expected ${expectedCarry}`);
  }
  report.evidence.settlement = { first: firstPeriod, debtAfterForty: 6000, duplicatePrepare: secondPrepareSameDay.settled_zero_periods ?? secondPrepareSameDay, second: secondPeriod, carriedMinor: carried, secondEarningMinor: rentalSupplier, secondPrepare };
  step('negative_balance_carries_forward', report.evidence.settlement);

  const cancel = await fetch(`${target.supabaseUrl}/rest/v1/rpc/cancel_booking_as_traveler`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: rental.bookingId, p_refund_choice: 'full_refund' }),
  });
  const cancelJson = await cancel.json();
  report.evidence.rentalCancel = { http: cancel.status, ok: cancelJson.ok ?? cancelJson.success ?? null };
  if (!cancel.ok) throw new Error(cancelJson.message || cancelJson.error || `cancel ${cancel.status}`);
  step('rental_traveler_cancel');

  const stagingEndpoint = (endpoints.data ?? []).find((endpoint) => endpoint.status === 'enabled' && String(endpoint.url).includes('gedktutbpfwnstcbffsc') && String(endpoint.url).includes('stripe-webhook'));
  const events = await stripeGet(`/events?limit=30&type=checkout.session.completed`);
  const tourEvent = (events.data ?? []).find((event) => event.data?.object?.id === tour.sessionId);
  if (stagingEndpoint && tourEvent) {
    const resend = await new Promise((resolve) => {
      const child = spawn('/opt/homebrew/bin/stripe', ['events', 'resend', tourEvent.id, '--webhook-endpoint', stagingEndpoint.id], {
        env: { ...process.env, STRIPE_API_KEY: target.stripeSecret }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (buf) => { out += buf; });
      child.stderr.on('data', (buf) => { out += buf; });
      child.on('close', (code) => resolve({ code, out: redact(out) }));
    });
    const after = await psql(`select payment_status || ' ' || (select count(*)::text from public.supplier_earning_items where booking_id = '${tour.bookingId}'::uuid) from public.bookings where id = '${tour.bookingId}'::uuid`);
    report.evidence.webhookReplay = { event: tourEvent.id, endpoint: stagingEndpoint.id, exit: resend.code, booking: after };
    if (resend.code !== 0) throw new Error(resend.out);
    if (!String(after).startsWith('refunded')) throw new Error(`replay changed refunded booking: ${after}`);
    step('duplicate_and_out_of_order_webhook', { event: tourEvent.id });
  } else {
    throw new Error('staging webhook endpoint or original event was not available');
  }

  report.ok = report.errors.length === 0;
} catch (err) {
  fail('financial_lifecycle', err);
} finally {
  writeFileSync('scripts/cert-staging-financial.report.json', JSON.stringify(report, null, 2));
  try {
    if (supplierId) {
      await psql(`delete from public.supplier_payout_period_items where period_id in (select id from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid)`);
      await psql(`delete from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid`);
      await psql(`delete from public.supplier_ledger_entries where supplier_id = '${supplierId}'::uuid`);
    }
    if (listingIds.length) {
      const ids = listingIds.map((id) => `'${id}'`).join(',');
      await psql(`delete from public.bookings where listing_id in (${ids})`);
      await psql(`delete from public.listings where id in (${ids})`);
    }
    for (const id of [guestId, supplierId].filter(Boolean)) {
      await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY },
      });
    }
  } catch (err) {
    console.error('cleanup', redact(err instanceof Error ? err.message : String(err)));
  }
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}
