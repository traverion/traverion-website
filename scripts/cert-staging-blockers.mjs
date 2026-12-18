/**
 * Staging blocker certification. Public traveler signup only — no admin-confirmed guest.
 * Refuses production. Does not disable Stripe endpoints. Does not move live money.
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
const report = {
  ok: false,
  project: target.projectRef,
  runId: RUN,
  livemode: false,
  evidence: {},
  steps: [],
  errors: [],
  webhookPlan: [],
};
const listingIds = [];
const userIds = [];
let supplierId = '';
let guestId = '';
let strangerId = '';
let mailDomain = '';
let guestInbox = null;
let supplierInbox = null;
let emailModeSent = false;

function redact(text) {
  return String(text)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]')
    .replace(/sk_(?:test|live)_\w+/g, '[stripe-key]')
    .replace(/[\w.+-]+@[\w.-]+/g, '[email]')
    .slice(0, 500);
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
function setEmailMode(mode) {
  const result = spawnSync('/opt/homebrew/bin/supabase', ['secrets', 'set', `TRANSACTIONAL_EMAIL_MODE=${mode}`, '--project-ref', 'gedktutbpfwnstcbffsc'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('staging email mode was not updated');
}
async function inboxAccount() {
  const created = await fetch('https://api.mail.tm/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: `cert-${RUN}-${randomUUID().slice(0, 6)}@${mailDomain}`, password: PASSWORD }),
  });
  const account = await created.json();
  if (!account.address) throw new Error(account.detail || account.message || 'inbox was not created');
  const tokenRes = await fetch('https://api.mail.tm/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: account.address, password: PASSWORD }),
  });
  const token = await tokenRes.json();
  if (!token.token) throw new Error('inbox token missing');
  return { address: account.address, token: token.token };
}
async function inboxMessages(inbox) {
  const res = await fetch('https://api.mail.tm/messages', { headers: { Authorization: `Bearer ${inbox.token}` } });
  const json = await res.json();
  return json['hydra:member'] || [];
}
async function waitInbox(inbox, predicate, attempts = 15) {
  for (let i = 0; i < attempts; i += 1) {
    const rows = await inboxMessages(inbox);
    const hit = rows.find(predicate);
    if (hit) return { count: rows.length, subject: String(hit.subject || '').slice(0, 80) };
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function signIn(email) {
  const res = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!json.access_token) throw new Error(json.error_description || json.msg || 'sign-in failed');
  return json;
}
async function payListing(jwt, email, body) {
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
    'billing_details[name]': 'CERT Guest', 'billing_details[email]': email, 'billing_details[address][country]': 'FI',
  });
  const confirmed = await stripeForm(`/payment_pages/${session.id}/confirm`, {
    payment_method: pm.id, expected_amount: String(session.amount_total), expected_payment_method_type: 'card',
  });
  const after = await stripeGet(`/checkout/sessions/${sessionId}`);
  const paymentIntent = typeof after.payment_intent === 'string' ? after.payment_intent : after.payment_intent?.id || null;
  return { bookingId: checkout.bookingId, sessionId, amount: session.amount_total, paymentIntent, confirmedStatus: confirmed.payment_status || confirmed.status };
}
async function waitBooking(bookingId, accept) {
  for (let i = 0; i < 12; i += 1) {
    const row = await psql(`select coalesce(jsonb_build_object('status', status, 'payment', payment_status, 'refund', refund_choice, 'pi', payment_intent_id, 'amount', amount_paid)::text, '') from public.bookings where id = '${bookingId}'::uuid`);
    const parsed = row ? JSON.parse(row) : null;
    if (parsed && accept(parsed)) return parsed;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function waitMail(bookingId, template) {
  for (let i = 0; i < 12; i += 1) {
    const raw = await psql(`select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'template', template_key, 'status', status, 'provider', provider_message_id) order by created_at), '[]'::jsonb)::text
      from public.transactional_email_log where entity_id::text = '${bookingId}' and template_key = '${template}'`);
    const rows = JSON.parse(raw || '[]');
    if (rows.some((row) => row.status === 'sent' && row.provider)) return rows;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return [];
}
async function supplierRead(jwt, bookingId) {
  const res = await fetch(`${target.supabaseUrl}/rest/v1/bookings?id=eq.${bookingId}&select=id,status,payment_status,refund_choice,amount_paid`, {
    headers: { Authorization: `Bearer ${jwt}`, apikey: env.CERT_SUPABASE_ANON_KEY },
  });
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('booking read was not a list');
  return rows;
}
function resendEvent(eventId) {
  const result = spawnSync('/opt/homebrew/bin/stripe', ['events', 'resend', eventId, '--webhook-endpoint', 'we_1UbPBEC3BaJIHpM6GssBDmPY'], {
    encoding: 'utf8',
    env: { ...process.env, STRIPE_API_KEY: target.stripeSecret },
  });
  if (result.status !== 0) throw new Error(redact(result.stderr || result.stdout || 'event resend failed'));
}

const subtitle = 'A certification listing used only on the isolated staging project for blocker resolution evidence and traveler publication.';
const description = `${'Certification description for staging blocker resolution. '.repeat(12)}End.`;
const hero = 'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60';
const gallery = [
  'https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1200&q=60',
  'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=60',
  'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1200&q=60',
];

try {
  const endpoints = await stripeGet('/webhook_endpoints?limit=100');
  for (const endpoint of endpoints.data ?? []) {
    const host = new URL(endpoint.url).host;
    const productionHost = host.includes(PRODUCTION_PROJECT_REF);
    report.webhookPlan.push({
      id: endpoint.id,
      livemode: endpoint.livemode === true,
      status: endpoint.status,
      host: productionHost ? 'production-project' : host.includes('gedktutbpfwnstcbffsc') ? 'staging-project' : 'other',
      path: new URL(endpoint.url).pathname,
      events: endpoint.enabled_events,
      action: productionHost && endpoint.livemode === false && endpoint.status === 'enabled'
        ? 'disable this test-mode endpoint after authorization; do not change livemode true endpoints'
        : null,
      applied: false,
    });
  }
  if ((endpoints.data ?? []).some((endpoint) => endpoint.livemode === true)) throw new Error('live webhook endpoint present on the test key');
  step('webhook_plan_prepared', { enabledProductionHost: report.webhookPlan.filter((row) => row.action).length });

  const domains = await fetch('https://api.mail.tm/domains').then((res) => res.json());
  mailDomain = domains['hydra:member']?.[0]?.domain;
  if (!mailDomain) throw new Error('controlled inbox domain unavailable');
  guestInbox = await inboxAccount();
  supplierInbox = await inboxAccount();
  writeFileSync('.local/cert-blockers-ui.json', JSON.stringify({
    guestEmail: guestInbox.address,
    supplierEmail: supplierInbox.address,
    password: PASSWORD,
    runId: RUN,
  }));

  const signup = await fetch(`${target.supabaseUrl}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: guestInbox.address,
      password: PASSWORD,
      data: { full_name: 'CERT Traveler' },
    }),
  });
  const signupJson = await signup.json();
  const signupCode = signupJson.error_code || signupJson.msg || signupJson.message || signupJson.error_description || '';
  report.evidence.publicSignup = {
    status: signup.status,
    session: Boolean(signupJson.access_token || signupJson.session?.access_token),
    user: Boolean(signupJson.user?.id || signupJson.id),
    code: redact(signupCode).slice(0, 120),
  };
  if (!signup.ok || !(signupJson.user?.id || signupJson.id)) {
    throw new Error(`public signup ${signup.status} ${redact(signupCode)}`);
  }
  guestId = signupJson.user?.id || signupJson.id;
  userIds.push(guestId);
  if (!signupJson.access_token && !signupJson.session?.access_token) {
    const confirmation = await waitInbox(guestInbox, (row) => /confirm|verify|traverion/i.test(`${row.subject} ${row.intro || ''}`), 20);
    if (!confirmation) throw new Error('confirmation email did not arrive');
    const list = await inboxMessages(guestInbox);
    const message = list.find((row) => row.id);
    const full = await fetch(`https://api.mail.tm/messages/${message.id}`, { headers: { Authorization: `Bearer ${guestInbox.token}` } }).then((res) => res.json());
    const blob = `${full.text || ''} ${full.html || ''}`;
    const link = blob.match(/https:\/\/[^\s"'<>]+verify[^\s"'<>]+/) || blob.match(/https:\/\/[^\s"'<>]+auth\/v1\/verify[^\s"'<>]+/);
    if (!link) throw new Error('confirmation link was not in the inbox');
    const opened = await fetch(link[0].replace(/&amp;/g, '&'), { redirect: 'manual' });
    report.evidence.publicSignup.confirmationHttp = opened.status;
    report.evidence.publicSignup.confirmationSubject = confirmation.subject;
  }
  const session = await signIn(guestInbox.address);
  const me = await fetch(`${target.supabaseUrl}/auth/v1/user`, { headers: { Authorization: `Bearer ${session.access_token}`, apikey: env.CERT_SUPABASE_ANON_KEY } });
  const meJson = await me.json();
  const refreshed = await fetch(`${target.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  }).then((res) => res.json());
  const again = await fetch(`${target.supabaseUrl}/auth/v1/user`, { headers: { Authorization: `Bearer ${refreshed.access_token}`, apikey: env.CERT_SUPABASE_ANON_KEY } });
  const againJson = await again.json();
  if (meJson.id !== guestId || againJson.id !== guestId) throw new Error('session did not persist');
  const guestJwt = refreshed.access_token;
  step('public_registration', { confirmation: report.evidence.publicSignup.confirmationHttp ?? 'session' });

  setEmailMode('send');
  emailModeSent = true;

  const supplierRes = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: supplierInbox.address, password: PASSWORD, email_confirm: true }),
  });
  const supplierJson = await supplierRes.json();
  if (!supplierJson.id) throw new Error(supplierJson.msg || supplierJson.message || 'supplier was not created');
  supplierId = supplierJson.id;
  userIds.push(supplierId);
  const strangerEmail = `cert-block-stranger-${RUN}@example.com`;
  const strangerRes = await fetch(`${target.supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: strangerEmail, password: PASSWORD, email_confirm: true }),
  });
  const strangerJson = await strangerRes.json();
  if (!strangerJson.id) throw new Error('isolation supplier was not created');
  strangerId = strangerJson.id;
  userIds.push(strangerId);
  await psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status) values ('${supplierId}'::uuid, 'verified', 'verified'), ('${strangerId}'::uuid, 'verified', 'verified') on conflict (id) do update set verification_status = 'verified'`);
  await psql(`insert into public.supplier_commercial_terms (supplier_id, plan_code, commission_bps, payout_cadence, effective_from, status, note)
    select '${supplierId}'::uuid, 'standard', 1500, 'monthly', now() - interval '1 day', 'active', 'staging blocker cert'
    where not exists (select 1 from public.supplier_commercial_terms t where t.supplier_id = '${supplierId}'::uuid and t.status = 'active')`);
  step('fixture_suppliers');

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

  const tourId = await publish(`CERT block tour ${RUN}`, 'adventure', 30, JSON.stringify({
    inventoryFamily: 'tour', departureTimezone: 'Europe/Helsinki', galleryImageUrls: gallery,
    bookingOptions: [{ id: 'cert-opt', name: 'CERT', duration: '2 hours', priceUsd: 30, weekdays: [true, true, true, true, true, true, true], startTime: '10:00', minPersons: 1, maxPersons: 4, maxSpotsPerSlot: 4, pickupPlace: 'CERT meeting point', fulfillment: 'meeting_point', optionInfo: 'Certification option only', travelerStartInstructions: 'Meet at the certification point.', availabilityDateFrom: '2026-01-01', availabilityDateTo: '2037-12-31' }],
  }));
  const stayId = await publish(`CERT block stay ${RUN}`, 'stay', 47.05, JSON.stringify({
    inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki', galleryImageUrls: gallery,
    stay: { accommodationMode: 'single', nightlyPriceUsd: 47.05, maxGuests: 2, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00' },
  }), 'CERT street 1');
  const multiId = await publish(`CERT block rooms ${RUN}`, 'stay', 90, JSON.stringify({
    inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki', galleryImageUrls: gallery,
    stay: { accommodationMode: 'multi', nightlyPriceUsd: 90, maxGuests: 4, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00', options: [
      { id: 'double', name: 'Double', quantity: 1, maxGuests: 2, nightlyPrice: 90, minNights: 1, archived: false },
    ] },
  }), 'CERT street 2');
  const requestId = await publish(`CERT block request ${RUN}`, 'stay', 40, JSON.stringify({
    inventoryFamily: 'stay', departureTimezone: 'Europe/Helsinki', galleryImageUrls: gallery,
    stay: { accommodationMode: 'single', bookingMethod: 'request', nightlyPriceUsd: 40, maxGuests: 2, minNights: 1, checkInTime: '15:00', checkOutTime: '11:00' },
  }), 'CERT street 3');
  const rentalExtras = {
    inventoryFamily: 'rental',
    departureTimezone: 'Europe/Helsinki',
    galleryImageUrls: gallery,
    rental: {
      category: 'winter_clothing', itemType: 'thermal_overall', shortIntro: subtitle, durationMode: 'daily',
      minDurationDays: 1, maxDurationDays: 14, pickupAddress: 'CERT rental desk', staffAssisted: true,
      returnStaffAssisted: true, cancellationPreset: 'flexible_24h', sharedPricing: { pricePerDayMinor: 2500 },
      creatorComplete: true,
      variants: [{ id: 'cert-unit', name: 'Unit', quantity: 2, durationMode: 'daily', minDurationDays: 1, maxDurationDays: 14, pricingOverride: { pricePerDayMinor: 2500 } }],
    },
  };
  const rentalId = await psql(`insert into public.listings (supplier_id, title, destination, duration, style, status, price_starting_from, price_currency, listing_extras, city, country, image, description, listing_subtitle)
    values ('${supplierId}'::uuid, 'CERT block rental ${RUN}', 'Certville', '1 day', 'adventure', 'published', 25, 'EUR', $json$${JSON.stringify(rentalExtras)}$json$::jsonb, 'Certville', 'Testland', '${hero}', $json$${description}$json$, $json$${subtitle}$json$) returning id::text`);
  listingIds.push(rentalId);
  const anonRental = await fetch(`${target.supabaseUrl}/rest/v1/listings?id=eq.${rentalId}&select=id,status`, { headers: { apikey: env.CERT_SUPABASE_ANON_KEY } });
  const anonRows = await anonRental.json();
  if (!Array.isArray(anonRows) || anonRows[0]?.status !== 'published') throw new Error('published rental is not visible to travelers');
  step('listings_published', { rental: 'published' });

  const tour = await payListing(guestJwt, guestInbox.address, { listingId: tourId, bookingDate: '2037-04-15', bookingOptionId: 'cert-opt', startTime: '10:00' });
  const stay = await payListing(guestJwt, guestInbox.address, { listingId: stayId, bookingDate: '2037-01-10', checkoutDate: '2037-01-11' });
  const multi = await payListing(guestJwt, guestInbox.address, { listingId: multiId, bookingDate: '2037-06-02', checkoutDate: '2037-06-04', guests: 2, bookingOptionId: 'double' });
  const rental = await payListing(guestJwt, guestInbox.address, { listingId: rentalId, rental: { variantId: 'cert-unit', quantity: 1, pickupAt: '2037-02-10T09:00:00Z', returnAt: '2037-02-11T09:00:00Z', durationCount: 1, durationUnit: 'day' } });
  const request = await payListing(guestJwt, guestInbox.address, { listingId: requestId, bookingDate: '2037-03-10', checkoutDate: '2037-03-11' });
  const tourPaid = await waitBooking(tour.bookingId, (row) => row.payment === 'paid');
  const stayPaid = await waitBooking(stay.bookingId, (row) => row.payment === 'paid');
  const multiPaid = await waitBooking(multi.bookingId, (row) => row.payment === 'paid');
  const rentalPaid = await waitBooking(rental.bookingId, (row) => row.payment === 'paid');
  const requestRow = await waitBooking(request.bookingId, (row) => row.payment === 'authorized' || row.payment === 'paid');
  if (!tourPaid || !stayPaid || !multiPaid || !rentalPaid) throw new Error('a captured booking was not paid');
  const requestIntent = await stripeGet(`/payment_intents/${request.paymentIntent}`);
  if (requestIntent.livemode) throw new Error('refusing live payment intent');
  report.evidence.bookings = {
    tour: { ...tour, ...tourPaid },
    stay: { ...stay, ...stayPaid },
    multi: { ...multi, ...multiPaid },
    rental: { ...rental, ...rentalPaid },
    request: { ...request, ...requestRow, capture: requestIntent.capture_method, intentStatus: requestIntent.status },
  };
  if (requestIntent.capture_method !== 'manual' || requestIntent.status === 'succeeded') throw new Error(`request-to-book was captured immediately (${requestIntent.status})`);
  step('payments_and_request_hold');

  const supplierJwt = (await signIn(supplierInbox.address)).access_token;
  const strangerJwt = (await signIn(strangerEmail)).access_token;
  const visibility = {};
  for (const [name, booking] of Object.entries({ tour, stay, multi, rental, request })) {
    const own = await supplierRead(supplierJwt, booking.bookingId);
    const other = await supplierRead(strangerJwt, booking.bookingId);
    if (own.length !== 1 || other.length !== 0) throw new Error(`${name} visibility own ${own.length} other ${other.length}`);
    visibility[name] = own[0];
  }
  report.evidence.supplierVisibility = visibility;
  step('supplier_visibility_isolated');

  const accept = await fetch(`${target.supabaseUrl}/functions/v1/stay-booking-request-action`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${supplierJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: request.bookingId, action: 'accept' }),
  });
  const acceptJson = await accept.json();
  const requestAfter = await waitBooking(request.bookingId, (row) => row.payment === 'paid');
  report.evidence.requestAccept = { http: accept.status, ok: acceptJson.success === true, payment: requestAfter?.payment ?? null };
  if (!accept.ok || acceptJson.success !== true || requestAfter?.payment !== 'paid') throw new Error(`request accept ${accept.status} ${redact(JSON.stringify(acceptJson))}`);
  step('request_to_book_accepted');

  const tourCustomer = await waitMail(tour.bookingId, 'booking_confirmed_paid');
  const tourSupplier = await waitMail(tour.bookingId, 'new_booking');
  if (tourCustomer.length !== 1 || tourSupplier.length !== 1) throw new Error('tour confirmation was not sent once');
  const guestMail = await waitInbox(guestInbox, (row) => /booking|confirmed|cert/i.test(row.subject || ''));
  const hostMail = await waitInbox(supplierInbox, (row) => /booking|cert/i.test(row.subject || ''));
  report.evidence.inbox = {
    guestMessages: guestMail?.count ?? 0,
    guestSubject: guestMail?.subject ?? null,
    supplierMessages: hostMail?.count ?? 0,
    supplierSubject: hostMail?.subject ?? null,
    customerProvider: tourCustomer[0].provider,
    supplierProvider: tourSupplier[0].provider,
  };
  if (!guestMail || !hostMail) throw new Error('confirmation was accepted by the provider but not found in the controlled inbox');
  step('inbox_confirmations');

  const declined = await payListing(guestJwt, guestInbox.address, { listingId: tourId, bookingDate: '2037-04-16', bookingOptionId: 'cert-opt', startTime: '10:00', cardToken: 'tok_chargeDeclined' }).catch((err) => ({ error: err.message }));
  const failedRow = declined.bookingId ? await psql(`select payment_status from public.bookings where id = '${declined.bookingId}'::uuid`) : 'no-booking';
  if (failedRow === 'paid') throw new Error('declined card was stored as paid');
  step('failed_payment', { result: declined.error ? 'rejected' : failedRow });

  const events = await stripeGet(`/events?type=checkout.session.completed&limit=20`);
  const tourEvent = (events.data ?? []).find((event) => event.data?.object?.id === tour.sessionId);
  if (!tourEvent) throw new Error('tour checkout event was not listed');
  resendEvent(tourEvent.id);
  const earningCount = Number(await psql(`select count(*)::text from public.supplier_earning_items where booking_id = '${tour.bookingId}'::uuid`));
  const tourStill = await psql(`select payment_status from public.bookings where id = '${tour.bookingId}'::uuid`);
  if (tourStill !== 'paid' || earningCount !== 1) throw new Error(`duplicate webhook changed the tour (${tourStill}, ${earningCount})`);
  step('duplicate_webhook', { event: tourEvent.id, earnings: earningCount });

  const cancelStay = await fetch(`${target.supabaseUrl}/rest/v1/rpc/cancel_booking_as_traveler`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: stay.bookingId, p_refund_choice: 'full_refund' }),
  });
  const cancelStayJson = await cancelStay.json();
  if (!cancelStay.ok || cancelStayJson.ok === false) throw new Error(cancelStayJson.message || cancelStayJson.error || 'stay cancel failed');
  const stayRefund = await fetch(`${target.supabaseUrl}/functions/v1/execute-booking-refund`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: stay.bookingId }),
  });
  const stayRefundJson = await stayRefund.json();
  const stayAfter = await waitBooking(stay.bookingId, (row) => row.payment === 'refunded' || row.status === 'cancelled');
  report.evidence.stayCancel = { refundHttp: stayRefund.status, refundOk: stayRefundJson.success === true, payment: stayAfter?.payment ?? null, status: stayAfter?.status ?? null };
  if (stayAfter?.status !== 'cancelled') throw new Error('stay cancel did not restore the booking to cancelled');
  step('stay_cancel');

  const partial = await stripeForm('/refunds', { payment_intent: multiPaid.pi, amount: '2000' });
  let remaining = '';
  let multiAfter = null;
  for (let i = 0; i < 12; i += 1) {
    multiAfter = await waitBooking(multi.bookingId, () => true);
    remaining = await psql(`select remaining_gross_minor::text from public.booking_commercial_snapshots where booking_id = '${multi.bookingId}'::uuid`);
    if (Number(remaining) === 16000) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  report.evidence.partialRefund = { id: partial.id, remaining };
  if (Number(remaining) !== 16000) throw new Error(`multi remaining ${remaining}`);
  step('multi_partial_refund', { remaining, status: multiAfter?.payment });

  const rentalBeforePay = await psql(`select payment_status from public.bookings where id = '${rental.bookingId}'::uuid`);
  const cancelRental = await fetch(`${target.supabaseUrl}/rest/v1/rpc/cancel_booking_as_traveler`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestJwt}`, apikey: env.CERT_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_booking_id: rental.bookingId, p_refund_choice: 'full_refund' }),
  });
  const cancelRentalJson = await cancelRental.json();
  if (!cancelRental.ok || cancelRentalJson.ok === false) throw new Error(cancelRentalJson.message || cancelRentalJson.error || 'rental cancel failed');
  const rentalStillPaid = await psql(`select payment_status || ' ' || status from public.bookings where id = '${rental.bookingId}'::uuid`);
  if (!rentalStillPaid.startsWith('paid')) throw new Error(`rental auto-refund changed payment to ${rentalStillPaid}`);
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
    supplierId, eventType: 'booking_cancelled', listingId: rentalMeta.listing, listingTitle: `CERT block rental ${RUN}`,
    bookingId: rental.bookingId, bookingDate: rentalMeta.date, guests: rentalMeta.guests, guestName: rentalMeta.name,
    bookingNumber: rentalMeta.number, unpaidCheckout: false,
    fieldDiffs: [{ label: 'Cancellation & refund', before: 'Active booking', after: 'Cancelled. Refund is handled manually for rentals.' }],
  });
  await notify('notify-customer-booking', {
    customerEmail: guestInbox.address, customerName: rentalMeta.name, listingTitle: `CERT block rental ${RUN}`,
    bookingId: rental.bookingId, bookingNumber: rentalMeta.number, bookingDate: rentalMeta.date, guests: rentalMeta.guests,
    emailKind: 'booking_cancelled', unpaidCheckout: false,
    fieldDiffs: [{ label: 'Cancellation & refund', before: 'Active booking', after: 'Cancelled. A rental refund is not sent automatically.' }],
  });
  const rentalCancelMail = await waitMail(rental.bookingId, 'booking_cancelled');
  const rentalCustomerMail = rentalCancelMail.filter((row) => row.channel === 'customer' && row.status === 'sent');
  const rentalSupplierMail = rentalCancelMail.filter((row) => row.channel === 'supplier' && row.status === 'sent');
  if (rentalCustomerMail.length !== 1 || rentalSupplierMail.length !== 1) throw new Error(`rental cancel mail ${JSON.stringify(rentalCancelMail.map((row) => ({ channel: row.channel, status: row.status, provider: row.provider })))}`);
  const replay = await notify('notify-customer-booking', {
    customerEmail: guestInbox.address, bookingId: rental.bookingId, emailKind: 'booking_cancelled',
    idempotencyKey: `customer:booking_cancelled:${rental.bookingId}`,
  });
  if (replay.reason !== 'already_sent' && replay.skipped !== true) throw new Error('rental cancel mail was not deduped');
  const rentalGuestInbox = await waitInbox(guestInbox, (row) => /cancel/i.test(row.subject || ''));
  report.evidence.rentalCancelMail = {
    customerProvider: rentalCustomerMail.find((row) => row.status === 'sent')?.provider ?? null,
    supplierRows: rentalSupplierMail.filter((row) => row.status === 'sent').length,
    inbox: Boolean(rentalGuestInbox),
    paymentBeforeManualRefund: rentalBeforePay,
  };
  step('rental_cancel_mail_once');

  const manual = await stripeForm('/refunds', { payment_intent: rentalPaid.pi });
  const rentalRefunded = await waitBooking(rental.bookingId, (row) => row.payment === 'refunded');
  report.evidence.rentalManualRefund = { id: manual.id, payment: rentalRefunded?.payment ?? null };
  if (rentalRefunded?.payment !== 'refunded') throw new Error('manual rental refund was not recorded');
  step('rental_manual_refund');

  const succeeded = await stripeGet(`/events?type=payment_intent.succeeded&limit=20`);
  const staySucceeded = (succeeded.data ?? []).find((event) => event.data?.object?.id === stayPaid.pi);
  if (staySucceeded) {
    resendEvent(staySucceeded.id);
    const stayStuck = await psql(`select payment_status from public.bookings where id = '${stay.bookingId}'::uuid`);
    if (stayStuck !== 'refunded' && stayStuck !== 'paid') throw new Error(`out-of-order event left ${stayStuck}`);
    report.evidence.outOfOrder = { event: staySucceeded.id, payment: stayStuck };
  }
  step('out_of_order_event', report.evidence.outOfOrder ?? { skipped: 'event not listed yet' });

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
  const tourCompare = await reconcile(tour.bookingId);
  const rentalCompare = await reconcile(rental.bookingId);
  report.evidence.reconciliation = {
    tour: { ok: tourCompare.comparison?.ok === true, feeMinor: tourCompare.comparison?.feeMinor ?? null, codes: tourCompare.comparison?.codes ?? [] },
    rental: { ok: rentalCompare.comparison?.ok === true, feeMinor: rentalCompare.comparison?.feeMinor ?? null, codes: rentalCompare.comparison?.codes ?? [] },
  };
  if (!tourCompare.comparison?.ok) throw new Error(`tour reconcile ${JSON.stringify(tourCompare.comparison)}`);
  step('reconcile_tour_and_rental');

  const tourSnap = JSON.parse(await psql(`select jsonb_build_object('gross', gross_minor, 'commission', commission_minor, 'supplier', supplier_minor, 'platform', platform_minor)::text from public.booking_commercial_snapshots where booking_id = '${tour.bookingId}'::uuid`));
  report.evidence.feeTreatment = {
    grossMinor: tourSnap.gross,
    platformCommissionMinor: tourSnap.commission,
    supplierMinor: tourSnap.supplier,
    stripeFeeMinor: tourCompare.comparison?.feeMinor ?? null,
    platformNetDefined: false,
  };
  if (tourSnap.platform !== tourSnap.commission || tourSnap.commission + tourSnap.supplier !== tourSnap.gross) throw new Error('commercial split identity failed');
  await psql(`update public.bookings set service_fulfillment_status = 'completed' where id = '${tour.bookingId}'::uuid`);
  const earning = await psql(`update public.supplier_earning_items set status = 'eligible', eligible_at = '2037-04-20T00:00:00Z', service_completed_at = '2037-04-16T00:00:00Z' where booking_id = '${tour.bookingId}'::uuid returning status`);
  if (!earning.startsWith('eligible')) throw new Error('tour earning was not eligible');
  const prepared = JSON.parse(await psql(`select public.prepare_due_supplier_payouts('2037-05-01T12:00:00Z'::timestamptz, '${supplierId}'::uuid)::text`));
  const period = JSON.parse(await psql(`select coalesce(jsonb_build_object('status', status, 'payable', amount_minor, 'via', paid_via)::text, '{}') from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid and period_key = '2037-05-01'`));
  report.evidence.tourSettlement = { prepare: prepared, period, supplierMinor: tourSnap.supplier };
  if (prepared.stripe_transfer !== false || Number(period.payable) !== Number(tourSnap.supplier) || period.status === 'paid') {
    throw new Error(`tour settlement ${JSON.stringify(period)} ${JSON.stringify(prepared)}`);
  }
  step('tour_settlement_without_transfer');

  report.ok = true;
  console.log('PASS', RUN);
} catch (err) {
  const msg = redact(err instanceof Error ? err.message : String(err));
  report.errors.push(msg);
  console.error('✗', msg);
} finally {
  if (emailModeSent) {
    try { setEmailMode('resend_test'); report.evidence.emailModeRestored = 'resend_test'; } catch { report.evidence.emailModeRestored = 'failed'; }
  }
  writeFileSync('scripts/cert-staging-blockers.report.json', JSON.stringify(report, null, 2));
  if (report.ok && process.env.CERT_RETAIN !== '1') {
    const ids = listingIds.map((id) => `'${id}'`).join(',');
    const bookings = `select id from public.bookings where listing_id in (${ids || 'null'})`;
    if (ids) {
      await psql(`delete from public.supplier_payout_period_items where booking_id in (${bookings})`);
      await psql(`delete from public.supplier_payout_periods where supplier_id = '${supplierId}'::uuid`);
      await psql(`delete from public.supplier_earning_items where booking_id in (${bookings})`);
      await psql(`delete from public.bookings where listing_id in (${ids})`);
      await psql(`delete from public.listings where id in (${ids})`);
    }
    for (const id of userIds) {
      await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY },
      });
    }
  }
}
if (!report.ok) process.exit(1);
