/**
 * Resolve Stripe Checkout success/cancel base URL.
 * Prefer an allowlisted client `returnOrigin` (local Vite) over PUBLIC_SITE_URL
 * so sandbox checkouts started on localhost return to localhost, not production.
 * Keep in sync with src/lib/checkout-paths.ts resolveCheckoutSiteUrl.
 */

const HOSTED_CHECKOUT_ORIGINS = new Set([
  'https://staging.traverion.com',
  'https://www.traverion.com',
  'https://traverion.com',
]);

const DEFAULT_LOCAL_CHECKOUT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
] as const;

/** Local Vite/preview may bind any port — never hardcode a single localhost port. */
export function isLoopbackHttpCheckoutOrigin(origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

export function resolveCheckoutSiteUrl(opts: {
  publicSiteUrl: string;
  returnOrigin?: string | null;
  requestOrigin?: string | null;
  extraAllowedOrigins?: string[];
}): string {
  let fallback = String(opts.publicSiteUrl ?? '')
    .trim()
    .replace(/\/$/, '');
  const requestOrigin = String(opts.requestOrigin ?? '')
    .trim()
    .replace(/\/$/, '');
  if (HOSTED_CHECKOUT_ORIGINS.has(requestOrigin) && (!fallback || isLoopbackHttpCheckoutOrigin(fallback))) {
    fallback = requestOrigin;
  }
  if (!fallback) return 'http://localhost:5173';

  const allowed = new Set<string>([
    fallback,
    ...DEFAULT_LOCAL_CHECKOUT_ORIGINS,
    ...(opts.extraAllowedOrigins ?? [])
      .map((o) => String(o ?? '').trim().replace(/\/$/, ''))
      .filter(Boolean),
  ]);

  const raw = String(opts.returnOrigin ?? '')
    .trim()
    .replace(/\/$/, '');
  if (!raw) return fallback;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return fallback;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
  if (parsed.username || parsed.password) return fallback;
  if (parsed.search || parsed.hash) return fallback;
  if (parsed.pathname !== '/' && parsed.pathname !== '') return fallback;

  const origin = `${parsed.protocol}//${parsed.host}`;
  const hostedFallback = fallback.startsWith('https://') && !isLoopbackHttpCheckoutOrigin(fallback);
  if (hostedFallback && isLoopbackHttpCheckoutOrigin(origin)) return fallback;
  if (
    allowed.has(origin) ||
    HOSTED_CHECKOUT_ORIGINS.has(origin) ||
    (!hostedFallback && isLoopbackHttpCheckoutOrigin(origin))
  ) {
    return origin;
  }
  return fallback;
}
