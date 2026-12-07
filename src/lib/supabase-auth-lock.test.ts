import { afterEach, describe, expect, it } from 'vitest';
import { SUPABASE_AUTH_LOCK_MS, fetchWithTimeout, supabaseAuthLock } from './supabase';

const originalNavigator = globalThis.navigator;

afterEach(() => {
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    configurable: true,
  });
});

describe('supabaseAuthLock', () => {
  it('runs immediately when the browser has no lock manager', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
    });
    await expect(supabaseAuthLock('lock:sb', -1, async () => 'open')).resolves.toBe('open');
  });

  it('does not wait forever when another tab holds the auth lock', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        locks: {
          request: (_name: string, opts: { signal: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              opts.signal.addEventListener('abort', () => {
                reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
              });
            }),
        },
      },
      configurable: true,
    });
    const started = Date.now();
    await expect(supabaseAuthLock('lock:sb', -1, async () => 'open')).resolves.toBe('open');
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(SUPABASE_AUTH_LOCK_MS - 50);
    expect(elapsed).toBeLessThan(SUPABASE_AUTH_LOCK_MS + 2_000);
  }, 20_000);

  it('still runs when LockManager.request throws Illegal invocation', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        locks: {
          request() {
            throw new TypeError("Failed to execute 'request' on 'LockManager': Illegal invocation");
          },
        },
      },
      configurable: true,
    });
    await expect(supabaseAuthLock('lock:sb', -1, async () => 'open')).resolves.toBe('open');
  });

  it('rejects a fetch that never settles', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
    try {
      await expect(fetchWithTimeout('https://example.test/never')).rejects.toThrow(/timed out/i);
    } finally {
      globalThis.fetch = original;
    }
  }, 20_000);

  it('runs the locked function only once when the lock is abandoned', async () => {
    let calls = 0;
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        locks: {
          request: (_name: string, opts: { signal: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              opts.signal.addEventListener('abort', () => {
                reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
              });
            }),
        },
      },
      configurable: true,
    });
    await supabaseAuthLock('lock:sb-once', -1, async () => {
      calls += 1;
      return 'once';
    });
    expect(calls).toBe(1);
  }, 20_000);
});
