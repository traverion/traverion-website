/**
 * Staging deployments must not boot against the production database or a live Stripe key.
 * Credentials stay in the host environment. This module only checks their class and project.
 */

export const PRODUCTION_SUPABASE_PROJECT_REF = 'xcopqllkulxfkpunetbc';
export const STAGING_SUPABASE_PROJECT_REF = 'gedktutbpfwnstcbffsc';

export const STAGING_TRAVELER_HOSTNAME = 'staging.traverion.com';
export const STAGING_PARTNER_HOSTNAME = 'partner.staging.traverion.com';
export const STAGING_ADMIN_HOSTNAME = 'admin.staging.traverion.com';

export type AppSurface = 'traveler' | 'partner' | 'admin';

export function projectRefFromSupabaseUrl(supabaseUrl: string | null | undefined): string | null {
  const raw = String(supabaseUrl ?? '').trim();
  if (!raw) return null;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    const match = /^([a-z0-9]+)\.supabase\.co$/i.exec(host);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function validateDeploymentEnvironment(input: {
  deployment?: string | null;
  supabaseUrl?: string | null;
  publishableKey?: string | null;
  secretKey?: string | null;
}): { ok: true } | { ok: false; error: string } {
  const deployment = String(input.deployment ?? '').trim().toLowerCase();
  if (deployment !== 'staging' && deployment !== 'production') return { ok: true };

  const ref = projectRefFromSupabaseUrl(input.supabaseUrl);
  const url = String(input.supabaseUrl ?? '');
  const publishable = String(input.publishableKey ?? '').trim();
  const secret = String(input.secretKey ?? '').trim();

  if (deployment === 'staging') {
    if (ref !== STAGING_SUPABASE_PROJECT_REF || url.includes(PRODUCTION_SUPABASE_PROJECT_REF)) {
      return { ok: false, error: 'Staging is pointed at a database other than the isolated staging project.' };
    }
    if (publishable.startsWith('pk_live_') || secret.startsWith('sk_live_')) {
      return { ok: false, error: 'Staging cannot use a live Stripe key.' };
    }
    if (publishable && !publishable.startsWith('pk_test_')) {
      return { ok: false, error: 'Staging Stripe publishable key must be a test key.' };
    }
    if (secret && !secret.startsWith('sk_test_')) {
      return { ok: false, error: 'Staging Stripe secret must be a test key.' };
    }
    return { ok: true };
  }

  if (ref !== PRODUCTION_SUPABASE_PROJECT_REF || url.includes(STAGING_SUPABASE_PROJECT_REF)) {
    return { ok: false, error: 'Production is pointed at a database other than the production project.' };
  }
  return { ok: true };
}

export function stagingSurface(deployment: string | null | undefined, surface: string | null | undefined): AppSurface | null {
  if (String(deployment ?? '').trim().toLowerCase() !== 'staging') return null;
  const value = String(surface ?? '').trim().toLowerCase();
  if (value === 'traveler' || value === 'partner' || value === 'admin') return value;
  return null;
}

export function hostIsPartner(hostname: string, deployment?: string | null, surface?: string | null): boolean {
  const host = hostname.toLowerCase();
  if (host === 'partner.traverion.com' || host === STAGING_PARTNER_HOSTNAME) return true;
  return stagingSurface(deployment, surface) === 'partner';
}

export function hostIsAdmin(hostname: string, deployment?: string | null, surface?: string | null): boolean {
  const host = hostname.toLowerCase();
  if (host === 'admin.traverion.com' || host === STAGING_ADMIN_HOSTNAME) return true;
  return stagingSurface(deployment, surface) === 'admin';
}

export function hostIsTravelerMarketing(hostname: string, deployment?: string | null, surface?: string | null): boolean {
  const host = hostname.toLowerCase();
  if (host === 'www.traverion.com' || host === 'traverion.com' || host === STAGING_TRAVELER_HOSTNAME) return true;
  return stagingSurface(deployment, surface) === 'traveler';
}

/** Staff login for a marketing host. A staging hostname never resolves to production admin. */
export function staffLoginUrlForMarketingHost(input: {
  hostname: string;
  deployment?: string | null;
  adminPortalUrl?: string | null;
}): string {
  const host = input.hostname.toLowerCase();
  const deployment = String(input.deployment ?? '').trim().toLowerCase();
  const configured = String(input.adminPortalUrl ?? '').replace(/\/$/, '');
  const stagingHost = host === STAGING_TRAVELER_HOSTNAME || host.endsWith('.staging.traverion.com');
  if (deployment === 'staging' || stagingHost) {
    if (configured.startsWith('https://') && !configured.includes('://admin.traverion.com')) {
      return `${configured}/login`;
    }
    return `https://${STAGING_ADMIN_HOSTNAME}/login`;
  }
  return 'https://admin.traverion.com/login';
}
