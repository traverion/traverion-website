/** Server-to-server cron authentication. Never treat a missing secret as authorized. */

export function bearerToken(req: Request): string {
  const auth = req.headers.get('authorization')?.trim() ?? '';
  return auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
}

export function cronSecretAuthorized(
  req: Request,
  secretNames: string[],
  env: { get(name: string): string | undefined } = Deno.env
): boolean {
  const bearer = bearerToken(req);
  if (!bearer) return false;
  const serviceRole = env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (serviceRole && bearer === serviceRole) return true;
  const candidates = secretNames
    .map((name) => env.get(name)?.trim())
    .filter((value): value is string => Boolean(value && value.length > 0));
  return candidates.some((secret) => secret === bearer);
}

export const FINANCIAL_CRON_SECRET_NAMES = [
  'STRIPE_CONNECT_TRANSFERS_CRON_SECRET',
  'EARNINGS_REFRESH_CRON_SECRET',
  'CRON_SECRET',
  'BOOKING_REMINDER_CRON_SECRET',
] as const;
