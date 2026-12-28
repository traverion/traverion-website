import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isSupportCaseSystemMessage,
  supportCaseIsOpen,
} from '../data/supabase-support-cases';

const root = resolve(__dirname, '../..');

describe('resolved support case visibility and confidentiality', () => {
  const mig = readFileSync(
    resolve(root, 'supabase/migrations/20261228293000_support_case_resolved_visibility.sql'),
    'utf8'
  );
  const panel = readFileSync(resolve(root, 'src/components/BookingSupportCasePanel.tsx'), 'utf8');
  const client = readFileSync(resolve(root, 'src/data/supabase-support-cases.ts'), 'utf8');
  const trips = readFileSync(resolve(root, 'src/pages/MyBookings.tsx'), 'utf8');
  const messages = readFileSync(resolve(root, 'src/data/supabase-booking-ops.ts'), 'utf8');
  const supplier = readFileSync(
    resolve(root, 'src/components/supplier/SupplierSupportCaseRespond.tsx'),
    'utf8'
  );
  const admin = readFileSync(
    resolve(root, 'src/components/admin/AdminSupportCasesPanel.tsx'),
    'utf8'
  );
  const notify = readFileSync(
    resolve(root, 'supabase/functions/notify-booking-support-case/index.ts'),
    'utf8'
  );

  it('hides resolved cases from traveler booking pages and keeps reporting available', () => {
    expect(supportCaseIsOpen('resolved')).toBe(false);
    expect(supportCaseIsOpen('closed')).toBe(false);
    expect(supportCaseIsOpen('awaiting_review')).toBe(true);
    expect(panel).toContain('supportCaseIsOpen(row.status)');
    expect(panel).toContain('Report a booking problem');
    expect(panel).not.toContain('customer_resolution_message');
    expect(panel).not.toContain('resolution_note');
    expect(client).toContain('if (!supportCaseIsOpen(row.status)) continue');
    expect(trips).toContain('<BookingSupportCasePanel');
    expect(trips).not.toContain("tripView !== 'past' ? (");
  });

  it('keeps resolved cases off supplier booking pages and out of shared threads', () => {
    expect(supplier).toContain('fetchSupplierOpenSupportCases');
    expect(isSupportCaseSystemMessage('system', 'Traveler opened support case SC-TEST (other).')).toBe(
      true
    );
    expect(isSupportCaseSystemMessage('system', 'Refund queued.')).toBe(false);
    expect(messages).toContain('isSupportCaseSystemMessage');
    expect(mig).toContain('is_support_case_system_message');
    expect(mig).toContain('booking_support_case_is_open(status)');
  });

  it('blocks internal notes from traveler and supplier APIs, including historical cases', () => {
    expect(mig).toContain('revoke all on public.booking_support_case_events');
    expect(mig).toContain('revoke all on public.booking_support_case_messages');
    expect(mig).toContain('booking_support_case_events_select');
    expect(mig).toContain('using (public.is_traverion_panel_admin())');
    expect(mig).not.toContain('resolution_note, customer_resolution_message');
    expect(mig).toContain('set support_flag = false');
    expect(client).not.toContain('resolution_note');
  });

  it('preserves admin history, resolution email, duplicate protection, and hold release', () => {
    expect(admin).toContain("label: 'Resolved'");
    expect(admin).toContain('History');
    expect(admin).toContain('resolution_note');
    expect(notify).toContain("kind === 'resolved'");
    expect(notify).toContain('support-case-traveler-resolved:');
    expect(mig).toContain('admin_release_booking_financial_hold');
    expect(mig).toContain('prepare_refund_instruction');
    expect(mig).toContain('customer_resolution_required');
  });
});
