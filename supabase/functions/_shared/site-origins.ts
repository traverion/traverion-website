/** Staging and production site origins for Edge Function emails and redirects. */

function trimOrigin(value: string | undefined | null): string {
  return (value ?? '').trim().replace(/\/$/, '');
}

export function travelerSiteOrigin(): string {
  return trimOrigin(Deno.env.get('PUBLIC_SITE_URL')) || 'https://www.traverion.com';
}

export function partnerSiteOrigin(): string {
  const partner = trimOrigin(Deno.env.get('PARTNER_PORTAL_URL'));
  if (partner) return partner.replace(/\/partner$/, '');
  try {
    const host = new URL(travelerSiteOrigin()).hostname;
    if (host === 'staging.traverion.com') return 'https://partner.staging.traverion.com';
  } catch {
    /* keep production fallback */
  }
  return 'https://partner.traverion.com';
}
