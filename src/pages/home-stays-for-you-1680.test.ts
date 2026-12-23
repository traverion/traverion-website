import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Home stays section copy', () => {
  it('uses a destination-aware stays heading without personalization claims', () => {
    const src = readFileSync(resolve(__dirname, 'Home.tsx'), 'utf8');
    expect(src).toContain('staysSectionTitle');
    expect(src).toContain('Stays in ${staysCity}');
    expect(src).not.toContain('Inspired by you');
    expect(src).not.toContain('Places to stay near your recent discoveries.');
    expect(src).not.toContain('Ranked from your recent browsing');
  });
});
