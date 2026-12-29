import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('Phase 7A.14 admin checkout access control', () => {
  const adminFn = readFileSync(resolve(root, 'supabase/functions/admin-supplier-verification/index.ts'), 'utf8');
  const panel = readFileSync(resolve(root, 'src/components/admin/AdminCheckoutAccessPanel.tsx'), 'utf8');
  const commercial = readFileSync(resolve(root, 'src/components/admin/AdminCommercialPanel.tsx'), 'utf8');
  const checkout = readFileSync(resolve(root, 'supabase/functions/create-booking-checkout-session/index.ts'), 'utf8');
  const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');

  it('exposes admin-only checkout mode and allowlist actions', () => {
    expect(adminFn).toContain("body.action === 'traveler_checkout_get'");
    expect(adminFn).toContain("body.action === 'traveler_checkout_set'");
    expect(adminFn).toContain("body.action === 'traveler_checkout_allowlist_add'");
    expect(adminFn).toContain("body.action === 'traveler_checkout_allowlist_remove'");
    expect(adminFn).toContain('OPEN PUBLIC CHECKOUT');
    expect(adminFn).toContain('assertAdmin');
  });

  it('keeps payment enforcement on the checkout function and webhook independent', () => {
    expect(checkout).toContain('traveler_checkout_allowed');
    expect(webhook).not.toContain('traveler_checkout_mode');
    expect(webhook).not.toContain('traveler_checkout_allowed');
  });

  it('places the checkout control on the commercial admin panel', () => {
    expect(commercial).toContain('AdminCheckoutAccessPanel');
    expect(panel).toContain('traveler_checkout_set');
    expect(panel).toContain('OPEN PUBLIC CHECKOUT');
    expect(panel).toContain('Traveler email allowlist');
    expect(panel).toContain('Current checkout status');
    expect(commercial).toContain("['owner', 'Owner settings']");
    expect(commercial.indexOf("tab === 'owner'")).toBeGreaterThan(-1);
    expect(commercial.indexOf('<AdminCheckoutAccessPanel')).toBeGreaterThan(
      commercial.indexOf("tab === 'owner'")
    );
  });
});
