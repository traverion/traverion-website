import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contactSubmitErrorMessage,
  inquiryCategoryLabel,
  inquiryInitials,
  inquiryIsUnread,
  inquiryMatchesFolder,
  inquiryPreview,
  inquiryStatusLabel,
} from './admin-inquiries';

describe('Admin inquiries inbox', () => {
  it('maps categories and statuses for the support inbox', () => {
    expect(inquiryCategoryLabel('content_creator')).toBe('Creator');
    expect(inquiryCategoryLabel('booking')).toBe('Booking');
    expect(inquiryStatusLabel({ status: 'new' })).toBe('Open');
    expect(inquiryStatusLabel({ status: 'new', awaiting_response: true })).toBe('Awaiting response');
    expect(inquiryStatusLabel({ status: 'resolved' })).toBe('Resolved');
    expect(inquiryStatusLabel({ status: 'spam' })).toBe('Spam');
  });

  it('keeps unread styling independent of phone numbers', () => {
    expect(inquiryIsUnread({ read_at: null, status: 'new' })).toBe(true);
    expect(inquiryIsUnread({ read_at: '2026-12-28T10:00:00Z', status: 'new' })).toBe(false);
    expect(inquiryIsUnread({ read_at: null, status: 'spam' })).toBe(false);
    expect(inquiryInitials('Jan Kowalski')).toBe('JK');
    expect(inquiryPreview('Hello there,\n\nWe would like to include the site.')).toBe(
      'Hello there, We would like to include the site.'
    );
  });

  it('defaults open work away from spam and resolved inquiries', () => {
    expect(inquiryMatchesFolder({ status: 'new', read_at: null }, 'open')).toBe(true);
    expect(inquiryMatchesFolder({ status: 'resolved' }, 'open')).toBe(false);
    expect(inquiryMatchesFolder({ status: 'spam' }, 'all')).toBe(false);
    expect(inquiryMatchesFolder({ status: 'spam' }, 'spam')).toBe(true);
    expect(inquiryMatchesFolder({ status: 'new', awaiting_response: true }, 'awaiting')).toBe(true);
  });

  it('explains contact-form rate limiting without technical wording', () => {
    expect(contactSubmitErrorMessage('rate_limited')).toBe(
      'Please wait a few minutes before sending another message.'
    );
  });

  it('keeps the inbox list free of full messages and phone numbers', () => {
    const src = readFileSync(resolve(__dirname, '../components/admin/AdminInquiriesPanel.tsx'), 'utf8');
    expect(src).toContain('Search inquiries');
    expect(src).toContain('Awaiting response');
    expect(src).toContain('item.preview');
    expect(src).not.toContain('row.phone');
    expect(src).not.toContain('row.message');
  });

  it('adds inbox protections without deleting inquiries', () => {
    const sql = readFileSync(
      resolve(__dirname, '../../supabase/migrations/20261228270000_admin_inquiries_inbox.sql'),
      'utf8'
    );
    expect(sql).toContain('rate_limited');
    expect(sql).toContain('hp_token');
    expect(sql).toContain('duplicate');
    expect(sql).toContain("v_status := 'spam'");
    expect(sql).not.toContain('delete from public.contact_inquiries');
    expect(sql).not.toMatch(/phone.*=.*spam/i);
  });
});
