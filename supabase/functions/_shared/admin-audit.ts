import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

const BLOCKED_DETAIL_KEYS = new Set([
  'password',
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'secret',
  'service_role',
  'iban',
  'card',
]);

export function sanitizeAdminAuditDetail(detail: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(detail ?? {})) {
    if (BLOCKED_DETAIL_KEYS.has(key.toLowerCase())) continue;
    if (typeof value === 'string' && value.length > 240) {
      clean[key] = `${value.slice(0, 240)}…`;
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

export async function recordAdminAudit(
  admin: SupabaseClient,
  actorEmail: string,
  action: string,
  target: string | null,
  detail: Record<string, unknown> = {}
): Promise<void> {
  try {
    await admin.from('admin_audit_events').insert({
      actor_email: actorEmail,
      action,
      target_email: target,
      detail: sanitizeAdminAuditDetail(detail),
    });
  } catch {
    /* The sensitive action already completed. Audit write failure must not invent a second mutation. */
  }
}
