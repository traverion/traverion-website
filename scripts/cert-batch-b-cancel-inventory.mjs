/**
 * Staging-only Batch B cancellation and inventory certification.
 * Isolated fixtures. Refuses production. No Stripe charges, payouts, or live refunds.
 */
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  loadCertEnv,
  assertStagingProjectRef,
  assertDbUrlNotProduction,
  assertSupabaseUrlNotProduction,
  PRODUCTION_PROJECT_REF,
} from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const PROJECT = assertStagingProjectRef(env.CERT_SUPABASE_PROJECT_REF);
const DATABASE_URL = assertDbUrlNotProduction(env.CERT_DATABASE_URL || env.CERT_DB_URL);
const SUPABASE_URL = assertSupabaseUrlNotProduction(
  env.CERT_SUPABASE_URL || `https://${PROJECT}.supabase.co`
);
if (PROJECT === PRODUCTION_PROJECT_REF || DATABASE_URL.includes(PRODUCTION_PROJECT_REF)) {
  throw new Error('production refused');
}
const ANON = env.CERT_SUPABASE_ANON_KEY;
const SERVICE = env.CERT_SUPABASE_SERVICE_ROLE_KEY;
if (!ANON || !SERVICE) throw new Error('staging anon/service keys missing');

const RUN = randomUUID().slice(0, 8);
const PASSWORD = `Cert-${RUN}-Aa1`;
const DATE = '2036-08-11';
const TIME = '10:00';
const OTHER_TIME = '14:00';
const REASON = 'OPERATIONAL_ERROR';
const TEXT = 'Certification fixture cancellation for inventory protection.';
const report = {
  ok: false,
  project: PROJECT,
  runId: RUN,
  livemode: false,
  payouts: 'disabled',
  cases: {},
  errors: [],
};

