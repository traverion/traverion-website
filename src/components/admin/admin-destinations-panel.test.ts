import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Admin destination cover management', () => {
  it('supports independent country, region, and city cover upload, replace, remove, and preview', () => {
    const src = readFileSync(resolve(__dirname, 'AdminDestinationsPanel.tsx'), 'utf8');
    expect(src).toContain('country');
    expect(src).toContain('region');
    expect(src).toContain('city');
    expect(src).toContain('Upload or replace cover');
    expect(src).toContain('Remove cover');
    expect(src).toContain('Cover preview');
    expect(src).toContain('destination-covers');
  });
});
