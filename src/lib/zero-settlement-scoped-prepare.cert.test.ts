import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const mig = readFileSync(
  resolve(root, 'supabase/migrations/315_supplier_scoped_zero_settlement.sql'),
  'utf8'
);
const admin = readFileSync(
  resolve(root, 'supabase/functions/admin-supplier-verification/index.ts'),
  'utf8'
);
const refresh = readFileSync(
  resolve(root, 'supabase/functions/refresh-supplier-earnings/index.ts'),
  'utf8'
);
const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');

describe('zero settlement and supplier-scoped preparation', () => {
  it('finalizes a zero net without creating a payable period', () => {
    expect(mig).toContain("'settled_zero'");
    expect(mig).toContain('zero_settlement_no_money');
    expect(mig).toContain("paid_via = 'recovery_offset'");
    expect(mig).toContain('v_net = 0');
    expect(mig).toContain('v_net > 0');
  });

  it('limits a manual prepare to one supplier and keeps the scheduler global', () => {
    expect(mig).toContain('p_supplier_id uuid default null');
    expect(mig).toContain('p_supplier_id is null or e.supplier_id = p_supplier_id');
    expect(mig).toContain('p_supplier_id is null or p.supplier_id = p_supplier_id');
    expect(admin).toContain('supplierId required — manual preparation is limited to one supplier');
    expect(admin).toContain('p_supplier_id: supplierId');
    expect(refresh).toContain('supplier_id required for manual prepare');
    expect(refresh).toContain('p_supplier_id: supplierId');
    expect(refresh).toContain("prepMode === 'scheduled'");
  });

  it('does not relabel a zero settlement as a bank payout', () => {
    expect(webhook).toContain("neq('status', 'settled_zero')");
    expect(webhook).toContain('zero_settlement_no_money');
  });

  it('keeps currency reports from treating an offset as still payable', () => {
    expect(mig).toContain('settled_zero_minor');
    expect(mig).toContain('greatest(v_amt - v_debt - v_offset, 0)');
  });
});
