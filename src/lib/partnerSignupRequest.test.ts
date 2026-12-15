import { describe, expect, it } from 'vitest';
import { partnerAccountDidNotRespond } from './partnerSignupFailure';
import { shareInflight } from './partnerSignupRequest';

describe('partner signup single flight', () => {
  it('runs one request when the same email is submitted twice', async () => {
    const bucket = new Map<string, Promise<string>>();
    let started = 0;
    const first = shareInflight(bucket, 'contact@royalnordic.fi', async () => {
      started += 1;
      return 'once';
    });
    const second = shareInflight(bucket, 'contact@royalnordic.fi', async () => {
      started += 1;
      return 'twice';
    });
    await expect(Promise.all([first, second])).resolves.toEqual(['once', 'once']);
    expect(started).toBe(1);
    expect(bucket.size).toBe(0);
  });

  it('does not treat a timeout as proof the login is absent', () => {
    expect(partnerAccountDidNotRespond('Supabase request timed out after 25000ms')).toBe(true);
    expect(partnerAccountDidNotRespond('Could not check the partner account. Try again.')).toBe(true);
    expect(partnerAccountDidNotRespond('User already registered')).toBe(false);
  });
});
