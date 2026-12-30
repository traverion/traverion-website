/**
 * Supplier directory and profile for Traverion Admin.
 * Reads supplier records. Note writes do not change accounts, commission, or payouts.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { recordAdminAudit } from '../_shared/admin-audit.ts';
import { adminMfaChallengeSatisfied, jwtAssuranceLevel } from '../_shared/admin-mfa.ts';
import { effectivePermissions, isStaffRole, type AdminRole } from '../_shared/admin-permissions.ts';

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

function tabFor(profile: Record<string, unknown>): string {
  if (profile.archived_at) return 'archived';
  if (profile.suspended_at) return 'suspended';
  const verification = String(profile.verification_status ?? '').trim().toLowerCase();
  if (verification === 'rejected') return 'rejected';
  if (verification === 'verified') return 'active';
  return 'pending';
}

function payoutStatus(profile: Record<string, unknown>): string {
  const hasAccount = Boolean(String(profile.stripe_connected_account_id ?? '').trim());
  if (!hasAccount) return 'Not connected';
  const disabled = String(profile.connect_disabled_reason ?? '').trim().toLowerCase();
  const onboarding = String(profile.connect_onboarding_status ?? '').trim().toLowerCase();
  if (disabled === 'account_closed' || onboarding === 'rejected') return 'Disconnected';
  const pastDue = Array.isArray(profile.connect_requirements_past_due) ? profile.connect_requirements_past_due : [];
  if (disabled || pastDue.length > 0) return 'Restricted';
  if (profile.connect_payouts_enabled === true && profile.connect_details_submitted === true) return 'Connected';
  return 'Pending verification';
}

function isTestAccount(profile: Record<string, unknown>, email: string | null): boolean {
  const emails = [email, profile.archive_released_email]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (emails.some((value) => value.endsWith('@traverion.invalid'))) return true;
  const reason = String(profile.archive_reason ?? '').trim().toLowerCase();
  if (reason === 'test account' || reason === 'incomplete certification account') return true;
  const name = `${profile.display_name ?? ''} ${profile.company_legal_name ?? ''}`.toLowerCase();
  return /\bp9\d{2,4}\b/.test(name) || name.includes('cert onboard') || name.includes('test supplier');
}

async function resolveRole(admin: SupabaseClient, email: string): Promise<'owner' | 'finance' | 'support' | 'operations'> {
  const { data: owner } = await admin.from('admin').select('email').limit(1).maybeSingle();
  if (String(owner?.email ?? '').trim().toLowerCase() === email) return 'owner';
  const staff = await admin.from('admin_staff').select('role, status').eq('email', email).maybeSingle();
  if (staff.error) return 'support';
  const status = String(staff.data?.status ?? 'active');
  if (status === 'suspended' || status === 'revoked') return 'support';
  const role = String(staff.data?.role ?? '').trim().toLowerCase();
  if (role === 'finance') return 'finance';
  if (role === 'operations' || role === 'employee') return 'operations';
  return 'support';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return json({ error: 'Supabase is not configured.' }, 500);

  const authHeader = req.headers.get('Authorization')?.trim() ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return json({ error: 'Missing or invalid Authorization' }, 401);
  const jwt = authHeader.slice(7).trim();
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) return json({ error: 'Unauthorized' }, 401);
  if (!adminMfaChallengeSatisfied({ enforcement: Deno.env.get('ADMIN_MFA_ENFORCEMENT'), aal: jwtAssuranceLevel(jwt) })) {
    return json({ error: 'Multi-factor authentication is required.' }, 403);
  }
  if (userData.user.app_metadata?.role !== 'admin') return json({ error: 'Forbidden: Traverion admin role required.' }, 403);
  const email = authUserVerifiedEmail(userData.user);
  if (!email) return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);

  const { data: adminRows, error: adminError } = await admin.from('admin').select('email');
  if (adminError) return json({ error: 'Admin configuration error' }, 500);
  if (!adminRows || adminRows.length !== 1) {
    return json({ error: 'Admin API misconfigured: public.admin must contain exactly one row.' }, 503);
  }
  const allowed = String((adminRows[0] as { email?: string | null }).email ?? '').trim().toLowerCase();
  const role = allowed === email ? 'owner' : await resolveRole(admin, email);
  if (role !== 'owner') {
    const staff = await admin.from('admin_staff').select('email, role, status, permissions, use_custom_permissions').eq('email', email).maybeSingle();
    const staffRole = String(staff.data?.role ?? '');
    const status = String(staff.data?.status ?? '');
    const effectiveRole = staffRole === 'employee' ? 'operations' : staffRole;
    if (staff.error || !staff.data || status !== 'active' || !isStaffRole(effectiveRole)) {
      return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
    }
    const permissions = effectivePermissions({
      role: effectiveRole as AdminRole,
      custom: staff.data.permissions,
      useCustom: Boolean(staff.data.use_custom_permissions),
    });
    if (!permissions.includes('suppliers')) {
      return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
    }
  }

  const body = (await req.json().catch(() => ({}))) as { action?: string; supplierId?: string; note?: string };
  const canViewFinance = role === 'owner' || role === 'finance';

  if (body.action === 'add_note') {
    const supplierId = String(body.supplierId ?? '').trim();
    const note = String(body.note ?? '').trim();
    if (!supplierId || note.length < 3) return json({ error: 'A note of at least 3 characters is required.' }, 400);
    const inserted = await admin.from('supplier_admin_notes').insert({
      supplier_id: supplierId,
      author_email: email,
      body: note,
    });
    if (inserted.error) return json({ error: 'Could not save the note.' }, 500);
    await recordAdminAudit(admin, email, 'supplier_note', supplierId, {});
    return json({ ok: true });
  }

  const { data: profiles, error } = await admin
    .from('supplier_profiles')
    .select(
      'id, display_name, company_legal_name, company_registration_number, address_country, address_city, contact_phone, business_logo_url, verification_status, payout_verification_status, payout_rail, archived_at, archive_reason, archive_released_email, suspended_at, stripe_connected_account_id, stripe_transfers_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_account_closed_at, connect_onboarding_status, connect_requirements_currently_due, connect_requirements_past_due, connect_account_livemode, identity_document_path, company_registration_document_path, created_at'
    )
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return json({ error: error.message }, 500);

  const ids = (profiles ?? []).map((row) => String(row.id));
  const liveListings: Record<string, number> = {};
  const confirmedBookings: Record<string, number> = {};
  const commissionById: Record<string, number | null> = {};
  const cadenceById: Record<string, string | null> = {};
  if (ids.length) {
    const [{ data: listings }, { data: terms }] = await Promise.all([
      admin.from('listings').select('id, supplier_id, status').in('supplier_id', ids),
      admin.from('supplier_commercial_terms').select('supplier_id, commission_bps, payout_cadence, status').in('supplier_id', ids),
    ]);
    for (const row of listings ?? []) {
      if (row.status === 'published') {
        const sid = String(row.supplier_id);
        liveListings[sid] = (liveListings[sid] ?? 0) + 1;
      }
    }
    for (const row of terms ?? []) {
      if (row.status && row.status !== 'active') continue;
      commissionById[String(row.supplier_id)] = row.commission_bps ?? null;
      cadenceById[String(row.supplier_id)] = row.payout_cadence ?? null;
    }
    const listingIds = (listings ?? []).map((row) => String(row.id));
    if (listingIds.length) {
      const { data: bookings } = await admin
        .from('bookings')
        .select('id, listing_id, status')
        .in('listing_id', listingIds)
        .eq('status', 'confirmed')
        .limit(5000);
      const listingToSupplier = new Map((listings ?? []).map((row) => [String(row.id), String(row.supplier_id)]));
      for (const booking of bookings ?? []) {
        const sid = listingToSupplier.get(String(booking.listing_id));
        if (!sid) continue;
        confirmedBookings[sid] = (confirmedBookings[sid] ?? 0) + 1;
      }
    }
  }

  const emailById: Record<string, string | null> = {};
  for (const id of ids) {
    try {
      const user = await admin.auth.admin.getUserById(id);
      emailById[id] = user.data.user?.email ?? null;
    } catch {
      emailById[id] = null;
    }
  }

  const items = (profiles ?? []).map((profile) => {
    const id = String(profile.id);
    const accountEmail = emailById[id] ?? null;
    return {
      id,
      company_name: profile.display_name || profile.company_legal_name || 'Supplier',
      legal_name: profile.company_legal_name ?? null,
      email: accountEmail && !accountEmail.endsWith('@archive.traverion.com')
        ? accountEmail
        : (profile.archive_released_email ?? null),
      phone: profile.contact_phone ?? null,
      business_id: profile.company_registration_number ?? null,
      country: profile.address_country ?? null,
      city: profile.address_city ?? null,
      tab: tabFor(profile),
      verification_status: profile.verification_status ?? null,
      live_listings: liveListings[id] ?? 0,
      confirmed_bookings: confirmedBookings[id] ?? 0,
      commission_bps: commissionById[id] ?? null,
      payout_cadence: cadenceById[id] ?? null,
      payout_status: payoutStatus(profile),
      test_account: isTestAccount(profile, accountEmail),
      archived_at: profile.archived_at ?? null,
      suspended_at: profile.suspended_at ?? null,
    };
  });

  if (body.action !== 'detail') return json({ items, role });

  const supplierId = String(body.supplierId ?? '').trim();
  const profile = (profiles ?? []).find((row) => String(row.id) === supplierId);
  const item = items.find((row) => row.id === supplierId);
  if (!profile || !item) return json({ error: 'Supplier not found' }, 404);

  const [{ data: listings }, { data: terms }, { data: reviews }, { data: archiveEvents }, notesRes] = await Promise.all([
    admin.from('listings').select('id, title, status, price_starting_from, price_currency, created_at, updated_at').eq('supplier_id', supplierId).limit(100),
    admin.from('supplier_commercial_terms').select('plan_code, commission_bps, payout_cadence, status, effective_from, effective_until, note').eq('supplier_id', supplierId).order('effective_from', { ascending: false }).limit(20),
    admin.from('supplier_verification_review_events').select('decision, before_status, after_status, created_at').eq('supplier_id', supplierId).order('created_at', { ascending: false }).limit(40),
    admin.from('supplier_archive_events').select('action, reason, created_at').eq('supplier_id', supplierId).order('created_at', { ascending: false }).limit(20),
    admin.from('supplier_admin_notes').select('id, author_email, body, created_at').eq('supplier_id', supplierId).order('created_at', { ascending: false }).limit(50),
  ]);

  const listingIds = (listings ?? []).map((row) => String(row.id));
  const availabilityByListing: Record<string, number> = {};
  const availabilityRecorded = new Set<string>();
  if (listingIds.length) {
    const today = new Date().toISOString().slice(0, 10);
    const { data: availability } = await admin
      .from('listing_availability')
      .select('listing_id, available_date, capacity, booked')
      .in('listing_id', listingIds)
      .gte('available_date', today)
      .limit(2000);
    for (const row of availability ?? []) {
      const id = String(row.listing_id);
      availabilityRecorded.add(id);
      if (Number(row.capacity ?? 0) > Number(row.booked ?? 0)) {
        availabilityByListing[id] = (availabilityByListing[id] ?? 0) + 1;
      }
    }
  }

  const { data: bookings } = listingIds.length
    ? await admin
      .from('bookings')
      .select('id, public_reference, guest_name, status, payment_status, booking_date, start_time, amount_paid, refunded_amount, currency, listing_id')
      .in('listing_id', listingIds)
      .order('booking_date', { ascending: false })
      .limit(200)
    : { data: [] };

  const { data: draftRow } = await admin.from('supplier_profiles').select('payout_wizard_draft').eq('id', supplierId).maybeSingle();
  const draft = (draftRow?.payout_wizard_draft ?? {}) as Record<string, unknown>;
  const markers = (draft.markers ?? {}) as Record<string, unknown>;
  const { data: agreementRows } = await admin
    .from('financial_audit_log')
    .select('action, created_at')
    .eq('supplier_id', supplierId)
    .like('action', 'supplier_recipient_agreement%')
    .limit(20);
  const agreementActions = (agreementRows ?? []).map((row) => String(row.action ?? ''));

  let finance = null as Record<string, unknown> | null;
  const closureBlockers: string[] = [];
  if (canViewFinance || role === 'owner') {
    const [{ data: snaps }, { data: earnings }, { data: periods }, { data: holds }, { data: ledger }] = await Promise.all([
      admin.from('booking_commercial_snapshots').select('remaining_gross_minor, remaining_commission_minor, remaining_supplier_minor, currency').eq('supplier_id', supplierId),
      admin.from('supplier_earning_items').select('amount_minor, status, currency').eq('supplier_id', supplierId),
      admin.from('supplier_payout_periods').select('period_key, status, amount_minor, currency, paid_at, scheduled_for').eq('supplier_id', supplierId).order('created_at', { ascending: false }).limit(20),
      admin.from('booking_financial_holds').select('reason_code, note, active, created_at, released_at').eq('supplier_id', supplierId).order('created_at', { ascending: false }).limit(20),
      admin.from('supplier_ledger_entries').select('kind, amount, currency, created_at').eq('supplier_id', supplierId).limit(200),
    ]);
    const gross = (snaps ?? []).reduce((sum, row) => sum + Number(row.remaining_gross_minor ?? 0), 0);
    const commission = (snaps ?? []).reduce((sum, row) => sum + Number(row.remaining_commission_minor ?? 0), 0);
    const supplierEarn = (snaps ?? []).reduce((sum, row) => sum + Number(row.remaining_supplier_minor ?? 0), 0);
    const byStatus: Record<string, number> = {};
    for (const row of earnings ?? []) {
      const key = String(row.status);
      byStatus[key] = (byStatus[key] ?? 0) + Number(row.amount_minor ?? 0);
    }
    const refunds = (bookings ?? []).reduce((sum, row) => sum + Math.round(Number(row.refunded_amount ?? 0) * 100), 0);
    const debt = (ledger ?? [])
      .filter((row) => row.kind === 'supplier_recovery')
      .reduce((sum, row) => sum + Math.round(Number(row.amount ?? 0) * 100), 0);
    const outstanding = (byStatus.pending ?? 0) + (byStatus.eligible ?? 0) + (byStatus.included ?? 0);
    const today = new Date().toISOString().slice(0, 10);
    const upcoming = (bookings ?? []).filter((row) => row.status === 'confirmed' && String(row.booking_date ?? '') >= today).length;
    const activeHolds = (holds ?? []).filter((row) => row.active === true).length;
    if (upcoming > 0) closureBlockers.push('Upcoming confirmed bookings are still open.');
    if (outstanding > 0) closureBlockers.push('Supplier earnings are still outstanding.');
    if (activeHolds > 0) closureBlockers.push('A financial hold is still active.');
    if (canViewFinance) {
      finance = {
        gross_sales_minor: gross,
        refunds_minor: refunds,
        commission_minor: commission,
        supplier_earnings_minor: supplierEarn,
        pending_minor: byStatus.pending ?? 0,
        available_minor: byStatus.eligible ?? 0,
        paid_minor: byStatus.paid ?? 0,
        outstanding_minor: outstanding,
        debt_minor: Math.max(0, -debt),
        holds: holds ?? [],
        payouts: periods ?? [],
        agreement: (terms ?? []).find((row) => row.status === 'active' && !row.effective_until) ?? terms?.[0] ?? null,
        agreement_history: terms ?? [],
      };
    }
  }

  const activity = [
    { at: profile.created_at, label: 'Account created' },
    ...(reviews ?? []).map((row) => ({
      at: row.created_at,
      label: row.decision === 'approve' ? 'Verification approved' : row.decision === 'submitted' ? 'Verification submitted' : `Verification ${row.decision ?? 'updated'}`,
    })),
    ...(listings ?? []).filter((row) => row.status === 'published').map((row) => ({
      at: row.updated_at ?? row.created_at,
      label: `Listing published: ${row.title ?? 'Listing'}`,
    })),
    ...(terms ?? []).map((row) => ({
      at: row.effective_from,
      label: `Commission set to ${row.commission_bps != null ? `${Number(row.commission_bps) / 100}%` : 'a new rate'}`,
    })),
    ...((finance?.payouts as Array<{ paid_at?: string | null; status?: string }> | undefined) ?? [])
      .filter((row) => row.paid_at)
      .map((row) => ({ at: row.paid_at, label: 'Payout recorded' })),
    ...(archiveEvents ?? []).map((row) => ({
      at: row.created_at,
      label: row.action === 'suspend' ? 'Account suspended' : row.action === 'restore' || row.action === 'unsuspend' ? 'Account restored' : `Account ${row.action ?? 'updated'}`,
    })),
  ].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));

  return json({
    role,
    item: {
      ...item,
      phone: profile.contact_phone ?? null,
      logo_url: profile.business_logo_url ?? null,
      registered_at: profile.created_at ?? null,
    },
    listings: (listings ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      price: row.price_starting_from,
      currency: row.price_currency,
      open_dates: availabilityByListing[String(row.id)] ?? 0,
      availability_recorded: availabilityRecorded.has(String(row.id)),
    })),
    bookings: bookings ?? [],
    finance,
    verification: {
      legal_name: profile.company_legal_name ?? null,
      business_id: profile.company_registration_number ?? null,
      status: profile.verification_status ?? null,
      identity_document_submitted: Boolean(profile.identity_document_path),
      company_document_submitted: Boolean(profile.company_registration_document_path),
      supplier_terms_accepted: Boolean(String(markers.supplierTermsAcceptedAt ?? '').trim()),
      recipient_agreement_accepted: agreementActions.includes('supplier_recipient_agreement_accepted'),
      stripe_status: payoutStatus(profile),
      stripe_requirements: [
        ...((profile.connect_requirements_currently_due as string[] | null) ?? []),
        ...((profile.connect_requirements_past_due as string[] | null) ?? []),
      ],
      manual_payout_verification: profile.payout_verification_status ?? null,
      payout_rail: profile.payout_rail ?? null,
    },
    activity,
    notes: notesRes.error ? [] : (notesRes.data ?? []),
    notes_available: !notesRes.error,
    closure_blockers: closureBlockers,
    diagnostics: role === 'owner'
      ? {
          reviews: reviews ?? [],
          archive_events: archiveEvents ?? [],
          connect_onboarding_status: profile.connect_onboarding_status ?? null,
          connect_payouts_enabled: profile.connect_payouts_enabled ?? null,
          connect_disabled_reason: profile.connect_disabled_reason ?? null,
        }
      : null,
  });
});
