import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { onboardingRefusalStatus } from '../../supabase/functions/_shared/onboarding-refusal.ts';

const root = resolve(__dirname, '../..');

describe('expected onboarding refusals', () => {
  it('returns 403 for a closed live-creation gate', () => {
    expect(
      onboardingRefusalStatus(
        'Payout connection is not open for your account yet. Your details stay saved.'
      )
    ).toBe(403);
  });

  it('returns 403 for verification and in-progress refusals', () => {
    expect(onboardingRefusalStatus('Finish Traverion business verification before payout connection.')).toBe(403);
    expect(onboardingRefusalStatus('Payout account creation is already in progress')).toBe(403);
    expect(onboardingRefusalStatus('Live connected accounts cannot be switched here.')).toBe(403);
  });

  it('leaves unexpected failures unclassified', () => {
    expect(onboardingRefusalStatus('stripe connection reset')).toBeNull();
  });

  it('is used by the onboarding function instead of a blanket 500', () => {
    const source = readFileSync(
      resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'),
      'utf8'
    );
    expect(source).toContain('onboardingRefusalStatus');
    expect(source).toContain('refusal ?? 500');
  });
});
