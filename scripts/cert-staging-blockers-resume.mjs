/**
 * Finish retained staging run 2a304624 after the partial-refund webhook landed.
 * Does not create another traveler and does not touch production.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadCertEnv, resolveCertTarget } from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const target = resolveCertTarget(env);
const report = JSON.parse(readFileSync('scripts/cert-staging-blockers.report.json', 'utf8'));
const ui = JSON.parse(readFileSync('.local/cert-blockers-ui.json', 'utf8'));
if (report.runId !== ui.runId) throw new Error('report and session do not match');
const tour = report.evidence.bookings.tour;
const stay = report.evidence.bookings.stay;
const multi = report.evidence.bookings.multi;
const rental = report.evidence.bookings.rental;
let emailModeSent = false;

function redact(text) {
  return String(text).replace(/[\w.+-]+@[\w.-]+/g, '[email]').replace(/sk_(?:test|live)_\w+/g, '[stripe-key]').slice(0, 400);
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
function setEmailMode(mode) {
  const result = spawnSync('/opt/homebrew/bin/supabase', ['secrets', 'set', `TRANSACTIONAL_EMAIL_MODE=${mode}`, '--project-ref', 'gedktutbpfwnstcbffsc'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('email mode was not updated');
}
function step(name, detail = {}) {
  report.steps.push({ name, ok: true, ...detail });
  console.log('✓', name);
}

try {
  const remaining = await psql(`select remaining_gross_minor::text from public.booking_commercial_snapshots where booking_id = '${multi.bookingId}'::uuid`);
  if (remaining !== '16000') throw new Error(`multi remaining ${remaining}`);
  report.evidence.partialRefund.remaining = remaining;
  step('multi_partial_refund', { remaining, refund: report.evidence.partialRefund.id });

  const session = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ui.guestEmail, password: ui.password }),
  }).then((res) => res.json());
  if (!session.access_token) throw new Error('traveler session was not restored');
  const guestJwt = session.access_token;
  setEmailMode('send');
  emailModeSent = true;

  const supplierId = await psql(`select supplier_id::text from public.listings where id = (select listing_id from public.bookings where id = '${rental.bookingId}'::uuid)`);
  const cancel = await fetch(`${target.supabaseUrl}/rest/v1/rpc/cancel_booking_as_traveler`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: rental.bookingId, p_refund_choice: 'full_refund' }),
  });
  const cancelJson = await cancel.json();
  if (!cancel.ok || cancelJson.ok === false) throw new Error(cancelJson.message || cancelJson.error || 'rental cancel failed');
  const rentalState = await psql(`select payment_status || ' ' || status from public.bookings where id = '${rental.bookingId}'::uuid`);
  if (!rentalState.startsWith('paid')) throw new Error(`rental auto-refund changed payment to ${rentalState}`);
  const rentalMeta = JSON.parse(await psql(`select jsonb_build_object('listing', listing_id, 'date', booking_date, 'guests', guests, 'name', guest_name, 'number', booking_number)::text from public.bookings where id = '${rental.bookingId}'::uuid`));
  async function notify(path, body) {
    const res = await fetch(`${target.supabaseUrl}/functions/v1/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${path} ${res.status} ${redact(JSON.stringify(json))}`);
    return json;
  }
  await notify('notify-supplier-event', {
    supplierId, eventType: 'booking_cancelled', listingId: rentalMeta.listing, listingTitle: `CERT block rental ${report.runId}`,
    bookingId: rental.bookingId, bookingDate: rentalMeta.date, guests: rentalMeta.guests, guestName: rentalMeta.name, bookingNumber: rentalMeta.number,
    fieldDiffs: [{ label: 'Cancellation & refund', before: 'Active booking', after: 'Cancelled. A rental refund is not sent automatically.' }],
  });
  await notify('notify-customer-booking', {
    customerEmail: ui.guestEmail, customerName: rentalMeta.name, listingTitle: `CERT block rental ${report.runId}`,
    bookingId: rental.bookingId, bookingNumber: rentalMeta.number, bookingDate: rentalMeta.date, guests: rentalMeta.guests,
    emailKind: 'booking_cancelled',
    fieldDiffs: [{ label: 'Cancellation & refund', before: 'Active booking', after: 'Cancelled. A rental refund is not sent automatically.' }],
  });
  let mail = [];
  for (let i = 0; i < 12; i += 1) {
    mail = JSON.parse(await psql(`select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'status', status, 'provider', provider_message_id)), '[]'::jsonb)::text from public.transactional_email_log where entity_id = '${rental.bookingId}' and template_key = 'booking_cancelled'`));
    if (mail.filter((row) => row.status === 'sent').length >= 2) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const customer = mail.filter((row) => row.channel === 'customer' && row.status === 'sent');
  const supplier = mail.filter((row) => row.channel === 'supplier' && row.status === 'sent');
  if (customer.length !== 1 || supplier.length !== 1) throw new Error(`rental cancel mail ${JSON.stringify(mail)}`);
  const replay = await notify('notify-customer-booking', {
    customerEmail: ui.guestEmail, bookingId: rental.bookingId, emailKind: 'booking_cancelled', idempotencyKey: `customer:booking_cancelled:${rental.bookingId}`,
  });
  if (replay.reason !== 'already_sent' && replay.skipped !== true) throw new Error('rental cancel mail was not deduped');
  const inboxToken = await fetch('https://api.mail.tm/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: ui.guestEmail, password: ui.password }),
  }).then((res) => res.json());
  let inboxHit = false;
  if (inboxToken.token) {
    for (let i = 0; i < 10; i += 1) {
      const messages = await fetch('https://api.mail.tm/messages', { headers: { Authorization: `Bearer ${inboxToken.token}` } }).then((res) => res.json());
      inboxHit = (messages['hydra:member'] || []).some((row) => /cancel/i.test(row.subject || ''));
      if (inboxHit) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  report.evidence.rentalCancelMail = { customerProvider: customer[0].provider, supplierProvider: supplier[0].provider, inbox: inboxHit, paymentAfterCancel: rentalState };
  if (!inboxHit) throw new Error('rental cancellation was sent but not found in the controlled inbox');
  step('rental_cancel_mail_once');

  const manual = await stripeForm('/refunds', { payment_intent: rental.paymentIntent });
  let rentalPayment = '';
  for (let i = 0; i < 12; i += 1) {
    rentalPayment = await psql(`select payment_status from public.bookings where id = '${rental.bookingId}'::uuid`);
    if (rentalPayment === 'refunded') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  report.evidence.rentalManualRefund = { id: manual.id, payment: rentalPayment };
  if (rentalPayment !== 'refunded') throw new Error('manual rental refund was not recorded');
  step('rental_manual_refund');

  const events = await stripeGet('/events?type=payment_intent.succeeded&limit=20');
  const stayEvent = (events.data ?? []).find((event) => event.data?.object?.id === stay.paymentIntent);
  if (!stayEvent) throw new Error('stay success event was not listed');
  const resent = spawnSync('/opt/homebrew/bin/stripe', ['events', 'resend', stayEvent.id, '--webhook-endpoint', 'we_1UbPBEC3BaJIHpM6GssBDmPY'], {
    encoding: 'utf8', env: { ...process.env, STRIPE_API_KEY: target.stripeSecret },
  });
  if (resent.status !== 0) throw new Error('event resend failed');
  const stayPayment = await psql(`select payment_status from public.bookings where id = '${stay.bookingId}'::uuid`);
  if (stayPayment !== 'refunded') throw new Error(`out-of-order event left ${stayPayment}`);
  report.evidence.outOfOrder = { event: stayEvent.id, payment: stayPayment };
  step('out_of_order_event', report.evidence.outOfOrder);

  async function reconcile(bookingId) {
    const res = await fetch(`${target.supabaseUrl}/functions/v1/admin-stripe-reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'reconcile failed');
    return json;
  }
  const tourCompare = await reconcile(tour.bookingId);
  const rentalCompare = await reconcile(rental.bookingId);
  report.evidence.reconciliation = {
    tour: { ok: tourCompare.comparison?.ok === true, feeMinor: tourCompare.comparison?.feeMinor ?? null, codes: tourCompare.comparison?.codes ?? [] },
    rental: { ok: rentalCompare.comparison?.ok === true, feeMinor: rentalCompare.comparison?.feeMinor ?? null, codes: rentalCompare.comparison?.codes ?? [] },
  };
  if (!tourCompare.comparison?.ok || !rentalCompare.comparison?.ok) throw new Error(`reconcile ${JSON.stringify(report.evidence.reconciliation)}`);
  step('reconcile_tour_and_rental');

  const tourSnap = JSON.parse(await psql(`select jsonb_build_object('gross', gross_minor, 'commission', commission_minor, 'supplier', supplier_minor, 'platform', platform_minor)::text from public.booking_commercial_snapshots where booking_id = '${tour.bookingId}'::uuid`));
  report.evidence.feeTreatment = {
    grossMinor: tourSnap.gross,
    platformCommissionMinor: tourSnap.commission,
    supplierMinor: tourSnap.supplier,
    stripeFeeMinor: tourCompare.comparison?.feeMinor ?? null,
    platformNetDefined: false,
  };
  if (tourSnap.platform !== tourSnap.commission || Number(tourSnap.commission) + Number(tourSnap.supplier) !== Number(tourSnap.gross)) throw new Error('commercial split identity failed');
  await psql(`update public.bookings set service_fulfillment_status = 'completed' where id = '${tour.bookingId}'::uuid`);
  const earning = await psql(`update public.supplier_earning_items set status = 'eligible', eligible_at = '2037-04-20T00:00:00Z', service_completed_at = '2037-04-16T00:00:00Z' where booking_id = '${tour.bookingId}'::uuid returning status`);
  if (!earning.startsWith('eligible')) throw new Error('tour earning was not eligible');
  const prepared = JSON.parse(await psql(`select public.prepare_due_supplier_payouts('2037-05-01T12:00:00Z'::timestamptz, '${supplierId}'::uuid)::text`));
  const period = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'payable', amount_minor, 'via', paid_via)::text, '{}') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '2037-05-01'`));
  report.evidence.tourSettlement = { prepare: prepared, period, supplierMinor: tourSnap.supplier };
  if (prepared.stripe_transfer !== false || Number(period.payable) !== Number(tourSnap.supplier)) throw new Error(`tour settlement ${JSON.stringify(period)}`);
  step('tour_settlement_without_transfer');
  report.errors = [];
  report.ok = true;
  console.log('PASS', report.runId);
} catch (err) {
  report.errors.push(redact(err instanceof Error ? err.message : String(err)));
  console.error('✗', report.errors.at(-1));
} finally {
  if (emailModeSent) {
    try { setEmailMode('resend_test'); report.evidence.emailModeRestored = 'resend_test'; } catch { report.evidence.emailModeRestored = 'failed'; }
  }
  writeFileSync('scripts/cert-staging-blockers.report.json', JSON.stringify(report, null, 2));
}
if (!report.ok) process.exit(1);
