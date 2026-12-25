import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

function read(rel: string): string {
  return readFileSync(resolve(root, rel), 'utf8');
}

describe('t107u payment discrepancy repairs', () => {
  it('execute-booking-refund uses verified service-role auth and remaining refund kinds', () => {
    const edge = read('supabase/functions/execute-booking-refund/index.ts');
    expect(edge).toContain('isAuthorizedServiceRoleRequest');
    expect(edge).toContain(".in('kind', ['partial', 'remaining', 'full'])");
    expect(edge).not.toMatch(/authHeader === `Bearer \$\{SUPABASE_SERVICE_ROLE_KEY\}`/);
  });

  it('hosted checkout return rejects loopback origins', () => {
    const edge = read('supabase/functions/_shared/checkout-return-origin.ts');
    const client = read('src/lib/checkout-paths.ts');
    expect(edge).toContain('hostedFallback && isLoopbackHttpCheckoutOrigin(origin)');
    expect(client).toContain('hostedFallback && isLoopbackHttpCheckoutOrigin(origin)');
    expect(edge).toContain('https://staging.traverion.com');
  });

  it('deferred pickup copy is the same phrase on traveler, partner, admin, and email', () => {
    const phrase = 'Pickup location to be confirmed.';
    expect(read('src/pages/BookingPage.tsx')).toContain(phrase);
    expect(read('src/pages/BookingConfirmationPage.tsx')).toContain(phrase);
    expect(read('src/lib/traveler-pickup-presentation.ts')).toContain(phrase);
    expect(read('src/pages/TravelerBookingDetailPage.tsx')).toContain('travelerPickupPresentation');
    expect(read('src/lib/partner-booking-logistics.ts')).toContain(phrase);
    expect(read('src/components/admin/AdminBookingDrawer.tsx')).toContain(phrase);
    expect(read('supabase/functions/notify-customer-booking/index.ts')).toContain(phrase);
    expect(read('src/lib/notify-customer-content.ts')).toContain(phrase);
    expect(read('src/pages/supplier/SupplierDashboard.tsx')).toContain(phrase);
  });

  it('admin finance reports paid rows with missing amount_paid without inventing totals', () => {
    const edge = read('supabase/functions/admin-supplier-verification/index.ts');
    const panel = read('src/components/admin/AdminFinancePanel.tsx');
    expect(edge).toContain('missingAmountPaidCount');
    expect(panel).toContain('Amounts are not estimated.');
  });

  it('migration 328 preserves original capture and serializes refund claims', () => {
    const mig = read('supabase/migrations/328_booking_financial_truth.sql');
    expect(mig).toContain('original_amount_paid');
    expect(mig).toContain('refunded_amount');
    expect(mig).toContain('for update');
    expect(mig).toContain("other.status = 'processing'");
    expect(mig).not.toMatch(/update public\.bookings[\s\S]*amount_paid\s*=\s*total_amount/i);
  });
});
