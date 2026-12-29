import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

describe('StayDetails sticky quote honesty (Phase 1546)', () => {
  const src = readFileSync(join(here, '../pages/StayDetails.tsx'), 'utf8');

  it('does not invent catalog nightly when dates are set but quote failed', () => {
    expect(src).toContain('Phase 1546');
    expect(src).toMatch(
      /quoteOk[\s\S]*formatMoney\(total[\s\S]*checkIn && checkOut[\s\S]*'Price unavailable'/
    );
    // Failed-quote path must not fall straight to nightly catalog when range is chosen.
    expect(src).not.toMatch(
      /quoteOk \? formatMoney\(total, currency\) : nightly > 0 \? formatMoney\(nightly/
    );
  });
});

describe('StayDetails desktop aside honesty (Phase 1548)', () => {
  const src = readFileSync(join(here, '../pages/StayDetails.tsx'), 'utf8');

  it('hides aside catalog nightly when check-in/out set and quote failed', () => {
    expect(src).toMatch(
      /checkIn && checkOut && stayQuote && !stayQuote\.ok \? \(\s*<p[^>]*>\s*Price unavailable\s*<\/p>/
    );
    expect(src).not.toMatch(
      /checkIn && checkOut && stayQuote && !stayQuote\.ok[\s\S]{0,200}formatMoney\(nightly, currency\)/
    );
  });
});

describe('StayDetails page hero honesty (Phase 1557)', () => {
  const src = readFileSync(join(here, '../pages/StayDetails.tsx'), 'utf8');

  it('header does not show catalog nightly; aside and sticky hide it when dates set and quote failed', () => {
    const header = src.slice(src.indexOf('<header>'), src.indexOf('</header>'));
    expect(header).not.toMatch(/formatMoney\(nightly/);
    expect(header).not.toContain('per night');
    expect(src).toMatch(
      /checkIn && checkOut && stayQuote && !stayQuote\.ok \? \(\s*<p[^>]*>\s*Price unavailable\s*<\/p>/
    );
    expect(src).toMatch(/checkIn && checkOut\s*\n\s*\? 'Price unavailable'/);
  });
});

describe('StayDetails desktop panel quoted hero (Phase 1562)', () => {
  const src = readFileSync(join(here, '../pages/StayDetails.tsx'), 'utf8');

  it('shows stayQuote total as panel hero when quote ok', () => {
    expect(src).toMatch(
      /quoteOk && stayQuote\?\.ok[\s\S]*formatMoney\(stayQuote\.totalAmount, stayQuote\.currency\)/
    );
  });
});

describe('StayDetails quoted total surfaces (Phase 1563)', () => {
  const src = readFileSync(join(here, '../pages/StayDetails.tsx'), 'utf8');

  it('shows stayQuote total in aside and sticky when quote ok', () => {
    expect(src).toMatch(
      /quoteOk && stayQuote\?\.ok[\s\S]*formatMoney\(stayQuote\.totalAmount, stayQuote\.currency\)/
    );
    expect(src).toMatch(/quoteOk\s*\n\s*\? formatMoney\(total, currency\)/);
    expect(src).toMatch(/quoteOk \? 'total'/);
  });
});
