import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(__dirname, '../../supabase/migrations/316_ops_hardening.sql'),
  'utf8'
);

describe('ops hardening migration', () => {
  it('archives only rows whose login and profile are both missing', () => {
    expect(sql).toContain('auth_user_and_supplier_profile_missing');
    expect(sql).toContain('not exists');
    expect(sql).toContain('supplier_team_orphan_archive');
    expect(sql).toContain('stm.supplier_id = stm.user_id');
    expect(sql).not.toMatch(/update\s+public\.supplier_team_members\s+set\s+supplier_id/i);
  });

  it('keeps financial gates closed and reports when one opens', () => {
    expect(sql).toContain('financial_gate_opened');
    expect(sql).toContain("'money_movement', false");
    expect(sql).not.toMatch(/set\s+value_int\s*=\s*1/i);
  });

  it('slows the email worker and clears launches that never started', () => {
    expect(sql).toContain("'*/5 * * * *'");
    expect(sql).toContain('cleared stalled launch with no start time');
    expect(sql).toContain("statement_timeout', '8000'");
  });

  it('does not invent missing onboarding values', () => {
    expect(sql).toContain("'writes', false");
    expect(sql).not.toMatch(/update\s+public\.supplier_profiles/i);
  });
});
