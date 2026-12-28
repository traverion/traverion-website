import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fetchPartnerInboxUnreadConversationCount } from '../data/partner-inbox-unread';
import { invalidateLatestBookingMessageCache } from '../data/supabase-booking-ops';
import { invalidateSupplierBookingsCache } from '../data/supabase-bookings';
import { PARTNER_INBOX_UNREAD_EVENT } from '../lib/partner-inbox-unread';

const REFRESH_DEBOUNCE_MS = 180;
const FALLBACK_POLL_MS = 20_000;

/**
 * Live unread Inbox conversation count for partner chrome.
 * Realtime booking_messages changes, local read/send events, and the Inbox poll
 * cadence keep the badge current on every partner page.
 */
export function usePartnerInboxUnreadCount(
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
        const next = await fetchPartnerInboxUnreadConversationCount(supplierId);
        if (cancelled || gen !== genRef.current) return;
        setCount(next);
      } catch {
        // Keep the last successful count. A blip must not look like zero unread.
      }
    };

    const scheduleRefresh = (bookingId?: string) => {
      if (bookingId) invalidateLatestBookingMessageCache(bookingId);
      else invalidateLatestBookingMessageCache();
      invalidateSupplierBookingsCache();
      window.clearTimeout(debounceId);
      debounceId = window.setTimeout(() => {
        void refresh();
      }, REFRESH_DEBOUNCE_MS);
    };

    void refresh();

    const onLocalChange = () => scheduleRefresh();
    window.addEventListener(PARTNER_INBOX_UNREAD_EVENT, onLocalChange);

    const onVis = () => {
      if (document.visibilityState === 'visible') scheduleRefresh();
    };
    document.addEventListener('visibilitychange', onVis);

    const pollId = window.setInterval(() => {
      void refresh();
    }, FALLBACK_POLL_MS);

    const client = supabase;
    const bookingIdFromPayload = (payload: { new?: unknown }) => {
      if (!payload.new || typeof payload.new !== 'object' || !('booking_id' in payload.new)) {
        return undefined;
      }
      const bookingId = String((payload.new as { booking_id?: unknown }).booking_id ?? '');
      return bookingId || undefined;
    };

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
        .channel(`partner-inbox-unread-${supplierId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'booking_messages' },
          (payload) => {
            scheduleRefresh(bookingIdFromPayload(payload));
          }
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'booking_messages' },
          (payload) => {
            scheduleRefresh(bookingIdFromPayload(payload));
          }
        )
        .subscribe();
    };

    void startRealtime();

    return () => {
      cancelled = true;
      window.clearTimeout(debounceId);
      window.clearInterval(pollId);
      window.removeEventListener(PARTNER_INBOX_UNREAD_EVENT, onLocalChange);
      document.removeEventListener('visibilitychange', onVis);
      authSub?.unsubscribe();
      if (client && channel) void client.removeChannel(channel);
    };
  }, [enabled, supplierId]);

  return count;
}
