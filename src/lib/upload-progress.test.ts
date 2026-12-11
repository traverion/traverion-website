import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { measuredUploadPercent } from './upload-progress';

describe('measured upload progress', () => {
  it('accepts a real byte ratio and rejects guesses', () => {
    expect(measuredUploadPercent(0)).toBe(0);
    expect(measuredUploadPercent(0.42)).toBe(42);
    expect(measuredUploadPercent(1)).toBe(100);
    expect(measuredUploadPercent(Number.NaN)).toBeNull();
    expect(measuredUploadPercent(1.2)).toBeNull();
  });

  it('spins without motion when reduced motion is requested', () => {
    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('.tv-spinner');
    expect(css).toContain('.tv-btn-busy.is-busy .tv-btn-busy__text');
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.tv-spinner');
  });
});