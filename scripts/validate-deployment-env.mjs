/**
 * Fail a staging build before Vite runs if the database or Stripe key is production.
 * Reads the process environment only. Does not print secret values.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PRODUCTION_REF = 'xcopqllkulxfkpunetbc';
const STAGING_REF = 'gedktutbpfwnstcbffsc';

function load(name) {
  try {
    for (const line of readFileSync(resolve(name), 'utf8').split('\n')) {
      if (!line.includes('=') || line.trim().startsWith('#')) continue;
      const i = line.indexOf('=');
      const key = line.slice(0, i).trim();
      if (!process.env[key]) process.env[key] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  } catch {
    /* optional file */
  }
}

load('.env.staging');
load('.local/rental-cert-staging.env');

const deployment = (process.env.VITE_DEPLOYMENT_ENV || '').trim().toLowerCase();
const url = process.env.VITE_SUPABASE_URL || process.env.CERT_SUPABASE_URL || '';
const publishable = process.env.VITE_STRIPE_PUBLISHABLE_KEY || '';
const secret = process.env.CERT_STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY || '';
const surface = (process.env.VITE_APP_SURFACE || '').trim().toLowerCase();

if (deployment !== 'staging') {
  console.error('VITE_DEPLOYMENT_ENV must be staging');
  process.exit(1);
}
if (!['traveler', 'partner', 'admin'].includes(surface)) {
  console.error('VITE_APP_SURFACE must be traveler, partner, or admin');
  process.exit(1);
}
if (!url.includes(STAGING_REF) || url.includes(PRODUCTION_REF)) {
  console.error('Staging build refused: Supabase URL is not the isolated staging project');
  process.exit(1);
}
if (publishable.startsWith('pk_live_') || secret.startsWith('sk_live_')) {
  console.error('Staging build refused: live Stripe key');
  process.exit(1);
}
if (publishable && !publishable.startsWith('pk_test_')) {
  console.error('Staging build refused: Stripe publishable key is not a test key');
  process.exit(1);
}
console.log(`staging ${surface} environment accepted`);
