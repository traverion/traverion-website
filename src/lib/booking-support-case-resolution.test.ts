import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('support case resolution emails and admin history', () => {
  const mig = readFileSync(
    resolve(root, 'supabase/migrations/20261228292000_support_case_resolution_emails.sql'),
    'utf8'
  );
  const email = readFileSync(
    resolve(root, 'supabase/functions/_shared/support-case-email.ts'),
    'utf8'
  );
  const notify = readFileSync(
    resolve(root, 'supabase/functions/notify-booking-support-case/index.ts'),
    'utf8'
  );
  const admin = readFileSync(
    resolve(root, 'src/components/admin/AdminSupportCasesPanel.tsx'),
    'utf8'
  );
  const adminEdge = readFileSync(
    resolve(root, 'supabase/functions/admin-supplier-verification/index.ts'),
    'utf8'
  );
  const panel = readFileSync(resolve(root, 'src/components/BookingSupportCasePanel.tsx'), 'utf8');

  it('stores a customer-facing message separately from the internal note', () => {
    expect(mig).toContain('customer_resolution_message');
    expect(mig).toContain('customer_resolution_required');
    expect(mig).toContain('prepare_refund_instruction');
    expect(mig).toContain('admin_release_booking_financial_hold');
    expect(mig).toContain("values (p_case_id, 'system', v_actor, v_customer)");
    expect(mig).not.toContain("'Resolution: ' || v_code");
    expect(panel).not.toContain('customer_resolution_message');
    expect(panel).not.toContain('latest.resolution_note');
    expect(panel).not.toContain('resolution_note');
  });

  it('emails the traveler on resolve and the supplier only after involvement', () => {
    expect(email).toContain('Your support case has been resolved –');
    expect(email).toContain('Full refund approved');
    expect(email).toContain('This email does not mean the refund has already been paid.');
    expect(email).toContain('refundProviderConfirmed');
    expect(email).not.toContain('financial_hold');
    expect(notify).toContain("kind === 'resolved'");
    expect(notify).toContain('support-case-traveler-resolved:');
    expect(notify).toContain('support-case-supplier-resolved:');
    expect(notify).toContain('supplier_involvement_requested_at');
    expect(notify).toContain('customer_resolution_message');
    expect(adminEdge).toContain("kind: 'resolved'");
    expect(adminEdge).toContain('support_case_email_retry');
    expect(adminEdge).toContain('p_customer_message');
  });

  it('adds Open, Resolved and All cases tabs with history and retries', () => {
    expect(admin).toContain("label: 'Open'");
    expect(admin).toContain("label: 'Resolved'");
    expect(admin).toContain("label: 'All cases'");
    expect(admin).toContain('Customer-facing resolution message');
    expect(admin).toContain('Retry resolution emails');
    expect(admin).toContain('History');
    expect(adminEdge).toContain('supportCasesFolder');
    expect(adminEdge).toContain("folder === 'resolved'");
  });
});
