import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1626: messages empty Write first message CTA', () => {
  it('keeps a compact empty chat state beside the composer', () => {
    const src = readFileSync(resolve(__dirname, 'BookingMessageThread.tsx'), 'utf8');
    expect(src).toContain('No messages yet');
    expect(src).toContain('tv-chat__empty');
    expect(src).toContain('tv-chat__composer');
  });
});
