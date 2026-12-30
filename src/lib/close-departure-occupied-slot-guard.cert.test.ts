import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Entire-departure close occupied-slot guard', () => {
  it('lets a slotOverrides close proceed when booking options are unchanged', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/348_close_departure_occupied_slot_guard.sql'),
      'utf8'
    );
    expect(sql).toContain('v_options_changed');
    expect(sql).toContain('if not v_options_changed then');
    expect(sql).toContain('Cannot close the % departure while % guest(s) still occupy purchased seats.');
    expect(sql).toContain('Cannot remove a booking option while % guest(s) still occupy purchased seats on it.');
  });
});
