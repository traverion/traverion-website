import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  fetchTravelerAccountUnreadCounts,
  invalidateTravelerUnreadMessageCache,
} from '../data/traveler-booking-unread';
import {
  TRAVELER_BOOKING_UNREAD_EVENT,
  notifyTravelerBookingUnreadChanged,
  totalTravelerUnreadMessages,
} from '../lib/traveler-booking-unread';

const REFRESH_DEBOUNCE_MS = 180;
const FALLBACK_POLL_MS = 20_000;

type TravelerUnreadSnapshot = {
  unreadByBooking: Record<string, number>;
  total: number;
};

const EMPTY_SNAPSHOT: TravelerUnreadSnapshot = { unreadByBooking: {}, total: 0 };

let activeUserId: string | null = null;
let snapshot: TravelerUnreadSnapshot = EMPTY_SNAPSHOT;
let subscriberCount = 0;
let refreshGen = 0;
let debounceId = 0;
let pollId = 0;
let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
let authSub: { unsubscribe: () => void } | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setSnapshot(next: TravelerUnreadSnapshot): void {
  snapshot = next;
  emit();
}

function snapshotFromCounts(counts: Map<string, number>): TravelerUnreadSnapshot {
  const unreadByBooking: Record<string, number> = {};
  for (const [bookingId, count] of counts) {
    if (count > 0) unreadByBooking[bookingId] = count;
  }
  return {
    unreadByBooking,
    total: totalTravelerUnreadMessages(unreadByBooking),
  };
}

async function refreshTravelerUnread(): Promise<void> {
  const userId = activeUserId;
  if (!userId) {
    setSnapshot(EMPTY_SNAPSHOT);
    return;
  }
  const gen = ++refreshGen;
  try {
    const counts = await fetchTravelerAccountUnreadCounts(userId);
    if (gen !== refreshGen || activeUserId !== userId) return;
    setSnapshot(snapshotFromCounts(counts));
  } catch {
    // Keep the last successful counts. A blip must not look like zero unread.
  }
}

function scheduleRefresh(): void {
  if (typeof window === 'undefined') return;
  invalidateTravelerUnreadMessageCache();
  window.clearTimeout(debounceId);
  debounceId = window.setTimeout(() => {
    void refreshTravelerUnread();
  }, REFRESH_DEBOUNCE_MS);
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') scheduleRefresh();
}

async function startRealtime(userId: string): Promise<void> {
  const client = supabase;
  if (!client) return;
  const { data } = await client.auth.getSession();
  if (activeUserId !== userId) return;
  const token = data.session?.access_token;
  if (token) client.realtime.setAuth(token);
  const { data: auth } = client.auth.onAuthStateChange((_event, session) => {
    if (session?.access_token) client.realtime.setAuth(session.access_token);
  });
  authSub = auth.subscription;
  if (activeUserId !== userId) {
    authSub.unsubscribe();
    authSub = null;
    return;
  }
  channel = client
    .channel(`traveler-account-unread-${userId}`)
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
}

function startStore(userId: string): void {
  activeUserId = userId;
  void refreshTravelerUnread();
  window.addEventListener(TRAVELER_BOOKING_UNREAD_EVENT, scheduleRefresh);
  document.addEventListener('visibilitychange', onVisibilityChange);
  pollId = window.setInterval(() => {
    void refreshTravelerUnread();
  }, FALLBACK_POLL_MS);
  void startRealtime(userId);
}

function stopStore(): void {
  activeUserId = null;
  refreshGen += 1;
  window.clearTimeout(debounceId);
  window.clearInterval(pollId);
  window.removeEventListener(TRAVELER_BOOKING_UNREAD_EVENT, scheduleRefresh);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  authSub?.unsubscribe();
  authSub = null;
  if (supabase && channel) void supabase.removeChannel(channel);
  channel = null;
  setSnapshot(EMPTY_SNAPSHOT);
}

function subscribeTravelerUnread(userId: string, listener: () => void): () => void {
  listeners.add(listener);
  subscriberCount += 1;
  if (subscriberCount === 1 || activeUserId !== userId) {
    if (activeUserId && activeUserId !== userId) stopStore();
    if (!activeUserId) startStore(userId);
  }
  return () => {
    listeners.delete(listener);
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0) stopStore();
  };
}

/** Live unread inbound message counts for traveler chrome and My bookings. */
export function useTravelerBookingUnread(
  userIdOrBookingIds: string | string[] | undefined,
  enabled: boolean
): {
  unreadByBooking: Record<string, number>;
  unreadTotal: number;
  clearBookingUnread: (bookingId: string) => void;
} {
  const [, setTick] = useState(0);
  const [sessionUserId, setSessionUserId] = useState<string | undefined>(
    typeof userIdOrBookingIds === 'string' ? userIdOrBookingIds : undefined
  );
  const userId =
    typeof userIdOrBookingIds === 'string' ? userIdOrBookingIds : sessionUserId;

  useEffect(() => {
    if (typeof userIdOrBookingIds === 'string') {
      setSessionUserId(userIdOrBookingIds);
      return;
    }
    if (!enabled) {
      setSessionUserId(undefined);
      return;
    }
    const client = supabase;
    if (!client) return;
    let cancelled = false;
    void client.auth.getSession().then(({ data }) => {
      if (!cancelled) setSessionUserId(data.session?.user?.id);
    });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setSessionUserId(session?.user?.id);
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [enabled, userIdOrBookingIds]);

  useEffect(() => {
    if (!enabled || !userId) return;
    return subscribeTravelerUnread(userId, () => setTick((n) => n + 1));
  }, [enabled, userId]);

  const clearBookingUnread = useCallback((bookingId: string) => {
    if (!snapshot.unreadByBooking[bookingId]) {
      notifyTravelerBookingUnreadChanged();
      return;
    }
    const next = { ...snapshot.unreadByBooking };
    delete next[bookingId];
    setSnapshot({
      unreadByBooking: next,
      total: totalTravelerUnreadMessages(next),
    });
    notifyTravelerBookingUnreadChanged();
  }, []);

  if (!enabled || !userId) {
    return { unreadByBooking: {}, unreadTotal: 0, clearBookingUnread };
  }
  return {
    unreadByBooking: snapshot.unreadByBooking,
    unreadTotal: snapshot.total,
    clearBookingUnread,
  };
}

export { TRAVELER_BOOKING_UNREAD_EVENT, notifyTravelerBookingUnreadChanged };
