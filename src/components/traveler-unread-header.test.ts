import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

describe('traveler unread header badges', () => {
  it('shows aggregated unread counts on the avatar, dropdown, calendar icon, and mobile menu', () => {
    const header = readFileSync(join(here, 'UnifiedHeader.tsx'), 'utf8');
    const hook = readFileSync(join(here, '../hooks/useTravelerBookingUnread.ts'), 'utf8');
    const bookings = readFileSync(join(here, '../pages/MyBookings.tsx'), 'utf8');

    expect(header).toContain('useTravelerBookingUnread');
    expect(header).toContain('<TravelerUnreadBadge count={unreadTotal} overlay />');
    expect(header).toContain('<TravelerUnreadBadge count={unreadTotal} />');
    expect(header).toContain('My bookings');
    expect(header).toContain('onClick={() => setIsUserMenuOpen((o) => !o)}');
    expect(header).not.toMatch(/setIsUserMenuOpen\(\(o\) => !o\)[\s\S]{0,180}clearBookingUnread/);
    expect(header).not.toContain('markBookingMessagesRead');
    expect(hook).toContain('fetchTravelerAccountUnreadCounts');
    expect(hook).toContain("table: 'booking_messages'");
    expect(hook).toContain('traveler-account-unread-');
    expect(bookings).toContain('useTravelerBookingUnread(');
    expect(hook).toContain('userIdOrBookingIds');
  });
});
