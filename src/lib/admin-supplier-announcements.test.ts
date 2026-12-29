import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  announcementIsPersistent,
  announcementTabFor,
  announcementTypeLabel,
  audienceLabel,
  canPublishAudience,
  recipientCountLabel,
  supplierPlaceLabel,
} from './admin-supplier-announcements';

describe('Supplier announcements', () => {
  it('labels announcement types and keeps important notices persistent', () => {
    expect(announcementTypeLabel('info')).toBe('Information');
    expect(announcementTypeLabel('urgent')).toBe('Urgent');
    expect(announcementIsPersistent('info')).toBe(false);
    expect(announcementIsPersistent('warning')).toBe(true);
    expect(announcementIsPersistent('maintenance')).toBe(true);
  });

  it('places announcements into history tabs without dropping existing notices', () => {
    const now = new Date('2026-12-28T20:00:00Z');
    expect(announcementTabFor({ status: 'published', now })).toBe('active');
    expect(announcementTabFor({ status: 'scheduled', publish_at: '2026-12-29T10:00:00Z', now })).toBe('scheduled');
    expect(announcementTabFor({ status: 'draft', now })).toBe('drafts');
    expect(announcementTabFor({ status: 'published', expires_at: '2026-12-01T00:00:00Z', now })).toBe('expired');
    expect(announcementTabFor({ status: 'archived', now })).toBe('archived');
  });

  it('blocks publishing when the audience is empty', () => {
    expect(canPublishAudience({ mode: 'all', supplierIds: [], recipientCount: 2 })).toBe(true);
    expect(canPublishAudience({ mode: 'suppliers', supplierIds: [], recipientCount: 0 })).toBe(false);
    expect(canPublishAudience({ mode: 'country', supplierIds: [], country: '', recipientCount: 1 })).toBe(false);
    expect(recipientCountLabel(1)).toBe('1 recipient');
    expect(audienceLabel('all')).toBe('All active suppliers');
    expect(supplierPlaceLabel('Rovaniemi', 'Finland')).toBe('Rovaniemi, Finland');
  });

  it('preserves existing notices and stores per-supplier read state', () => {
    const sql = readFileSync(
      resolve(__dirname, '../../supabase/migrations/20261228280000_supplier_announcements.sql'),
      'utf8'
    );
    expect(sql).toContain('supplier_portal_notification_recipients');
    expect(sql).toContain('Existing portal notices stay in place');
    expect(sql).not.toContain('delete from public.supplier_portal_notifications');
    const panel = readFileSync(
      resolve(__dirname, '../components/admin/AdminSupplierPortalMessagesPanel.tsx'),
      'utf8'
    );
    expect(panel).toContain('Search suppliers');
    expect(panel).not.toContain('Supplier user id');
    expect(panel).not.toContain('UUID');
    expect(panel).toContain('Supplier Home dashboard');
    expect(panel).toContain('Confirm broadcast');
  });
});
