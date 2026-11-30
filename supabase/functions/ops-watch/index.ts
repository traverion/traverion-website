/**
 * Public uptime probe. Returns 200 only when the database health collector
 * has written a healthy report in the last 15 minutes. Details stay in the
 * database; this response does not list gates, ids, or failure reasons.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

serve(async () => {
  const url = Deno.env.get('SUPABASE_URL')?.trim();
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!url || !key) return json({ ok: false }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await admin
    .from('ops_health_reports')
    .select('ok, created_at')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data?.created_at) return json({ ok: false }, 503);
  const ageMs = Date.now() - new Date(data.created_at as string).getTime();
  const fresh = Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 15 * 60 * 1000;
  const healthy = data.ok === true && fresh;
  return json({ ok: healthy, checked_at: data.created_at }, healthy ? 200 : 503);
});
