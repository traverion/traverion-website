/** Set when a partner load gives up, so the next document cannot restore the hung token. */
export const PARTNER_AUTH_ABANDON_KEY = 'traverion_partner_auth_abandoned';

/** How long a partner skeleton may stay up before sign-in is opened. */
export const PARTNER_AUTH_GIVE_UP_MS = 12_000;

/**
 * Drop the stored session and remember that this tab gave up.
 * The following page clears storage again so a late token refresh cannot sign the user back in.
 */
export function markPartnerAuthAbandoned(): void {
  try {
    sessionStorage.setItem(PARTNER_AUTH_ABANDON_KEY, '1');
  } catch {
    /* private mode */
  }
  clearSupabaseAuthStorage();
}

export function leaveStuckPartnerSession(): void {
  markPartnerAuthAbandoned();
  const next = '/login?session=reset';
  if (`${window.location.pathname}${window.location.search}` === next) {
    window.location.reload();
    return;
  }
  window.location.replace(next);
}

/**
 * True when this load should ignore any stored partner session.
 * Clears the flag and the token so a refresh that finished after give-up cannot bounce back into the skeleton.
 */
export function consumeAbandonedPartnerSession(): boolean {
  if (typeof window === 'undefined') return false;
  let abandoned = false;
  try {
    abandoned = sessionStorage.getItem(PARTNER_AUTH_ABANDON_KEY) === '1';
    if (abandoned) sessionStorage.removeItem(PARTNER_AUTH_ABANDON_KEY);
  } catch {
    abandoned = false;
  }
  let resetQuery = false;
  try {
    const url = new URL(window.location.href);
    resetQuery = url.searchParams.get('session') === 'reset';
    if (resetQuery) {
      url.searchParams.delete('session');
      const next = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState({}, '', next);
    }
  } catch {
    resetQuery = false;
  }
  if (!abandoned && !resetQuery) return false;
  clearSupabaseAuthStorage();
  return true;
}

/** Drop persisted Supabase session keys so partner/traveler logout cannot bounce on a stale token. */
export function clearSupabaseAuthStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k) keys.push(k);
    }
    for (const k of keys) {
      if (k.startsWith('sb-') && k.includes('auth-token')) {
        window.localStorage.removeItem(k);
      }
    }
  } catch {
    /* private mode */
  }
}
