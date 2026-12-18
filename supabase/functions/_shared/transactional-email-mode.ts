/**
 * Staging email modes:
 * - log_only: claim idempotency and do not call Resend.
 * - resend_test: deliver only to a Resend test sink, never to the booking address.
 * Production must not use either mode.
 */
const PRODUCTION_PROJECT_REF = 'xcopqllkulxfkpunetbc';

export function transactionalEmailMode(): 'send' | 'log_only' | 'resend_test' {
  const mode = (Deno.env.get('TRANSACTIONAL_EMAIL_MODE') || '').trim().toLowerCase();
  if (mode === 'log_only' || mode === 'resend_test') return mode;
  return 'send';
}

export function isTransactionalEmailLogOnly(): boolean {
  return transactionalEmailMode() === 'log_only';
}

export function transactionalEmailTestRecipient(): string {
  const configured = (Deno.env.get('TRANSACTIONAL_EMAIL_TEST_RECIPIENT') || '').trim().toLowerCase();
  if (configured.endsWith('@resend.dev')) return configured;
  return 'delivered@resend.dev';
}

export function resendTestDeliveryAllowed(): { ok: true; to: string } | { ok: false; error: string } {
  const url = Deno.env.get('SUPABASE_URL') || '';
  if (url.includes(PRODUCTION_PROJECT_REF)) {
    return { ok: false, error: 'refusing resend_test on the production project' };
  }
  return { ok: true, to: transactionalEmailTestRecipient() };
}
