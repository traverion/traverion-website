import { describe, expect, it } from 'vitest';
import {
  countPartnerInboxUnreadConversations,
  formatPartnerInboxUnreadBadge,
  partnerInboxLastMessageIsUnread,
} from './partner-inbox-unread';

describe('partner inbox unread conversations', () => {
  it('treats a latest unread traveler message as unread', () => {
    expect(
      partnerInboxLastMessageIsUnread({ sender_role: 'traveler', read_by_supplier_at: null })
    ).toBe(true);
    expect(
      partnerInboxLastMessageIsUnread({
        sender_role: 'traveler',
        read_by_supplier_at: '2026-12-28T12:00:00Z',
      })
    ).toBe(false);
    expect(
      partnerInboxLastMessageIsUnread({ sender_role: 'supplier', read_by_supplier_at: null })
    ).toBe(false);
  });

  it('counts listed unread conversations and ignores holds without traveler messages', () => {
    const last = new Map([
      ['paid-unread', { sender_role: 'traveler', read_by_supplier_at: null }],
      ['paid-read', { sender_role: 'traveler', read_by_supplier_at: '2026-12-28T12:00:00Z' }],
      ['paid-replied', { sender_role: 'supplier', read_by_supplier_at: null }],
    ]);
    expect(
      countPartnerInboxUnreadConversations(
        [
          { id: 'paid-unread', payment_status: 'paid', status: 'confirmed' },
          { id: 'paid-read', payment_status: 'paid', status: 'confirmed' },
          { id: 'paid-replied', payment_status: 'paid', status: 'confirmed' },
          { id: 'hold-empty', payment_status: 'authorized', approval_status: 'pending' },
          { id: 'unpaid', payment_status: 'pending', status: 'pending' },
        ],
        last
      )
    ).toBe(1);
  });

  it('hides the badge at zero and caps the visible count', () => {
    expect(formatPartnerInboxUnreadBadge(0)).toBe('');
    expect(formatPartnerInboxUnreadBadge(3)).toBe('3');
    expect(formatPartnerInboxUnreadBadge(12)).toBe('9+');
  });
});
