import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('support case confidentiality and admin investigation', () => {
  const mig = readFileSync(
    resolve(root, 'supabase/migrations/20261228291000_support_case_confidentiality.sql'),
    'utf8'
  );
  const client = readFileSync(resolve(root, 'src/data/supabase-support-cases.ts'), 'utf8');
  const notify = readFileSync(
    resolve(root, 'supabase/functions/notify-booking-support-case/index.ts'),
    'utf8'
  );
  const email = readFileSync(
    resolve(root, 'supabase/functions/_shared/support-case-email.ts'),
    'utf8'
  );
  const admin = readFileSync(
    resolve(root, 'src/components/admin/AdminSupportCasesPanel.tsx'),
    'utf8'
  );
  const supplier = readFileSync(
    resolve(root, 'src/components/supplier/SupplierSupportCaseRespond.tsx'),
    'utf8'
  );
  const panel = readFileSync(resolve(root, 'src/components/BookingSupportCasePanel.tsx'), 'utf8');

  it('keeps new cases private and awaiting review', () => {
    expect(mig).toContain("'awaiting_review'");
    expect(mig).not.toContain("insert into public.booking_messages");
    expect(mig).toContain('supplier_involvement_requested_at is null');
    expect(mig).toContain('list_supplier_involved_support_cases');
    expect(mig).toContain('customer_support_case');
    expect(mig).toContain('booking_support_case_service_ready_at');
    expect(client).not.toContain('notifySupplierEvent');
    expect(client).not.toContain('booking_detail_changed');
    expect(client).toContain('notify-booking-support-case');
    expect(client).not.toContain('customer_resolution_message');
    expect(client).not.toContain('resolution_note');
    expect(client).toContain('supportCaseIsOpen');
    expect(client).not.toContain('financial_hold_id, currency');
  });

  it('sends branded traveler and admin emails without supplier fan-out on open', () => {
    expect(email).toContain("We've received your report –");
      expect(email).toContain("You don't need to take any further action at this stage.");
    expect(email).toContain('Kind regards,');
    expect(email).toContain('Traverion Support');
    expect(email).not.toContain('financial_hold');
    expect(notify).toContain('support-case-traveler-confirm:');
    expect(notify).toContain('support-case-admin-notify:');
    expect(notify).toContain('supplierNotified: false');
    expect(notify).toContain("kind === 'supplier_request'");
  });

  it('requires an explicit admin supplier request and keeps traveler copy private', () => {
    expect(admin).toContain('Start investigation');
    expect(admin).toContain('Request traveler information');
    expect(admin).toContain('Request supplier response');
    expect(admin).toContain('Resolve without refund');
    expect(admin).toContain('Approve full refund');
    expect(admin).toContain('Escalate');
    expect(admin).toContain('Preview supplier request');
    expect(admin).toContain('Do not paste the traveler');
    expect(supplier).toContain('Traveler statements stay confidential');
    expect(supplier).not.toContain('c.description');
    expect(panel).toContain('At least {SUPPORT_CASE_DESCRIPTION_MIN} characters');
    expect(panel).toContain('more character');
  });

  it('keeps booking-message SQL coverage aligned with support-case confidentiality', () => {
    const sql = readFileSync(
      resolve(root, 'supabase/tests/booking_messages_support_case_confidentiality.test.sql'),
      'utf8'
    );
    const visibility = readFileSync(
      resolve(root, 'supabase/migrations/20261228293000_support_case_resolved_visibility.sql'),
      'utf8'
    );
    expect(sql).toContain('is_support_case_system_message');
    expect(sql).toContain('traveler should not see support-case system messages');
    expect(sql).toContain('supplier should not see support-case system messages');
    expect(visibility).toContain('is_support_case_system_message');
    expect(notify).toContain('supplierNotified: false');
  });
});
