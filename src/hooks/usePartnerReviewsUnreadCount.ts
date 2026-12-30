import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fetchSupplierUnreadReviewCount } from '../data/supabase-reviews';
import { PARTNER_REVIEWS_UNREAD_EVENT } from '../lib/partner-reviews-unread';

const REFRESH_DEBOUNCE_MS = 180;
const FALLBACK_POLL_MS = 20_000;

/**
 * Live unread Reviews count for partner chrome.
 * Realtime review inserts, local read events, and a short poll keep the badge
 * current across sessions.
 */
export function usePartnerReviewsUnreadCount(
  supplierId: string | undefined,
  enabled: boolean
): number {
  const [count, setCount] = useState(0);
  const genRef = useRef(0);

  useEffect(() => {
    if (!enabled || !supplierId) {
      setCount(0);
      return;
    }

    let cancelled = false;
    let debounceId = 0;
    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    let authSub: { unsubscribe: () => void } | null = null;

    const refresh = async () => {
      const gen = ++genRef.current;
      try {
        const next = await fetchSupplierUnreadReviewCount(supplierId);
        if (cancelled || gen !== genRef.current) return;
        setCount(next);
      } catch {
        // Keep the last successful count. A blip must not look like zero unread.
      }
    };

    const scheduleRefresh = () => {
      window.clearTimeout(debounceId);
      debounceId = window.setTimeout(() => {
        void refresh();
      }, REFRESH_DEBOUNCE_MS);
    };

    void refresh();

    window.addEventListener(PARTNER_REVIEWS_UNREAD_EVENT, scheduleRefresh);

    const onVis = () => {
      if (document.visibilityState === 'visible') scheduleRefresh();
    };
    document.addEventListener('visibilitychange', onVis);

    const pollId = window.setInterval(() => {
      void refresh();
    }, FALLBACK_POLL_MS);

    const client = supabase;
    const startRealtime = async () => {
      if (!client) return;
      const { data } = await client.auth.getSession();
      if (cancelled) return;
      const token = data.session?.access_token;
      if (token) client.realtime.setAuth(token);
      const { data: auth } = client.auth.onAuthStateChange((_event, session) => {
        if (session?.access_token) client.realtime.setAuth(session.access_token);
      });
      authSub = auth.subscription;
      if (cancelled) {
        authSub.unsubscribe();
        return;
      }
      channel = client
        .channel(`partner-reviews-unread-${supplierId}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reviews' }, () => {
          scheduleRefresh();
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'reviews' }, () => {
          scheduleRefresh();
        })
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'supplier_review_reads' },
          () => {
            scheduleRefresh();
          }
        )
        .subscribe();
    };

    void startRealtime();

    return () => {
      cancelled = true;
      window.clearTimeout(debounceId);
      window.clearInterval(pollId);
      window.removeEventListener(PARTNER_REVIEWS_UNREAD_EVENT, scheduleRefresh);
      document.removeEventListener('visibilitychange', onVis);
      authSub?.unsubscribe();
      if (client && channel) void client.removeChannel(channel);
    };
  }, [enabled, supplierId]);

  return count;
}
