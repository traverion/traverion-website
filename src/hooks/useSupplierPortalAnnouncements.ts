import { useCallback, useEffect, useState } from 'react';
import {
  fetchSupplierPortalNotifications,
  markSupplierPortalAnnouncement,
  type SupplierPortalNotificationRow,
} from '../data/supabase-supplier-portal-notifications';
import {
  notifySupplierAnnouncementsChanged,
  SUPPLIER_ANNOUNCEMENTS_CHANGED_EVENT,
} from '../lib/supplier-portal-announcements';

export function useSupplierPortalAnnouncements(enabled: boolean) {
  const [rows, setRows] = useState<SupplierPortalNotificationRow[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setRows(await fetchSupplierPortalNotifications());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load announcements');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      void load();
    };
    window.addEventListener(SUPPLIER_ANNOUNCEMENTS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(SUPPLIER_ANNOUNCEMENTS_CHANGED_EVENT, refresh);
  }, [enabled, load]);

  const markRead = useCallback(async (id: string) => {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, read_at: row.read_at ?? new Date().toISOString() } : row))
    );
    await markSupplierPortalAnnouncement(id, false);
    notifySupplierAnnouncementsChanged();
  }, []);

  const dismiss = useCallback(async (id: string) => {
    const now = new Date().toISOString();
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, read_at: row.read_at ?? now, dismissed_at: now } : row))
    );
    await markSupplierPortalAnnouncement(id, true);
    notifySupplierAnnouncementsChanged();
  }, []);

  const markCurrentRead = useCallback(async () => {
    const unread = rows.filter((row) => !row.read_at && !row.dismissed_at);
    if (unread.length === 0) return;
    const now = new Date().toISOString();
    setRows((current) =>
      current.map((row) => (!row.read_at && !row.dismissed_at ? { ...row, read_at: now } : row))
    );
    await Promise.all(unread.map((row) => markSupplierPortalAnnouncement(row.id, false)));
    notifySupplierAnnouncementsChanged();
  }, [rows]);

  return { rows, loading, error, load, markRead, dismiss, markCurrentRead };
}
