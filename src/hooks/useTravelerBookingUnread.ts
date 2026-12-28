import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fetchTravelerUnreadMessageCounts } from '../data/traveler-booking-unread';

const REFRESH_DEBOUNCE_MS = 180;
const FALLBACK_POLL_MS = 20_000;

export const TRAVELER_BOOKING_UNREAD_EVENT = 'traverion:traveler-booking-unread';

export function notifyTravelerBookingUnreadChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(TRAVELER_BOOKING_UNREAD_EVENT));
}

/** Live unread inbound message counts for My bookings cards and the Messages tab. */
export function useTravelerBookingUnread(
  bookingIds: string[],
  enabled: boolean
): {
  unreadByBooking: Record<string, number>;
  clearBookingUnread: (bookingId: string) => void;
} {
  const [unreadByBooking, setUnreadByBooking] = useState<Record<string, number>>({});
  const idsKey = bookingIds.join(',');
  const genRef = useRef(0);

  const clearBookingUnread = useCallback((bookingId: string) => {
    setUnreadByBooking((prev) => {
      if (!prev[bookingId]) return prev;
      const next = { ...prev };
      delete next[bookingId];
      return next;
    });
  }, []);

  useEffect(() => {
    const ids = idsKey ? idsKey.split(',') : [];
    if (!enabled || ids.length === 0) {
      setUnreadByBooking({});
      return;
    }

    let cancelled = false;
    let debounceId = 0;
    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    let authSub: { unsubscribe: () => void } | null = null;

    const refresh = async () => {
      const gen = ++genRef.current;
      try {
        const counts = await fetchTravelerUnreadMessageCounts(ids);
        if (cancelled || gen !== genRef.current) return;
        const next: Record<string, number> = {};
        for (const [bookingId, count] of counts) {
          if (count > 0) next[bookingId] = count;
        }
        setUnreadByBooking(next);
      } catch {
        // Keep the last successful counts. A blip must not look like zero unread.
      }
    };

    const scheduleRefresh = () => {
      window.clearTimeout(debounceId);
      debounceId = window.setTimeout(() => {
        void refresh();
      }, REFRESH_DEBOUNCE_MS);
    };

    void refresh();
    window.addEventListener(TRAVELER_BOOKING_UNREAD_EVENT, scheduleRefresh);
    const onVis = () => {
      if (document.visibilityState === 'visible') scheduleRefresh();
    };
    document.addEventListener('visibilitychange', onVis);
    const pollId = window.setInterval(() => {
      void refresh();
    }, FALLBACK_POLL_MS);

    const startRealtime = async () => {
      const client = supabase;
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
        .channel(`traveler-booking-unread-${idsKey.slice(0, 48)}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'booking_messages' },
          () => scheduleRefresh()
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'booking_messages' },
          () => scheduleRefresh()
        )
        .subscribe();
    };
    void startRealtime();

    return () => {
      cancelled = true;
      window.clearTimeout(debounceId);
      window.clearInterval(pollId);
      window.removeEventListener(TRAVELER_BOOKING_UNREAD_EVENT, scheduleRefresh);
      document.removeEventListener('visibilitychange', onVis);
      authSub?.unsubscribe();
      if (supabase && channel) void supabase.removeChannel(channel);
    };
  }, [enabled, idsKey]);

  return { unreadByBooking, clearBookingUnread };
}
