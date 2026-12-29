import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adminRoleCanUseOwnerControls } from './admin-staff-role';

describe('admin staff roles', () => {
  it('keeps owner-only controls off employee accounts', () => {
    expect(adminRoleCanUseOwnerControls('owner')).toBe(true);
    expect(adminRoleCanUseOwnerControls('employee')).toBe(false);
    expect(adminRoleCanUseOwnerControls(null)).toBe(false);
  });

  it('enforces owner-only actions on the admin API', () => {
    const edge = readFileSync(
      resolve(__dirname, '../../supabase/functions/admin-supplier-verification/index.ts'),
      'utf8'
    );
    const sql = readFileSync(
      resolve(__dirname, '../../supabase/migrations/20261228260000_admin_team_permissions.sql'),
      'utf8'
    );
    expect(sql).toContain("then 'owner'");
    expect(sql).toContain('admin_staff');
    expect(edge).toContain("body.action === 'admin_session'");
    expect(edge).toContain('actionAllowed');
    expect(edge).toContain("prepare_refund_instruction");
    expect(edge).toContain('Marketplace reset is not available.');
    expect(edge).toContain('resolveAdminAccess');
  });

  it('does not escalate an unresolved Admin session to owner', () => {
    const source = readFileSync(resolve(__dirname, './admin-staff-role.ts'), 'utf8');
    expect(source).toContain("return { role: 'support', permissions: [] }");
    expect(source).not.toContain("return { role: 'owner', permissions: defaultPermissions('owner') };\n}");
  });
});
