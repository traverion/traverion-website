import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * A stalled PostgREST call must not hold a pool slot, or the home catalog and
 * My bookings, on a skeleton. Authenticated statements are capped at 8s; this
 * client deadline is only a backstop when the HTTP response never arrives.
 */
export const SUPABASE_FETCH_TIMEOUT_MS = 12_000;

/**
 * supabase-js asks for the auth lock with no timeout (`-1`). Another tab that
 * still holds the lock leaves `getSession()` pending. Wait until a stalled
 * holder should have hit the fetch deadline, then continue once. Starting a
 * second refresh while the holder is still inside the request duplicates token
 * refreshes.
 */
export const SUPABASE_AUTH_LOCK_MS = SUPABASE_FETCH_TIMEOUT_MS + 500;

/** Skeleton must clear even when session restoration never settles. */
export const SUPABASE_AUTH_INIT_DEADLINE_MS = SUPABASE_FETCH_TIMEOUT_MS + 2_000;

function isIllegalLockInvocation(err: unknown): boolean {
  return err instanceof TypeError && /illegal invocation/i.test(err.message);
}

function isAbandonedAuthLock(err: unknown): boolean {
  return err instanceof Error && err.message === 'auth-lock-abandoned';
}

export async function supabaseAuthLock<R>(
  name: string,
  _acquireTimeout: number,
  fn: () => Promise<R>
): Promise<R> {
  // Call request as a method. Detaching it (`const request = locks.request`) throws
  // "Illegal invocation" and leaves password reset stuck on “Verifying”.
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return fn();

  const abort = new AbortController();
  // One refresh if the lock wait and the lock callback both try to run `fn`.
  let pending: Promise<R> | null = null;
  const once = () => {
    if (!pending) pending = Promise.resolve().then(fn);
    return pending;
  };

  const timer = setTimeout(() => {
    if (!pending) abort.abort();
  }, SUPABASE_AUTH_LOCK_MS);

  let rejectAbandoned: (err: Error) => void = () => {};
  const abandoned = new Promise<never>((_, reject) => {
    rejectAbandoned = reject;
  });
  const abandonTimer = setTimeout(() => {
    rejectAbandoned(new Error('auth-lock-abandoned'));
  }, SUPABASE_AUTH_LOCK_MS + 250);

  let run: Promise<R>;
  try {
    run = locks.request(name, { mode: 'exclusive', signal: abort.signal }, async () => {
      clearTimeout(timer);
      clearTimeout(abandonTimer);
      return once();
    });
  } catch (err) {
    clearTimeout(timer);
    clearTimeout(abandonTimer);
    if (isIllegalLockInvocation(err)) return once();
    throw err;
  }

  try {
    return await Promise.race([run, abandoned]);
  } catch (err) {
    if (abort.signal.aborted || isAbandonedAuthLock(err) || isIllegalLockInvocation(err)) return once();
    throw err;
  } finally {
    clearTimeout(timer);
    clearTimeout(abandonTimer);
  }
}

export function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs: number = SUPABASE_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const parent = init?.signal;
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener('abort', () => controller.abort(), { once: true });

  // Abort alone does not settle when the browser ignores the signal. A deadline
  // still rejects so auth restoration and PostgREST cannot pin a loading screen.
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new DOMException(`Supabase request timed out after ${timeoutMs}ms`, 'AbortError'));
    }, timeoutMs);
    fetch(input, { ...init, signal: controller.signal }).then(
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const supabase =
  url && anonKey
    ? createClient(url, anonKey, {
        global: { fetch: fetchWithTimeout },
        auth: { lock: supabaseAuthLock },
      })
    : null;

/** Signup waits longer than a catalog read, and must not take the shared auth lock. */
export const PARTNER_SIGNUP_FETCH_MS = 25_000;

export function createPartnerSignupClient() {
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    global: {
      fetch: (input, init) => fetchWithTimeout(input, init, PARTNER_SIGNUP_FETCH_MS),
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'sb-partner-signup-attempt',
      lock: async <R,>(_name: string, _acquireTimeout: number, fn: () => Promise<R>) => fn(),
    },
  });
}

export const isSupabaseConfigured = (): boolean => !!supabase;