function redact(text) {
  return String(text)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]')
    .replace(/eyJ[A-Za-z0-9._-]+/g, '[token]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    .slice(0, 700);
}
function pass(name, detail = {}) {
  report.cases[name] = { ok: true, ...detail };
  console.log('PASS', name);
}
function fail(name, err) {
  const msg = redact(err instanceof Error ? err.message : String(err));
  report.cases[name] = { ok: false, error: msg };
  report.errors.push(`${name}: ${msg}`);
  console.error('FAIL', name, msg);
}
function psql(sql) {
  if (DATABASE_URL.includes(PRODUCTION_PROJECT_REF)) throw new Error('ABORT production database');
  const r = spawnSync(
    '/opt/homebrew/bin/psql',
    [DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql],
    { encoding: 'utf8', maxBuffer: 12 * 1024 * 1024 }
  );
  if (r.status !== 0) throw new Error(redact(r.stderr || r.stdout || 'psql failed'));
  return (r.stdout || '').trim();
}
function psqlFile(path) {
  if (DATABASE_URL.includes(PRODUCTION_PROJECT_REF)) throw new Error('ABORT production database');
  const r = spawnSync(
    '/opt/homebrew/bin/psql',
    [DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-f', path],
    { encoding: 'utf8', maxBuffer: 12 * 1024 * 1024 }
  );
  if (r.status !== 0) throw new Error(redact(r.stderr || r.stdout || 'psql file failed'));
}

async function createUser(email) {
  if (!email.endsWith('@example.com')) throw new Error('refusing non-example identity');
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SERVICE}`,
      apikey: SERVICE,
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
  await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE },
  });
}
async function signIn(email) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(json.error_description || 'sign-in');
  return json.access_token;
}
async function rpc(jwt, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/request_supplier_cancellation_batch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      apikey: ANON,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function sixArg(ids, key) {
  return {
    p_booking_ids: ids,
    p_reason_code: REASON,
    p_reason_text: TEXT,
    p_evidence_note: null,
    p_idempotency_key: key,
    p_policy_snapshot: {},
  };
}
function sevenArg(ids, key, close) {
  return { ...sixArg(ids, key), p_close_full_departures: close };
}

function slotCapacity(listingId, hm) {
  const raw = psql(`
    select coalesce(
      (
        select (elem->>'capacity')
        from jsonb_array_elements(coalesce(listing_extras->'slotOverrides','[]'::jsonb)) elem
        where left(elem->>'date',10) = '${DATE}'
          and public.normalize_tour_start_time_hm(elem->>'startTimeHm') = '${hm}'
        limit 1
      ),
      'open'
    )
    from public.listings where id = '${listingId}'::uuid;
  `);
  return raw;
}
function bookingStatus(id) {
  return psql(`select status || '|' || payment_status from public.bookings where id = '${id}'::uuid;`);
}
function occupying(listingId, hm) {
  return Number(psql(`select public.tour_slot_occupying_count('${listingId}'::uuid, '${DATE}'::date, '${hm}');`));
}

let supplierId = '';
let otherId = '';
let guestId = '';
let listingId = '';
const bookingIds = [];

function insertBooking(hm, suffix) {
  const id = psql(`
    insert into public.bookings (
      listing_id, guest_email, guest_name, guests, booking_date, status, payment_status,
      amount_paid, currency, start_time, booking_option_id, purchase_snapshot, public_reference
    ) values (
      '${listingId}'::uuid,
      'cert-b-guest-${RUN}@example.com',
      'CERT Guest',
      1,
      '${DATE}'::date,
      'confirmed',
      'paid',
      30,
      'EUR',
      '${hm}'::time,
      'cert-opt',
      jsonb_build_object('startTimeHm', '${hm}', 'guests', 1, 'optionId', 'cert-opt'),
      'CERTB-${RUN}-${suffix}'
    ) returning id::text;
  `);
  bookingIds.push(id);
  return id;
}

try {
  psqlFile(resolve('supabase/migrations/20261228210000_supplier_cancellation_close_departures.sql'));
  const sigs = psql(`
    select string_agg(pg_get_function_identity_arguments(p.oid), ' || ' order by pg_get_function_identity_arguments(p.oid))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'request_supplier_cancellation_batch';
  `);
  if (!sigs.includes('p_close_full_departures') || sigs.includes('||')) {
    throw new Error('migration must expose one RPC with a defaulted close flag');
  }
  pass('migration_applied_with_defaulted_close_flag', { signatures: sigs });

  const supplierEmail = `cert-b-supplier-${RUN}@example.com`;
  const otherEmail = `cert-b-other-${RUN}@example.com`;
  const guestEmail = `cert-b-guest-${RUN}@example.com`;
  supplierId = await createUser(supplierEmail);
  otherId = await createUser(otherEmail);
  guestId = await createUser(guestEmail);
  psql(`insert into public.supplier_profiles (id, verification_status, payout_verification_status)
    values ('${supplierId}'::uuid, 'verified', 'verified'), ('${otherId}'::uuid, 'verified', 'verified')
    on conflict (id) do update set verification_status = excluded.verification_status;`);

  const extras = JSON.stringify({
    inventoryFamily: 'tour',
    additionalLanguages: ['English'],
    departureTimezone: 'Europe/Helsinki',
    bookingOptions: [{
      id: 'cert-opt',
      name: 'CERT departure',
      duration: '2 hours',
      priceUsd: 30,
      weekdays: [true, true, true, true, true, true, true],
      startTime: TIME,
      weekdayStartTimes: [[TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME]],
      minPersons: 1,
      maxPersons: 8,
      maxSpotsPerSlot: 8,
      pickupPlace: 'CERT meeting point',
      fulfillment: 'meeting_point',
      optionInfo: 'Certification option only',
      travelerStartInstructions: 'Meet at the certification point.',
      availabilityDateFrom: '2026-01-01',
      availabilityDateTo: '2036-12-31',
      schedules: [{
        id: 'cert-sch',
        name: 'CERT',
        availabilityDateFrom: '2026-01-01',
        availabilityDateTo: '2036-12-31',
        weekdays: [true, true, true, true, true, true, true],
        startTime: TIME,
        weekdayStartTimes: [[TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME], [TIME, OTHER_TIME]],
        priceUsd: 30,
        minPersons: 1,
        maxPersons: 8,
        maxSpotsPerSlot: 8,
        status: 'ready',
      }],
    }],
  }).replace(/'/g, "''");
  listingId = psql(`insert into public.listings (
      supplier_id, title, destination, duration, style, status, price_starting_from, price_currency,
      listing_extras, city, country, image, meeting_point, group_size, experience_kind,
      description, listing_subtitle
    ) values (
      '${supplierId}'::uuid, 'CERT batch B ${RUN}', 'Certville', '2 hours', 'adventure', 'draft',
      30, 'EUR', '${extras}'::jsonb, 'Certville', 'Testland',
      'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=60',
      'CERT meeting point', '1-8 guests', 'tour',
      'Certification listing used only for isolated Batch B cancellation and inventory checks on staging. This draft never goes live and exists so supplier cancellation can restore seats, close a departure, and leave neighboring departures unchanged.',
      'Staging certification departure used only for isolated Batch B cancellation inventory checks.'
    ) returning id::text;`);

  const supplierJwt = await signIn(supplierEmail);
  const otherJwt = await signIn(otherEmail);

  const singleId = insertBooking(TIME, 'single');
  const neighborId = insertBooking(OTHER_TIME, 'neighbor');
  const single = await rpc(supplierJwt, sevenArg([singleId], `cert-b-${RUN}-single`, false));
  if (!single.json?.ok) throw new Error(`single cancel failed: ${JSON.stringify(single.json)}`);
  if (!bookingStatus(singleId).startsWith('cancelled')) throw new Error('single booking still active');
  if (slotCapacity(listingId, TIME) === '0') throw new Error('individual cancel closed the departure');
  if (!bookingStatus(neighborId).startsWith('confirmed')) throw new Error('neighbor booking changed');
  if (occupying(listingId, TIME) !== 0) throw new Error('inventory was not restored');
  pass('single_booking_cancellation', { departure: 'open', neighbor: 'untouched' });

  const multiA = insertBooking(TIME, 'multia');
  const multiB = insertBooking(TIME, 'multib');
  const multiKeep = insertBooking(TIME, 'multikeep');
  const multi = await rpc(supplierJwt, sevenArg([multiA, multiB], `cert-b-${RUN}-multi`, false));
  if (!multi.json?.ok) throw new Error('multi cancel failed');
  if (!bookingStatus(multiA).startsWith('cancelled') || !bookingStatus(multiB).startsWith('cancelled')) {
    throw new Error('selected bookings were not cancelled');
  }
  if (!bookingStatus(multiKeep).startsWith('confirmed')) throw new Error('unselected booking cancelled');
  if (slotCapacity(listingId, TIME) === '0') throw new Error('multi individual cancel closed departure');
  pass('multiple_selected_booking_cancellations', { remainingOccupying: occupying(listingId, TIME) });

  const lastOpen = await rpc(supplierJwt, sevenArg([multiKeep], `cert-b-${RUN}-last-open`, false));
  if (!lastOpen.json?.ok) throw new Error('last booking cancel failed');
  if (slotCapacity(listingId, TIME) === '0') throw new Error('last booking cancel closed departure without explicit close');
  if (occupying(listingId, TIME) !== 0) throw new Error('last booking seats not restored');
  pass('last_booking_without_explicit_close', { departure: 'open' });

  const depA = insertBooking(TIME, 'depa');
  const depB = insertBooking(TIME, 'depb');
  const dep = await rpc(supplierJwt, sevenArg([depA, depB], `cert-b-${RUN}-departure`, true));
  if (!dep.json?.ok) throw new Error(`entire departure cancel failed: ${JSON.stringify(dep.json)}`);
  if (slotCapacity(listingId, TIME) !== '0') throw new Error('entire departure did not close');
  if (slotCapacity(listingId, OTHER_TIME) === '0') throw new Error('neighbor departure was closed');
  if (!bookingStatus(neighborId).startsWith('confirmed')) throw new Error('neighbor booking cancelled by departure close');
  pass('entire_departure_cancellation', { closedCapacity: 0, neighbor: 'open' });
  pass('unaffected_neighboring_departures');

  const zeroCap = slotCapacity(listingId, TIME);
  if (zeroCap !== '0') throw new Error('zero-capacity close missing');
  pass('zero_capacity_departure', { capacity: 0 });

  psql(`
    update public.listings
      set listing_extras = jsonb_set(
        listing_extras,
        '{slotOverrides}',
        coalesce((
          select jsonb_agg(elem)
          from jsonb_array_elements(coalesce(listing_extras->'slotOverrides','[]'::jsonb)) elem
          where not (
            left(elem->>'date',10) = '${DATE}'
            and public.normalize_tour_start_time_hm(elem->>'startTimeHm') = '${TIME}'
          )
        ), '[]'::jsonb),
        true
      )
    where id = '${listingId}'::uuid;
  `);
  if (slotCapacity(listingId, TIME) === '0') throw new Error('manual reopen left capacity 0');
  pass('manual_reopening', { capacity: slotCapacity(listingId, TIME) });

  psql(`
    update public.listings
      set listing_extras = jsonb_set(
        coalesce(listing_extras, '{}'::jsonb),
        '{slotOverrides}',
        coalesce(listing_extras->'slotOverrides','[]'::jsonb) || jsonb_build_array(jsonb_build_object('date','${DATE}','startTimeHm','${TIME}','capacity',0)),
        true
      )
    where id = '${listingId}'::uuid;
  `);
  const blockedBooking = insertBooking(OTHER_TIME, 'blocked-neighbor');
  const blockedCancel = await rpc(supplierJwt, sevenArg([blockedBooking], `cert-b-${RUN}-blocked`, false));
  if (!blockedCancel.json?.ok) throw new Error('cancel on neighboring open departure failed');
  if (slotCapacity(listingId, TIME) !== '0') throw new Error('existing blocked departure was silently reopened');
  pass('existing_blocked_departure', { blockedCapacity: 0 });

  psql(`
    update public.listings
      set listing_extras = jsonb_set(
        listing_extras,
        '{slotOverrides}',
        coalesce((
          select jsonb_agg(elem)
          from jsonb_array_elements(coalesce(listing_extras->'slotOverrides','[]'::jsonb)) elem
          where not (
            left(elem->>'date',10) = '${DATE}'
            and public.normalize_tour_start_time_hm(elem->>'startTimeHm') = '${TIME}'
          )
        ), '[]'::jsonb),
        true
      )
    where id = '${listingId}'::uuid;
  `);
  const raceA = insertBooking(TIME, 'racea');
  const raceHold = psql(`
    insert into public.bookings (
      listing_id, guest_email, guest_name, guests, booking_date, status, payment_status,
      amount_paid, currency, start_time, booking_option_id, purchase_snapshot, public_reference, hold_expires_at
    ) values (
      '${listingId}'::uuid, 'cert-b-guest-${RUN}@example.com', 'CERT Hold', 1, '${DATE}'::date,
      'pending', 'pending', 0, 'EUR', '${TIME}'::time, 'cert-opt',
      jsonb_build_object('startTimeHm', '${TIME}', 'guests', 1),
      'CERTB-${RUN}-hold', now() + interval '15 minutes'
    ) returning id::text;
  `);
  bookingIds.push(raceHold);
  const race = await rpc(supplierJwt, sevenArg([raceA], `cert-b-${RUN}-race`, true));
  if (!race.json?.ok) throw new Error('race cancel failed');
  const closedWhileHold = slotCapacity(listingId, TIME) === '0';
  const holdStillOccupying = occupying(listingId, TIME) > 0;
  if (holdStillOccupying && closedWhileHold) {
    throw new Error('departure closed while a live hold still occupied it');
  }
  pass('concurrent_booking_and_cancellation', {
    closedWhileHold,
    holdOccupying: holdStillOccupying,
  });

  const dupId = insertBooking(OTHER_TIME, 'dup');
  const dupKey = `cert-b-${RUN}-dup`;
  const dup1 = await rpc(supplierJwt, sevenArg([dupId], dupKey, false));
  const dup2 = await rpc(supplierJwt, sevenArg([dupId], dupKey, false));
  if (!dup1.json?.ok || !dup2.json?.ok) throw new Error('duplicate cancel did not replay');
  const replayed = Array.isArray(dup2.json?.results) && dup2.json.results.some((row) => row.replayed === true);
  if (!replayed) throw new Error('duplicate request was not replayed');
  pass('duplicate_cancellation_requests', { replayed: true });

  const refundId = insertBooking(OTHER_TIME, 'refund');
  const refundCancel = await rpc(supplierJwt, sevenArg([refundId], `cert-b-${RUN}-refund`, false));
  if (!refundCancel.json?.ok) throw new Error('refund-path cancel failed');
  const refundExec = await fetch(`${SUPABASE_URL}/functions/v1/execute-booking-refund`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${supplierJwt}`,
      apikey: ANON,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ bookingId: refundId }),
  });
  const refundJson = await refundExec.json().catch(() => ({}));
  const refundFailed = !refundExec.ok || refundJson?.success === false || Boolean(refundJson?.error);
  const retry = await rpc(supplierJwt, sevenArg([refundId], `cert-b-${RUN}-refund`, false));
  if (!retry.json?.ok) throw new Error('retry after refund failure did not keep cancellation');
  if (!bookingStatus(refundId).startsWith('cancelled')) throw new Error('refund failure rolled back cancellation');
  pass('refund_failure_and_retry', {
    cancellationStands: true,
    refundAttemptFailed: refundFailed,
    retryReplayed: Array.isArray(retry.json?.results) && retry.json.results.some((row) => row.replayed === true),
  });

  const stolen = insertBooking(OTHER_TIME, 'stolen');
  const unauthorized = await rpc(otherJwt, sevenArg([stolen], `cert-b-${RUN}-unauth`, true));
  const unauthorizedFailed = unauthorized.json?.ok !== true;
  if (!unauthorizedFailed) throw new Error('unauthorized supplier cancelled a booking');
  if (!bookingStatus(stolen).startsWith('confirmed')) throw new Error('unauthorized cancel changed booking');
  pass('unauthorized_supplier_access');

  const oldId = insertBooking(OTHER_TIME, 'old');
  const oldClient = await rpc(supplierJwt, sixArg([oldId], `cert-b-${RUN}-old`));
  if (!oldClient.json?.ok) throw new Error(`six-arg client failed: ${JSON.stringify(oldClient.json)}`);
  if (!bookingStatus(oldId).startsWith('cancelled')) throw new Error('six-arg client did not cancel');
  pass('old_client_compatibility');

  const newId = insertBooking(OTHER_TIME, 'new');
  const newClient = await rpc(supplierJwt, sevenArg([newId], `cert-b-${RUN}-new`, false));
  if (!newClient.json?.ok) throw new Error('seven-arg client failed');
  if (newClient.json?.close_full_departures !== false) throw new Error('new client close flag mismatch');
  pass('new_client_compatibility');

  report.ok = Object.values(report.cases).every((row) => row.ok);
} catch (err) {
  fail('cert_run', err);
  report.ok = false;
} finally {
  try {
    if (listingId) {
      psql(`delete from public.cancellation_requests where booking_id in (select id from public.bookings where listing_id = '${listingId}'::uuid);`);
      psql(`delete from public.supplier_cancellation_batches where actor_user_id in ('${supplierId}'::uuid, '${otherId}'::uuid);`);
      psql(`delete from public.bookings where listing_id = '${listingId}'::uuid;`);
      psql(`delete from public.listings where id = '${listingId}'::uuid;`);
    }
  } catch (cleanupErr) {
    report.errors.push(`cleanup: ${redact(cleanupErr instanceof Error ? cleanupErr.message : cleanupErr)}`);
  }
  await deleteUser(supplierId);
  await deleteUser(otherId);
  await deleteUser(guestId);
  writeFileSync(resolve('scripts/cert-batch-b-cancel-inventory.report.json'), JSON.stringify(report, null, 2));
  console.log(report.ok ? 'BATCH_B_CERT_OK' : 'BATCH_B_CERT_FAILED');
  if (!report.ok) process.exitCode = 1;
}
