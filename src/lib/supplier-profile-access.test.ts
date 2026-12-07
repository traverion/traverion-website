import { describe, expect, it } from 'vitest';
import { classifySupplierProfileAccess } from './supplierPortalAccess';

describe('classifySupplierProfileAccess', () => {
  it('keeps an active supplier, a closed supplier, a missing row, and a failed read apart', () => {
    expect(classifySupplierProfileAccess({ archived_at: null }, false)).toBe('active');
    expect(classifySupplierProfileAccess({ archived_at: '2026-12-02T00:00:00Z' }, false)).toBe('archived');
    expect(classifySupplierProfileAccess(null, false)).toBe('missing');
    expect(classifySupplierProfileAccess(null, true)).toBe('unknown');
    expect(classifySupplierProfileAccess({ archived_at: '2026-12-02T00:00:00Z' }, true)).toBe('unknown');
  });
});
