import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const flow = readFileSync('src/components/supplier/SupplierOnboardingFlow.tsx', 'utf8');
const css = readFileSync('src/index.css', 'utf8');

describe('review and submit screen', () => {
  it('uses one summary container and a three-action footer', () => {
    expect(flow).toContain('className="supplier-review"');
    expect(flow).toContain('supplier-onboarding-footer__actions--review');
    expect(flow).toContain('Exit & save');
    expect(flow).toContain("? 'Submit for verification'");
    expect(flow).toContain('if (input.draftReview) return !input.reviewBlocked');
    expect(flow).toContain('label="Document"');
    expect(flow).toContain('label="Front"');
    expect(flow).toContain("? 'Saved' : 'Not saved'");
    expect(css).toContain('width: 24px');
    expect(css).toContain('height: 24px');
    expect(flow).toContain('Traverion Supplier Terms');
    expect(flow).toContain('Recipient agreement');
    expect(flow).toContain('Stripe Privacy Policy');
    expect(flow).toContain('STRIPE_RECIPIENT_DISCLOSURE');
    expect(css).toContain('.supplier-review__section:first-child');
    expect(css).not.toContain('.supplier-review__section {\n  display: flex;\n  flex-direction: column;\n  gap: 0.55rem;\n  padding: 0.8rem 0.95rem;\n  border: 1px solid #e6eaf0;');
  });

  it('hides the progress rule on the review footer and keeps submission behind the existing checks', () => {
    const footer = flow.slice(flow.indexOf('footer={'), flow.indexOf('supplier-onboarding-shell'));
    expect(footer).toContain('draftReview ? null');
    expect(footer).toContain('Back');
    expect(footer).toContain('Exit & save');
    expect(footer).toContain('controlsLocked || !mandatoryReady || Boolean(error)');
    expect(footer).toContain('submissionLocked');
    expect(flow).toContain('Submission is already in progress');
  });
});
