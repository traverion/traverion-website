import type { SupplierPortalNotificationRow } from '../data/supabase-supplier-portal-notifications';

export const SUPPLIER_ANNOUNCEMENTS_CHANGED_EVENT = 'traverion:supplier-announcements-changed';
export const SUPPLIER_ANNOUNCEMENT_CENTER_EVENT = 'traverion:supplier-announcement-center';
export const HOME_ANNOUNCEMENT_LIMIT = 2;

export function announcementPriority(variant: string | null | undefined): number {
  const value = String(variant ?? '').trim().toLowerCase();
  if (value === 'urgent') return 0;
  if (value === 'warning') return 1;
  if (value === 'maintenance') return 2;
  if (value === 'success') return 3;
  return 4;
}

export function announcementIsCurrent(
  row: Pick<SupplierPortalNotificationRow, 'expires_at' | 'publish_at'>,
  now = new Date()
): boolean {
  const publishAt = row.publish_at ? new Date(row.publish_at) : null;
  if (publishAt && !Number.isNaN(publishAt.getTime()) && publishAt.getTime() > now.getTime()) return false;
  const expires = row.expires_at ? new Date(row.expires_at) : null;
  if (expires && !Number.isNaN(expires.getTime()) && expires.getTime() <= now.getTime()) return false;
  return true;
}

export function sortAnnouncements(rows: SupplierPortalNotificationRow[]): SupplierPortalNotificationRow[] {
  return [...rows].sort((a, b) => {
    const priority = announcementPriority(a.variant) - announcementPriority(b.variant);
    if (priority !== 0) return priority;
    return new Date(b.publish_at || b.created_at).getTime() - new Date(a.publish_at || a.created_at).getTime();
  });
}

export function currentAnnouncements(
  rows: SupplierPortalNotificationRow[],
  now = new Date()
): SupplierPortalNotificationRow[] {
  return sortAnnouncements(rows.filter((row) => announcementIsCurrent(row, now) && !row.dismissed_at));
}

export function previousAnnouncements(
  rows: SupplierPortalNotificationRow[],
  now = new Date()
): SupplierPortalNotificationRow[] {
  return sortAnnouncements(rows.filter((row) => announcementIsCurrent(row, now) && Boolean(row.dismissed_at)));
}

export function homeAnnouncements(
  rows: SupplierPortalNotificationRow[],
  now = new Date()
): { visible: SupplierPortalNotificationRow[]; hiddenCount: number } {
  const current = currentAnnouncements(rows, now);
  return {
    visible: current.slice(0, HOME_ANNOUNCEMENT_LIMIT),
    hiddenCount: Math.max(0, current.length - HOME_ANNOUNCEMENT_LIMIT),
  };
}

export function unreadAnnouncementCount(rows: SupplierPortalNotificationRow[], now = new Date()): number {
  return currentAnnouncements(rows, now).filter((row) => !row.read_at).length;
}

export function notifySupplierAnnouncementsChanged(): void {
  window.dispatchEvent(new Event(SUPPLIER_ANNOUNCEMENTS_CHANGED_EVENT));
}

export function openSupplierAnnouncementCenter(): void {
  window.dispatchEvent(new Event(SUPPLIER_ANNOUNCEMENT_CENTER_EVENT));
}
