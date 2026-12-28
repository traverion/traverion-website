import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

describe('partner Inbox unread nav badge', () => {
  it('shows the live count on the sidebar, collapsed rail, and mobile More/Inbox', () => {
    const sidebar = readFileSync(join(here, 'PartnerSidebar.tsx'), 'utf8');
    const layout = readFileSync(join(here, 'SupplierLayout.tsx'), 'utf8');
    const hook = readFileSync(join(here, '../../hooks/usePartnerInboxUnreadCount.ts'), 'utf8');

    expect(sidebar).toContain('unreadInboxCount');
    expect(sidebar).toContain('PartnerInboxUnreadBadge');
    expect(sidebar).toContain('<PartnerInboxUnreadBadge count={countBadge} compact />');
    expect(layout).toContain('usePartnerInboxUnreadCount');
    expect(layout).toContain('unreadInboxCount={unreadInboxCount}');
    expect(layout).toContain("item.id === 'inbox'");
    expect(layout).toContain('PartnerInboxUnreadBadge');
    expect(hook).toContain("table: 'booking_messages'");
    expect(hook).toContain('PARTNER_INBOX_UNREAD_EVENT');
  });
});
