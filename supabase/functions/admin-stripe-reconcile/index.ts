/**
 * Read-only list of unresolved Stripe-to-ledger discrepancies.
 * Missing table returns installed:false. This function does not charge, refund, transfer, or pay out.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return json({ error: 'Supabase is not configured.' }, 500);

  const authHeader = req.headers.get('Authorization')?.trim() ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return json({ error: 'Missing or invalid Authorization' }, 401);
  }
  const jwt = authHeader.slice(7).trim();
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) return json({ error: 'Unauthorized' }, 401);
  if (userData.user.app_metadata?.role !== 'admin') {
    return json({ error: 'Forbidden: Traverion admin role required.' }, 403);
  }
  const email = authUserVerifiedEmail(userData.user);
  if (!email) return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);
  const { data: adminRows, error: adminError } = await admin.from('admin').select('email');
  if (adminError) return json({ error: 'Admin configuration error' }, 500);
  if (!adminRows || adminRows.length !== 1) {
    return json({ error: 'Admin API misconfigured: public.admin must contain exactly one row.' }, 503);
  }
  const allowed = String((adminRows[0] as { email?: string | null }).email ?? '').trim().toLowerCase();
  if (!allowed || allowed !== email) return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);

  const { data, error } = await admin
    .from('booking_stripe_reconcile_findings')
    .select('id, booking_id, code, detail, stripe_amount_minor, traverion_amount_minor, created_at')
    .is('resolved_at', null)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    const message = error.message ?? '';
    const missing = /does not exist|schema cache|booking_stripe_reconcile_findings/i.test(message);
    if (missing) {
      return json({
        installed: false,
        findings: [],
        note: 'Stripe comparison is not installed on this database. Payout execution stays off.',
      });
    }
    return json({ error: 'Could not load Stripe discrepancies.' }, 500);
  }

  return json({
    installed: true,
    findings: data ?? [],
    note: 'An unresolved discrepancy blocks that booking from settlement. This view does not move money.',
  });
});
