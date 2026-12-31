import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/index.css', 'utf8');
const flow = readFileSync('src/components/supplier/SupplierOnboardingFlow.tsx', 'utf8');
const stepper = readFileSync('src/components/supplier/OnboardingStepper.tsx', 'utf8');
const workspace = readFileSync('src/components/supplier/listing-creation/ListingCreationWorkspace.tsx', 'utf8');

describe('partner onboarding desktop layout', () => {
  it('keeps supplier onboarding out of the 700px listing-creation column', () => {
    expect(flow).toContain('onboardingColumn');
    expect(workspace).toContain('onboardingColumn');
    expect(css).toContain('.listing-creation-column--onboarding');
    expect(css).toContain('max-width: 1060px');
  });

  it('centers a 1000–1100px workspace with a 220–240px rail and 600–680px form', () => {
    expect(css).toContain('grid-template-columns: 15rem minmax(0, 42.5rem)');
    expect(css).toContain('width: min(100%, 66.25rem)');
    expect(css).not.toContain('minmax(11rem, 1fr) minmax(0, 40rem) minmax(11rem, 1fr)');
    expect(css).toContain('.supplier-onboarding-footer');
    expect(css).toContain('.supplier-stepper ol.supplier-stepper__screens');
  });

  it('keeps the five sections and nested step titles in the progress rail', () => {
    expect(stepper).toContain('supplier-stepper__screens');
    expect(stepper).toContain('ONBOARDING_PHASE_STEPS');
    expect(flow).toContain('screens={route}');
    expect(flow).toContain('screen={screen}');
  });

  it('lets the Business ID field use the full form width', () => {
    expect(flow).toContain('id="company-reg"');
    expect(flow).toMatch(/id="company-reg"[\s\S]*className="supplier-onboarding-grid__wide"/);
  });
});
