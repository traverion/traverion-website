import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 3C: empty tour inclusions stay hidden', () => {
  it('does not render an inclusions stub when includes and excludes are both empty', () => {
    const src = readFileSync(resolve(__dirname, 'TourListingSections.tsx'), 'utf8');
    expect(src).not.toContain('This operator has not listed inclusions yet');
    expect(src).toMatch(/includes\.length > 0 \|\| excludes\.length > 0 \?/);
  });
});
