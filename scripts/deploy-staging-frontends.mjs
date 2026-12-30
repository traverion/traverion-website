/**
 * Deploy the three staging frontends. Refuses to run until the Vercel CLI is logged in.
 * Does not deploy production and does not print credentials.
 *
 * Required action when this exits 2:
 *   vercel login
 * Approve the browser prompt for the Traverion Vercel account, then run this script again.
 */
import { spawnSync } from 'node:child_process';
import { loadCertEnv } from './cert-rental-target-guard.mjs';

const SURFACES = [
  { name: 'traverion-staging-traveler', surface: 'traveler', host: 'staging.traverion.com' },
  { name: 'traverion-staging-partner', surface: 'partner', host: 'partner.staging.traverion.com' },
  { name: 'traverion-staging-admin', surface: 'admin', host: 'admin.staging.traverion.com' },
];

const who = spawnSync('vercel', ['whoami'], { encoding: 'utf8' });
const identity = `${who.stdout || ''}${who.stderr || ''}`;
if (who.status !== 0 || /not authorized/i.test(identity)) {
  console.error('Vercel CLI is not logged in.');
  console.error('Run: vercel login');
  console.error('Approve the browser device prompt for the Traverion Vercel account, then run: node scripts/deploy-staging-frontends.mjs');
  console.error('That creates three projects and attaches:');
  for (const surface of SURFACES) console.error(`  ${surface.name} → ${surface.host}`);
  process.exit(2);
}

const env = loadCertEnv();
const anon = env.CERT_SUPABASE_ANON_KEY || '';
const publishable = env.VITE_STRIPE_PUBLISHABLE_KEY || env.CERT_STRIPE_PUBLISHABLE_KEY || '';
const mapsKey = (env.VITE_GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
if (!anon || !publishable.startsWith('pk_test_')) {
  console.error('Staging anon key or pk_test publishable key is missing from the local cert env. Nothing was deployed.');
  process.exit(1);
}
if (String(env.CERT_SUPABASE_URL || '').includes('xcopqllkulxfkpunetbc')) {
  console.error('Refusing to deploy: cert Supabase URL is production.');
  process.exit(1);
}

function run(args, extraEnv) {
  const result = spawnSync('vercel', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  const text = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (result.status !== 0) {
    throw new Error(text.replace(/pk_test_\w+/g, '[publishable]').replace(/eyJ[\w.-]+/g, '[jwt]').slice(0, 500));
  }
  return text;
}

for (const surface of SURFACES) {
  run(['link', '--yes', '--project', surface.name]);
  const pairs = {
    VITE_DEPLOYMENT_ENV: 'staging',
    VITE_APP_SURFACE: surface.surface,
    VITE_SUPABASE_URL: 'https://gedktutbpfwnstcbffsc.supabase.co',
    VITE_SUPABASE_ANON_KEY: anon,
    VITE_STRIPE_PUBLISHABLE_KEY: publishable,
    VITE_SITE_URL: 'https://staging.traverion.com',
    VITE_PARTNER_PORTAL_URL: 'https://partner.staging.traverion.com',
    VITE_ADMIN_PORTAL_URL: 'https://admin.staging.traverion.com',
  };
  if (mapsKey) pairs.VITE_GOOGLE_MAPS_API_KEY = mapsKey;
  for (const [key, value] of Object.entries(pairs)) {
    const set = spawnSync('vercel', ['env', 'add', key, 'production', '--force'], {
      input: value,
      encoding: 'utf8',
    });
    if (set.status !== 0 && !/already exists/i.test(`${set.stdout}${set.stderr}`)) {
      throw new Error(`env ${key} for ${surface.name} was not saved`);
    }
  }
  run(['--prod', '--yes'], {
    VITE_DEPLOYMENT_ENV: 'staging',
    VITE_APP_SURFACE: surface.surface,
    VITE_SUPABASE_URL: 'https://gedktutbpfwnstcbffsc.supabase.co',
    VITE_SUPABASE_ANON_KEY: anon,
    VITE_STRIPE_PUBLISHABLE_KEY: publishable,
    ...(mapsKey ? { VITE_GOOGLE_MAPS_API_KEY: mapsKey } : {}),
  });
  console.log(`deployed ${surface.name} for ${surface.host}`);
}
