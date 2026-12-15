import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured, SUPABASE_AUTH_INIT_DEADLINE_MS } from '../lib/supabase';
import { clearSupabaseAuthStorage } from '../lib/clearSupabaseAuthStorage';
import {
  classifyPartnerAuthError,
  readStoredSupabaseSession,
  storedSessionPhase,
} from '../lib/partnerSession';
import { loadSupabaseSession } from '../lib/supabaseSession';

export type SupplierUser = User | { id: string; email?: string };

/** hydrating: stored access token is still valid and the client is attaching it. */
export type PartnerAuthStatus = 'anonymous' | 'hydrating' | 'refreshing' | 'authenticated' | 'transient';

type SupplierAuthContextValue = {
  user: SupplierUser | null;
  loading: boolean;
  status: PartnerAuthStatus;
  signOut: () => Promise<void>;
  retry: () => void;
  isSupabase: boolean;
};

const SupplierAuthContext = createContext<SupplierAuthContextValue | null>(null);

function initialStatus(): PartnerAuthStatus {
  if (!isSupabaseConfigured()) return 'anonymous';
  const phase = storedSessionPhase(readStoredSupabaseSession());
  if (phase === 'current') return 'hydrating';
  if (phase === 'refreshable') return 'refreshing';
  return 'anonymous';
}

export function SupplierAuthProvider({ children }: { children: React.ReactNode }) {
  const isSupabase = isSupabaseConfigured();
  const [status, setStatus] = useState<PartnerAuthStatus>(initialStatus);
  const [user, setUser] = useState<SupplierUser | null>(null);
  const generation = useRef(0);
  const logoutRef = useRef(false);
  const bootstrapped = useRef(false);

  const applyLoadedSession = useCallback((sessionUser: User | null, error: unknown | null, gen: number) => {
    if (gen !== generation.current || logoutRef.current) return;
    if (sessionUser) {
      setUser((prev) => (prev?.id === sessionUser.id ? prev : sessionUser));
      setStatus('authenticated');
      return;
    }
    const phase = storedSessionPhase(readStoredSupabaseSession());
    const failure = error ? classifyPartnerAuthError(error) : null;
    if (failure === 'invalid_session') {
      clearSupabaseAuthStorage();
      setUser(null);
      setStatus('anonymous');
      return;
    }
    if (failure === 'transient' && (phase === 'current' || phase === 'refreshable')) {
      setStatus('transient');
      return;
    }
    if (!error && (phase === 'current' || phase === 'refreshable')) {
      // The client returned an empty session without rejecting the stored token.
      setStatus('transient');
      return;
    }
    setUser(null);
    setStatus('anonymous');
  }, []);

  const giveUpWaiting = useCallback((gen: number) => {
    if (gen !== generation.current || logoutRef.current) return;
    setStatus((current) => {
      if (current !== 'hydrating' && current !== 'refreshing') return current;
      const phase = storedSessionPhase(readStoredSupabaseSession());
      // The auth host did not answer. Keep the saved session and say so.
      return phase === 'current' || phase === 'refreshable' ? 'transient' : 'anonymous';
    });
  }, []);

  useEffect(() => {
    if (!isSupabase || !supabase) {
      setUser(null);
      setStatus('anonymous');
      return;
    }
    let cancelled = false;
    const gen = generation.current;
    const deadline = window.setTimeout(() => giveUpWaiting(gen), SUPABASE_AUTH_INIT_DEADLINE_MS);
    void loadSupabaseSession().then(({ session, error }) => {
      bootstrapped.current = true;
      window.clearTimeout(deadline);
      if (cancelled) return;
      applyLoadedSession(session?.user ?? null, error, gen);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      const next = session?.user ?? null;
      if (event === 'SIGNED_IN' && next) {
        logoutRef.current = false;
        generation.current += 1;
        setUser(next);
        setStatus('authenticated');
        return;
      }
      if (!bootstrapped.current || logoutRef.current) return;
      if (event === 'TOKEN_REFRESHED' && next) {
        setUser((prev) => (prev?.id === next.id ? prev : next));
        setStatus('authenticated');
        return;
      }
      if (event === 'SIGNED_OUT') {
        const phase = storedSessionPhase(readStoredSupabaseSession());
        if (phase === 'current' || phase === 'refreshable') {
          setStatus('transient');
          return;
        }
        setUser(null);
        setStatus('anonymous');
        return;
      }
      if (next) {
        setUser((prev) => (prev?.id === next.id ? prev : next));
        setStatus('authenticated');
        return;
      }
    });
    return () => {
      cancelled = true;
      window.clearTimeout(deadline);
      subscription.unsubscribe();
    };
  }, [applyLoadedSession, giveUpWaiting, isSupabase]);

  const retry = useCallback(() => {
    if (logoutRef.current) return;
    const phase = storedSessionPhase(readStoredSupabaseSession());
    setStatus(phase === 'refreshable' ? 'refreshing' : 'hydrating');
    const gen = generation.current;
    const deadline = window.setTimeout(() => giveUpWaiting(gen), SUPABASE_AUTH_INIT_DEADLINE_MS);
    void loadSupabaseSession().then(({ session, error }) => {
      window.clearTimeout(deadline);
      applyLoadedSession(session?.user ?? null, error, gen);
    });
  }, [applyLoadedSession, giveUpWaiting]);

  const signOut = useCallback(async () => {
    logoutRef.current = true;
    generation.current += 1;
    setUser(null);
    setStatus('anonymous');
    if (isSupabase && supabase) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        /* still clear storage below */
      }
      clearSupabaseAuthStorage();
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        /* already cleared */
      }
    } else {
      localStorage.removeItem('supplier_authenticated');
    }
  }, [isSupabase]);

  const value: SupplierAuthContextValue = {
    user,
    loading: status === 'hydrating' || status === 'refreshing',
    status,
    signOut,
    retry,
    isSupabase,
  };

  return <SupplierAuthContext.Provider value={value}>{children}</SupplierAuthContext.Provider>;
}

export function useSupplierAuth(): SupplierAuthContextValue {
  const ctx = useContext(SupplierAuthContext);
  if (!ctx) throw new Error('useSupplierAuth must be used within SupplierAuthProvider');
  return ctx;
}
