import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

export type LoadedSupabaseSession = {
  session: Session | null;
  error: unknown | null;
};

let inflight: Promise<LoadedSupabaseSession> | null = null;

/**
 * One in-flight session read for the whole page.
 * Partner and traveler providers both need the session; a second
 * `getSession()` waits on the same auth lock and looks like a hung workspace.
 */
export function loadSupabaseSession(): Promise<LoadedSupabaseSession> {
  if (!supabase) return Promise.resolve({ session: null, error: null });
  if (!inflight) {
    inflight = supabase.auth
      .getSession()
      .then(({ data, error }) => ({ session: data.session ?? null, error: error ?? null }))
      .catch((error: unknown) => ({ session: null, error }))
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
