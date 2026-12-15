import type { AuthError, Session, User } from '@supabase/supabase-js';
import { createPartnerSignupClient, supabase } from './supabase';

export type PartnerSignUpResult = {
  data: { user: User | null; session: Session | null };
  error: AuthError | null;
};

const inflight = new Map<string, Promise<PartnerSignUpResult>>();

/** One signup request per email. A retry joins it instead of opening a second account. */
export function shareInflight<T>(bucket: Map<string, Promise<T>>, key: string, start: () => Promise<T>): Promise<T> {
  const current = bucket.get(key);
  if (current) return current;
  let promise: Promise<T>;
  promise = start().finally(() => {
    if (bucket.get(key) === promise) bucket.delete(key);
  });
  bucket.set(key, promise);
  return promise;
}

/**
 * Partner registration. The shared client aborts every call at 12s, which is
 * shorter than Auth needs while the database is slow, and that abort does not
 * tell us whether the login was saved. This call waits 25s on its own client.
 */
export function partnerSignUpOnce(input: {
  email: string;
  password: string;
  emailRedirectTo: string;
  data: Record<string, string>;
}): Promise<PartnerSignUpResult> {
  const email = input.email.trim().toLowerCase();
  return shareInflight(inflight, email, async () => {
    const client = createPartnerSignupClient();
    if (!client) {
      throw new Error('ACCOUNT_SERVICE_TIMEOUT');
    }
    const { data, error } = await client.auth.signUp({
      email,
      password: input.password,
      options: {
        emailRedirectTo: input.emailRedirectTo,
        data: input.data,
      },
    });
    if (data.session && supabase) {
      // The signup client does not persist. Hand the session to the app client
      // so the profile write uses this login. A failure here does not mean the
      // Auth user is missing.
      try {
        await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
      } catch {
        /* the signup result is still returned */
      }
    }
    return {
      data: { user: data.user, session: data.session },
      error,
    };
  });
}
