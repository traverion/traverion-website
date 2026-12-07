import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { User } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  clearSupabaseAuthStorage,
  consumeAbandonedPartnerSession,
  leaveStuckPartnerSession,
  PARTNER_AUTH_GIVE_UP_MS,
} from '../lib/clearSupabaseAuthStorage';

export type SupplierUser = User | { id: string; email?: string };

type SupplierAuthContextValue = {
  user: SupplierUser | null;
  loading: boolean;
  signOut: () => Promise<void>;
  isSupabase: boolean;
};

const SupplierAuthContext = createContext<SupplierAuthContextValue | null>(null);

export function SupplierAuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SupplierUser | null>(null);
  const [loading, setLoading] = useState(true);
  const isSupabase = isSupabaseConfigured();
  const abandonedRef = useRef(false);

  useEffect(() => {
    if (consumeAbandonedPartnerSession()) {
      setUser(null);
      setLoading(false);
    }
    if (!isSupabase) {
      localStorage.removeItem('supplier_authenticated');
      setUser(null);
      setLoading(false);
      return;
    }
    if (!supabase) {
      setLoading(false);
      return;
    }
    // A hung refresh must not stay on the skeleton, and it must not be treated as
    // "signed out" while the token is still stored — that sends /partner to /login
    // and the late session sends it back.
    const giveUp = window.setTimeout(() => {
      if (abandonedRef.current) return;
      abandonedRef.current = true;
      setUser(null);
      setLoading(false);
      leaveStuckPartnerSession();
    }, PARTNER_AUTH_GIVE_UP_MS);
    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        if (abandonedRef.current) return;
        window.clearTimeout(giveUp);
        setUser(session?.user ?? null);
      })
      .catch(() => {
        if (abandonedRef.current) return;
        setUser(null);
      })
      .finally(() => {
        if (abandonedRef.current) return;
        window.clearTimeout(giveUp);
        setLoading(false);
      });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (abandonedRef.current) return;
      const next = session?.user ?? null;
      // Token refresh on tab focus creates a new User object reference; keeping the prior reference
      // avoids re-running every partner effect that depends on `user` (listings/dashboard refetch "refresh").
      if (event === 'TOKEN_REFRESHED' && next) {
        setUser((prev) => (prev?.id === next.id ? prev : next));
        return;
      }
      setUser(next);
    });
    return () => {
      window.clearTimeout(giveUp);
      subscription.unsubscribe();
    };
  }, [isSupabase]);

  const signOut = useCallback(async () => {
    setUser(null);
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
    loading,
    signOut,
    isSupabase,
  };

  return (
    <SupplierAuthContext.Provider value={value}>
      {children}
    </SupplierAuthContext.Provider>
  );
}

export function useSupplierAuth(): SupplierAuthContextValue {
  const ctx = useContext(SupplierAuthContext);
  if (!ctx) throw new Error('useSupplierAuth must be used within SupplierAuthProvider');
  return ctx;
}
