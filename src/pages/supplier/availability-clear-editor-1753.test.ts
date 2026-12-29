import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Phase 1753: Availability day Clear/Save gated for finance', () => {
  it('clearCap and day-sheet actions require canEditCalendar', () => {
    const src = readFileSync(resolve(__dirname, 'SupplierAvailability.tsx'), 'utf8');
    expect(src).toContain('Phase 1753');
    expect(src).toContain('canEditCalendar');
    expect(src).toMatch(/persistDayClosed[\s\S]*if \(!listingId \|\| !canEditCalendar\) return false/);
    expect(src).toMatch(/saveDayChanges[\s\S]*if \(!listing \|\| !canEditCalendar \|\| !editing\) return/);
    expect(src).toContain('disabled={!canEditCalendar || savingIso === editing.iso}');
    expect(src).toContain('disabled={!canEditCalendar || savingIso === editing.iso || scheduleSaving}');
  });
});
