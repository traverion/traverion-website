import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(resolve(__dirname, 'SupplierCancellationWorkflow.tsx'), 'utf8');

describe('Partner cancellation center', () => {
  it('portals a full-screen overlay with a sticky footer and three named steps', () => {
    expect(src).toContain('createPortal');
    expect(src).toContain('document.body');
    expect(src).toContain('h-[100dvh]');
    expect(src).toContain('Close cancellation center');
    expect(src).toContain('Select bookings');
    expect(src).toContain('Cancellation reason');
    expect(src).toContain('Review and confirm');
    expect(src).toContain('Customer communication preview');
    expect(src).toContain('overflow-y-auto');
    expect(src).toContain('shrink-0 border-t');
    expect(src).not.toContain('w-[300%]');
    expect(src).not.toContain('translateX');
  });

  it('distinguishes selected-booking cancels from entire-departure cancels', () => {
    expect(src).toContain('Cancel selected bookings');
    expect(src).toContain('Cancel entire departure');
    expect(src).toContain('Select entire departure');
    expect(src).toContain('cancellationInventorySummary(inventoryPlan, closeFullDepartures)');
    expect(src).toContain('Affected bookings');
    expect(src).toContain('Customer refunds');
  });
});
