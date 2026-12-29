import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  accountTypeLabel,
  actionAllowed,
  defaultPermissions,
  effectivePermissions,
  protectsOwnerAccount,
  roleLabel,
} from './admin-team';

describe('admin team permissions', () => {
  it('gives each role its own workspace and keeps the owner unrestricted', () => {
    expect(defaultPermissions('operations')).toEqual([
      'bookings',
      'suppliers',
      'listings',
      'verification',
      'operations',
    ]);
    expect(defaultPermissions('support')).toContain('customers');
    expect(defaultPermissions('finance')).toContain('refunds');
    expect(defaultPermissions('content')).toContain('reviews');
    expect(actionAllowed('prepare_refund_instruction', 'finance', defaultPermissions('finance'))).toBe(true);
    expect(actionAllowed('prepare_refund_instruction', 'support', defaultPermissions('support'))).toBe(false);
    expect(actionAllowed('marketplace_reset', 'owner', defaultPermissions('owner'))).toBe(false);
  });

  it('lets an owner replace a role with individual permissions', () => {
    expect(effectivePermissions({ role: 'support', useCustom: true, custom: ['bookings', 'customers'] })).toEqual([
      'bookings',
      'customers',
    ]);
    expect(effectivePermissions({ role: 'owner', useCustom: true, custom: ['bookings'] })).toContain('sensitive');
  });

  it('protects the last owner and separates account type from permissions', () => {
    expect(protectsOwnerAccount('info.traverion@gmail.com', 'info.traverion@gmail.com')).toBe(true);
    expect(protectsOwnerAccount('person@example.com', 'info.traverion@gmail.com')).toBe(false);
    expect(accountTypeLabel({ owner: false, customer: true, supplier: true, administrator: false })).toBe(
      'Customer and supplier'
    );
    expect(roleLabel('finance')).toBe('Finance');
  });

  it('removes the production wipe path from the admin API', () => {
    const edge = readFileSync(
      resolve(__dirname, '../../supabase/functions/admin-supplier-verification/index.ts'),
      'utf8'
    );
    const sql = readFileSync(
      resolve(__dirname, '../../supabase/migrations/20261228260000_admin_team_permissions.sql'),
      'utf8'
    );
    expect(edge).toContain("Marketplace reset is not available.");
    expect(edge).not.toContain('deleteUser');
    expect(sql).toContain('marketplace_wipe_disabled');
    expect(sql).toContain('protects the last owner');
  });
});
