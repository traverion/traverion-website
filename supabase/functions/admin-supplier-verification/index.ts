/**
 * Traverion staff: admin API (JWT + app_metadata.role === 'admin').
 *
 * Enable verify_jwt in supabase/config.toml for this function.
 *
 * Grant admin: run supabase/manual/grant_traverion_admin.sql for your staff email.
 *
 * Secrets: SUPABASE_SERVICE_ROLE_KEY (auto).
 * Access: JWT must have app_metadata.role === 'admin' and email must match the single row in public.admin.
 */
// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { actionAllowed, defaultPermissions, effectivePermissions, isStaffRole, type AdminRole } from '../_shared/admin-permissions.ts';
import { recordAdminAudit } from '../_shared/admin-audit.ts';
import { adminMfaChallengeSatisfied, jwtAssuranceLevel } from '../_shared/admin-mfa.ts';
import {
  assessLiveAccountsV2PilotEligibility,
  normalizePilotLegalName,
  type LivePilotProfileInput,
} from '../_shared/live-accounts-v2-pilot-eligibility.ts';
import { getBusinessApprovalBlockers } from '../_shared/supplier-business-approval.ts';
import { stripeRecipientVerificationBlockers } from '../_shared/stripe-recipient-verification.ts';
import { enqueueTransactionalEmail, kickTransactionalDelivery } from '../_shared/transactional-email.ts';
import {
  verificationConfirmationEmail,
  verificationEmailIdempotencyKey,
  verificationFinalizePlan,
} from '../_shared/supplier-onboarding-job.ts';
import { partnerSiteOrigin, travelerSiteOrigin } from '../_shared/site-origins.ts';
import Stripe from 'https://esm.sh/stripe@16.12.0?target=deno';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import { LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED } from '../_shared/live-supplier-transfer-executor.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SIGNED_URL_TTL = 3600;
const PARTNER_PORTAL = partnerSiteOrigin();

