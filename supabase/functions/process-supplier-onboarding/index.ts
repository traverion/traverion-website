/**
 * Processes queued supplier onboarding. The supplier request only saves the
 * application. This worker creates the recipient, sends the stored agreement,
 * and reconciles verification. Failures stay on the job.
 *
 * Auth: EMAIL_DELIVERY_CRON_SECRET only.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { enqueueTransactionalEmail } from '../_shared/transactional-email.ts';
import {
  onboardingJobOutcome,
  onboardingRetryDelayMs,
  verificationConfirmationEmail,
  verificationEmailIdempotencyKey,
  verificationFinalizePlan,
} from '../_shared/supplier-onboarding-job.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function authorized(req: Request): boolean {
  const auth = req.headers.get('authorization')?.trim() ?? '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const expected = Deno.env.get('EMAIL_DELIVERY_CRON_SECRET')?.trim();
  if (!bearer || !expected || bearer.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i += 1) mismatch |= bearer.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

function supplierDue(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item)).filter((item) => item && !/pending_verification/i.test(item));
}

serve(async (req) => {
  if (req.method !== 'POST') return json({ success: false, error: 'POST required' }, 405);
  if (!authorized(req)) return json({ success: false, error: 'Unauthorized' }, 401);
  const url = Deno.env.get('SUPABASE_URL')?.trim();
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!url || !serviceKey) return json({ success: false, error: 'Server is missing its database credentials.' }, 500);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const workerName = 'process-supplier-onboarding';
  const { data: leaseOwner, error: leaseErr } = await admin.rpc('claim_background_worker', {
    p_name: workerName,
    p_seconds: 75,
  });
  if (leaseErr) return json({ success: false, error: leaseErr.message }, 500);
  if (!leaseOwner) {
    return json({ success: true, skipped: 'worker_in_progress', claimed: 0, processed: 0, provisioned: [] });
  }
  const run = async () => {
  let limit = 5;
  try {
    const body = await req.json();
    if (typeof body?.limit === 'number' && body.limit > 0) limit = Math.min(10, Math.floor(body.limit));
  } catch {
    limit = 5;
  }

  const { data: waitingProfiles } = await admin
    .from('supplier_profiles')
    .select('id')
    .not('verification_submitted_at', 'is', null)
    .is('stripe_connected_account_id', null)
    .is('archived_at', null)
    .eq('verification_status', 'pending')
    .limit(10);
  const provisioned: Array<Record<string, unknown>> = [];
  for (const row of waitingProfiles ?? []) {
    const supplierId = String(row.id ?? '');
    if (!supplierId) continue;
    const { data: allowed } = await admin
      .from('live_custom_onboarding_allowlist')
      .select('supplier_id')
      .eq('supplier_id', supplierId)
      .maybeSingle();
    if (!allowed) continue;
    const { data: existingJob } = await admin
      .from('supplier_onboarding_jobs')
      .select('supplier_id')
      .eq('supplier_id', supplierId)
      .maybeSingle();
    if (existingJob) continue;
    const provisionResponse = await fetch(`${url}/functions/v1/connect-supplier-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'provision_saved_application', supplier_id: supplierId }),
    });
    const provisionBody = await provisionResponse.json().catch(() => ({})) as Record<string, unknown>;
    provisioned.push({
      ok: provisionResponse.ok,
      success: provisionBody.success === true,
      submitted: provisionBody.submitted ?? [],
      missing: provisionBody.missing ?? [],
      error: typeof provisionBody.error === 'string' ? provisionBody.error.slice(0, 180) : null,
    });
  }

  const staleBefore = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  await admin
    .from('supplier_onboarding_jobs')
    .update({
      status: 'queued',
      locked_at: null,
      last_error: 'The previous attempt stopped before verification was saved.',
      next_attempt_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('status', 'running')
    .lt('locked_at', staleBefore);

  const { data: claimed, error: claimErr } = await admin.rpc('claim_supplier_onboarding_jobs', { p_limit: limit });
  if (claimErr) return json({ success: false, error: claimErr.message }, 500);
  const jobs = Array.isArray(claimed) ? claimed : [];
  let processed = 0;
  for (const job of jobs) {
    const supplierId = String(job.supplier_id ?? '');
    if (!supplierId) continue;
    const acceptance = {
      accepted_at: job.agreement_accepted_at,
      ip: job.agreement_ip,
      user_agent: job.agreement_user_agent ?? null,
      agreement_version: job.agreement_version,
      supplier_terms_version: job.supplier_terms_version,
    };
    const { data: before } = await admin
      .from('supplier_profiles')
      .select('verification_status, business_approved_at, stripe_connected_account_id, connect_onboarding_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_requirements_currently_due, connect_requirements_past_due, business_verified_email_sent_at')
      .eq('id', supplierId)
      .maybeSingle();
    if (!before?.business_approved_at) {
      await admin
        .from('supplier_onboarding_jobs')
        .update({
          status: 'waiting',
          locked_at: null,
          last_error: null,
          next_attempt_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('supplier_id', supplierId);
      processed += 1;
      continue;
    }
    const beforeDue = [
      ...supplierDue(before?.connect_requirements_currently_due),
      ...supplierDue(before?.connect_requirements_past_due),
    ];
    const alreadyProvisioned =
      Boolean(before?.stripe_connected_account_id) &&
      before?.connect_details_submitted === true &&
      before?.connect_payouts_enabled === true &&
      String(before?.connect_onboarding_status ?? '').toLowerCase() === 'complete' &&
      !String(before?.connect_disabled_reason ?? '').trim() &&
      beforeDue.length === 0;
    const response = await fetch(`${url}/functions/v1/connect-supplier-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(alreadyProvisioned
        ? { action: 'refresh', supplier_id: supplierId }
        : {
        action: 'submit_stored_application',
        supplier_id: supplierId,
        tos_accepted: true,
        agreement_version: acceptance.agreement_version,
        supplier_terms_accepted: true,
        supplier_terms_version: acceptance.supplier_terms_version,
        stored_acceptance: acceptance,
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const { data: profile } = await admin
      .from('supplier_profiles')
      .select('verification_status, business_approved_at, stripe_connected_account_id, connect_onboarding_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_requirements_currently_due, connect_requirements_past_due, connect_account_livemode, display_name, business_verified_email_sent_at')
      .eq('id', supplierId)
      .maybeSingle();
    const due = [
      ...supplierDue(profile?.connect_requirements_currently_due),
      ...supplierDue(profile?.connect_requirements_past_due),
      ...supplierDue(payload.remaining),
    ];
    const stripeComplete =
      Boolean(profile?.stripe_connected_account_id) &&
      profile?.connect_details_submitted === true &&
      profile?.connect_payouts_enabled === true &&
      String(profile?.connect_onboarding_status ?? '').toLowerCase() === 'complete' &&
      !String(profile?.connect_disabled_reason ?? '').trim() &&
      due.length === 0;
    const businessApproved = Boolean(profile?.business_approved_at);
    const gateBlocked = payload.gate_blocked === true;
    const technical = !gateBlocked && (!response.ok || payload.success !== true);
    const alreadyVerified = String(profile?.verification_status ?? '').toLowerCase() === 'verified';
    let committed = alreadyVerified;
    if (!technical && businessApproved && stripeComplete && !alreadyVerified) {
      const { data: saved, error: saveErr } = await admin
        .from('supplier_profiles')
        .update({ verification_status: 'verified', business_verification_feedback: null, updated_at: new Date().toISOString() })
        .eq('id', supplierId)
        .not('business_approved_at', 'is', null)
        .select('id')
        .maybeSingle();
      committed = !saveErr && Boolean(saved?.id);
      if (committed && profile) profile.verification_status = 'verified';
    }
    const outcome = gateBlocked
      ? { status: 'waiting' as const, retry: true, sendVerificationEmail: false }
      : onboardingJobOutcome({
      ok: !technical,
      technical,
      supplierDue: due,
      stripeComplete,
      traverionVerified: businessApproved && stripeComplete,
    });
    let emailSentAt = job.verification_email_sent_at ?? profile?.business_verified_email_sent_at ?? null;
    let confirmationAlreadySent = Boolean(emailSentAt);
    if (!confirmationAlreadySent && committed) {
      const { data: priorNotice } = await admin
        .from('transactional_email_log')
        .select('id')
        .eq('entity_id', supplierId)
        .eq('template_key', 'supplier_account_verified')
        .eq('status', 'sent')
        .limit(1)
        .maybeSingle();
      confirmationAlreadySent = Boolean(priorNotice?.id);
    }
    const finalize = verificationFinalizePlan({
      technicalFailure: technical || (businessApproved && stripeComplete && !committed),
      businessApproved,
      stripeComplete,
      alreadyVerified,
      confirmationAlreadySent,
    });
    if (committed && confirmationAlreadySent && !emailSentAt) {
      emailSentAt = new Date().toISOString();
      await admin
        .from('supplier_profiles')
        .update({ business_verified_email_sent_at: emailSentAt })
        .eq('id', supplierId)
        .is('business_verified_email_sent_at', null);
    }
    if (finalize.sendConfirmationEmail && committed && !emailSentAt) {
      const { data: authUser } = await admin.auth.admin.getUserById(supplierId);
      const email = authUser?.user?.email?.trim();
      if (email) {
        const message = verificationConfirmationEmail(
          String(profile?.display_name ?? ''),
          Deno.env.get('PARTNER_PORTAL_URL') ?? 'https://partner.traverion.com/partner'
        );
        const queued = await enqueueTransactionalEmail(admin, {
          idempotencyKey: verificationEmailIdempotencyKey(supplierId),
          channel: 'supplier',
          templateKey: 'supplier_account_verified',
          recipientEmail: email,
          entityType: 'supplier',
          entityId: supplierId,
          payload: {
            from: Deno.env.get('SUPPLIER_EMAIL_FROM') ?? 'Traverion <no-reply@traverion.com>',
            to: [email],
            subject: message.subject,
            text: message.text,
            html: message.html,
          },
        });
        if (queued.ok) {
          emailSentAt = new Date().toISOString();
          await admin
            .from('supplier_profiles')
            .update({ business_verified_email_sent_at: emailSentAt })
            .eq('id', supplierId)
            .is('business_verified_email_sent_at', null);
        }
      }
    }
    const status = outcome.sendVerificationEmail && !emailSentAt ? 'waiting' : outcome.status;
    const delay = gateBlocked
      ? 15 * 60 * 1000
      : status === 'waiting'
        ? 120_000
        : outcome.retry
          ? onboardingRetryDelayMs(Number(job.attempts ?? 1))
          : 0;
    const next = status === 'action_required' || status === 'succeeded'
      ? job.next_attempt_at
      : new Date(Date.now() + delay).toISOString();
    await admin
      .from('supplier_onboarding_jobs')
      .update({
        status,
        locked_at: null,
        last_error: gateBlocked
          ? String(payload.error ?? 'LIVE payout account creation is turned off.').slice(0, 500)
          : technical
            ? String(payload.error ?? 'Provisioning needs another attempt.').slice(0, 500)
            : null,
        next_attempt_at: next ?? job.next_attempt_at,
        verification_email_sent_at: emailSentAt,
        updated_at: new Date().toISOString(),
      })
      .eq('supplier_id', supplierId);
    processed += 1;
  }
  return json({ success: true, claimed: jobs.length, processed, provisioned });
  };
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil: (promise: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(run().finally(async () => {
      await admin.rpc('release_background_worker', { p_name: workerName, p_owner: leaseOwner });
    }));
    return json({ success: true, accepted: true });
  }
  try {
    return await run();
  } finally {
    await admin.rpc('release_background_worker', { p_name: workerName, p_owner: leaseOwner });
  }
});
