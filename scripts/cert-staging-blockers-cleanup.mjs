import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadCertEnv, resolveCertTarget } from './cert-rental-target-guard.mjs';

const env = loadCertEnv();
const target = resolveCertTarget(env);
const ui = JSON.parse(readFileSync('.local/cert-blockers-ui.json', 'utf8'));
const emails = [ui.guestEmail, ui.supplierEmail, `cert-block-stranger-${ui.runId}@example.com`];
const list = emails.map((email) => `'${email.replace(/'/g, '')}'`).join(',');

function sql(statement) {
  const result = spawnSync('/opt/homebrew/bin/psql', [target.databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', statement], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error((result.stderr || 'sql failed').slice(0, 300));
  return result.stdout.trim();
}

const ids = sql(`select id::text from auth.users where email in (${list})`).split('\n').filter(Boolean);
let listings = 0;
if (ids.length) {
  const idList = ids.map((id) => `'${id}'`).join(',');
  const bookingIds = `(select b.id from public.bookings b where b.listing_id in (select id from public.listings where supplier_id in (${idList}) and title like 'CERT block %'))`;
  sql(`delete from public.supplier_payout_period_items where booking_id in ${bookingIds}`);
  sql(`delete from public.supplier_earning_items where booking_id in ${bookingIds}`);
  sql(`delete from public.booking_commercial_snapshots where booking_id in ${bookingIds}`);
  sql(`delete from public.bookings where id in ${bookingIds}`);
  const removed = sql(`delete from public.listings where supplier_id in (${idList}) and title like 'CERT block %' returning id::text`);
  listings = removed ? removed.split('\n').filter(Boolean).length : 0;
  sql(`delete from public.supplier_payout_periods where supplier_id in (${idList})`);
  sql(`delete from public.supplier_commercial_terms where supplier_id in (${idList})`);
  sql(`delete from public.supplier_profiles where id in (${idList})`);
}
const headers = { Authorization: `Bearer ${env.CERT_SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.CERT_SUPABASE_SERVICE_ROLE_KEY };
let deleted = 0;
for (const id of ids) {
  const del = await fetch(`${target.supabaseUrl}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers });
  if (!del.ok) throw new Error(`user delete ${del.status}`);
  deleted += 1;
}
console.log(JSON.stringify({ users: deleted, listings }));