async function attachBookingProcessingFee(
  admin: ReturnType<typeof createClient>,
  bookingId: string,
  investigation: unknown
): Promise<Record<string, unknown>> {
  const payload =
    investigation && typeof investigation === 'object'
      ? { ...(investigation as Record<string, unknown>) }
      : { ok: false };
  if (payload.ok === false) return payload;
  const { data: fee, error } = await admin
    .from('booking_stripe_processing_fees')
    .select(
      'booking_id, currency, charge_currency, fee_currency, stripe_fee_minor, commission_minor, platform_revenue_after_fee_minor, conversion_required, refund_fee_returned_minor, exchange_rate, recorded_at'
    )
    .eq('booking_id', bookingId)
    .maybeSingle();
  payload.processing_fee = error ? null : (fee ?? null);
  payload.processing_fee_unavailable = Boolean(error);
  return payload;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

type AdminRow = Record<string, unknown>;

function adminRows(value: unknown): AdminRow[] {
  return Array.isArray(value)
    ? value.filter((row): row is AdminRow => Boolean(row) && typeof row === 'object')
    : [];
}

function adminText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function verificationDecisionHtml(opts: {
  headline: string;
  sub: string;
  businessName: string;
  ctaLabel: string;
  ctaHref: string;
}): string {
  const logo = `${PARTNER_PORTAL}/traverionlogotransparent.png?v=4`;
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f6f8;font-family:system-ui,-apple-system,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6f8;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
<tr><td style="padding:28px 28px 12px;text-align:center;background:#ffffff;">
<img src="${logo}" width="200" height="auto" alt="Traverion" style="display:block;margin:0 auto;max-width:85%;height:auto;border:0;"/>
</td></tr>
<tr><td style="padding:8px 32px 8px;font-size:20px;font-weight:700;color:#003580;font-family:Georgia,serif;">${escapeHtml(opts.headline)}</td></tr>
<tr><td style="padding:0 32px 16px;font-size:14px;line-height:1.5;color:#4b5563;">${escapeHtml(opts.sub)}</td></tr>
<tr><td style="padding:0 32px 24px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #e5e7eb;padding-top:16px;">
<tr><td style="padding:6px 0;font-size:14px;color:#6b7280;vertical-align:top;">Business</td><td style="padding:6px 0;font-size:14px;color:#111827;font-weight:600;">${escapeHtml(opts.businessName)}</td></tr>
</table>
</td></tr>
<tr><td style="padding:0 32px 32px;">
<a href="${escapeHtml(opts.ctaHref)}" style="display:inline-block;padding:12px 20px;background:#003580;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">${escapeHtml(opts.ctaLabel)}</a>
</td></tr>
</table>
<p style="font-size:12px;color:#9ca3af;margin-top:16px;">You are receiving this because you manage a supplier account on Traverion.</p>
<p style="font-size:12px;color:#9ca3af;"><a href="${travelerSiteOrigin()}" style="color:#003580;">traverion.com</a></p>
</td></tr></table></body></html>`;
}

async function resolveSupplierRecipientEmail(
  admin: ReturnType<typeof createClient>,
  supplierId: string
): Promise<string | null> {
  const { data } = await admin.auth.admin.getUserById(supplierId);
  const email = data?.user?.email?.trim();
  return email || null;
}

async function sendResendEmail(opts: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const fromEmail = Deno.env.get('SUPPLIER_EMAIL_FROM') ?? 'Traverion <no-reply@traverion.com>';
  if (!apiKey) return { ok: false, error: 'RESEND_API_KEY not configured' };

  const resendResp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [opts.to],
      subject: opts.subject,
      text: opts.text,
      html: opts.html,
    }),
  });
  const resendJson = (await resendResp.json().catch(() => ({}))) as { message?: string; id?: string };
  if (!resendResp.ok) {
    return { ok: false, error: resendJson?.message ?? `Resend HTTP ${resendResp.status}` };
  }
  return { ok: true, id: resendJson?.id ?? null };
}

type Body = {
  action:
    | 'stats'
    | 'list'
    | 'list_verified'
    | 'detail'
    | 'approve_business'
    | 'reject_business'
    | 'request_changes_business'
    | 'approve_payout'
    | 'reject_payout'
    | 'verification_review_history'
    | 'list_portal_notifications'
    | 'create_portal_notification'
    | 'delete_portal_notification'
    | 'bookings_list'
    | 'booking_filter_options'
    | 'booking_ops_detail'
    | 'rental_ops_exceptions'
    | 'finance_summary'
    | 'finance_processing_fees_list'
    | 'finance_ledger_list'
    | 'record_supplier_payout'
    | 'list_contact_inquiries'
    | 'update_contact_inquiry_status'
    | 'listings_moderation_list'
    | 'force_unpublish_listing'
    | 'content_reports_list'
    | 'resolve_content_report'
    | 'hide_review'
    | 'restore_review'
    | 'moderate_content_report'
    | 'support_cases_list'
    | 'support_case_resolve'
    | 'support_case_action'
    | 'support_case_email_retry'
    | 'commercial_terms_get'
    | 'commercial_terms_set'
    | 'traveler_checkout_get'
    | 'traveler_checkout_set'
    | 'traveler_checkout_allowlist_add'
    | 'traveler_checkout_allowlist_remove'
    | 'payout_periods_list'
    | 'approve_payout_period'
    | 'payout_ops_overview'
    | 'payout_period_detail'
    | 'commercial_directory'
    | 'overdue_tour_completions_list'
    | 'financial_job_runs_list'
    | 'recovery_obligations_list'
    | 'supplier_financial_readiness'
    | 'prepare_due_payouts'
    | 'pilot_payout_preview'
    | 'pilot_payout_prepare'
    | 'live_payout_pilot_status'
    | 'live_payout_pilot_authorize'
    | 'live_payout_pilot_disable'
    | 'inspect_connect_readiness'
    | 'refresh_connect_status'
    | 'inspect_supplier_offboarding'
    | 'permanently_offboard_supplier'
    | 'inspect_connect_webhook_coverage'
    | 'payout_readiness_status'
    | 'platform_liquidity_status'
    | 'platform_reserve_config_set'
    | 'prepare_runs_list'
    | 'transfer_reversals_list'
    | 'mark_payout_period_paid'
    | 'refresh_earning_eligibility'
    | 'reconcile_supplier_commercial'
    | 'booking_financial_investigation'
    | 'tour_payment_ledger_reconcile'
    | 'tour_payout_readiness'
    | 'set_booking_service_fulfillment'
    | 'financial_hold_set'
    | 'financial_hold_release'
    | 'prepare_refund_instruction'
    | 'marketplace_reset'
    | 'users_list'
    | 'suppliers_directory'
    | 'supplier_archive_detail'
    | 'archive_supplier'
    | 'restore_supplier'
    | 'suspend_supplier'
    | 'unsuspend_supplier'
    | 'consumers_directory'
    | 'list_live_v2_pilot_candidates'
    | 'assess_live_v2_pilot'
    | 'approve_live_v2_pilot';
  supplierId?: string;
  /** P9.12 LIVE Accounts v2 pilot approval — never enables the creation gate. */
  ownerConfirmed?: boolean;
  stripeVerificationAcknowledged?: boolean;
  confirmLivePilot?: boolean;
  confirmPhrase?: string;
  livePilotNote?: string;
  livePilotExpiresAt?: string;
  connectedAccountId?: string;
  feedback?: string | null;
  archiveReason?: string | null;
  notificationTitle?: string;
  notificationBody?: string;
  notificationVariant?: string;
  notificationAudience?: string;
  supplierUserId?: string;
  notificationId?: string;
  bookingStatus?: string;
  bookingSearch?: string;
  bookingSupplierId?: string;
  bookingListingId?: string;
  bookingPage?: number;
  bookingPageSize?: number;
  bookingSort?: string;
  bookingTravelFrom?: string;
  bookingTravelTo?: string;
  bookingCreatedFrom?: string;
  bookingCreatedTo?: string;
  bookingPaymentStatus?: string;
  opsBookingId?: string;
  inquiryId?: string;
  inquiryStatus?: string;
  payoutSupplierId?: string;
  payoutAmount?: number;
  payoutCurrency?: string;
  payoutPeriodStart?: string;
  payoutPeriodEnd?: string;
  payoutStatus?: string;
  payoutNote?: string | null;
  payoutPaymentReference?: string | null;
  listingId?: string;
  listingSearch?: string;
  moderationReason?: string;
  reportId?: string;
  reportStatus?: string;
  reportResolutionNote?: string | null;
  reviewId?: string;
  hideReviewReason?: string;
  reportAction?: string;
  reportInternalNote?: string | null;
  reportSupplierMessage?: string | null;
  commercialPlanCode?: string;
  commercialCommissionBps?: number;
  commercialPayoutCadence?: string;
  commercialEffectiveFrom?: string;
  commercialNote?: string;
  commercialConfirm?: boolean;
  checkoutMode?: string;
  checkoutConfirm?: string;
  checkoutEmail?: string;
  checkoutUserId?: string;
  checkoutNote?: string;
  payoutPeriodId?: string;
  note?: string;
  /** P8.3 pilot isolation */
  pilotLabel?: string;
  pilotConfirmBookingRef?: string;
  pilotConfirmAmountMinor?: number;
  pilotDryRun?: boolean;
  financialHoldReason?: string;
  financialHoldNote?: string;
  financialHoldId?: string;
  refundKind?: string;
  refundAmountMinor?: number;
  refundReason?: string;
  refundIdempotencyKey?: string;
  investigateBookingId?: string;
  /** B2B.9.2 read-only Tour ledger reconcile (limit ≤ 500). */
  reconcileLimit?: number;
  reconcileOnlyDiscrepancies?: boolean;
  reconcileBookingId?: string;
  /** B2B.9.3 read-only Tour payout readiness filters. */
  payoutReadinessLimit?: number;
  payoutReadinessSupplierId?: string;
  payoutReadinessBookingId?: string;
  /** B2B.9.4 admin fulfillment override. */
  fulfillmentStatus?: string;
  fulfillmentNote?: string;
  marketplaceResetConfirm?: string;
  supportCaseId?: string;
  supportResolutionCode?: string;
  supportResolutionNote?: string;
  supportReleaseHold?: boolean;
  supportSupplierWarning?: boolean;
  supportPartialAmountMinor?: number | null;
  supportCaseAction?: string;
  supportCaseNote?: string;
  supportCustomerMessage?: string;
  supportCasesFolder?: string;
};

function isAdminUser(user: { app_metadata?: Record<string, unknown> } | null): boolean {
  return user?.app_metadata?.role === 'admin';
}

/** public.admin must contain exactly one owner row. Employees live in admin_staff. */
async function resolveAdminAccess(
  adminClient: ReturnType<typeof createClient>,
  jwtEmail: string | null | undefined
): Promise<{ role: AdminRole; permissions: string[] } | Response> {
  const e = jwtEmail?.trim().toLowerCase();
  if (!e) return json({ error: 'Forbidden' }, 403);
  const { data, error } = await adminClient.from('admin').select('email');
  if (error) {
    return json({ error: 'Admin configuration error' }, 500);
  }
  if (!data || data.length !== 1) {
    return json(
      { error: 'Admin API misconfigured: public.admin must contain exactly one row (see migration 037).' },
      503
    );
  }
  const row = data[0] as { email?: string | null };
  const allowed = row.email?.trim().toLowerCase();
  if (allowed && allowed === e) return { role: 'owner', permissions: defaultPermissions('owner') };
  const staff = await adminClient
    .from('admin_staff')
    .select('role, status, permissions, use_custom_permissions')
    .eq('email', e)
    .maybeSingle();
  const roleValue = String(staff.data?.role ?? '') === 'employee' ? 'operations' : String(staff.data?.role ?? '');
  const status = String(staff.data?.status ?? '');
  if (!staff.data || status !== 'active' || !isStaffRole(roleValue)) {
    return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
  }
  return {
    role: roleValue,
    permissions: effectivePermissions({
      role: roleValue,
      custom: staff.data.permissions,
      useCustom: Boolean(staff.data.use_custom_permissions),
    }),
  };
}

async function assertAdmin(
  req: Request,
  serviceKey: string,
  url: string
): Promise<{ admin: ReturnType<typeof createClient>; userId: string; email: string | null; role: AdminRole; permissions: string[] } | Response> {
  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader?.toLowerCase().startsWith('bearer ')) {
    return json({ error: 'Missing or invalid Authorization' }, 401);
  }
  const jwt = authHeader.slice(7).trim();
  if (!jwt) return json({ error: 'Missing or invalid Authorization' }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: userData, error } = await admin.auth.getUser(jwt);
  if (error || !userData.user) return json({ error: 'Unauthorized' }, 401);
  if (!adminMfaChallengeSatisfied({ enforcement: Deno.env.get('ADMIN_MFA_ENFORCEMENT'), aal: jwtAssuranceLevel(jwt) })) {
    return json({ error: 'Multi-factor authentication is required.' }, 403);
  }
  if (!isAdminUser(userData.user)) {
    return json({ error: 'Forbidden: Traverion admin role required (see grant_traverion_admin.sql).' }, 403);
  }
  // Phase 1125: admin email ownership requires a confirmed address (parity with jwt_verified_email).
  const verifiedEmail = authUserVerifiedEmail(userData.user);
  if (!verifiedEmail) {
    return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);
  }
  const access = await resolveAdminAccess(admin, verifiedEmail);
  if (access instanceof Response) return access;
  return { admin, userId: userData.user.id, email: verifiedEmail, role: access.role, permissions: access.permissions };
}

async function signedUrlForPath(
  admin: ReturnType<typeof createClient>,
  path: string | null | undefined
): Promise<string | null> {
  const p = path?.trim();
  if (!p) return null;
  const { data, error } = await admin.storage.from('supplier-verification').createSignedUrl(p, SIGNED_URL_TTL);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

async function queueVerifiedConfirmation(
  admin: ReturnType<typeof createClient>,
  supplierId: string,
  displayName: string
): Promise<{ sent: boolean; skipped: boolean; reason?: string }> {
  const { data: authUser } = await admin.auth.admin.getUserById(supplierId);
  const email = authUser?.user?.email?.trim();
  if (!email) return { sent: false, skipped: true, reason: 'missing_email' };
  const message = verificationConfirmationEmail(
    displayName,
    `${partnerSiteOrigin()}/partner`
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
  if (!queued.ok) return { sent: false, skipped: false, reason: queued.error };
  await admin
    .from('supplier_profiles')
    .update({ business_verified_email_sent_at: new Date().toISOString() })
    .eq('id', supplierId)
    .is('business_verified_email_sent_at', null);
  kickTransactionalDelivery();
  return {
    sent: !queued.alreadySent,
    skipped: Boolean(queued.alreadySent),
    reason: queued.alreadySent ? 'already_sent' : undefined,
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    return json({ error: 'Missing Supabase env' }, 500);
  }

  const gate = await assertAdmin(req, serviceKey, url);
  if (gate instanceof Response) return gate;
  const { admin, userId: adminUserId, email: adminEmail, role: staffRole, permissions } = gate;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  if (body.action === 'admin_session') {
    return json({ ok: true, role: staffRole, permissions });
  }
  if (body.action === 'marketplace_reset') {
    return json({ error: 'Marketplace reset is not available.' }, 403);
  }
  if (body.action && !actionAllowed(String(body.action), staffRole, permissions)) {
    return json({ error: 'This action is not available for this account.' }, 403);
  }

  const listSel =
    'id, display_name, company_legal_name, business_type, address_country, verification_status, verification_submitted_at, business_approved_at, business_verification_feedback, payout_verification_status, payout_verification_submitted_at, payout_verification_feedback, stripe_connected_account_id, connect_legacy_account_id, stripe_transfers_status, connect_onboarding_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_account_closed_at, connect_requirements_currently_due, connect_requirements_past_due, connect_account_livemode, connect_last_synced_at, connect_last_sync_error, created_at, updated_at';

  const detailSel =
    'id, display_name, contact_phone, company_legal_name, business_type, company_registration_number, managing_directors, business_address, address_street, address_country, address_city, address_postal_code, tax_id, vat_id, payout_iban, payout_bic, payout_method, payout_paypal_email, payout_iban_last4, verification_status, verification_submitted_at, business_verification_feedback, payout_verification_status, payout_verification_submitted_at, payout_verification_feedback, stripe_connected_account_id, connect_onboarding_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_requirements_currently_due, connect_requirements_past_due, connect_account_livemode, identity_document_path, company_registration_document_path, business_logo_url, insurance_policy_number, insurance_coverage, insurance_start, insurance_end, insurance_provider, created_at, updated_at';

  async function recordBusinessReviewEvent(opts: {
    supplierId: string;
    actorId: string | null;
    decision: 'approve' | 'request_changes' | 'reject' | 'submitted';
    feedback: string | null;
    beforeStatus: string | null;
    afterStatus: string | null;
  }) {
    const { error } = await admin.from('supplier_verification_review_events').insert({
      supplier_id: opts.supplierId,
      actor_id: opts.actorId,
      decision: opts.decision,
      feedback: opts.feedback,
      before_status: opts.beforeStatus,
      after_status: opts.afterStatus,
    });
    if (error) {
      console.error('[verification_review_events] insert failed', opts.supplierId, error.message);
    }
  }

  async function insertSupplierActivity(opts: {
    supplierId: string;
    eventType: string;
    title: string;
    body: string;
    hrefPath: string;
  }) {
    const { error } = await admin.from('supplier_activity_notifications').insert({
      supplier_id: opts.supplierId,
      event_type: opts.eventType,
      title: opts.title,
      body: opts.body,
      href_path: opts.hrefPath,
    });
    if (error) {
      console.error('[supplier_activity_notifications] insert failed', opts.supplierId, error.message);
    }
  }

  if (body.action === 'stats') {
    const [
      suppliers,
      pendingBiz,
      pendingPay,
      listingsTotal,
      listingsPublished,
      customers,
      bookingsTotal,
      bookingsConfirmed,
      bookingsCancelled,
      paidBookings,
      refundDueBookings,
      openReports,
      openInquiries,
      readyPayouts,
      activeHolds,
      openDisputes,
    ] = await Promise.all([
      admin.from('supplier_profiles').select('*', { count: 'exact', head: true }),
      admin
        .from('supplier_profiles')
        .select('*', { count: 'exact', head: true })
        .eq('verification_status', 'pending')
        .is('business_approved_at', null)
        .is('archived_at', null)
        .not('verification_submitted_at', 'is', null),
      admin
        .from('supplier_profiles')
        .select('*', { count: 'exact', head: true })
        .eq('payout_verification_status', 'pending')
        .is('archived_at', null)
        .not('payout_verification_submitted_at', 'is', null),
      admin.from('listings').select('*', { count: 'exact', head: true }),
      admin.from('listings').select('*', { count: 'exact', head: true }).eq('status', 'published'),
      admin.from('consumer_profiles').select('*', { count: 'exact', head: true }),
      admin.from('bookings').select('*', { count: 'exact', head: true }),
      admin.from('bookings').select('*', { count: 'exact', head: true }).eq('status', 'confirmed'),
      admin.from('bookings').select('*', { count: 'exact', head: true }).eq('status', 'cancelled'),
      admin.from('bookings').select('*', { count: 'exact', head: true }).eq('payment_status', 'paid'),
      admin
        .from('bookings')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'cancelled')
        .eq('payment_status', 'paid')
        .neq('refund_choice', 'no_refund'),
      admin.from('content_reports').select('*', { count: 'exact', head: true }).in('status', ['open', 'submitted', 'under_review']),
      admin.from('contact_inquiries').select('*', { count: 'exact', head: true }).eq('status', 'new'),
      admin.from('supplier_payout_periods').select('*', { count: 'exact', head: true }).eq('status', 'ready'),
      admin.from('booking_financial_holds').select('*', { count: 'exact', head: true }).eq('active', true),
      admin
        .from('bookings')
        .select('*', { count: 'exact', head: true })
        .in('dispute_status', ['open', 'needs_response', 'under_review', 'lost']),
    ]);

    const err =
      suppliers.error ||
      pendingBiz.error ||
      pendingPay.error ||
      listingsTotal.error ||
      listingsPublished.error ||
      customers.error ||
      bookingsTotal.error ||
      bookingsConfirmed.error ||
      bookingsCancelled.error ||
      paidBookings.error ||
      refundDueBookings.error ||
      openReports.error ||
      openInquiries.error ||
      readyPayouts.error ||
      activeHolds.error ||
      openDisputes.error;
    if (err) return json({ error: err.message }, 500);

    let authUsers = 0;
    try {
      const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      authUsers = listed.data.users?.length ?? 0;
    } catch {
      authUsers = -1;
    }

    return json({
      total_suppliers: suppliers.count ?? 0,
      pending_business_submissions: pendingBiz.count ?? 0,
      pending_payout_submissions: pendingPay.count ?? 0,
      total_listings: listingsTotal.count ?? 0,
      published_listings: listingsPublished.count ?? 0,
      registered_customers: customers.count ?? 0,
      total_bookings: bookingsTotal.count ?? 0,
      confirmed_bookings: bookingsConfirmed.count ?? 0,
      cancelled_bookings: bookingsCancelled.count ?? 0,
      paid_bookings: paidBookings.count ?? 0,
      refund_due_bookings: refundDueBookings.count ?? 0,
      open_content_reports: openReports.count ?? 0,
      open_inquiries: openInquiries.count ?? 0,
      ready_payout_periods: readyPayouts.count ?? 0,
      active_financial_holds: activeHolds.count ?? 0,
      open_disputes: openDisputes.count ?? 0,
      auth_users: authUsers,
      generated_at: new Date().toISOString(),
    });
  }

  if (body.action === 'booking_filter_options') {
    const { data: bookingRows, error } = await admin.from('bookings').select('listing_id').limit(1000);
    if (error) return json({ error: error.message }, 500);
    const listingIds = [...new Set(adminRows(bookingRows).map((r) => adminText(r.listing_id)).filter(Boolean))];
    if (listingIds.length === 0) return json({ listings: [], suppliers: [] });
    const { data: listingRows, error: listingErr } = await admin
      .from('listings')
      .select('id, title, supplier_id')
      .in('id', listingIds.slice(0, 200));
    if (listingErr) return json({ error: listingErr.message }, 500);
    const supplierIds = [...new Set(adminRows(listingRows).map((l) => adminText(l.supplier_id)).filter(Boolean))];
    const { data: supplierRows, error: supplierErr } =
      supplierIds.length > 0
        ? await admin.from('supplier_profiles').select('id, display_name, company_legal_name').in('id', supplierIds)
        : { data: [] as AdminRow[], error: null };
    if (supplierErr) return json({ error: supplierErr.message }, 500);
    return json({
      listings: adminRows(listingRows).map((l) => ({ id: l.id, title: l.title, supplier_id: l.supplier_id })),
      suppliers: adminRows(supplierRows).map((s) => ({
        id: s.id,
        name: s.display_name || s.company_legal_name || 'Supplier',
      })),
    });
  }

  if (body.action === 'rental_ops_exceptions') {
    const limit = Math.min(200, Math.max(1, Number(body.bookingPageSize) || 50));
    const { data, error } = await admin.rpc('admin_list_rental_ops_exceptions', { p_limit: limit });
    if (error) return json({ error: error.message }, 500);
    const payload = data && typeof data === 'object' ? data : { ok: false, items: [], count: 0 };
    return json(payload);
  }

  if (body.action === 'bookings_list') {
    const pageSize = Math.min(50, Math.max(1, Number(body.bookingPageSize) || 25));
    const page = Math.max(1, Number(body.bookingPage) || 1);
    const statusFilter = typeof body.bookingStatus === 'string' ? body.bookingStatus.trim().toLowerCase() : 'all';
    const rawSearch = typeof body.bookingSearch === 'string' ? body.bookingSearch.trim() : '';
    const safeSearch = rawSearch.replace(/[,()%]/g, '').slice(0, 128);
    const supplierFilter = typeof body.bookingSupplierId === 'string' ? body.bookingSupplierId.trim() : '';
    const listingFilter = typeof body.bookingListingId === 'string' ? body.bookingListingId.trim() : '';
    const sort = typeof body.bookingSort === 'string' ? body.bookingSort.trim() : 'created_desc';
    const paymentFilter = typeof body.bookingPaymentStatus === 'string' ? body.bookingPaymentStatus.trim().toLowerCase() : '';
    const isoDay = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '');
    const travelFrom = isoDay(body.bookingTravelFrom);
    const travelTo = isoDay(body.bookingTravelTo);
    const createdFrom = isoDay(body.bookingCreatedFrom);
    const createdTo = isoDay(body.bookingCreatedTo);

    let supplierListingIds: string[] | null = null;
    if (supplierFilter) {
      const { data: rows, error } = await admin.from('listings').select('id').eq('supplier_id', supplierFilter);
      if (error) return json({ error: error.message }, 500);
      supplierListingIds = adminRows(rows).map((r) => adminText(r.id));
      if (supplierListingIds.length === 0) {
        return json({ items: [], total: 0, page, pageSize, truncated: false, fetchedCount: 0 });
      }
    }

    let searchIds: string[] | null = null;
    if (safeSearch) {
      const orParts = [
        `guest_name.ilike.%${safeSearch}%`,
        `guest_email.ilike.%${safeSearch}%`,
        `public_reference.ilike.%${safeSearch}%`,
      ];
      const numeric = safeSearch.replace(/^#/, '');
      const asNumber = Number.parseInt(numeric, 10);
      if (Number.isFinite(asNumber) && asNumber > 0 && String(asNumber) === numeric) {
        orParts.push(`booking_number.eq.${asNumber}`);
      }
      const uuid = safeSearch.replace(/^\{|\}$/g, '');
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
        orParts.push(`id.eq.${uuid}`);
      }
      const lower = safeSearch.toLowerCase();
      if (lower.startsWith('cs_')) orParts.push(`checkout_session_id.eq.${safeSearch}`);
      else if (lower.startsWith('pi_')) orParts.push(`payment_intent_id.eq.${safeSearch}`);
      else if (safeSearch.length >= 8) {
        orParts.push(`checkout_session_id.ilike.%${safeSearch}%`);
        orParts.push(`payment_intent_id.ilike.%${safeSearch}%`);
      }
      const [{ data: titleHits }, { data: brandHits }] = await Promise.all([
        admin.from('listings').select('id').ilike('title', `%${safeSearch}%`).limit(40),
        admin
          .from('supplier_profiles')
          .select('id')
          .or(`display_name.ilike.%${safeSearch}%,company_legal_name.ilike.%${safeSearch}%`)
          .limit(20),
      ]);
      const titleIds = adminRows(titleHits).map((r) => adminText(r.id));
      const brandIds = adminRows(brandHits).map((r) => adminText(r.id));
      if (brandIds.length > 0) {
        const { data: brandListings } = await admin.from('listings').select('id').in('supplier_id', brandIds).limit(80);
        for (const row of adminRows(brandListings)) titleIds.push(adminText(row.id));
      }
      const uniqueTitleIds = [...new Set(titleIds)].slice(0, 40);
      if (uniqueTitleIds.length > 0) orParts.push(`listing_id.in.(${uniqueTitleIds.join(',')})`);
      const { data: matched, error: searchErr } = await admin.from('bookings').select('id').or(orParts.join(',')).limit(300);
      if (searchErr) return json({ error: searchErr.message }, 500);
      searchIds = adminRows(matched).map((r) => adminText(r.id));
      if (searchIds.length === 0) {
        return json({ items: [], total: 0, page, pageSize, truncated: false, fetchedCount: 0 });
      }
    }

    let partialIds: string[] | null = null;
    if (statusFilter === 'partial_refund') {
      const { data: instructions, error } = await admin
        .from('booking_refund_instructions')
        .select('booking_id')
        .eq('kind', 'partial')
        .limit(300);
      if (error) return json({ error: error.message }, 500);
      partialIds = [...new Set(adminRows(instructions).map((r) => adminText(r.booking_id)).filter(Boolean))];
      if (partialIds.length === 0) {
        return json({ items: [], total: 0, page, pageSize, truncated: false, fetchedCount: 0 });
      }
    }

    const bookingCols =
      'id, listing_id, guest_email, guest_name, guests, guest_breakdown, booking_date, check_out, nights, special_requests, purchase_snapshot, status, payment_status, amount_paid, original_amount_paid, refunded_amount, currency, checkout_session_id, payment_intent_id, refund_choice, dispute_status, booking_number, public_reference, start_time, pickup_time, created_at, hold_expires_at';

    let query = admin.from('bookings').select(bookingCols, { count: 'exact' });
    if (statusFilter === 'pending') query = query.eq('status', 'pending').neq('payment_status', 'failed');
    else if (statusFilter === 'confirmed') query = query.eq('status', 'confirmed');
    else if (statusFilter === 'cancelled') query = query.eq('status', 'cancelled');
    else if (statusFilter === 'payment_failed') query = query.eq('payment_status', 'failed');
    else if (statusFilter === 'refunded') query = query.eq('payment_status', 'refunded');
    else if (statusFilter === 'refund_due') {
      query = query
        .eq('status', 'cancelled')
        .in('payment_status', ['paid', 'complete', 'succeeded'])
        .or('refund_choice.is.null,refund_choice.neq.no_refund');
    } else if (statusFilter === 'disputed') {
      query = query.in('dispute_status', ['open', 'needs_response', 'under_review', 'lost']);
    }
    if (paymentFilter === 'paid') query = query.in('payment_status', ['paid', 'complete', 'succeeded']);
    else if (paymentFilter === 'pending' || paymentFilter === 'failed' || paymentFilter === 'refunded') {
      query = query.eq('payment_status', paymentFilter);
    }
    if (supplierListingIds) query = query.in('listing_id', supplierListingIds);
    if (listingFilter) query = query.eq('listing_id', listingFilter);
    if (searchIds) query = query.in('id', searchIds);
    if (partialIds) query = query.in('id', partialIds);
    if (travelFrom) query = query.gte('booking_date', travelFrom);
    if (travelTo) query = query.lte('booking_date', travelTo);
    if (createdFrom) query = query.gte('created_at', `${createdFrom}T00:00:00.000Z`);
    if (createdTo) query = query.lte('created_at', `${createdTo}T23:59:59.999Z`);
    if (sort === 'created_asc') query = query.order('created_at', { ascending: true });
    else if (sort === 'departure_asc') query = query.order('booking_date', { ascending: true, nullsFirst: false });
    else if (sort === 'amount_desc') query = query.order('amount_paid', { ascending: false, nullsFirst: false });
    else if (sort === 'amount_asc') query = query.order('amount_paid', { ascending: true, nullsFirst: false });
    else query = query.order('created_at', { ascending: false });

    const from = (page - 1) * pageSize;
    const { data: bookingRows, error: bookingErr, count } = await query.range(from, from + pageSize - 1);
    if (bookingErr) return json({ error: bookingErr.message }, 500);
    const rows = adminRows(bookingRows);
    const total = count ?? rows.length;

    const listingIds = [...new Set(rows.map((r) => r.listing_id as string).filter(Boolean))];
    const { data: listingRows, error: listingErr } =
      listingIds.length > 0
        ? await admin.from('listings').select('id, title, supplier_id, city, country, image').in('id', listingIds)
        : { data: [] as AdminRow[], error: null };
    if (listingErr) return json({ error: listingErr.message }, 500);
    const listingById = new Map(adminRows(listingRows).map((l) => [adminText(l.id), l]));

    const supplierIds = [
      ...new Set(Array.from(listingById.values()).map((l) => adminText(l.supplier_id)).filter(Boolean)),
    ];
    const { data: supplierRows, error: supplierErr } =
      supplierIds.length > 0
        ? await admin.from('supplier_profiles').select('id, display_name, company_legal_name').in('id', supplierIds)
        : { data: [] as AdminRow[], error: null };
    if (supplierErr) return json({ error: supplierErr.message }, 500);
    const supplierById = new Map(adminRows(supplierRows).map((s) => [adminText(s.id), s]));

    const items = rows.map((b) => {
      const listing = listingById.get(adminText(b.listing_id));
      const supplier = listing ? supplierById.get(adminText(listing.supplier_id)) ?? null : null;
      return {
        ...b,
        listing_title: listing?.title ?? null,
        listing_image: listing?.image ?? null,
        listing_city: listing?.city ?? null,
        listing_country: listing?.country ?? null,
        supplier_id: listing?.supplier_id ?? null,
        supplier_name: (supplier?.display_name || supplier?.company_legal_name || null) as string | null,
      };
    });

    return json({
      items,
      total,
      page,
      pageSize,
      truncated: total > from + rows.length,
      fetchedCount: rows.length,
    });
  }

  if (body.action === 'booking_ops_detail') {
    const bookingId = typeof body.opsBookingId === 'string' ? body.opsBookingId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(bookingId)) return json({ error: 'opsBookingId required' }, 400);
    const { data: booking, error } = await admin.from('bookings').select('*').eq('id', bookingId).maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!booking) return json({ error: 'Booking not found' }, 404);

    const listingId = adminText((booking as AdminRow).listing_id) || null;
    const { data: listing } = listingId
      ? await admin.from('listings').select('id, title, supplier_id, city, country, image').eq('id', listingId).maybeSingle()
      : { data: null };
    const supplierId = listing ? adminText((listing as AdminRow).supplier_id) || undefined : undefined;
    const { data: supplier } = supplierId
      ? await admin
          .from('supplier_profiles')
          .select('id, display_name, company_legal_name')
          .eq('id', supplierId)
          .maybeSingle()
      : { data: null };
    const canInvestigate = actionAllowed('booking_financial_investigation', staffRole, permissions);
    const [eventsRes, emailRes, cancelRes, investigationRes] = await Promise.all([
      admin
        .from('booking_payment_events')
        .select('id, event_id, event_type, payment_intent_id, checkout_session_id, amount, currency, created_at')
        .eq('booking_id', bookingId)
        .order('created_at', { ascending: true })
        .limit(40),
      admin
        .from('transactional_email_log')
        .select('id, template_key, channel, status, error_message, created_at')
        .eq('entity_type', 'booking')
        .eq('entity_id', bookingId)
        .order('created_at', { ascending: true })
        .limit(20),
      admin
        .from('cancellation_requests')
        .select('id, requested_by, reason_code, status, created_at, responded_at')
        .eq('booking_id', bookingId)
        .order('created_at', { ascending: true })
        .limit(10),
      canInvestigate
        ? admin.rpc('admin_booking_financial_investigation', { p_booking_id: bookingId })
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (eventsRes.error) return json({ error: eventsRes.error.message }, 500);
    if (emailRes.error) return json({ error: emailRes.error.message }, 500);
    if (cancelRes.error) return json({ error: cancelRes.error.message }, 500);
    if (investigationRes.error) return json({ error: investigationRes.error.message }, 500);

    return json({
      ok: true,
      booking,
      listing: listing ?? null,
      supplier: supplier ?? null,
      paymentEvents: eventsRes.data ?? [],
      emails: emailRes.data ?? [],
      cancellations: cancelRes.data ?? [],
      investigation: canInvestigate
        ? await attachBookingProcessingFee(admin, bookingId, investigationRes.data ?? { ok: false })
        : null,
    });
  }

  if (body.action === 'finance_summary') {
    const FETCH_CAP = 5000;
    const [bookingsRes, ledgerRes, earningsRes] = await Promise.all([
      admin.from('bookings').select('status, payment_status, amount_paid, currency, refund_choice').limit(FETCH_CAP),
      admin.from('supplier_ledger_entries').select('kind, amount, currency, source_id').limit(FETCH_CAP),
      admin.from('supplier_earnings').select('status, amount, currency').limit(FETCH_CAP),
    ]);
    if (bookingsRes.error) return json({ error: bookingsRes.error.message }, 500);
    if (ledgerRes.error) return json({ error: ledgerRes.error.message }, 500);
    if (earningsRes.error) return json({ error: earningsRes.error.message }, 500);

    const bookingRows = adminRows(bookingsRes.data);
    let missingAmountPaidCount = 0;
    const ledgerRows = adminRows(ledgerRes.data);
    const earningsRows = adminRows(earningsRes.data);

    type Bucket = {
      collected: number;
      collectedCount: number;
      refundDue: number;
      refundDueCount: number;
      ledgerAdjustments: number;
      platformCommission: number;
      paidOut: number;
      pendingPayout: number;
    };
    const buckets = new Map<string, Bucket>();
    const bucketFor = (rawCurrency: string | null | undefined): Bucket => {
      const code = (rawCurrency ?? '').trim().toUpperCase() || 'EUR';
      let b = buckets.get(code);
      if (!b) {
        b = {
          collected: 0,
          collectedCount: 0,
          refundDue: 0,
          refundDueCount: 0,
          ledgerAdjustments: 0,
          platformCommission: 0,
          paidOut: 0,
          pendingPayout: 0,
        };
        buckets.set(code, b);
      }
      return b;
    };

    const normalizePaymentStatus = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().toLowerCase() : '');
    const isPaidPaymentStatus = (raw: unknown): boolean => {
      const pay = normalizePaymentStatus(raw);
      return pay === 'paid' || pay === 'complete' || pay === 'succeeded';
    };
    /**
     * Mirrors src/lib/payment-states.ts isCollectedBooking — keep in sync.
     * Phase 1728: late no_refund cancels stay collected (parity with Phase 1725 partner Money).
     */
    const isCollected = (b: AdminRow): boolean => {
      const status = normalizePaymentStatus(b.status);
      const pay = normalizePaymentStatus(b.payment_status);
      if (pay === 'refunded') return false;
      if (!isPaidPaymentStatus(b.payment_status)) return false;
      const amount = Number(b.amount_paid ?? 0);
      if (!Number.isFinite(amount) || amount <= 0) return false;
      if (status === 'cancelled') {
        return normalizePaymentStatus(b.refund_choice) === 'no_refund';
      }
      return true;
    };
    /** Mirrors src/lib/payment-states.ts isRefundDueBooking - keep in sync. */
    const isRefundDue = (b: AdminRow): boolean => {
      const cancelled = normalizePaymentStatus(b.status) === 'cancelled';
      const pay = normalizePaymentStatus(b.payment_status);
      if (!cancelled || pay === 'refunded' || !isPaidPaymentStatus(pay)) return false;
      const choice = normalizePaymentStatus(b.refund_choice);
      return choice !== 'no_refund';
    };
    /** Mirrors src/lib/supplier-ledger-balance.ts — keep in sync. */
    const isCollectedLedgerKind = (kind: unknown): boolean => {
      const k = normalizePaymentStatus(kind);
      return k === 'booking_earnings' || k === 'refund';
    };
    const isPlatformCommissionKind = (kind: unknown): boolean =>
      normalizePaymentStatus(kind) === 'platform_commission';
    const ledgerSource = (row: AdminRow): string => String(row.source_id ?? '');
    const isSupplierRefundAdjustment = (row: AdminRow): boolean =>
      normalizePaymentStatus(row.kind) === 'adjustment' && ledgerSource(row).endsWith(':supplier');
    const isCommissionAdjustment = (row: AdminRow): boolean => {
      const source = ledgerSource(row);
      return (
        normalizePaymentStatus(row.kind) === 'adjustment' &&
        (source.endsWith(':commission') || source.endsWith(':commission_rev'))
      );
    };

    for (const b of bookingRows) {
      const bucket = bucketFor(b.currency);
      const paidMissingAmount =
        isPaidPaymentStatus(b.payment_status) &&
        (b.amount_paid == null || !Number.isFinite(Number(b.amount_paid)));
      if (paidMissingAmount) missingAmountPaidCount += 1;
      if (isCollected(b)) {
        bucket.collected += Number(b.amount_paid ?? 0);
        bucket.collectedCount += 1;
      } else if (isRefundDue(b)) {
        bucket.refundDue += Number(b.amount_paid ?? 0);
        bucket.refundDueCount += 1;
      }
    }
    for (const row of ledgerRows) {
      if (isCollectedLedgerKind(row.kind)) continue; // supplier journal mirrors
      if (isPlatformCommissionKind(row.kind) || isCommissionAdjustment(row)) {
        bucketFor(row.currency).platformCommission += Number(row.amount ?? 0);
        continue;
      }
      // Partial refund supplier adjustments are already reflected in remaining Collected.
      if (isSupplierRefundAdjustment(row)) continue;
      bucketFor(row.currency).ledgerAdjustments += Number(row.amount ?? 0);
    }
    for (const row of earningsRows) {
      const status = normalizePaymentStatus(row.status);
      if (status === 'cancelled') continue;
      if (status === 'paid') bucketFor(row.currency).paidOut += Number(row.amount ?? 0);
      else if (status === 'pending') bucketFor(row.currency).pendingPayout += Number(row.amount ?? 0);
    }

    const byCurrency: Record<string, Bucket & { availableBalance: number }> = {};
    for (const [code, b] of buckets.entries()) {
      byCurrency[code] = { ...b, availableBalance: b.collected + b.ledgerAdjustments - b.paidOut };
    }

    return json({
      byCurrency,
      missingAmountPaidCount,
      truncated:
        bookingRows.length >= FETCH_CAP || ledgerRows.length >= FETCH_CAP || earningsRows.length >= FETCH_CAP,
    });
  }

  if (body.action === 'record_supplier_payout') {
    const payoutSupplierId = typeof body.payoutSupplierId === 'string' ? body.payoutSupplierId.trim() : '';
    const payoutAmount = typeof body.payoutAmount === 'number' ? body.payoutAmount : NaN;
    const payoutCurrency = typeof body.payoutCurrency === 'string' ? body.payoutCurrency.trim() : '';
    const payoutPeriodStart = typeof body.payoutPeriodStart === 'string' ? body.payoutPeriodStart.trim() : '';
    const payoutPeriodEnd = typeof body.payoutPeriodEnd === 'string' ? body.payoutPeriodEnd.trim() : '';
    const payoutStatus = typeof body.payoutStatus === 'string' ? body.payoutStatus.trim().toLowerCase() : 'paid';
    const payoutNote = typeof body.payoutNote === 'string' && body.payoutNote.trim() ? body.payoutNote.trim() : null;

    if (!payoutSupplierId) return json({ error: 'payoutSupplierId required' }, 400);
    if (!Number.isFinite(payoutAmount) || payoutAmount <= 0) {
      return json({ error: 'payoutAmount must be a positive number' }, 400);
    }
    if (!payoutCurrency) return json({ error: 'payoutCurrency required' }, 400);
    if (!payoutPeriodStart || !payoutPeriodEnd) {
      return json({ error: 'payoutPeriodStart and payoutPeriodEnd required (YYYY-MM-DD)' }, 400);
    }
    if (payoutStatus !== 'pending' && payoutStatus !== 'paid') {
      return json({ error: "payoutStatus must be 'pending' or 'paid'" }, 400);
    }

    // Reuses record_paid_booking_earnings / reverse_paid_booking_earnings's exact
    // trust model: this RPC is granted only to service_role (see migration 094),
    // so it is reachable only through the assertAdmin() gate already enforced
    // above for this whole edge function -- never directly by a client.
    const { data: rpcData, error: rpcError } = await admin.rpc('admin_record_supplier_payout', {
      p_supplier_id: payoutSupplierId,
      p_amount: payoutAmount,
      p_currency: payoutCurrency,
      p_period_start: payoutPeriodStart,
      p_period_end: payoutPeriodEnd,
      p_status: payoutStatus,
      p_note: payoutNote,
      p_recorded_by: adminUserId,
    });
    if (rpcError) return json({ error: rpcError.message }, 500);
    const result = rpcData as { ok: boolean; error?: string; id?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not record payout' }, 400);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'record_supplier_payout', payoutSupplierId, { status: payoutStatus });
    return json({ ok: true, id: result.id });
  }

  if (body.action === 'listings_moderation_list') {
    const q = typeof body.listingSearch === 'string' ? body.listingSearch.trim() : '';
    const uuidRe =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const byUuid = Boolean(q && uuidRe.test(q));

    let listingQuery = admin
      .from('listings')
      .select('id, title, status, style, experience_kind, city, country, supplier_id, updated_at')
      .order('updated_at', { ascending: false })
      .limit(80);

    // Default browse: published only. Exact UUID lookup includes drafts so staff can
    // confirm a force-unpublish already took effect or inspect an unpublished row.
    if (byUuid) {
      listingQuery = listingQuery.eq('id', q);
    } else {
      listingQuery = listingQuery.eq('status', 'published');
      if (q) {
        const safe = q.replace(/%/g, '').replace(/,/g, ' ').slice(0, 80);
        listingQuery = listingQuery.or(
          `title.ilike.%${safe}%,city.ilike.%${safe}%,country.ilike.%${safe}%`
        );
      }
    }

    const { data: listingRows, error: listingErr } = await listingQuery;
    if (listingErr) return json({ error: listingErr.message }, 500);

    const supplierIds = [
      ...new Set(
        (listingRows ?? [])
          .map((r: { supplier_id?: string | null }) => r.supplier_id)
          .filter((id): id is string => Boolean(id))
      ),
    ];
    const nameBySupplier = new Map<string, string>();
    if (supplierIds.length > 0) {
      const { data: profiles } = await admin
        .from('supplier_profiles')
        .select('id, display_name, company_legal_name')
        .in('id', supplierIds);
      for (const p of profiles ?? []) {
        const name =
          (typeof p.company_legal_name === 'string' && p.company_legal_name.trim()) ||
          (typeof p.display_name === 'string' && p.display_name.trim()) ||
          null;
        if (name) nameBySupplier.set(p.id, name);
      }
    }

    const items = (listingRows ?? []).map(
      (r: {
        id: string;
        title: string | null;
        status: string | null;
        style: string | null;
        experience_kind: string | null;
        city: string | null;
        country: string | null;
        supplier_id: string | null;
        updated_at: string | null;
      }) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        type: r.experience_kind || r.style || null,
        city: r.city,
        country: r.country,
        supplier_id: r.supplier_id,
        updated_at: r.updated_at,
        supplier_name: r.supplier_id ? nameBySupplier.get(r.supplier_id) ?? null : null,
      })
    );

    const { data: eventRows, error: eventErr } = await admin
      .from('admin_listing_moderation_events')
      .select(
        'id, listing_id, supplier_id, action, previous_status, new_status, reason, actor_email, upcoming_paid_bookings, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(40);
    if (eventErr) return json({ error: eventErr.message }, 500);

    const eventListingIds = [
      ...new Set((eventRows ?? []).map((e: { listing_id: string }) => e.listing_id)),
    ];
    const titleByListing = new Map<string, string>();
    if (eventListingIds.length > 0) {
      const { data: titles } = await admin.from('listings').select('id, title').in('id', eventListingIds);
      for (const t of titles ?? []) {
        if (typeof t.title === 'string' && t.title.trim()) titleByListing.set(t.id, t.title.trim());
      }
    }

    const events = (eventRows ?? []).map(
      (e: {
        id: string;
        listing_id: string;
        supplier_id: string | null;
        action: string;
        previous_status: string | null;
        new_status: string;
        reason: string;
        actor_email: string | null;
        upcoming_paid_bookings: number;
        created_at: string;
      }) => ({
        ...e,
        listing_title: titleByListing.get(e.listing_id) ?? null,
      })
    );

    return json({ items, events });
  }

  if (body.action === 'force_unpublish_listing') {
    const listingId = typeof body.listingId === 'string' ? body.listingId.trim() : '';
    const reason =
      typeof body.moderationReason === 'string' ? body.moderationReason.trim() : '';
    if (!listingId) return json({ error: 'listingId required' }, 400);
    if (reason.length < 3) return json({ error: 'moderationReason must be at least 3 characters' }, 400);

    const { data: rpcData, error: rpcError } = await admin.rpc('admin_force_unpublish_listing', {
      p_listing_id: listingId,
      p_reason: reason,
      p_actor_id: adminUserId,
      p_actor_email: adminEmail,
    });
    if (rpcError) return json({ error: rpcError.message }, 500);
    const result = rpcData as {
      ok: boolean;
      error?: string;
      skipped?: boolean;
      listing_id?: string;
      supplier_id?: string | null;
      title?: string | null;
      upcoming_paid_bookings?: number;
      new_status?: string;
      event_id?: string;
    } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not force-unpublish' }, 400);

    // Notify the supplier once when a published listing was actually taken down.
    if (!result.skipped && result.supplier_id) {
      const title = (result.title ?? 'Your listing').slice(0, 120);
      await admin.from('supplier_portal_notifications').insert({
        title: 'Listing unpublished by Traverion',
        body: `“${title}” was removed from traveler discovery by Traverion staff. Existing confirmed bookings stay valid. Contact support if you need clarification.`,
        variant: 'warning',
        audience: 'supplier',
        supplier_user_id: result.supplier_id,
      });
    }

    return json(result);
  }

  if (body.action === 'support_cases_list') {
    const folderRaw = typeof body.supportCasesFolder === 'string' ? body.supportCasesFolder.trim().toLowerCase() : 'open';
    const folder = folderRaw === 'resolved' || folderRaw === 'all' ? folderRaw : 'open';
    const openStatuses = ['submitted', 'awaiting_review', 'under_review', 'waiting_traveler', 'waiting_operator', 'escalated'];
    const resolvedStatuses = ['resolved', 'closed'];
    let query = admin
      .from('booking_support_cases')
      .select(
        'id, public_reference, booking_id, listing_id, supplier_id, reason_code, description, evidence_notes, status, priority, reported_at, response_due_at, escalated_at, supplier_response, supplier_request_message, supplier_involvement_requested_at, traveler_info_request_message, resolution_code, resolution_note, customer_resolution_message, resolved_at, resolved_by, financial_hold_id, currency, amount_paid, customer_email'
      )
      .order(folder === 'resolved' ? 'resolved_at' : 'reported_at', { ascending: false })
      .limit(200);
    if (folder === 'open') query = query.in('status', openStatuses);
    if (folder === 'resolved') query = query.in('status', resolvedStatuses);
    const { data: rows, error } = await query;
    if (error) return json({ error: error.message }, 500);

    const items = rows ?? [];
    const caseIds = items.map((row: { id?: string }) => String(row.id ?? '')).filter(Boolean);
    const bookingIds = [...new Set(items.map((row: { booking_id?: string }) => String(row.booking_id ?? '')).filter(Boolean))];

    const [{ data: events }, { data: emails }, { data: bookings }, { data: statusRows }, { data: holds }] = await Promise.all([
      caseIds.length
        ? admin
            .from('booking_support_case_events')
            .select('id, case_id, actor_role, event_type, body, created_at')
            .in('case_id', caseIds)
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: [] }),
      caseIds.length
        ? admin
            .from('transactional_email_log')
            .select('entity_id, template_key, channel, status, attempt_count, error_message, created_at, updated_at')
            .eq('entity_type', 'booking_support_case')
            .in('entity_id', caseIds)
        : Promise.resolve({ data: [] }),
      bookingIds.length
        ? admin.from('bookings').select('id, public_reference, payment_status').in('id', bookingIds)
        : Promise.resolve({ data: [] }),
      admin.from('booking_support_cases').select('status'),
      caseIds.length
        ? admin
            .from('booking_financial_holds')
            .select('id, active')
            .in(
              'id',
              items
                .map((row: { financial_hold_id?: string | null }) => String(row.financial_hold_id ?? ''))
                .filter(Boolean)
            )
        : Promise.resolve({ data: [] }),
    ]);

    const eventsByCase = new Map<string, unknown[]>();
    for (const event of events ?? []) {
      const id = String((event as { case_id?: string }).case_id ?? '');
      const list = eventsByCase.get(id) ?? [];
      list.push(event);
      eventsByCase.set(id, list);
    }
    const emailsByCase = new Map<string, unknown[]>();
    for (const email of emails ?? []) {
      const id = String((email as { entity_id?: string }).entity_id ?? '');
      const list = emailsByCase.get(id) ?? [];
      list.push(email);
      emailsByCase.set(id, list);
    }
    const bookingById = new Map(
      (bookings ?? []).map((row: { id: string; public_reference?: string | null; payment_status?: string | null }) => [
        row.id,
        row,
      ])
    );
    const holdActiveById = new Map(
      (holds ?? []).map((row: { id: string; active?: boolean | null }) => [row.id, row.active === true])
    );
    const counts = { open: 0, resolved: 0, all: 0 };
    for (const row of statusRows ?? []) {
      const status = String((row as { status?: string }).status ?? '');
      counts.all += 1;
      if (resolvedStatuses.includes(status)) counts.resolved += 1;
      else counts.open += 1;
    }

    return json({
      folder,
      counts,
      items: items.map((row: Record<string, unknown>) => {
        const booking = bookingById.get(String(row.booking_id ?? ''));
        return {
          ...row,
          booking_reference: booking?.public_reference ?? null,
          payment_status: booking?.payment_status ?? null,
          hold_active: row.financial_hold_id ? holdActiveById.get(String(row.financial_hold_id)) === true : false,
          events: eventsByCase.get(String(row.id ?? '')) ?? [],
          emails: emailsByCase.get(String(row.id ?? '')) ?? [],
        };
      }),
    });
  }

  if (body.action === 'support_case_action') {
    const caseId = typeof body.supportCaseId === 'string' ? body.supportCaseId.trim() : '';
    const action = typeof body.supportCaseAction === 'string' ? body.supportCaseAction.trim() : '';
    const note = typeof body.supportCaseNote === 'string' ? body.supportCaseNote.trim() : '';
    if (!caseId) return json({ error: 'supportCaseId required' }, 400);
    if (!action) return json({ error: 'supportCaseAction required' }, 400);
    const { data, error } = await admin.rpc('admin_booking_support_case_action', {
      p_case_id: caseId,
      p_action: action,
      p_note: note,
      p_actor_id: adminUserId,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string; status?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not update case' }, 400);
    if (action === 'request_supplier_response' || action === 'request_traveler_info') {
      try {
        await fetch(`${url}/functions/v1/notify-booking-support-case`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            kind: action === 'request_supplier_response' ? 'supplier_request' : 'traveler_info',
            caseId,
          }),
        });
      } catch {
        // Case action already committed. Email retry uses the same idempotency keys.
      }
    }
    return json(result);
  }

  if (body.action === 'support_case_resolve') {
    const caseId = typeof body.supportCaseId === 'string' ? body.supportCaseId.trim() : '';
    const resolutionCode =
      typeof body.supportResolutionCode === 'string' ? body.supportResolutionCode.trim() : '';
    const note =
      typeof body.supportResolutionNote === 'string' ? body.supportResolutionNote.trim() : '';
    const customerMessage =
      typeof body.supportCustomerMessage === 'string' ? body.supportCustomerMessage.trim() : '';
    const releaseHold = body.supportReleaseHold !== false;
    const warn = body.supportSupplierWarning === true;
    const partialMinor =
      body.supportPartialAmountMinor == null ? null : Number(body.supportPartialAmountMinor);
    if (!caseId) return json({ error: 'supportCaseId required' }, 400);
    if (!resolutionCode) return json({ error: 'supportResolutionCode required' }, 400);
    if (note.length < 3) return json({ error: 'supportResolutionNote required' }, 400);
    if (resolutionCode !== 'escalated_further' && customerMessage.length < 12) {
      return json({ error: 'supportCustomerMessage required' }, 400);
    }
    const { data, error } = await admin.rpc('admin_resolve_booking_support_case', {
      p_case_id: caseId,
      p_resolution_code: resolutionCode,
      p_resolution_note: note,
      p_actor_id: adminUserId,
      p_release_hold: releaseHold,
      p_supplier_warning: warn,
      p_partial_amount_minor: Number.isFinite(partialMinor) ? partialMinor : null,
      p_customer_message: customerMessage || null,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string; already?: boolean; refund_prep?: { ok?: boolean; id?: string } } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not resolve case' }, 400);

    // When full refund instruction was queued on a cancelled booking, execute Stripe (TEST).
    if (resolutionCode === 'full_refund') {
      const bookingIdRow = await admin
        .from('booking_support_cases')
        .select('booking_id')
        .eq('id', caseId)
        .maybeSingle();
      const bookingId = typeof bookingIdRow.data?.booking_id === 'string' ? bookingIdRow.data.booking_id : '';
      if (bookingId) {
        try {
          await fetch(`${url}/functions/v1/execute-booking-refund`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${serviceKey}`,
              apikey: serviceKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ bookingId }),
          });
        } catch {
          // Instruction remains ready for recover cron.
        }
      }
    }
    if (resolutionCode !== 'escalated_further' && result.already !== true) {
      try {
        await fetch(`${url}/functions/v1/notify-booking-support-case`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ kind: 'resolved', caseId }),
        });
      } catch {
        // Resolution already committed. Email retry uses the same idempotency keys.
      }
    }
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'support_case_resolve', caseId, { resolution: resolutionCode });
    return json(result);
  }

  if (body.action === 'support_case_email_retry') {
    const caseId = typeof body.supportCaseId === 'string' ? body.supportCaseId.trim() : '';
    if (!caseId) return json({ error: 'supportCaseId required' }, 400);
    const { data: caseRow, error: caseError } = await admin
      .from('booking_support_cases')
      .select('id, status')
      .eq('id', caseId)
      .maybeSingle();
    if (caseError) return json({ error: caseError.message }, 500);
    if (!caseRow) return json({ error: 'Case not found' }, 404);
    const status = String(caseRow.status ?? '').trim().toLowerCase();
    if (status !== 'resolved' && status !== 'closed') {
      return json({ error: 'Only resolved cases can retry resolution emails.' }, 400);
    }
    const notifyRes = await fetch(`${url}/functions/v1/notify-booking-support-case`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'resolved', caseId }),
    });
    const notifyJson = (await notifyRes.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!notifyRes.ok || notifyJson.success === false) {
      return json({ error: notifyJson.error ?? 'Could not retry resolution emails.' }, 400);
    }
    return json({ ok: true, ...notifyJson });
  }

  if (body.action === 'content_reports_list') {
    const { data: rows, error } = await admin
      .from('content_reports')
      .select(
        'id, public_reference, reporter_user_id, target_type, target_id, reason, details, status, created_at, resolved_at, resolution_note, supplier_id, assigned_admin_id, supplier_resolution_message, resolution_action'
      )
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) return json({ error: error.message }, 500);

    const reportRows = rows ?? [];
    const reviewIds = reportRows
      .filter((r: { target_type?: string }) => r.target_type === 'review')
      .map((r: { target_id: string }) => r.target_id);
    const reportIds = reportRows.map((r: { id: string }) => r.id);
    const reviewMeta = new Map<
      string,
      {
        listing_id: string | null;
        guest_name: string | null;
        rating: number | null;
        comment: string | null;
        hidden_at: string | null;
        created_at: string | null;
        booking_id: string | null;
      }
    >();
    const listingMeta = new Map<string, { title: string | null; supplier_id: string | null; family: string | null }>();
    const supplierNames = new Map<string, string>();
    const bookingMeta = new Map<string, { public_reference: string | null; option_label: string | null }>();
    const replyMeta = new Map<string, string>();
    const eventsByReport = new Map<string, Record<string, unknown>[]>();

    if (reviewIds.length > 0) {
      const { data: reviews } = await admin
        .from('reviews')
        .select('id, listing_id, guest_name, rating, comment, hidden_at, created_at, booking_id')
        .in('id', reviewIds);
      const listingIds = [...new Set((reviews ?? []).map((rev: { listing_id?: string }) => rev.listing_id).filter(Boolean))];
      const bookingIds = [...new Set((reviews ?? []).map((rev: { booking_id?: string }) => rev.booking_id).filter(Boolean))];
      for (const rev of reviews ?? []) {
        reviewMeta.set(rev.id, {
          listing_id: rev.listing_id ?? null,
          guest_name: rev.guest_name ?? null,
          rating: typeof rev.rating === 'number' ? rev.rating : null,
          comment: typeof rev.comment === 'string' ? rev.comment : null,
          hidden_at: rev.hidden_at ?? null,
          created_at: rev.created_at ?? null,
          booking_id: rev.booking_id ?? null,
        });
      }
      if (listingIds.length > 0) {
        const { data: listings } = await admin
          .from('listings')
          .select('id, title, supplier_id, listing_extras')
          .in('id', listingIds);
        const supplierIds = [...new Set((listings ?? []).map((l: { supplier_id?: string }) => l.supplier_id).filter(Boolean))];
        for (const listing of listings ?? []) {
          const extras = listing.listing_extras && typeof listing.listing_extras === 'object'
            ? listing.listing_extras as { inventoryFamily?: string }
            : {};
          listingMeta.set(listing.id, {
            title: listing.title ?? null,
            supplier_id: listing.supplier_id ?? null,
            family: extras.inventoryFamily === 'stay' || extras.inventoryFamily === 'rental' ? extras.inventoryFamily : 'tour',
          });
        }
        if (supplierIds.length > 0) {
          const { data: suppliers } = await admin
            .from('supplier_profiles')
            .select('id, display_name')
            .in('id', supplierIds);
          for (const supplier of suppliers ?? []) {
            supplierNames.set(supplier.id, supplier.display_name ?? 'Supplier');
          }
        }
      }
      if (bookingIds.length > 0) {
        const { data: bookings } = await admin
          .from('bookings')
          .select('id, public_reference, purchase_snapshot')
          .in('id', bookingIds);
        for (const booking of bookings ?? []) {
          const snap = booking.purchase_snapshot && typeof booking.purchase_snapshot === 'object'
            ? booking.purchase_snapshot as { optionLabel?: string }
            : {};
          bookingMeta.set(booking.id, {
            public_reference: booking.public_reference ?? null,
            option_label: typeof snap.optionLabel === 'string' ? snap.optionLabel : null,
          });
        }
      }
      const { data: replies } = await admin
        .from('review_replies')
        .select('review_id, reply_text')
        .in('review_id', reviewIds);
      for (const reply of replies ?? []) {
        if (typeof reply.reply_text === 'string') replyMeta.set(reply.review_id, reply.reply_text);
      }
    }

    if (reportIds.length > 0) {
      const { data: events } = await admin
        .from('content_report_events')
        .select('id, report_id, actor_email, action, reason, internal_note, supplier_message, created_at')
        .in('report_id', reportIds)
        .order('created_at', { ascending: true });
      for (const event of events ?? []) {
        const list = eventsByReport.get(event.report_id) ?? [];
        list.push(event);
        eventsByReport.set(event.report_id, list);
      }
    }

    const items = reportRows.map((r: Record<string, unknown>) => {
      const review = r.target_type === 'review' ? reviewMeta.get(String(r.target_id)) ?? null : null;
      const listing = review?.listing_id ? listingMeta.get(review.listing_id) ?? null : null;
      const booking = review?.booking_id ? bookingMeta.get(review.booking_id) ?? null : null;
      const supplierId = (typeof r.supplier_id === 'string' && r.supplier_id) || listing?.supplier_id || null;
      return {
        ...r,
        status: r.status === 'open' ? 'submitted' : r.status,
        supplier_id: supplierId,
        supplier_name: supplierId ? supplierNames.get(supplierId) ?? null : null,
        listing_id: review?.listing_id ?? null,
        listing_title: listing?.title ?? null,
        listing_family: listing?.family ?? null,
        option_label: booking?.option_label ?? null,
        booking_id: review?.booking_id ?? null,
        booking_reference: booking?.public_reference ?? null,
        reply_text: review ? replyMeta.get(String(r.target_id)) ?? null : null,
        review,
        events: eventsByReport.get(String(r.id)) ?? [],
      };
    });
    return json({ items });
  }

  if (body.action === 'resolve_content_report') {
    const reportId = typeof body.reportId === 'string' ? body.reportId.trim() : '';
    const status =
      typeof body.reportStatus === 'string' ? body.reportStatus.trim().toLowerCase() : '';
    const note =
      typeof body.reportResolutionNote === 'string' ? body.reportResolutionNote.trim() : '';
    if (!reportId) return json({ error: 'reportId required' }, 400);
    if (status !== 'resolved' && status !== 'dismissed' && status !== 'open') {
      return json({ error: "reportStatus must be 'open', 'resolved', or 'dismissed'" }, 400);
    }
    const patch: Record<string, unknown> = {
      status,
      resolved_at: status === 'open' ? null : new Date().toISOString(),
      resolved_by: status === 'open' ? null : adminUserId,
      resolution_note: note ? note.slice(0, 2000) : null,
    };
    const { error } = await admin.from('content_reports').update(patch).eq('id', reportId);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === 'hide_review') {
    const reviewId = typeof body.reviewId === 'string' ? body.reviewId.trim() : '';
    const reason =
      typeof body.hideReviewReason === 'string' ? body.hideReviewReason.trim() : '';
    if (!reviewId) return json({ error: 'reviewId required' }, 400);
    if (reason.length < 3) return json({ error: 'hideReviewReason must be at least 3 characters' }, 400);
    const { data: existing, error: findErr } = await admin
      .from('reviews')
      .select('id, hidden_at')
      .eq('id', reviewId)
      .maybeSingle();
    if (findErr) return json({ error: findErr.message }, 500);
    if (!existing) return json({ error: 'Review not found' }, 404);
    if (existing.hidden_at) return json({ ok: true, skipped: true });
    const { error } = await admin
      .from('reviews')
      .update({
        hidden_at: new Date().toISOString(),
        hidden_reason: reason.slice(0, 2000),
      })
      .eq('id', reviewId);
    if (error) return json({ error: error.message }, 500);
    await recordAdminAudit(admin, adminEmail, 'hide_review', reviewId, { reason });
    return json({ ok: true, skipped: false });
  }

  if (body.action === 'restore_review') {
    const reviewId = typeof body.reviewId === 'string' ? body.reviewId.trim() : '';
    const reason =
      typeof body.hideReviewReason === 'string' ? body.hideReviewReason.trim() : '';
    if (!reviewId) return json({ error: 'reviewId required' }, 400);
    if (reason.length < 3) return json({ error: 'A restore reason of at least 3 characters is required' }, 400);
    const { data: existing, error: findErr } = await admin
      .from('reviews')
      .select('id, hidden_at')
      .eq('id', reviewId)
      .maybeSingle();
    if (findErr) return json({ error: findErr.message }, 500);
    if (!existing) return json({ error: 'Review not found' }, 404);
    if (!existing.hidden_at) return json({ ok: true, skipped: true });
    const { error } = await admin
      .from('reviews')
      .update({ hidden_at: null, hidden_reason: null })
      .eq('id', reviewId);
    if (error) return json({ error: error.message }, 500);
    await recordAdminAudit(admin, adminEmail, 'restore_review', reviewId, { reason });
    return json({ ok: true, skipped: false });
  }

  if (body.action === 'moderate_content_report') {
    const reportId = typeof body.reportId === 'string' ? body.reportId.trim() : '';
    const reportAction = typeof body.reportAction === 'string' ? body.reportAction.trim() : '';
    const reason =
      typeof body.reportResolutionNote === 'string' ? body.reportResolutionNote.trim() : '';
    const internalNote =
      typeof body.reportInternalNote === 'string' ? body.reportInternalNote.trim() : '';
    const supplierMessage =
      typeof body.reportSupplierMessage === 'string' ? body.reportSupplierMessage.trim() : '';
    const allowed = new Set([
      'start_investigation',
      'internal_note',
      'request_information',
      'keep_published',
      'hide_review',
      'restore_review',
      'resolve',
      'dismiss',
    ]);
    if (!reportId) return json({ error: 'reportId required' }, 400);
    if (!allowed.has(reportAction)) return json({ error: 'Unknown moderation action' }, 400);
    if (
      ['keep_published', 'hide_review', 'restore_review', 'resolve', 'dismiss', 'request_information'].includes(reportAction) &&
      reason.length < 3
    ) {
      return json({ error: 'A moderation reason of at least 3 characters is required' }, 400);
    }
    if (reportAction === 'internal_note' && internalNote.length < 3) {
      return json({ error: 'Add an internal note of at least 3 characters' }, 400);
    }

    const { data: report, error: reportErr } = await admin
      .from('content_reports')
      .select('id, target_type, target_id, status, supplier_id, reporter_user_id')
      .eq('id', reportId)
      .maybeSingle();
    if (reportErr) return json({ error: reportErr.message }, 500);
    if (!report) return json({ error: 'Report not found' }, 404);

    if (reportAction === 'hide_review' || reportAction === 'restore_review') {
      if (report.target_type !== 'review') return json({ error: 'Only review reports can change visibility' }, 400);
      if (reportAction === 'hide_review') {
        const { data: existing } = await admin.from('reviews').select('id, hidden_at').eq('id', report.target_id).maybeSingle();
        if (!existing) return json({ error: 'Review not found' }, 404);
        if (!existing.hidden_at) {
          const { error: hideErr } = await admin
            .from('reviews')
            .update({ hidden_at: new Date().toISOString(), hidden_reason: reason.slice(0, 2000) })
            .eq('id', report.target_id);
          if (hideErr) return json({ error: hideErr.message }, 500);
        }
      } else {
        const { error: restoreErr } = await admin
          .from('reviews')
          .update({ hidden_at: null, hidden_reason: null })
          .eq('id', report.target_id);
        if (restoreErr) return json({ error: restoreErr.message }, 500);
      }
    }

    const closing = reportAction === 'resolve' || reportAction === 'dismiss' || reportAction === 'keep_published';
    const investigating =
      reportAction === 'start_investigation' ||
      reportAction === 'request_information' ||
      reportAction === 'internal_note' ||
      reportAction === 'restore_review' ||
      reportAction === 'hide_review';
    const nextStatus = investigating
      ? report.status === 'under_review'
        ? 'under_review'
        : 'under_review'
      : reportAction === 'dismiss'
        ? 'dismissed'
        : closing
          ? 'resolved'
          : report.status;

    const patch: Record<string, unknown> = {
      status: nextStatus === 'open' ? 'submitted' : nextStatus,
      assigned_admin_id: adminUserId,
      updated_at: new Date().toISOString(),
    };
    if (closing || reportAction === 'dismiss') {
      patch.resolved_at = new Date().toISOString();
      patch.resolved_by = adminUserId;
      patch.resolution_note = reason.slice(0, 2000);
      patch.resolution_action = reportAction;
      patch.supplier_resolution_message = (supplierMessage || reason).slice(0, 500);
    }
    const { error: updateErr } = await admin.from('content_reports').update(patch).eq('id', reportId);
    if (updateErr) return json({ error: updateErr.message }, 500);

    await admin.from('content_report_events').insert({
      report_id: reportId,
      actor_user_id: adminUserId,
      actor_email: adminEmail,
      action: reportAction,
      reason: reason ? reason.slice(0, 2000) : null,
      internal_note: internalNote ? internalNote.slice(0, 2000) : null,
      supplier_message: supplierMessage ? supplierMessage.slice(0, 500) : null,
    });
    await recordAdminAudit(admin, adminEmail, `content_report_${reportAction}`, reportId, {
      reason: reason.slice(0, 240),
    });

    if ((closing || reportAction === 'dismiss') && report.supplier_id && report.target_type === 'review') {
      const { error: notifyErr } = await admin.from('supplier_activity_notifications').insert({
        supplier_id: report.supplier_id,
        event_type: 'review_report_resolved',
        title: 'Review report resolved',
        body: 'Traverion has finished investigating a review report.',
        review_id: report.target_id,
        href_path: `/partner/reviews?highlight=${report.target_id}`,
      });
      if (notifyErr && !/duplicate|unique/i.test(notifyErr.message)) {
        console.error('review_report_resolved notification failed', notifyErr.message);
      }
    }

    return json({ ok: true, status: patch.status });
  }

  if (body.action === 'traveler_checkout_get') {
    const { data: modeRow, error: modeError } = await admin
      .from('commercial_runtime_config')
      .select('value_int')
      .eq('key', 'traveler_checkout_mode')
      .maybeSingle();
    if (modeError) return json({ error: modeError.message }, 500);
    const modeInt = Number(modeRow?.value_int ?? 0);
    const mode = modeInt === 2 ? 'public' : modeInt === 1 ? 'restricted' : 'closed';
    const { data: allowlist, error: allowError } = await admin
      .from('traveler_checkout_allowlist')
      .select('user_id, email, note, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (allowError) return json({ error: allowError.message }, 500);
    return json({ mode, allowlist: allowlist ?? [] });
  }

  if (body.action === 'traveler_checkout_set') {
    const requested = String(body.checkoutMode ?? '').trim().toLowerCase();
    const modeInt = requested === 'public' ? 2 : requested === 'restricted' ? 1 : requested === 'closed' ? 0 : null;
    if (modeInt == null) return json({ error: 'checkoutMode must be closed, restricted, or public' }, 400);
    const confirm = String(body.checkoutConfirm ?? '').trim().toUpperCase();
    const expected = modeInt === 2 ? 'OPEN PUBLIC CHECKOUT' : 'CONFIRM';
    if (confirm !== expected) return json({ error: `Type ${expected} to change checkout access.` }, 400);
    const { data: before } = await admin
      .from('commercial_runtime_config')
      .select('value_int')
      .eq('key', 'traveler_checkout_mode')
      .maybeSingle();
    const { error } = await admin.from('commercial_runtime_config').upsert({
      key: 'traveler_checkout_mode',
      value_int: modeInt,
      note: '7A.14: 0=closed, 1=restricted authorized travelers, 2=public. Independent of listing publication.',
      updated_at: new Date().toISOString(),
    });
    if (error) return json({ error: error.message }, 500);
    await admin.from('financial_audit_log').insert({
      actor_id: adminUserId,
      action: 'traveler_checkout_set',
      reason: `Admin set traveler checkout to ${requested}`,
      before_state: { mode: before?.value_int ?? 0 },
      after_state: { mode: modeInt },
    });
    return json({ ok: true, mode: requested });
  }

  if (body.action === 'traveler_checkout_allowlist_add') {
    const email = String(body.checkoutEmail ?? '').trim().toLowerCase();
    if (!email || !email.includes('@')) return json({ error: 'checkoutEmail required' }, 400);
    let matchedId: string | null = null;
    for (let page = 1; page <= 10 && !matchedId; page += 1) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) return json({ error: error.message }, 500);
      const found = (data.users ?? []).find((user) => String(user.email ?? '').trim().toLowerCase() === email);
      if (found?.id) matchedId = found.id;
      if ((data.users ?? []).length < 200) break;
    }
    if (!matchedId) return json({ error: 'No traveler account exists for that email.' }, 404);
    const { error } = await admin.from('traveler_checkout_allowlist').upsert({
      user_id: matchedId,
      email,
      note: String(body.checkoutNote ?? '').trim() || null,
    });
    if (error) return json({ error: error.message }, 500);
    await admin.from('financial_audit_log').insert({
      actor_id: adminUserId,
      action: 'traveler_checkout_allowlist_add',
      reason: 'Admin authorized a traveler for restricted checkout',
      after_state: { user_id: matchedId },
    });
    return json({ ok: true, userId: matchedId });
  }

  if (body.action === 'traveler_checkout_allowlist_remove') {
    const userId = String(body.checkoutUserId ?? '').trim();
    if (!userId) return json({ error: 'checkoutUserId required' }, 400);
    const { error } = await admin.from('traveler_checkout_allowlist').delete().eq('user_id', userId);
    if (error) return json({ error: error.message }, 500);
    await admin.from('financial_audit_log').insert({
      actor_id: adminUserId,
      action: 'traveler_checkout_allowlist_remove',
      reason: 'Admin removed a traveler from restricted checkout',
      after_state: { user_id: userId },
    });
    return json({ ok: true });
  }

  if (body.action === 'commercial_terms_get') {
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const { data: current, error } = await admin
      .from('supplier_commercial_terms')
      .select(
        'id, supplier_id, plan_code, commission_bps, payout_cadence, effective_from, effective_until, status, note, created_at, created_by'
      )
      .eq('supplier_id', supplierId)
      .eq('status', 'active')
      .is('effective_until', null)
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    const { data: history } = await admin
      .from('supplier_commercial_terms')
      .select(
        'id, plan_code, commission_bps, payout_cadence, effective_from, effective_until, status, note, created_at'
      )
      .eq('supplier_id', supplierId)
      .order('effective_from', { ascending: false })
      .limit(20);
    const { data: snaps } = await admin
      .from('booking_commercial_snapshots')
      .select(
        'booking_id, currency, remaining_gross_minor, remaining_commission_minor, remaining_supplier_minor, plan_code, commission_bps'
      )
      .eq('supplier_id', supplierId)
      .limit(500);
    let gmv = 0;
    let commission = 0;
    let supplierEarn = 0;
    for (const s of snaps ?? []) {
      gmv += Number(s.remaining_gross_minor ?? 0);
      commission += Number(s.remaining_commission_minor ?? 0);
      supplierEarn += Number(s.remaining_supplier_minor ?? 0);
    }
    const { data: items } = await admin
      .from('supplier_earning_items')
      .select('status, amount_minor, currency')
      .eq('supplier_id', supplierId);
    const byStatus: Record<string, number> = {};
    for (const it of items ?? []) {
      const k = String(it.status);
      byStatus[k] = (byStatus[k] ?? 0) + Number(it.amount_minor ?? 0);
    }
    return json({
      current,
      history: history ?? [],
      economicsMinor: { gmv, commission, supplierEarn },
      earningStatusMinor: byStatus,
    });
  }

  if (body.action === 'commercial_terms_set') {
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    const plan =
      typeof body.commercialPlanCode === 'string' ? body.commercialPlanCode.trim().toLowerCase() : '';
    const cadence =
      typeof body.commercialPayoutCadence === 'string'
        ? body.commercialPayoutCadence.trim().toLowerCase()
        : '';
    const bps = Number(body.commercialCommissionBps);
    const note = typeof body.commercialNote === 'string' ? body.commercialNote.trim() : '';
    const confirm = body.commercialConfirm === true;
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    if (!confirm) return json({ error: 'commercialConfirm must be true' }, 400);
    if (plan !== 'standard' && plan !== 'fast' && plan !== 'custom') {
      return json({ error: 'plan must be standard, fast, or custom' }, 400);
    }
    if (plan === 'custom') {
      if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
        return json({ error: 'custom plan requires commission bps 0–10000' }, 400);
      }
      if (cadence !== 'monthly' && cadence !== 'semimonthly') {
        return json({ error: 'custom plan requires payout cadence' }, 400);
      }
    }
    const resolvedBps = plan === 'standard' ? 1500 : plan === 'fast' ? 1800 : bps;
    const resolvedCadence =
      plan === 'standard' ? 'monthly' : plan === 'fast' ? 'semimonthly' : cadence;
    const effectiveFrom =
      typeof body.commercialEffectiveFrom === 'string' && body.commercialEffectiveFrom.trim()
        ? body.commercialEffectiveFrom.trim()
        : new Date().toISOString();
    const { data, error } = await admin.rpc('admin_set_supplier_commercial_terms', {
      p_supplier_id: supplierId,
      p_plan_code: plan,
      p_commission_bps: resolvedBps,
      p_payout_cadence: resolvedCadence,
      p_effective_from: effectiveFrom,
      p_note: note || null,
      p_actor_id: adminUserId,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string; id?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not set terms' }, 400);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'commercial_terms_set', supplierId, { plan });
    return json({ ok: true, id: result.id });
  }

  if (body.action === 'payout_periods_list') {
    const { data, error } = await admin
      .from('supplier_payout_periods')
      .select(
        'id, supplier_id, currency, cadence, period_key, period_start, period_end, scheduled_for, status, amount_minor, item_count, created_at, paid_at, paid_via, note, connect_lifecycle, approved_at, approved_by, approval_note'
      )
      .order('scheduled_for', { ascending: false })
      .limit(200);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'approve_payout_period') {
    const periodId = typeof body.payoutPeriodId === 'string' ? body.payoutPeriodId.trim() : '';
    if (!periodId) return json({ error: 'payoutPeriodId required' }, 400);
    const { data, error } = await admin.rpc('approve_supplier_payout_period', {
      p_payout_period_id: periodId,
      p_actor_id: adminUserId,
      p_note: typeof body.note === 'string' ? body.note : 'Owner approved prepared payout. No money moved.',
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'approve_failed', result }, 400);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'approve_payout_period', periodId, { executes_transfer: false });
    return json(result);
  }

  if (body.action === 'payout_ops_overview') {
    const [periods, jobs, overdue, recoveries, exceptions, reversals] = await Promise.all([
      admin.from('supplier_payout_periods').select('id, supplier_id, currency, status, amount_minor, period_key, scheduled_for, paid_at, connect_lifecycle, approved_at').order('scheduled_for', { ascending: false }).limit(200),
      admin.from('financial_job_runs').select('id, job_name, ok, http_status, live_money, dry_run, error_message, started_at, finished_at, result').order('started_at', { ascending: false }).limit(40),
      admin.rpc('list_overdue_tour_completions', { p_now: new Date().toISOString() }),
      admin.from('supplier_recovery_obligations').select('id, supplier_id, booking_id, currency, original_minor, recovered_minor, outstanding_minor, status, connected_available_minor, platform_exposure_minor, last_balance_checked_at, note, created_at').order('created_at', { ascending: false }).limit(100),
      admin.from('supplier_payout_exceptions').select('id, supplier_id, payout_period_id, reason_code, detail, status, created_at').eq('status', 'open').order('created_at', { ascending: false }).limit(100),
      admin.from('supplier_transfer_reversal_attempts').select('id, payout_period_id, supplier_id, booking_id, amount_minor, status, error_code, error_message, created_at').order('created_at', { ascending: false }).limit(40),
    ]);
    return json({
      periods: periods.data ?? [],
      jobs: jobs.error ? null : jobs.data ?? [],
      overdue: overdue.error ? null : overdue.data ?? [],
      recoveries: recoveries.error ? null : recoveries.data ?? [],
      exceptions: exceptions.data ?? [],
      reversals: reversals.error ? null : reversals.data ?? [],
      jobsUnavailable: Boolean(jobs.error),
      overdueUnavailable: Boolean(overdue.error),
      recoveriesUnavailable: Boolean(recoveries.error),
      reversalsUnavailable: Boolean(reversals.error),
    });
  }

  if (body.action === 'payout_period_detail') {
    const periodId = typeof body.payoutPeriodId === 'string' ? body.payoutPeriodId.trim() : '';
    if (!periodId) return json({ error: 'payoutPeriodId required' }, 400);
    const { data: period, error: periodErr } = await admin
      .from('supplier_payout_periods')
      .select('id, supplier_id, currency, cadence, period_key, period_start, period_end, scheduled_for, status, amount_minor, item_count, created_at, paid_at, paid_via, note, connect_lifecycle, approved_at, approved_by, approval_note')
      .eq('id', periodId)
      .maybeSingle();
    if (periodErr) return json({ error: periodErr.message }, 500);
    if (!period) return json({ error: 'period_not_found' }, 404);
    const [items, attempts, banks, exceptions, preflight, identity] = await Promise.all([
      admin.from('supplier_payout_period_items').select('id, earning_item_id, booking_id, amount_minor, created_at').eq('period_id', periodId),
      admin.from('supplier_transfer_attempts').select('id, attempt_number, status, stripe_transfer_id, error_code, error_message, transferred_at, created_at, idempotency_key').eq('payout_period_id', periodId).order('attempt_number', { ascending: true }),
      admin.from('supplier_bank_payout_attempts').select('id, status, stripe_payout_id, amount_minor, currency, arrival_date, failure_message, created_at').eq('payout_period_id', periodId).order('created_at', { ascending: true }),
      admin.from('supplier_payout_exceptions').select('id, reason_code, detail, status, created_at').eq('payout_period_id', periodId).order('created_at', { ascending: false }),
      admin.rpc('supplier_connect_transfer_preflight', { p_supplier_id: period.supplier_id, p_payout_period_id: periodId }),
      admin.rpc('supplier_payable_connect_account', { p_supplier_id: period.supplier_id }),
    ]);
    const bookingIds = (items.data ?? []).map((row) => row.booking_id).filter(Boolean);
    const snapshots = bookingIds.length
      ? await admin.from('booking_commercial_snapshots').select('booking_id, gross_minor, commission_minor, supplier_minor, commission_bps, currency').in('booking_id', bookingIds)
      : { data: [], error: null };
    const bookings = bookingIds.length
      ? await admin.from('bookings').select('id, public_reference, booking_date, payment_status, status, service_fulfillment_status').in('id', bookingIds)
      : { data: [], error: null };
    return json({
      period,
      items: items.data ?? [],
      bookings: bookings.data ?? [],
      snapshots: snapshots.data ?? [],
      transfer_attempts: attempts.data ?? [],
      bank_payouts: banks.data ?? [],
      exceptions: exceptions.data ?? [],
      preflight: preflight.data ?? { ok: false, error: preflight.error?.message ?? 'preflight_unavailable' },
      identity: identity.data ?? { ok: false, error: identity.error?.message ?? 'identity_unavailable' },
    });
  }

  if (body.action === 'commercial_directory') {
    const { data, error } = await admin
      .from('supplier_profiles')
      .select('id, display_name, company_legal_name, company_registration_number, verification_status, payout_verification_status, payout_iban_last4, payout_threshold_min, stripe_connected_account_id, stripe_transfers_status, connect_onboarding_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_account_closed_at, connect_requirements_currently_due, connect_requirements_past_due, connect_account_livemode, archived_at, suspended_at')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) return json({ error: error.message }, 500);
    const ids = (data ?? []).map((row) => row.id);
    const { data: terms } = ids.length
      ? await admin.from('supplier_commercial_terms').select('supplier_id, plan_code, commission_bps, payout_cadence, status').in('supplier_id', ids).eq('status', 'active')
      : { data: [] };
    const termsById = new Map((terms ?? []).map((row) => [row.supplier_id, row]));
    return json({
      items: (data ?? []).map((row) => {
        const term = termsById.get(row.id);
        return {
          ...row,
          business_id: row.company_registration_number,
          has_connect_account: Boolean(row.stripe_connected_account_id),
          plan_code: term?.plan_code ?? null,
          commission_bps: term?.commission_bps ?? null,
          payout_cadence: term?.payout_cadence ?? null,
          outstanding_minor: null,
          currency: 'EUR',
        };
      }),
    });
  }

  if (body.action === 'overdue_tour_completions_list') {
    const { data, error } = await admin.rpc('list_overdue_tour_completions', { p_now: new Date().toISOString() });
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'financial_job_runs_list') {
    const { data, error } = await admin
      .from('financial_job_runs')
      .select('id, job_name, triggered_by, ok, http_status, live_money, dry_run, error_message, started_at, finished_at, result')
      .order('started_at', { ascending: false })
      .limit(50);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'recovery_obligations_list') {
    const { data, error } = await admin
      .from('supplier_recovery_obligations')
      .select('id, supplier_id, booking_id, currency, original_minor, recovered_minor, outstanding_minor, status, connected_available_minor, platform_exposure_minor, last_balance_checked_at, note, created_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'supplier_financial_readiness') {
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const { data, error } = await admin.rpc('supplier_financial_readiness', { p_supplier_id: supplierId });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: false });
  }

  if (body.action === 'payout_exceptions_list') {
    const { data, error } = await admin
      .from('supplier_payout_exceptions')
      .select(
        'id, supplier_id, payout_period_id, transfer_attempt_id, reason_code, detail, status, created_at, resolved_at'
      )
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [], note: 'Open exceptions only — do not block unrelated suppliers' });
  }

  if (body.action === 'payout_exception_resolve') {
    const exceptionId =
      typeof body.payoutExceptionId === 'string' ? body.payoutExceptionId.trim() : '';
    if (!exceptionId) return json({ error: 'payoutExceptionId required' }, 400);
    const nextStatus =
      body.exceptionStatus === 'ignored' || body.exceptionStatus === 'acknowledged'
        ? body.exceptionStatus
        : 'resolved';
    const { data, error } = await admin
      .from('supplier_payout_exceptions')
      .update({
        status: nextStatus,
        resolved_at: new Date().toISOString(),
        resolved_by: adminUserId,
      })
      .eq('id', exceptionId)
      .select('id, status')
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!data) return json({ error: 'exception_not_found' }, 404);
    return json({ ok: true, item: data });
  }

  if (body.action === 'live_payout_pilot_status') {
    const [{ data: rows }, { data: gate }, { data: audit }] = await Promise.all([
      admin.from('live_payout_pilot_authorizations').select('id, supplier_id, stripe_connected_account_id, payout_period_id, currency, max_amount_minor, status, expires_at, consumed_at, disabled_at, note, created_at').order('created_at', { ascending: false }).limit(20),
      admin.from('commercial_runtime_config').select('key, value_int').eq('key', 'live_payout_pilot_execution_enabled').maybeSingle(),
      admin.from('live_payout_pilot_audit').select('id, authorization_id, action, created_at, detail').order('created_at', { ascending: false }).limit(20),
    ]);
    return json({
      ok: true,
      execution_enabled: Number(gate?.value_int ?? 0) === 1,
      live_hard_block: LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED !== true,
      authorizations: (rows ?? []).map((row) => ({
        ...row,
        stripe_connected_account_id: row.stripe_connected_account_id
          ? `${String(row.stripe_connected_account_id).slice(0, 8)}…`
          : null,
      })),
      audit: audit ?? [],
    });
  }

  if (body.action === 'inspect_connect_readiness') {
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const res = await fetch(`${supabaseUrl}/functions/v1/connect-supplier-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'inspect_readiness', supplier_id: supplierId }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: payload.error || 'inspect_failed' }, res.status);
    return json(payload);
  }

  if (body.action === 'refresh_connect_status') {
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const res = await fetch(`${supabaseUrl}/functions/v1/connect-supplier-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'admin_refresh_connect', supplier_id: supplierId }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: payload.error || 'refresh_failed', payload }, res.status);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'refresh_connect_status', supplierId, {});
    return json(payload);
  }

  if (body.action === 'inspect_supplier_offboarding' || body.action === 'permanently_offboard_supplier') {
    if (staffRole !== 'owner') return json({ error: 'Only the owner can permanently offboard a supplier.' }, 403);
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const { data: blocker, error: blockerErr } = await admin.rpc('supplier_offboarding_blockers', {
      p_supplier_id: supplierId,
    });
    if (blockerErr) return json({ error: blockerErr.message }, 500);
    const { data: profile, error: profileErr } = await admin
      .from('supplier_profiles')
      .select('id, archived_at, stripe_connected_account_id, connect_legacy_account_id, connect_disabled_reason')
      .eq('id', supplierId)
      .maybeSingle();
    if (profileErr) return json({ error: profileErr.message }, 500);
    if (!profile) return json({ error: 'Supplier not found' }, 404);
    const accountId = String(profile.stripe_connected_account_id || profile.connect_legacy_account_id || '').trim();
    let stripeBalanceMinor: number | null = null;
    let stripeBalanceKnown = false;
    if (accountId) {
      const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
      if (stripeMoney.ok) {
        const balanceRes = await fetch('https://api.stripe.com/v1/balance', {
          headers: {
            Authorization: `Bearer ${stripeMoney.secret}`,
            'Stripe-Account': accountId,
          },
        });
        if (balanceRes.ok) {
          const balance = await balanceRes.json() as { available?: Array<{ amount?: number }>; pending?: Array<{ amount?: number }> };
          const available = (balance.available ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
          const pending = (balance.pending ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
          stripeBalanceMinor = available + pending;
          stripeBalanceKnown = true;
        }
      }
    }
    const blockers = [
      typeof blocker === 'string' && blocker ? blocker : null,
      !profile.archived_at ? 'Archive the supplier before permanent Stripe offboarding.' : null,
      accountId && !stripeBalanceKnown ? 'The Stripe balance could not be confirmed.' : null,
      stripeBalanceKnown && stripeBalanceMinor !== 0 ? 'The Stripe connected account still has a balance.' : null,
    ].filter(Boolean);
    if (body.action === 'inspect_supplier_offboarding') {
      return json({
        ok: blockers.length === 0,
        blockers,
        account_retained: Boolean(accountId),
        stripe_balance_minor: stripeBalanceMinor,
      });
    }
    if (body.ownerConfirmed !== true || body.confirmPhrase !== 'CLOSE STRIPE ACCOUNT') {
      return json({ error: 'Permanent Stripe closure requires explicit owner confirmation.' }, 400);
    }
    if (blockers.length > 0) return json({ error: blockers[0], blockers }, 409);
    if (!accountId) {
      if (adminEmail) await recordAdminAudit(admin, adminEmail, 'permanently_offboard_supplier', supplierId, { stripe: 'none' });
      return json({ ok: true, closed: false, reason: 'no_connect_account' });
    }
    const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
    if (!stripeMoney.ok) return json({ error: stripeMoney.error }, stripeMoney.status);
    const closeRes = await fetch(`https://api.stripe.com/v2/core/accounts/${accountId}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeMoney.secret}`,
        'Stripe-Version': '2026-10-28.preview',
        'Content-Type': 'application/json',
        'Idempotency-Key': `supplier-offboard-${supplierId}-${accountId}`,
      },
      body: JSON.stringify({ applied_configurations: ['recipient'] }),
    });
    if (!closeRes.ok) {
      return json({ error: 'Stripe did not close the connected account.', executed: false }, 409);
    }
    const closedPayload = await closeRes.json().catch(() => ({})) as { closed?: boolean; id?: string };
    if (closedPayload.closed !== true && closedPayload.id !== accountId) {
      return json({ error: 'Stripe closure was not confirmed.', executed: false }, 409);
    }
    const nowIso = new Date().toISOString();
    await admin
      .from('supplier_profiles')
      .update({
        connect_disabled_reason: 'account_closed',
        connect_onboarding_status: 'rejected',
        connect_payouts_enabled: false,
        connect_account_closed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', supplierId);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'permanently_offboard_supplier', supplierId, { closed: true, records_preserved: true });
    return json({ ok: true, closed: true, records_preserved: true });
  }

  if (body.action === 'inspect_connect_webhook_coverage') {
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const res = await fetch(`${supabaseUrl}/functions/v1/connect-supplier-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'inspect_webhook_coverage' }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: payload.error || 'webhook_inspect_failed' }, res.status);
    return json(payload);
  }

  if (body.action === 'payout_readiness_status') {
    const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
    if (!stripeMoney.ok) return json({ error: stripeMoney.error }, stripeMoney.status);
    const stripe = new Stripe(stripeMoney.secret);
    const balance = await stripe.balance.retrieve();
    const eurAvailable = balance.available.find((row) => row.currency === 'eur')?.amount ?? 0;
    const eurPending = balance.pending.find((row) => row.currency === 'eur')?.amount ?? 0;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const webhookRes = await fetch(`${supabaseUrl}/functions/v1/connect-supplier-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'inspect_webhook_coverage' }),
    });
    const webhook = await webhookRes.json().catch(() => ({}));
    const [
      { data: defaults },
      { data: pilot },
      { data: gates },
      { data: royal },
      { data: eligible },
      { data: failedHooks },
      { data: stuckHooks },
    ] = await Promise.all([
      admin.rpc('compute_platform_transferable_minor', {
        p_currency: 'EUR',
        p_stripe_available_minor: eurAvailable,
        p_reserve_scope: 'default',
        p_stripe_pending_minor: eurPending,
      }),
      admin.rpc('compute_platform_transferable_minor', {
        p_currency: 'EUR',
        p_stripe_available_minor: eurAvailable,
        p_reserve_scope: 'live_pilot',
        p_stripe_pending_minor: eurPending,
      }),
      admin.from('commercial_runtime_config').select('key, value_int').in('key', [
        'payout_execution_enabled',
        'stripe_connect_transfers_enabled',
        'payout_auto_prepare_enabled',
        'payout_pilot_prepare_enabled',
        'live_payout_pilot_execution_enabled',
        'payout_hold_hours',
      ]),
      admin.from('supplier_profiles').select('id, display_name, company_legal_name, verification_status, stripe_transfers_status, connect_onboarding_status, connect_payouts_enabled, connect_account_livemode, payout_threshold_min').eq('display_name', 'Royal Nordic').eq('company_legal_name', 'EM Global Oy').eq('connect_account_livemode', true).eq('verification_status', 'verified').eq('connect_onboarding_status', 'complete').eq('stripe_transfers_status', 'active').eq('connect_payouts_enabled', true).is('connect_disabled_reason', null).maybeSingle(),
      admin.from('supplier_earning_items').select('amount_minor, status, currency').eq('status', 'eligible'),
      admin.from('stripe_webhook_events').select('id, event_type, status, error_message, received_at').eq('status', 'failed').order('received_at', { ascending: false }).limit(10),
      admin.from('stripe_webhook_events').select('id, event_type, status, received_at').eq('status', 'received').lt('received_at', new Date(Date.now() - 15 * 60 * 1000).toISOString()).limit(10),
    ]);
    const gate = (key: string) => Number((gates ?? []).find((row) => row.key === key)?.value_int ?? 0);
    const payable = royal?.id
      ? await admin.rpc('supplier_payable_connect_account', { p_supplier_id: royal.id })
      : { data: null };
    const eligibleMinor = (eligible ?? [])
      .filter((row) => String(row.currency || 'EUR').toUpperCase() === 'EUR')
      .reduce((sum, row) => sum + Number(row.amount_minor || 0), 0);
    const blockers: string[] = [];
    if (gate('payout_execution_enabled') !== 1) blockers.push('Supplier payout execution is off.');
    if (gate('stripe_connect_transfers_enabled') !== 1) blockers.push('Stripe Connect transfers are off.');
    if (gate('live_payout_pilot_execution_enabled') !== 1) blockers.push('The live payout pilot gate is off.');
    if (LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED !== true) {
      blockers.push('Live transfer execution is hard-blocked in software.');
    }
    if (gate('payout_auto_prepare_enabled') !== 1) blockers.push('Automatic monthly preparation is off.');
    if (gate('payout_pilot_prepare_enabled') !== 1) blockers.push('Off-cycle pilot preparation is off.');
    if (eurAvailable < 100) blockers.push('Stripe available balance is below the €1.00 minimum payout.');
    if (Number((pilot as { transferable_minor?: number } | null)?.transferable_minor ?? 0) < 100) {
      blockers.push('Pilot transferable balance is below the €1.00 minimum payout.');
    }
    if (!royal) blockers.push('Royal Nordic supplier profile was not found.');
    if (royal && royal.verification_status !== 'verified') blockers.push('Royal Nordic is not verified.');
    if (royal && royal.stripe_transfers_status !== 'active') blockers.push('Royal Nordic transfers are not active.');
    if (royal && royal.connect_payouts_enabled !== true) blockers.push('Royal Nordic bank payouts are not enabled.');
    if (payable.data && (payable.data as { ok?: boolean }).ok !== true) {
      blockers.push('Royal Nordic payable Connect identity is not ready.');
    }
    const webhookMissing = [
      ...((webhook.connect_missing as string[] | undefined) ?? []),
      ...((webhook.platform_missing as string[] | undefined) ?? []),
      ...((webhook.v2_missing as string[] | undefined) ?? []),
    ];
    if (webhookMissing.length > 0) blockers.push(`Webhook coverage is incomplete: ${webhookMissing.join(', ')}.`);
    if ((failedHooks ?? []).length > 0) blockers.push('One or more Stripe webhook events failed processing.');
    if ((stuckHooks ?? []).length > 0) blockers.push('One or more Stripe webhook events are stuck in processing.');
    if (eligibleMinor > 0 && eligibleMinor < 100) blockers.push('Eligible supplier earnings are below the €1.00 minimum payout.');
    return json({
      ok: true,
      wrote: false,
      environment: stripeMoney.mode,
      stripe_available_minor: eurAvailable,
      stripe_pending_minor: eurPending,
      default_reserves: defaults ?? null,
      live_pilot_reserves: pilot ?? null,
      minimum_payout_minor: 100,
      eligible_earnings_minor: eligibleMinor,
      hold_hours: gate('payout_hold_hours') || 48,
      gates: {
        payout_execution_enabled: gate('payout_execution_enabled') === 1,
        stripe_connect_transfers_enabled: gate('stripe_connect_transfers_enabled') === 1,
        payout_auto_prepare_enabled: gate('payout_auto_prepare_enabled') === 1,
        payout_pilot_prepare_enabled: gate('payout_pilot_prepare_enabled') === 1,
        live_payout_pilot_execution_enabled: gate('live_payout_pilot_execution_enabled') === 1,
        live_hard_block: LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED !== true,
      },
      royal_nordic: royal
        ? {
            display_name: royal.display_name,
            company_legal_name: royal.company_legal_name,
            verification_status: royal.verification_status,
            stripe_transfers_status: royal.stripe_transfers_status,
            connect_onboarding_status: royal.connect_onboarding_status,
            connect_payouts_enabled: royal.connect_payouts_enabled,
            connect_account_livemode: royal.connect_account_livemode,
            payable_ok: (payable.data as { ok?: boolean } | null)?.ok === true,
          }
        : null,
      webhook: {
        ok: webhookRes.ok && webhookMissing.length === 0,
        connect_missing: webhook.connect_missing ?? [],
        platform_missing: webhook.platform_missing ?? [],
        v2_missing: webhook.v2_missing ?? [],
        failed_events: (failedHooks ?? []).map((row) => ({
          event_type: row.event_type,
          error_message: String(row.error_message ?? '')
            .replace(/\b(?:cs|pi|ch|evt|tr|po|acct)_(?:test_|live_)?[A-Za-z0-9]+/g, '[id]')
            .slice(0, 240),
          received_at: row.received_at,
        })),
        stuck_events: (stuckHooks ?? []).map((row) => ({
          event_type: row.event_type,
          received_at: row.received_at,
        })),
      },
      blockers,
    });
  }

  if (body.action === 'platform_liquidity_status') {
    const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
    if (!stripeMoney.ok) return json({ error: stripeMoney.error }, stripeMoney.status);
    const stripe = new Stripe(stripeMoney.secret);
    const balance = await stripe.balance.retrieve();
    const eurAvailable = balance.available.find((row) => row.currency === 'eur')?.amount ?? 0;
    const eurPending = balance.pending.find((row) => row.currency === 'eur')?.amount ?? 0;
    const [{ data: defaults }, { data: pilot }] = await Promise.all([
      admin.rpc('compute_platform_transferable_minor', {
        p_currency: 'EUR',
        p_stripe_available_minor: eurAvailable,
        p_reserve_scope: 'default',
        p_stripe_pending_minor: eurPending,
      }),
      admin.rpc('compute_platform_transferable_minor', {
        p_currency: 'EUR',
        p_stripe_available_minor: eurAvailable,
        p_reserve_scope: 'live_pilot',
        p_stripe_pending_minor: eurPending,
      }),
    ]);
    return json({
      ok: true,
      wrote: false,
      environment: stripeMoney.mode,
      stripe_available_minor: eurAvailable,
      stripe_pending_minor: eurPending,
      default_reserves: defaults ?? null,
      live_pilot_reserves: pilot ?? null,
    });
  }

  if (body.action === 'platform_reserve_config_set') {
    if (staffRole !== 'owner') return json({ error: 'Owner authorization required' }, 403);
    const refund = typeof body.refundReserveMinor === 'number' ? Math.round(body.refundReserveMinor) : null;
    const operating = typeof body.operatingReserveMinor === 'number' ? Math.round(body.operatingReserveMinor) : null;
    const pilotRefund = typeof body.pilotRefundReserveMinor === 'number' ? Math.round(body.pilotRefundReserveMinor) : null;
    const pilotOperating = typeof body.pilotOperatingReserveMinor === 'number' ? Math.round(body.pilotOperatingReserveMinor) : null;
    if (refund == null || operating == null || pilotRefund == null || pilotOperating == null) {
      return json({ error: 'refundReserveMinor, operatingReserveMinor, pilotRefundReserveMinor and pilotOperatingReserveMinor required' }, 400);
    }
    const { data, error } = await admin.rpc('set_platform_reserve_configuration', {
      p_refund_reserve_minor: refund,
      p_operating_reserve_minor: operating,
      p_pilot_refund_reserve_minor: pilotRefund,
      p_pilot_operating_reserve_minor: pilotOperating,
      p_actor_id: adminUserId,
      p_note: typeof body.reserveNote === 'string' ? body.reserveNote : 'Owner updated platform reserve configuration',
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'reserve_config_failed', result }, 400);
    return json(result);
  }

  if (body.action === 'live_payout_pilot_authorize') {
    if (staffRole !== 'owner') return json({ error: 'Owner authorization required' }, 403);
    const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
    const periodId = typeof body.payoutPeriodId === 'string' ? body.payoutPeriodId.trim() : '';
    const accountId = typeof body.connectedAccountId === 'string' ? body.connectedAccountId.trim() : '';
    const amount = typeof body.pilotConfirmAmountMinor === 'number' ? body.pilotConfirmAmountMinor : null;
    const currency = typeof body.payoutCurrency === 'string' ? body.payoutCurrency.trim() : 'EUR';
    const expiresAt = typeof body.livePilotExpiresAt === 'string' ? body.livePilotExpiresAt.trim() : '';
    if (!supplierId || !periodId || !accountId || amount == null || !expiresAt) {
      return json({ error: 'supplierId, payoutPeriodId, connectedAccountId, pilotConfirmAmountMinor and livePilotExpiresAt required' }, 400);
    }
    const { data, error } = await admin.rpc('authorize_live_payout_pilot', {
      p_supplier_id: supplierId,
      p_connected_account_id: accountId,
      p_payout_period_id: periodId,
      p_max_amount_minor: amount,
      p_currency: currency,
      p_expires_at: expiresAt,
      p_actor_id: adminUserId,
      p_note: typeof body.livePilotNote === 'string' ? body.livePilotNote : null,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'pilot_authorize_failed', result }, 400);
    return json({ ...result, execution_enabled: false, note: 'Authorization stored. Live execution remains disabled.' });
  }

  if (body.action === 'live_payout_pilot_disable') {
    if (staffRole !== 'owner') return json({ error: 'Owner authorization required' }, 403);
    const { data, error } = await admin.rpc('disable_live_payout_pilot', {
      p_actor_id: adminUserId,
      p_reason: typeof body.livePilotNote === 'string' ? body.livePilotNote : 'emergency_disable',
    });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: false, error: 'pilot_disable_failed' });
  }

  if (body.action === 'pilot_payout_preview') {
    const label =
      typeof body.pilotLabel === 'string' && body.pilotLabel.trim()
        ? body.pilotLabel.trim()
        : 'p81_rn_first_live';
    const { data, error } = await admin.rpc('preview_supplier_payout_pilot', {
      p_pilot_label: label,
    });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: false, error: 'preview_failed' });
  }

  if (body.action === 'pilot_payout_prepare') {
    const label =
      typeof body.pilotLabel === 'string' && body.pilotLabel.trim()
        ? body.pilotLabel.trim()
        : 'p81_rn_first_live';
    const confirmRef =
      typeof body.pilotConfirmBookingRef === 'string' ? body.pilotConfirmBookingRef.trim() : '';
    const confirmAmount =
      typeof body.pilotConfirmAmountMinor === 'number' ? body.pilotConfirmAmountMinor : null;
    // P8.3: never execute real preparation from admin — dry_run only.
    const dryRun = body.pilotDryRun !== false;
    if (!confirmRef || confirmAmount == null) {
      return json(
        {
          error:
            'pilotConfirmBookingRef and pilotConfirmAmountMinor required — preview is not authorization',
        },
        400
      );
    }
    if (!dryRun && staffRole !== 'owner') {
      return json({ error: 'Owner authorization required' }, 403);
    }
    const { data, error } = await admin.rpc('prepare_supplier_payout_pilot', {
      p_pilot_label: label,
      p_confirm_booking_ref: confirmRef,
      p_confirm_amount_minor: confirmAmount,
      p_actor_id: adminUserId,
      p_dry_run: dryRun,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'pilot_prepare_failed', result }, 400);
    return json(result);
  }

  if (body.action === 'prepare_due_payouts') {
    const supplierId =
      typeof body.supplierId === 'string' && body.supplierId.trim() ? body.supplierId.trim() : '';
    if (!supplierId) {
      return json(
        { error: 'supplierId required — manual preparation is limited to one supplier' },
        400
      );
    }
    const nowIso = new Date().toISOString();
    const { data, error } = await admin.rpc('prepare_due_supplier_payouts', {
      p_now: nowIso,
      p_supplier_id: supplierId,
    });
    if (error) return json({ error: error.message }, 500);
    await admin.from('supplier_payout_prepare_runs').insert({
      triggered_by: 'admin:prepare_due_payouts',
      trigger_note: `Admin manual prepare for ${supplierId} (no bank transfer)`,
      p_now: nowIso,
      utc_day: new Date(nowIso).getUTCDate(),
      auto_prepare_enabled: false,
      ok: true,
      result: data ?? {},
    });
    await admin.from('financial_audit_log').insert({
      actor_id: adminUserId,
      action: 'prepare_due_supplier_payouts',
      supplier_id: supplierId,
      reason: 'Admin payout preparation for one supplier (no bank transfer)',
      after_state: { triggered_by: 'admin:prepare_due_payouts', supplier_id: supplierId, result: data },
    });
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'prepare_due_payouts', supplierId, { executes_transfer: false });
    return json(data ?? { ok: true });
  }

  if (body.action === 'prepare_runs_list') {
    const { data, error } = await admin
      .from('supplier_payout_prepare_runs')
      .select(
        'id, triggered_by, trigger_note, p_now, utc_day, auto_prepare_enabled, ok, result, error_message, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'transfer_reversals_list') {
    const { data, error } = await admin
      .from('supplier_transfer_reversal_attempts')
      .select(
        'id, transfer_attempt_id, payout_period_id, supplier_id, booking_id, amount_minor, status, idempotency_key, stripe_reversal_id, error_code, error_message, recovered_confirmed_at, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'refresh_earning_eligibility') {
    const { data, error } = await admin.rpc('refresh_supplier_earning_eligibility', {
      p_now: new Date().toISOString(),
    });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: true });
  }

  if (body.action === 'reconcile_supplier_commercial') {
    const supplierId =
      typeof body.supplierId === 'string' && body.supplierId.trim() ? body.supplierId.trim() : null;
    const { data, error } = await admin.rpc('reconcile_supplier_commercial', {
      p_supplier_id: supplierId,
      p_limit: 200,
    });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: true });
  }

  if (body.action === 'mark_payout_period_paid') {
    const periodId = typeof body.payoutPeriodId === 'string' ? body.payoutPeriodId.trim() : '';
    if (!periodId) return json({ error: 'payoutPeriodId required' }, 400);
    const note = typeof body.payoutNote === 'string' ? body.payoutNote.trim() : '';
    const paymentReference =
      typeof body.payoutPaymentReference === 'string' ? body.payoutPaymentReference.trim() : '';
    if (!paymentReference || paymentReference.length < 4) {
      return json(
        {
          error:
            'payoutPaymentReference required — cannot mark a period paid without payment confirmation evidence',
        },
        400
      );
    }
    // Manual admin path must never impersonate Stripe Connect bank confirmation.
    if (/^po_/i.test(paymentReference) || /^stripe_connect/i.test(paymentReference)) {
      return json(
        {
          error:
            'manual_mark_rejects_stripe_payout_reference — Connect bank payouts are confirmed only by payout.paid webhooks',
        },
        400
      );
    }
    const { data, error } = await admin.rpc('admin_mark_payout_period_paid', {
      p_period_id: periodId,
      p_note: note || null,
      p_actor_id: adminUserId,
      p_payment_reference: paymentReference,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string; already?: boolean } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not mark paid' }, 400);
    return json({
      ...result,
      paid_via_kind: 'manual_admin',
      note: 'Manual bank recording only — does not confirm Stripe Connect payout.paid',
    });
  }

  if (body.action === 'finance_processing_fees_list') {
    const { data, error } = await admin
      .from('booking_stripe_processing_fees')
      .select(
        'booking_id, currency, charge_currency, fee_currency, stripe_fee_minor, commission_minor, platform_revenue_after_fee_minor, conversion_required, refund_fee_returned_minor, exchange_rate, recorded_at'
      )
      .order('recorded_at', { ascending: false })
      .limit(5000);
    if (error) return json({ error: error.message, processingFeesUnavailable: true }, 500);
    return json({ processingFees: data ?? [], processingFeesUnavailable: false });
  }

  if (body.action === 'finance_ledger_list') {
    const { data, error } = await admin
      .from('supplier_ledger_entries')
      .select('supplier_id, booking_id, kind, amount, currency, created_at, source_id')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) return json({ error: error.message, ledgerUnavailable: true }, 500);
    return json({ ledger: data ?? [], ledgerUnavailable: false });
  }

  if (body.action === 'booking_financial_investigation') {
    const bookingId =
      typeof body.investigateBookingId === 'string' ? body.investigateBookingId.trim() : '';
    if (!bookingId) return json({ error: 'investigateBookingId required' }, 400);
    const { data, error } = await admin.rpc('admin_booking_financial_investigation', {
      p_booking_id: bookingId,
    });
    if (error) return json({ error: error.message }, 500);
    return json(await attachBookingProcessingFee(admin, bookingId, data ?? { ok: false }));
  }

  // B2B.9.2: read-only Tour payment/ledger reconciliation (no money mutations).
  if (body.action === 'tour_payment_ledger_reconcile') {
    const limitRaw = typeof body.reconcileLimit === 'number' ? body.reconcileLimit : 100;
    const onlyDisc = body.reconcileOnlyDiscrepancies !== false;
    const bookingId =
      typeof body.reconcileBookingId === 'string' && body.reconcileBookingId.trim()
        ? body.reconcileBookingId.trim()
        : typeof body.investigateBookingId === 'string' && body.investigateBookingId.trim()
          ? body.investigateBookingId.trim()
          : null;
    const { data, error } = await admin.rpc('admin_tour_payment_ledger_reconcile', {
      p_limit: limitRaw,
      p_only_discrepancies: onlyDisc,
      p_booking_id: bookingId,
    });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: false });
  }

  // B2B.9.4: admin Tour/service fulfillment override (does not execute payouts).
  if (body.action === 'set_booking_service_fulfillment') {
    const bookingId =
      typeof body.investigateBookingId === 'string' && body.investigateBookingId.trim()
        ? body.investigateBookingId.trim()
        : typeof body.payoutReadinessBookingId === 'string' && body.payoutReadinessBookingId.trim()
          ? body.payoutReadinessBookingId.trim()
          : '';
    const status =
      typeof body.fulfillmentStatus === 'string' ? body.fulfillmentStatus.trim().toLowerCase() : '';
    const note =
      typeof body.fulfillmentNote === 'string' ? body.fulfillmentNote.trim() : null;
    if (!bookingId) return json({ error: 'investigateBookingId required' }, 400);
    if (!status) return json({ error: 'fulfillmentStatus required' }, 400);
    const { data, error } = await admin.rpc('admin_set_booking_service_fulfillment', {
      p_booking_id: bookingId,
      p_status: status,
      p_note: note,
      p_actor_id: adminUserId,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not set fulfillment' }, 400);
    return json(result);
  }

  // B2B.9.3: read-only Tour payout readiness (no transfers / payouts / mutations).
  if (body.action === 'tour_payout_readiness') {
    const limitRaw =
      typeof body.payoutReadinessLimit === 'number' ? body.payoutReadinessLimit : 200;
    const supplierId =
      typeof body.payoutReadinessSupplierId === 'string' && body.payoutReadinessSupplierId.trim()
        ? body.payoutReadinessSupplierId.trim()
        : typeof body.supplierId === 'string' && body.supplierId.trim()
          ? body.supplierId.trim()
          : null;
    const bookingId =
      typeof body.payoutReadinessBookingId === 'string' && body.payoutReadinessBookingId.trim()
        ? body.payoutReadinessBookingId.trim()
        : typeof body.investigateBookingId === 'string' && body.investigateBookingId.trim()
          ? body.investigateBookingId.trim()
          : null;
    const { data, error } = await admin.rpc('admin_tour_payout_readiness', {
      p_limit: limitRaw,
      p_supplier_id: supplierId,
      p_booking_id: bookingId,
      p_now: new Date().toISOString(),
    });
    if (error) return json({ error: error.message }, 500);
    return json(data ?? { ok: false });
  }

  if (body.action === 'financial_hold_set') {
    const bookingId =
      typeof body.investigateBookingId === 'string' ? body.investigateBookingId.trim() : '';
    const reason =
      typeof body.financialHoldReason === 'string' ? body.financialHoldReason.trim() : '';
    const note = typeof body.financialHoldNote === 'string' ? body.financialHoldNote.trim() : '';
    if (!bookingId) return json({ error: 'investigateBookingId required' }, 400);
    if (!reason) return json({ error: 'financialHoldReason required' }, 400);
    if (note.length < 3) return json({ error: 'financialHoldNote must be at least 3 characters' }, 400);
    const { data, error } = await admin.rpc('admin_set_booking_financial_hold', {
      p_booking_id: bookingId,
      p_reason_code: reason,
      p_note: note,
      p_actor_id: adminUserId,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not set hold' }, 400);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'financial_hold_set', bookingId, { reason });
    return json(result);
  }

  if (body.action === 'financial_hold_release') {
    const holdId = typeof body.financialHoldId === 'string' ? body.financialHoldId.trim() : '';
    const note = typeof body.financialHoldNote === 'string' ? body.financialHoldNote.trim() : '';
    if (!holdId) return json({ error: 'financialHoldId required' }, 400);
    const { data, error } = await admin.rpc('admin_release_booking_financial_hold', {
      p_hold_id: holdId,
      p_note: note || null,
      p_actor_id: adminUserId,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not release hold' }, 400);
    return json(result);
  }

  if (body.action === 'prepare_refund_instruction') {
    const bookingId =
      typeof body.investigateBookingId === 'string' ? body.investigateBookingId.trim() : '';
    const kind = typeof body.refundKind === 'string' ? body.refundKind.trim().toLowerCase() : '';
    const reason = typeof body.refundReason === 'string' ? body.refundReason.trim() : '';
    const key =
      typeof body.refundIdempotencyKey === 'string' ? body.refundIdempotencyKey.trim() : '';
    const amountMinor =
      body.refundAmountMinor == null ? null : Number(body.refundAmountMinor);
    if (!bookingId) return json({ error: 'investigateBookingId required' }, 400);
    if (!kind) return json({ error: 'refundKind required' }, 400);
    if (reason.length < 3) return json({ error: 'refundReason must be at least 3 characters' }, 400);
    const { data, error } = await admin.rpc('prepare_refund_instruction', {
      p_booking_id: bookingId,
      p_kind: kind,
      p_amount_minor: amountMinor,
      p_reason: reason,
      p_actor_id: adminUserId,
      p_idempotency_key: key || null,
    });
    if (error) return json({ error: error.message }, 500);
    const result = data as { ok?: boolean; error?: string } | null;
    if (!result?.ok) return json({ error: result?.error ?? 'Could not prepare refund' }, 400);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'prepare_refund_instruction', bookingId, { kind });
    return json(result);
  }

  if (body.action === 'users_list') {
    const KEEP = 'info.traverion@gmail.com';
    const users: Array<{
      id: string;
      email: string | null;
      created_at: string;
      last_sign_in_at: string | null;
      role: string | null;
      is_admin_keep: boolean;
    }> = [];
    let page = 1;
    for (;;) {
      const listed = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (listed.error) return json({ error: listed.error.message }, 500);
      const batch = listed.data.users ?? [];
      for (const u of batch) {
        const email = (u.email ?? '').trim().toLowerCase();
        users.push({
          id: u.id,
          email: u.email ?? null,
          created_at: u.created_at,
          last_sign_in_at: u.last_sign_in_at ?? null,
          role: typeof u.app_metadata?.role === 'string' ? u.app_metadata.role : null,
          is_admin_keep: email === KEEP,
        });
      }
      if (batch.length < 200) break;
      page += 1;
      if (page > 50) break;
    }
    users.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return json({ items: users, keepEmail: KEEP });
  }

  if (body.action === 'suppliers_directory') {
    const { data: profiles, error } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, verification_status, verification_submitted_at, payout_verification_status, created_at, archived_at, archive_reason, suspended_at, stripe_connected_account_id, connect_account_livemode'
      )
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) return json({ error: error.message }, 500);
    const ids = (profiles ?? []).map((p) => p.id as string);
    const listingCounts: Record<string, number> = {};
    const bookingCounts: Record<string, number> = {};
    if (ids.length) {
      const { data: listings } = await admin.from('listings').select('id, supplier_id, status').in('supplier_id', ids);
      for (const row of listings ?? []) {
        const sid = String(row.supplier_id);
        listingCounts[sid] = (listingCounts[sid] ?? 0) + 1;
      }
      const listingIds = (listings ?? []).map((l) => l.id as string);
      if (listingIds.length) {
        const { data: bookings } = await admin
          .from('bookings')
          .select('id, listing_id')
          .in('listing_id', listingIds)
          .limit(5000);
        const listingToSupplier = new Map(
          (listings ?? []).map((l) => [String(l.id), String(l.supplier_id)])
        );
        for (const b of bookings ?? []) {
          const sid = listingToSupplier.get(String(b.listing_id));
          if (!sid) continue;
          bookingCounts[sid] = (bookingCounts[sid] ?? 0) + 1;
        }
      }
    }
    const emailById: Record<string, string | null> = {};
    for (const id of ids.slice(0, 200)) {
      try {
        const u = await admin.auth.admin.getUserById(id);
        emailById[id] = u.data.user?.email ?? null;
      } catch {
        emailById[id] = null;
      }
    }
    return json({
      items: (profiles ?? []).map((p) => {
        const archivedAt = (p.archived_at as string | null) ?? null;
        const suspendedAt = (p.suspended_at as string | null) ?? null;
        const submitted = Boolean(String(p.verification_submitted_at ?? '').trim());
        const lifecycle = archivedAt
          ? 'archived'
          : suspendedAt
            ? 'suspended'
            : p.verification_status === 'pending' && submitted
              ? 'pending'
              : 'active';
        return {
          id: p.id,
          display_name: p.display_name ?? null,
          email: emailById[p.id as string] ?? null,
          lifecycle,
          verification_status: p.verification_status ?? null,
          payout_verification_status: p.payout_verification_status ?? null,
          archived_at: archivedAt,
          archive_reason: p.archive_reason ?? null,
          suspended_at: suspendedAt,
          listings_count: listingCounts[p.id as string] ?? 0,
          bookings_count: bookingCounts[p.id as string] ?? 0,
          has_connect_account: Boolean(String(p.stripe_connected_account_id ?? '').trim()),
          connect_account_livemode: p.connect_account_livemode ?? null,
        };
      }),
    });
  }

  if (
    body.action === 'archive_supplier' ||
    body.action === 'restore_supplier' ||
    body.action === 'suspend_supplier' ||
    body.action === 'unsuspend_supplier'
  ) {
    const supplierId = body.supplierId?.trim();
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const reason = (body.archiveReason ?? body.feedback ?? '').trim();
    const rpc =
      body.action === 'archive_supplier'
        ? 'archive_supplier'
        : body.action === 'restore_supplier'
          ? 'restore_supplier'
          : body.action === 'suspend_supplier'
            ? 'suspend_supplier'
            : 'unsuspend_supplier';
    const args =
      body.action === 'restore_supplier' || body.action === 'unsuspend_supplier'
        ? { p_supplier_id: supplierId, p_actor: adminUserId }
        : { p_supplier_id: supplierId, p_reason: reason, p_actor: adminUserId };
    const { data, error } = await admin.rpc(rpc, args);
    if (error) return json({ error: error.message }, 400);
    if (adminEmail) await recordAdminAudit(admin, adminEmail, String(body.action), supplierId, {});
    return json({ ok: true, result: data });
  }

  if (body.action === 'supplier_archive_detail') {
    const supplierId = body.supplierId?.trim();
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const { data: profile, error } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, verification_status, verification_submitted_at, payout_verification_status, archived_at, archive_reason, archived_by, archive_released_email, archive_released_phone, suspended_at, stripe_connected_account_id, connect_account_livemode, connect_payouts_enabled, company_registration_document_path, identity_document_path'
      )
      .eq('id', supplierId)
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!profile) return json({ error: 'Supplier not found' }, 404);
    const [terms, reviews, audits] = await Promise.all([
      admin
        .from('supplier_commercial_terms')
        .select('plan_code, commission_bps, payout_cadence, status')
        .eq('supplier_id', supplierId)
        .maybeSingle(),
      admin
        .from('supplier_verification_review_events')
        .select('id', { count: 'exact', head: true })
        .eq('supplier_id', supplierId),
      admin
        .from('financial_audit_log')
        .select('id', { count: 'exact', head: true })
        .eq('supplier_id', supplierId),
    ]);
    const archivedAt = (profile.archived_at as string | null) ?? null;
    const suspendedAt = (profile.suspended_at as string | null) ?? null;
    const submitted = Boolean(String(profile.verification_submitted_at ?? '').trim());
    const lifecycle = archivedAt
      ? 'archived'
      : suspendedAt
        ? 'suspended'
        : profile.verification_status === 'pending' && submitted
          ? 'pending'
          : 'active';
    return json({
      profile: {
        id: profile.id,
        display_name: profile.display_name ?? null,
        company_legal_name: profile.company_legal_name ?? null,
        lifecycle,
        verification_status: profile.verification_status ?? null,
        payout_verification_status: profile.payout_verification_status ?? null,
        archived_at: archivedAt,
        archive_reason: profile.archive_reason ?? null,
        archived_by: profile.archived_by ?? null,
        released_email: profile.archive_released_email ?? null,
        phone_released: Boolean(String(profile.archive_released_phone ?? '').trim()),
        suspended_at: suspendedAt,
        has_connect_account: Boolean(String(profile.stripe_connected_account_id ?? '').trim()),
        connect_account_livemode: profile.connect_account_livemode ?? null,
        connect_payouts_enabled: profile.connect_payouts_enabled ?? null,
      },
      agreement: terms.data
        ? {
            plan_code: terms.data.plan_code ?? null,
            commission_bps: terms.data.commission_bps ?? null,
            payout_cadence: terms.data.payout_cadence ?? null,
            status: terms.data.status ?? null,
          }
        : null,
      counts: {
        review_events: reviews.count ?? 0,
        financial_audit: audits.count ?? 0,
        documents:
          (profile.company_registration_document_path ? 1 : 0) + (profile.identity_document_path ? 1 : 0),
      },
    });
  }

  if (body.action === 'consumers_directory') {
    const { data: profiles, error } = await admin
      .from('consumer_profiles')
      .select('id, display_name, created_at, contact_phone')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) return json({ error: error.message }, 500);
    const items = [];
    for (const p of profiles ?? []) {
      let email: string | null = null;
      try {
        const u = await admin.auth.admin.getUserById(p.id as string);
        email = u.data.user?.email ?? null;
      } catch {
        email = null;
      }
      const { count } = await admin
        .from('bookings')
        .select('*', { count: 'exact', head: true })
        .eq('guest_user_id', p.id);
      items.push({
        ...p,
        email,
        bookings_count: count ?? 0,
      });
    }
    return json({ items });
  }

  if (body.action === 'marketplace_reset') {
    return json({ error: 'Marketplace reset is not available.' }, 403);
  }

  if (body.action === 'list_contact_inquiries') {
    const { data, error } = await admin
      .from('contact_inquiries')
      .select('id, name, email, phone, subject, message, inquiry_type, status, created_at')
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'update_contact_inquiry_status') {
    const inquiryId = typeof body.inquiryId === 'string' ? body.inquiryId.trim() : '';
    const status = typeof body.inquiryStatus === 'string' ? body.inquiryStatus.trim().toLowerCase() : '';
    if (!inquiryId) return json({ error: 'inquiryId required' }, 400);
    if (status !== 'new' && status !== 'resolved') return json({ error: "inquiryStatus must be 'new' or 'resolved'" }, 400);
    const { error } = await admin.from('contact_inquiries').update({ status }).eq('id', inquiryId);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === 'list') {
    const [bizRes, payRes] = await Promise.all([
      admin
        .from('supplier_profiles')
        .select(listSel)
        .eq('verification_status', 'pending')
        .is('business_approved_at', null)
        .is('archived_at', null)
        .not('verification_submitted_at', 'is', null),
      admin
        .from('supplier_profiles')
        .select(listSel)
        .eq('payout_verification_status', 'pending')
        .is('archived_at', null)
        .not('payout_verification_submitted_at', 'is', null),
    ]);

    if (bizRes.error) return json({ error: bizRes.error.message }, 500);
    if (payRes.error) return json({ error: payRes.error.message }, 500);

    const map = new Map<string, Record<string, unknown>>();
    for (const row of bizRes.data ?? []) map.set(row.id, { ...row });
    for (const row of payRes.data ?? []) {
      const prev = map.get(row.id);
      map.set(row.id, prev ? { ...prev, ...row } : { ...row });
    }
    const items = Array.from(map.values()).sort(
      (a, b) => new Date(String(b.updated_at)).getTime() - new Date(String(a.updated_at)).getTime()
    );
    return json({ items });
  }

  if (body.action === 'list_verified') {
    const { data, error } = await admin
      .from('supplier_profiles')
      .select(listSel)
      .eq('verification_status', 'verified')
      .is('archived_at', null)
      .order('updated_at', { ascending: false })
      .limit(300);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'detail') {
    const supplierId = body.supplierId?.trim();
    if (!supplierId) return json({ error: 'supplierId required' }, 400);

    const { data: row, error } = await admin.from('supplier_profiles').select(detailSel).eq('id', supplierId).maybeSingle();

    if (error) return json({ error: error.message }, 500);
    if (!row) return json({ error: 'Supplier not found' }, 404);

    const [identityUrl, companyRegUrl, historyRes, jobRes] = await Promise.all([
      signedUrlForPath(admin, row.identity_document_path),
      signedUrlForPath(admin, row.company_registration_document_path),
      admin
        .from('supplier_verification_review_events')
        .select('id, decision, feedback, before_status, after_status, actor_id, created_at')
        .eq('supplier_id', supplierId)
        .order('created_at', { ascending: false })
        .limit(40),
      admin
        .from('supplier_onboarding_jobs')
        .select('status, attempts, last_error, updated_at')
        .eq('supplier_id', supplierId)
        .maybeSingle(),
    ]);

    const [draftRes, agreementRes] = await Promise.all([
      admin.from('supplier_profiles').select('payout_wizard_draft').eq('id', supplierId).maybeSingle(),
      admin
        .from('financial_audit_log')
        .select('action, created_at')
        .eq('supplier_id', supplierId)
        .like('action', 'supplier_recipient_agreement%')
        .order('created_at', { ascending: true })
        .limit(20),
    ]);
    const draft = (draftRes.data?.payout_wizard_draft ?? {}) as Record<string, unknown>;
    const rep = (draft.rep ?? {}) as Record<string, unknown>;
    const markers = (draft.markers ?? {}) as Record<string, unknown>;
    const agreementActions = (agreementRes.data ?? []).map((item) => String(item.action ?? ''));
    const yes = (value: unknown) => value === true || value === 'true';
    const representative = {
      first_name: String(rep.first_name ?? draft.rep_first_name ?? '').trim() || null,
      last_name: String(rep.last_name ?? draft.rep_last_name ?? '').trim() || null,
      title: String(rep.title ?? draft.rep_title ?? '').trim() || null,
      is_director: yes(rep.is_director) || yes(draft.rep_is_director),
      is_owner: yes(rep.is_owner) || yes(draft.rep_is_owner),
    };
    const agreements = {
      supplier_terms_accepted: Boolean(String(markers.supplierTermsAcceptedAt ?? '').trim()),
      supplier_terms_version: String(markers.supplierTermsVersion ?? '').trim() || null,
      recipient_agreement_accepted: agreementActions.includes('supplier_recipient_agreement_accepted'),
      recipient_recorded_on_stripe: agreementActions.includes('supplier_recipient_agreement_stripe_recorded'),
    };

    const profile = { ...row } as Record<string, unknown>;
    for (const key of ['payout_iban', 'payout_bic', 'payout_paypal_email'] as const) {
      const value = profile[key];
      if (typeof value !== 'string') continue;
      const compact = value.replace(/\s+/g, '');
      profile[key] = compact.length >= 8 ? `${compact.slice(0, 4)} •••• ${compact.slice(-4)}` : value;
    }

    return json({
      profile,
      documents: {
        identity: row.identity_document_path
          ? { path: row.identity_document_path, signedUrl: identityUrl }
          : null,
        company_registration: row.company_registration_document_path
          ? { path: row.company_registration_document_path, signedUrl: companyRegUrl }
          : null,
      },
      reviewHistory: historyRes.error ? [] : historyRes.data ?? [],
      onboardingJob: jobRes.error || !jobRes.data
        ? null
        : {
            status: jobRes.data.status ?? null,
            attempts: jobRes.data.attempts ?? null,
            lastError: jobRes.data.last_error ?? null,
            updatedAt: jobRes.data.updated_at ?? null,
            eligibleRetry:
              Boolean(String(row.stripe_connected_account_id ?? '').trim()) &&
              (jobRes.data.status === 'action_required' || jobRes.data.status === 'retry'),
          },
      representative,
      agreements,
      signedUrlExpiresInSeconds: SIGNED_URL_TTL,
    });
  }

  if (body.action === 'retry_onboarding_sync') {
    const supplierId = body.supplierId?.trim();
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const { data: profile, error: profileErr } = await admin
      .from('supplier_profiles')
      .select('id, stripe_connected_account_id, archived_at')
      .eq('id', supplierId)
      .maybeSingle();
    if (profileErr) return json({ error: profileErr.message }, 500);
    if (!profile) return json({ error: 'Supplier not found' }, 404);
    if (profile.archived_at) return json({ error: 'Archived suppliers are not retried.' }, 400);
    if (!String(profile.stripe_connected_account_id ?? '').trim()) {
      return json({ error: 'No recipient account is on file. Retry will not create one.' }, 400);
    }
    const now = new Date().toISOString();
    const { data: updated, error } = await admin
      .from('supplier_onboarding_jobs')
      .update({
        status: 'queued',
        locked_at: null,
        next_attempt_at: now,
        updated_at: now,
      })
      .eq('supplier_id', supplierId)
      .in('status', ['action_required', 'retry'])
      .select('supplier_id')
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!updated) return json({ error: 'This synchronization job is not eligible to retry.' }, 400);
    return json({ ok: true });
  }

  if (body.action === 'verification_review_history') {
    const supplierId = body.supplierId?.trim();
    if (!supplierId) return json({ error: 'supplierId required' }, 400);
    const { data, error } = await admin
      .from('supplier_verification_review_events')
      .select('id, decision, feedback, before_status, after_status, actor_id, created_at')
      .eq('supplier_id', supplierId)
      .order('created_at', { ascending: false })
      .limit(40);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'list_portal_notifications') {
    const { data, error } = await admin
      .from('supplier_portal_notifications')
      .select('id, title, body, variant, audience, supplier_user_id, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) return json({ error: error.message }, 500);
    return json({ items: data ?? [] });
  }

  if (body.action === 'create_portal_notification') {
    const title = typeof body.notificationTitle === 'string' ? body.notificationTitle.trim() : '';
    const text = typeof body.notificationBody === 'string' ? body.notificationBody.trim() : '';
    const variantRaw =
      typeof body.notificationVariant === 'string' ? body.notificationVariant.trim().toLowerCase() : 'info';
    const variant = variantRaw === 'warning' || variantRaw === 'success' ? variantRaw : 'info';
    const audienceRaw =
      typeof body.notificationAudience === 'string' ? body.notificationAudience.trim().toLowerCase() : '';
    const audience = audienceRaw === 'supplier' ? 'supplier' : 'all';
    if (!title || !text) return json({ error: 'notificationTitle and notificationBody required' }, 400);
    if (title.length > 300) return json({ error: 'Title too long (max 300)' }, 400);
    if (text.length > 8000) return json({ error: 'Message too long (max 8000)' }, 400);

    let supplierUserId: string | null = null;
    if (audience === 'supplier') {
      const uid = typeof body.supplierUserId === 'string' ? body.supplierUserId.trim() : '';
      if (!uid || !/^[0-9a-f-]{36}$/i.test(uid)) {
        return json({ error: 'supplierUserId (UUID) required when audience is supplier' }, 400);
      }
      const { data: profile, error: pErr } = await admin.from('supplier_profiles').select('id').eq('id', uid).maybeSingle();
      if (pErr) return json({ error: pErr.message }, 500);
      if (!profile) return json({ error: 'No supplier profile for that user id' }, 404);
      supplierUserId = uid;
    }

    const { data: row, error } = await admin
      .from('supplier_portal_notifications')
      .insert({
        title,
        body: text,
        variant,
        audience,
        supplier_user_id: supplierUserId,
      })
      .select('id, title, body, variant, audience, supplier_user_id, created_at')
      .single();
    if (error) return json({ error: error.message }, 500);
    return json({ item: row });
  }

  if (body.action === 'delete_portal_notification') {
    const id = typeof body.notificationId === 'string' ? body.notificationId.trim() : '';
    if (!id) return json({ error: 'notificationId required' }, 400);
    const { error } = await admin.from('supplier_portal_notifications').delete().eq('id', id);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  async function loadLivePilotContext(targetSupplierId: string) {
    const { data: profile, error: profileErr } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, business_type, address_country, connect_country, contact_phone, verification_status, verification_submitted_at, company_registration_document_path, stripe_connected_account_id, connect_account_type, connect_account_livemode, connect_legacy_account_id, connect_create_claimed_at'
      )
      .eq('id', targetSupplierId)
      .maybeSingle();
    if (profileErr) throw new Error(profileErr.message);
    if (!profile) return null;

    const { data: flagRow } = await admin
      .from('commercial_runtime_config')
      .select('value_int')
      .eq('key', 'live_custom_onboarding_enabled')
      .maybeSingle();
    const { data: allowRow } = await admin
      .from('live_custom_onboarding_allowlist')
      .select('supplier_id')
      .eq('supplier_id', targetSupplierId)
      .maybeSingle();
    const { data: approvalRow } = await admin
      .from('live_accounts_v2_pilot_approvals')
      .select('supplier_id, approved_by, approved_at, owner_confirmed, stripe_verification_acknowledged, note')
      .eq('supplier_id', targetSupplierId)
      .maybeSingle();
    const { data: ownerRow } = await admin
      .from('supplier_team_members')
      .select('user_id, role')
      .eq('supplier_id', targetSupplierId)
      .eq('role', 'owner')
      .maybeSingle();

    const legal = normalizePilotLegalName(profile.company_legal_name);
    let duplicateSupplierIds: string[] = [];
    if (legal) {
      const { data: peers } = await admin
        .from('supplier_profiles')
        .select('id, company_legal_name, display_name')
        .neq('id', targetSupplierId);
      duplicateSupplierIds = (peers ?? [])
        .filter((row) => {
          const peerLegal = normalizePilotLegalName(row.company_legal_name);
          const peerDisplay = normalizePilotLegalName(row.display_name);
          return peerLegal === legal || peerDisplay === legal || (!!peerLegal && peerLegal === normalizePilotLegalName(profile.display_name));
        })
        .map((row) => row.id as string);
    }

    return {
      profile: profile as LivePilotProfileInput,
      gateEnabled: Number(flagRow?.value_int) === 1,
      allowlisted: Boolean(allowRow?.supplier_id),
      approval: approvalRow ?? null,
      ownerMembership: ownerRow ?? null,
      duplicateSupplierIds,
    };
  }

  if (body.action === 'list_live_v2_pilot_candidates') {
    const { data: rows, error } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, business_type, address_country, connect_country, contact_phone, verification_status, verification_submitted_at, company_registration_document_path, stripe_connected_account_id, connect_account_type, connect_account_livemode, connect_legacy_account_id, connect_create_claimed_at'
      )
      .order('updated_at', { ascending: false })
      .limit(200);
    if (error) return json({ error: error.message }, 500);
    const { data: flagRow } = await admin
      .from('commercial_runtime_config')
      .select('value_int')
      .eq('key', 'live_custom_onboarding_enabled')
      .maybeSingle();
    const { data: allowRows } = await admin.from('live_custom_onboarding_allowlist').select('supplier_id');
    const { data: approvalRows } = await admin
      .from('live_accounts_v2_pilot_approvals')
      .select('supplier_id, approved_at, approved_by');
    const allowSet = new Set((allowRows ?? []).map((row) => row.supplier_id as string));
    const approvalById = new Map(
      (approvalRows ?? []).map((row) => [row.supplier_id as string, row] as const)
    );
    const { data: memberships } = await admin
      .from('supplier_team_members')
      .select('supplier_id')
      .eq('role', 'owner');
    const ownerSet = new Set((memberships ?? []).map((row) => row.supplier_id as string));
    const { data: allProfiles } = await admin.from('supplier_profiles').select('id');
    const profileIds = new Set((allProfiles ?? []).map((row) => row.id as string));
    const { data: orphanMemberships } = await admin.from('supplier_team_members').select('supplier_id, user_id, role');
    const orphans = (orphanMemberships ?? []).filter((row) => !profileIds.has(row.supplier_id as string));
    const { count: archivedOrphans } = await admin
      .from('supplier_team_orphan_archive')
      .select('id', { count: 'exact', head: true });

    const items = (rows ?? []).map((row) => {
      const assessment = assessLiveAccountsV2PilotEligibility(row as LivePilotProfileInput, {
        ownerConfirmed: ownerSet.has(row.id as string),
        stripeVerificationAcknowledged: false,
        gateEnabled: Number(flagRow?.value_int) === 1,
        allowlisted: allowSet.has(row.id as string),
      });
      return {
        ...assessment,
        display_name: row.display_name,
        incomplete: !row.company_legal_name || !row.business_type || !row.address_country,
        pilot_approved_at: approvalById.get(row.id as string)?.approved_at ?? null,
        reviewFlags: [
          ...assessment.reviewFlags,
          ...(!row.company_legal_name && row.display_name
            ? ['Incomplete profile: display name without legal business name.']
            : []),
        ],
      };
    });

    return json({
      ok: true,
      gate_enabled: Number(flagRow?.value_int) === 1,
      allowlist_count: allowSet.size,
      orphan_team_memberships: orphans.map((row) => ({
        supplier_id: row.supplier_id,
        user_id: row.user_id,
        role: row.role,
      })),
      archived_orphan_team_memberships: archivedOrphans ?? 0,
      items,
      note: 'Approval records eligibility only. It does not allowlist the supplier or enable LIVE account creation.',
    });
  }

  if (body.action === 'assess_live_v2_pilot') {
    const targetId = body.supplierId?.trim();
    if (!targetId) return json({ error: 'supplierId required' }, 400);
    let ctx;
    try {
      ctx = await loadLivePilotContext(targetId);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : 'Assessment failed' }, 500);
    }
    if (!ctx) return json({ error: 'Supplier not found' }, 404);
    const assessment = assessLiveAccountsV2PilotEligibility(ctx.profile, {
      ownerConfirmed: body.ownerConfirmed === true,
      stripeVerificationAcknowledged: body.stripeVerificationAcknowledged === true,
      duplicateSupplierIds: ctx.duplicateSupplierIds,
      gateEnabled: ctx.gateEnabled,
      allowlisted: ctx.allowlisted,
    });
    return json({
      ok: true,
      assessment,
      owner_membership: ctx.ownerMembership,
      existing_approval: ctx.approval,
      gate_enabled: ctx.gateEnabled,
      allowlisted: ctx.allowlisted,
      note: 'Do not allowlist or enable the LIVE creation gate from this assessment.',
    });
  }

  if (body.action === 'approve_live_v2_pilot') {
    const targetId = body.supplierId?.trim();
    if (!targetId) return json({ error: 'supplierId required' }, 400);
    if (body.confirmLivePilot !== true) {
      return json({ error: 'confirmLivePilot must be true to record pilot approval.' }, 400);
    }
    if (body.ownerConfirmed !== true) {
      return json({ error: 'ownerConfirmed must be true.' }, 400);
    }
    if (body.stripeVerificationAcknowledged !== true) {
      return json({ error: 'stripeVerificationAcknowledged must be true.' }, 400);
    }
    let ctx;
    try {
      ctx = await loadLivePilotContext(targetId);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : 'Approval failed' }, 500);
    }
    if (!ctx) return json({ error: 'Supplier not found' }, 404);
    if (ctx.gateEnabled) {
      return json({
        error: 'LIVE creation gate is ON. Turn it off before recording a pilot approval.',
        gate_enabled: true,
      }, 409);
    }
    if (ctx.allowlisted) {
      return json({
        error: 'Supplier is already on the LIVE creation allowlist. Remove that row before using pilot approval.',
        allowlisted: true,
      }, 409);
    }
    const assessment = assessLiveAccountsV2PilotEligibility(ctx.profile, {
      ownerConfirmed: true,
      stripeVerificationAcknowledged: true,
      duplicateSupplierIds: ctx.duplicateSupplierIds,
      gateEnabled: false,
      allowlisted: false,
    });
    if (!assessment.eligible) {
      return json({ error: 'Supplier is not eligible for LIVE pilot approval.', assessment }, 400);
    }
    if (assessment.reviewFlags.some((flag) => /duplicate/i.test(flag))) {
      return json({
        error: 'Possible duplicate legal entity. Resolve the duplicate review flag before approving.',
        assessment,
      }, 409);
    }

    const now = new Date().toISOString();
    const note =
      typeof body.livePilotNote === 'string' && body.livePilotNote.trim()
        ? body.livePilotNote.trim().slice(0, 500)
        : null;
    const { error: upsertErr } = await admin.from('live_accounts_v2_pilot_approvals').upsert(
      {
        supplier_id: targetId,
        approved_by: adminUserId,
        approved_at: now,
        owner_confirmed: true,
        stripe_verification_acknowledged: true,
        eligibility_snapshot: assessment,
        note,
      },
      { onConflict: 'supplier_id' }
    );
    if (upsertErr) return json({ error: upsertErr.message }, 500);

    await admin.from('financial_audit_log').insert({
      actor_id: adminUserId,
      action: 'live_accounts_v2_pilot_approved',
      supplier_id: targetId,
      amount_minor: 0,
      currency: 'EUR',
      reason: 'Admin recorded LIVE Accounts v2 pilot eligibility. Gate and allowlist were not changed.',
      after_state: {
        approved_at: now,
        gate_enabled: false,
        allowlisted: false,
        eligibility: assessment,
        note,
      },
    });

    return json({
      ok: true,
      approved: true,
      supplier_id: targetId,
      approved_by: adminUserId,
      approved_at: now,
      gate_enabled: false,
      allowlisted: false,
      assessment,
      note: 'Pilot approval recorded. LIVE account creation remains blocked until a separate gate and allowlist authorization.',
    });
  }

  const supplierId = body.supplierId?.trim();
  if (!supplierId) return json({ error: 'supplierId required' }, 400);

  if (body.action === 'approve_business') {
    const { data: before, error: beforeErr } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, business_type, address_street, address_city, address_postal_code, address_country, business_address, contact_phone, company_registration_number, tax_id, vat_id, managing_directors, company_registration_document_path, verification_status, verification_submitted_at, business_approved_at, business_verified_email_sent_at, business_rejected_email_sent_at, stripe_connected_account_id, connect_details_submitted, connect_payouts_enabled, connect_onboarding_status, connect_disabled_reason, connect_requirements_currently_due, connect_requirements_past_due, connect_account_livemode'
      )
      .eq('id', supplierId)
      .maybeSingle();
    if (beforeErr) return json({ error: beforeErr.message }, 500);
    if (!before) return json({ error: 'Supplier not found' }, 404);

    // Phase 1862: skip DB write when decision email already sent (do not clear sibling markers).
    const alreadyEmailed =
      before.verification_status === 'verified' && Boolean(before.business_verified_email_sent_at);
    if (alreadyEmailed) {
      return json({ ok: true, email: { sent: false, skipped: true, reason: 'already_sent' } });
    }

    if ((before.verification_status ?? '').trim().toLowerCase() === 'verified') {
      const email = await queueVerifiedConfirmation(
        admin,
        supplierId,
        String(before.display_name ?? before.company_legal_name ?? '')
      );
      return json({ ok: true, verified: true, email });
    }

    const blockers = getBusinessApprovalBlockers(before);
    if (blockers.length > 0) {
      return json({
        error: 'Supplier profile is incomplete for business approval.',
        blockers,
      }, 400);
    }

    const livePlatform = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').startsWith('sk_live_');
    const stripeBlockers = stripeRecipientVerificationBlockers(before, { requireLivemode: livePlatform });
    if (stripeBlockers.length > 0) {
      return json({
        error: 'Stripe verification is not complete.',
        blockers: stripeBlockers,
      }, 409);
    }
    const plan = verificationFinalizePlan({
      technicalFailure: false,
      businessApproved: true,
      stripeComplete: true,
      alreadyVerified: false,
      confirmationAlreadySent: Boolean(before.business_verified_email_sent_at),
    });
    if (!plan.commitVerified) {
      return json({ error: 'Stripe verification is not complete.', blockers: stripeBlockers }, 409);
    }

    const now = new Date().toISOString();
    const { data: saved, error } = await admin
      .from('supplier_profiles')
      .update({
        business_approved_at: before.business_approved_at ?? now,
        verification_status: 'verified',
        business_verification_feedback: null,
        business_rejected_email_sent_at: null,
        updated_at: now,
      })
      .eq('id', supplierId)
      .neq('verification_status', 'verified')
      .select('id')
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!saved) {
      return json({ ok: true, verified: true, email: { sent: false, skipped: true, reason: 'already_verified' } });
    }

    const email = plan.sendConfirmationEmail
      ? await queueVerifiedConfirmation(admin, supplierId, String(before.display_name ?? before.company_legal_name ?? ''))
      : { sent: false, skipped: true, reason: 'already_sent' };

    await recordBusinessReviewEvent({
      supplierId,
      actorId: adminUserId,
      decision: 'approve',
      feedback: null,
      beforeStatus: before.verification_status ?? null,
      afterStatus: 'verified',
    });
    await insertSupplierActivity({
      supplierId,
      eventType: 'business_verified',
      title: 'Business verified',
      body: 'Your business is verified. Payouts stay controlled separately.',
      hrefPath: '/partner',
    });

    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'approve_business', supplierId, {});
    return json({
      ok: true,
      business_approved: true,
      verified: true,
      email,
    });
  }

  if (body.action === 'reject_business' || body.action === 'request_changes_business') {
    const isRequestChanges = body.action === 'request_changes_business';
    const fb = typeof body.feedback === 'string' ? body.feedback.trim() || null : null;
    if (isRequestChanges && !fb) {
      return json({ error: 'Feedback is required when requesting changes.' }, 400);
    }
    const { data: before, error: beforeErr } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, verification_status, business_rejected_email_sent_at'
      )
      .eq('id', supplierId)
      .maybeSingle();
    if (beforeErr) return json({ error: beforeErr.message }, 500);
    if (!before) return json({ error: 'Supplier not found' }, 404);

    // Phase 1862: skip DB write when decision email already sent (preserve staff feedback).
    const alreadyEmailed =
      before.verification_status === 'rejected' && Boolean(before.business_rejected_email_sent_at);
    if (alreadyEmailed && !isRequestChanges) {
      return json({ ok: true, email: { sent: false, skipped: true, reason: 'already_sent' } });
    }

    const now = new Date().toISOString();
    const afterStatus = isRequestChanges ? 'pending' : 'rejected';
    const { error } = await admin
      .from('supplier_profiles')
      .update({
        verification_status: afterStatus,
        business_verification_feedback: fb,
        business_verified_email_sent_at: null,
        verification_submitted_email_sent_at: null,
        business_rejected_email_sent_at: null,
        updated_at: now,
      })
      .eq('id', supplierId);
    if (error) return json({ error: error.message }, 500);

    await recordBusinessReviewEvent({
      supplierId,
      actorId: adminUserId,
      decision: isRequestChanges ? 'request_changes' : 'reject',
      feedback: fb,
      beforeStatus: before.verification_status ?? null,
      afterStatus,
    });
    await insertSupplierActivity({
      supplierId,
      eventType: isRequestChanges ? 'business_changes_requested' : 'business_rejected',
      title: isRequestChanges ? 'Changes requested' : 'Business verification rejected',
      body: fb
        ? fb
        : isRequestChanges
          ? 'Traverion asked you to update your business application.'
          : 'Traverion could not verify your business yet.',
      hrefPath: '/partner/business-setup',
    });

    const to = await resolveSupplierRecipientEmail(admin, supplierId);
    if (!to) {
      console.error(`[${body.action}] no supplier email`, supplierId);
      return json({
        ok: true,
        email: { sent: false, skipped: false, error: 'No supplier email on auth user' },
      });
    }

    const businessName =
      (typeof before.company_legal_name === 'string' && before.company_legal_name.trim()) ||
      (typeof before.display_name === 'string' && before.display_name.trim()) ||
      'your business';
    const feedbackLine = fb
      ? `Traverion note: ${fb}`
      : 'Please review your business details and registration document, then submit again.';
    const subject = isRequestChanges
      ? 'Changes requested for your Traverion business application'
      : 'Update needed for your Traverion business verification';
    const text = [
      isRequestChanges
        ? `Traverion reviewed ${businessName} and needs a few updates before approval.`
        : `Traverion could not verify ${businessName} yet.`,
      '',
      feedbackLine,
      '',
      `Update your application: ${PARTNER_PORTAL}/partner/business-setup`,
      '',
      '— Traverion',
    ].join('\n');
    const html = verificationDecisionHtml({
      headline: isRequestChanges ? 'Changes requested' : 'Verification needs an update',
      sub: feedbackLine,
      businessName,
      ctaLabel: 'Open business setup',
      ctaHref: `${PARTNER_PORTAL}/partner/business-setup`,
    });

    const sent = await sendResendEmail({ to, subject, text, html });
    if (!sent.ok) {
      console.error(`[${body.action}] email failed`, supplierId, sent.error);
      return json({
        ok: true,
        email: { sent: false, skipped: false, error: sent.error },
      });
    }

    const { error: markErr } = isRequestChanges
      ? { error: null }
      : await admin
          .from('supplier_profiles')
          .update({ business_rejected_email_sent_at: now, updated_at: now })
          .eq('id', supplierId);
    if (markErr) {
      console.error(`[${body.action}] could not mark email sent`, supplierId, markErr.message);
    }

    return json({
      ok: true,
      email: { sent: true, skipped: false, providerMessageId: sent.id, to },
    });
  }

  if (body.action === 'approve_payout') {
    const { data: before, error: beforeErr } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, payout_verification_status, payout_verified_email_sent_at'
      )
      .eq('id', supplierId)
      .maybeSingle();
    if (beforeErr) return json({ error: beforeErr.message }, 500);
    if (!before) return json({ error: 'Supplier not found' }, 404);

    // Phase 1862: skip DB write when decision email already sent.
    const alreadyEmailed =
      before.payout_verification_status === 'verified' && Boolean(before.payout_verified_email_sent_at);
    if (alreadyEmailed) {
      return json({ ok: true, email: { sent: false, skipped: true, reason: 'already_sent' } });
    }

    const now = new Date().toISOString();
    const { error } = await admin
      .from('supplier_profiles')
      .update({
        payout_verification_status: 'verified',
        payout_verification_feedback: null,
        payout_rejected_email_sent_at: null,
        updated_at: now,
      })
      .eq('id', supplierId);
    if (error) return json({ error: error.message }, 500);

    const to = await resolveSupplierRecipientEmail(admin, supplierId);
    if (!to) {
      console.error('[approve_payout] no supplier email', supplierId);
      return json({
        ok: true,
        email: { sent: false, skipped: false, error: 'No supplier email on auth user' },
      });
    }

    const businessName =
      (typeof before.company_legal_name === 'string' && before.company_legal_name.trim()) ||
      (typeof before.display_name === 'string' && before.display_name.trim()) ||
      'your business';
    const subject = 'Your Traverion payout details are verified';
    const text = [
      `Good news — the bank details on file for ${businessName} are verified on Traverion.`,
      '',
      'If your business profile is also verified, you can publish listings and receive payouts for paid bookings.',
      '',
      `Open your partner portal: ${PARTNER_PORTAL}/partner`,
      '',
      '— Traverion',
    ].join('\n');
    const html = verificationDecisionHtml({
      headline: 'Your payout details are verified',
      sub: 'Traverion has approved the bank details (IBAN/BIC) on file for your account.',
      businessName,
      ctaLabel: 'Open partner portal',
      ctaHref: `${PARTNER_PORTAL}/partner`,
    });

    const sent = await sendResendEmail({ to, subject, text, html });
    if (!sent.ok) {
      console.error('[approve_payout] email failed', supplierId, sent.error);
      return json({
        ok: true,
        email: { sent: false, skipped: false, error: sent.error },
      });
    }

    const { error: markErr } = await admin
      .from('supplier_profiles')
      .update({ payout_verified_email_sent_at: now, updated_at: now })
      .eq('id', supplierId);
    if (markErr) {
      console.error('[approve_payout] could not mark email sent', supplierId, markErr.message);
    }

    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'approve_payout', supplierId, { decision: 'approve' });
    return json({
      ok: true,
      email: { sent: true, skipped: false, providerMessageId: sent.id, to },
    });
  }

  if (body.action === 'reject_payout') {
    const fb = typeof body.feedback === 'string' ? body.feedback.trim() || null : null;
    const { data: before, error: beforeErr } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, payout_verification_status, payout_rejected_email_sent_at'
      )
      .eq('id', supplierId)
      .maybeSingle();
    if (beforeErr) return json({ error: beforeErr.message }, 500);
    if (!before) return json({ error: 'Supplier not found' }, 404);

    // Phase 1862: skip DB write when decision email already sent (preserve staff feedback).
    const alreadyEmailed =
      before.payout_verification_status === 'rejected' && Boolean(before.payout_rejected_email_sent_at);
    if (alreadyEmailed) {
      return json({ ok: true, email: { sent: false, skipped: true, reason: 'already_sent' } });
    }

    const now = new Date().toISOString();
    const { error } = await admin
      .from('supplier_profiles')
      .update({
        payout_verification_status: 'rejected',
        payout_verification_feedback: fb,
        payout_verified_email_sent_at: null,
        updated_at: now,
      })
      .eq('id', supplierId);
    if (error) return json({ error: error.message }, 500);

    const to = await resolveSupplierRecipientEmail(admin, supplierId);
    if (!to) {
      console.error('[reject_payout] no supplier email', supplierId);
      return json({
        ok: true,
        email: { sent: false, skipped: false, error: 'No supplier email on auth user' },
      });
    }

    const businessName =
      (typeof before.company_legal_name === 'string' && before.company_legal_name.trim()) ||
      (typeof before.display_name === 'string' && before.display_name.trim()) ||
      'your business';
    const feedbackLine = fb
      ? `Traverion note: ${fb}`
      : 'Please review your bank details (IBAN/BIC) in Settings, then submit again.';
    const subject = 'Update needed for your Traverion payout details';
    const text = [
      `Traverion could not verify the payout (bank) details on file for ${businessName} yet.`,
      '',
      feedbackLine,
      '',
      `Update your bank details: ${PARTNER_PORTAL}/partner/settings`,
      '',
      '— Traverion',
    ].join('\n');
    const html = verificationDecisionHtml({
      headline: 'Payout details need an update',
      sub: feedbackLine,
      businessName,
      ctaLabel: 'Review payout settings',
      ctaHref: `${PARTNER_PORTAL}/partner/settings`,
    });

    const sent = await sendResendEmail({ to, subject, text, html });
    if (!sent.ok) {
      console.error('[reject_payout] email failed', supplierId, sent.error);
      return json({
        ok: true,
        email: { sent: false, skipped: false, error: sent.error },
      });
    }

    const { error: markErr } = await admin
      .from('supplier_profiles')
      .update({ payout_rejected_email_sent_at: now, updated_at: now })
      .eq('id', supplierId);
    if (markErr) {
      console.error('[reject_payout] could not mark email sent', supplierId, markErr.message);
    }

    if (adminEmail) await recordAdminAudit(admin, adminEmail, 'reject_payout', supplierId, { decision: 'reject' });
    return json({
      ok: true,
      email: { sent: true, skipped: false, providerMessageId: sent.id, to },
    });
  }

  return json({ error: 'Unknown action' }, 400);
});
