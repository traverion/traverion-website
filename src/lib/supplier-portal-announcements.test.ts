import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SupplierPortalNotificationRow } from '../data/supabase-supplier-portal-notifications';
import {
  currentAnnouncements,
  homeAnnouncements,
  previousAnnouncements,
  unreadAnnouncementCount,
} from './supplier-portal-announcements';

function row(partial: Partial<SupplierPortalNotificationRow> & Pick<SupplierPortalNotificationRow, 'id' | 'title'>): SupplierPortalNotificationRow {
  return {
    body: 'Message',
    variant: 'info',
    created_at: '2026-12-28T18:00:00Z',
    ...partial,
  };
}

describe('Supplier portal announcements', () => {
  const now = new Date('2026-12-28T20:00:00Z');

  it('keeps dismissed announcements in history and off Home', () => {
    const rows = [
      row({ id: '1', title: 'Welcome', dismissed_at: '2026-12-28T19:00:00Z' }),
      row({ id: '2', title: 'Hours', variant: 'urgent' }),
    ];
    expect(currentAnnouncements(rows, now).map((item) => item.id)).toEqual(['2']);
    expect(previousAnnouncements(rows, now).map((item) => item.id)).toEqual(['1']);
    expect(homeAnnouncements(rows, now).visible.map((item) => item.id)).toEqual(['2']);
  });

  it('prioritizes urgent notices and limits Home clutter', () => {
    const rows = [
      row({ id: 'info', title: 'Info', variant: 'info', created_at: '2026-12-28T19:30:00Z' }),
      row({ id: 'urgent', title: 'Urgent', variant: 'urgent', created_at: '2026-12-28T18:00:00Z' }),
      row({ id: 'warn', title: 'Warn', variant: 'warning', created_at: '2026-12-28T19:00:00Z' }),
    ];
    const home = homeAnnouncements(rows, now);
    expect(home.visible.map((item) => item.id)).toEqual(['urgent', 'warn']);
    expect(home.hiddenCount).toBe(1);
  });

  it('hides expired notices and counts unread current announcements', () => {
    const rows = [
      row({ id: 'expired', title: 'Old', expires_at: '2026-12-28T19:00:00Z' }),
      row({ id: 'unread', title: 'New' }),
      row({ id: 'read', title: 'Seen', read_at: '2026-12-28T19:10:00Z' }),
    ];
    expect(currentAnnouncements(rows, now).map((item) => item.id)).toEqual(['unread', 'read']);
    expect(unreadAnnouncementCount(rows, now)).toBe(1);
  });

  it('keeps Home banners compact and adds a profile announcement bell', () => {
    const panel = readFileSync(resolve(__dirname, '../components/supplier/SupplierPortalNoticePanel.tsx'), 'utf8');
    const layout = readFileSync(resolve(__dirname, '../components/supplier/SupplierLayout.tsx'), 'utf8');
    expect(panel).not.toContain('MESSAGES FROM TRAVERION');
    expect(panel).not.toContain('Announcements</h2>');
    expect(panel).toContain('partner-announcement-stack');
    expect(layout).toContain('PartnerAnnouncementBell');
    expect(layout).not.toContain('PartnerActivityBell');
  });
});
