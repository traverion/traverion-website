import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('listing creation density tokens', () => {
  it('shares control height, section gap, card padding, and form-end spacing', () => {
    const css = read('../../../index.css');
    expect(css).toContain('--lc-control-h: 2.625rem');
    expect(css).toContain('--lc-section-gap: 1.25rem');
    expect(css).toContain('--lc-card-pad: 0.75rem');
    expect(css).toContain('--lc-form-end: 2.5rem');
    expect(css).toContain('min-height: var(--lc-control-h, 2.625rem)');
    expect(css).toContain('padding-bottom: var(--lc-form-end, 2.5rem)');
    expect(css).toContain('.listing-creation-option-shell');
    expect(css).toContain('.listing-creation-schedule-workspace');
  });

  it('keeps the centered column and resets nested editor scroll on step changes', () => {
    const workspace = read('ListingCreationWorkspace.tsx');
    const form = read('../../../pages/supplier/SupplierListingForm.tsx');
    const rental = read('RentalOptionEditor.tsx');
    expect(workspace).toContain('ListingCreationColumn');
    expect(form).toContain("document.querySelector('.listing-creation-content')?.scrollTo({ top: 0 })");
    expect(form).toContain("document.querySelector('.listing-creation-option-body')?.scrollTo({ top: 0 })");
    expect(form).toContain("document.querySelector('.listing-creation-schedule-body')?.scrollTo({ top: 0 })");
    expect(rental).toContain('node.scrollTop = 0');
    expect(rental).toContain('max-w-[700px]');
  });

  it('keeps compact age-category pricing with live commission and inline add', () => {
    const pricing = read('SchedulePricingEditor.tsx');
    expect(pricing).toContain('lc-pricing-category');
    expect(pricing).toContain('lc-pricing-add');
    expect(pricing).toContain('Add a category');
    expect(pricing).toContain('Commission ({commissionPct})');
    expect(pricing).toContain('You receive');
    expect(pricing).toContain('previewSupplierEarningsFromGross');
    expect(pricing).toContain('sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.05fr)]');
    expect(pricing).toContain('{c.label || \'Category\'}');
    expect(pricing).toContain('categoryMeta(c)');
    expect(pricing).not.toContain('border-dashed');
    expect(pricing).not.toContain('p-4 sm:p-5');
  });
});
