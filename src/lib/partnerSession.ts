/**
 * Partner session decisions that do not touch the network.
 * A stored refresh token is not a signed-out session, and a transport
 * failure is not a revoked session.
 */

export type StoredPartnerSession = {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  user?: { id?: string } | null;
};

export type StoredSessionPhase = 'none' | 'current' | 'refreshable' | 'unusable';

/** Access tokens inside this window are refreshed before the workspace mounts. */
export const PARTNER_ACCESS_TOKEN_SKEW_MS = 60_000;

export function storedSessionPhase(
  session: StoredPartnerSession | null | undefined,
  now = Date.now()
): StoredSessionPhase {
  const token = session?.access_token?.trim() ?? '';
  const userId = session?.user?.id?.trim() ?? '';
  if (!token || !userId) return 'none';
  const expiresAt = session?.expires_at;
  const expiresMs = typeof expiresAt === 'number' && Number.isFinite(expiresAt) ? expiresAt * 1000 : 0;
  if (expiresMs > now + PARTNER_ACCESS_TOKEN_SKEW_MS) return 'current';
  if ((session?.refresh_token ?? '').trim()) return 'refreshable';
  return 'unusable';
}

export type PartnerAuthFailure = 'invalid_session' | 'transient';

function errorText(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) return `${error.name} ${error.message}`;
  if (typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown; name?: unknown };
    return [record.name, record.code, record.message].filter((part) => typeof part === 'string').join(' ');
  }
  return '';
}

function errorStatus(error: unknown): number {
  if (!error || typeof error !== 'object' || !('status' in error)) return 0;
  const status = Number((error as { status?: unknown }).status);
  return Number.isFinite(status) ? status : 0;
}

const INVALID_SESSION = /invalid_grant|invalid refresh|refresh token not found|refresh_token_not_found|session not found|session_not_found|session from session_id|user not found|user_not_found|revoked|bad_jwt|invalid claim|jwt expired/i;

/**
 * Revoked and rejected credentials go to login.
 * Timeouts, lock waits, and 5xx stay on the device so a reload can continue.
 */
export function classifyPartnerAuthError(error: unknown): PartnerAuthFailure {
  const text = errorText(error);
  const status = errorStatus(error);
  if (/abort|timed out|timeout|failed to fetch|network|load failed|auth-lock|econn|offline/i.test(text)) {
    return 'transient';
  }
  if (status >= 500 || status === 0 && /fetch|network|timeout/i.test(text)) return 'transient';
  if (INVALID_SESSION.test(text)) return 'invalid_session';
  if (status === 401 || status === 403) return 'invalid_session';
  if (status === 400 && /refresh|session|token|grant/i.test(text)) return 'invalid_session';
  return 'transient';
}

export function partnerRecoveryOrMarketing(pathname: string, hostname: string): boolean {
  const path = pathname.replace(/\/$/, '') || '/';
  if (path === '/email-verified' || path === '/reset-password') return true;
  const marketing =
    path === '/termsofservice' ||
    path === '/privacypolicy' ||
    path === '/legalnotice' ||
    path === '/cookiespolicy' ||
    path === '/contact';
  if (!marketing) return false;
  if (hostname === 'partner.traverion.com') return true;
  if (path === '/contact') return false;
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

/** Read the Supabase auth record without starting a refresh. */
export function readStoredSupabaseSession(): StoredPartnerSession | null {
  if (typeof window === 'undefined') return null;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith('sb-') || !key.includes('auth-token')) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredPartnerSession & {
        currentSession?: StoredPartnerSession;
        session?: StoredPartnerSession;
      };
      const session = parsed.currentSession ?? parsed.session ?? parsed;
      if (session?.access_token && session.user?.id) return session;
    }
  } catch {
    return null;
  }
  return null;
}
