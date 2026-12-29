/**
 * Customer directory and profile for Traverion Admin.
 * Does not refund, and does not change bookings.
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

function guestPhone(notes: string | null | undefined): string | null {
  const match = String(notes ?? '').match(/Guest phone:\s*([^\n]+)/i);
  return match?.[1]?.trim() || null;
}

function countryFromNotes(notes: string | null | undefined): string | null {
  const place = String(notes ?? '').match(/Place of stay:\s*([^\n]+)/i)?.[1] ?? '';
  return /finland/i.test(place) ? 'Finland' : null;
}

function failedPayment(status: string | null | undefined): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return value === 'failed' || value === 'payment_failed';
}

function confirmedBooking(booking: { status?: string | null; payment_status?: string | null }): boolean {
  return !failedPayment(booking.payment_status) && String(booking.status ?? '').toLowerCase() === 'confirmed';
}

function spend(booking: { payment_status?: string | null; amount_paid?: number | string | null; refunded_amount?: number | string | null }): number {
  if (failedPayment(booking.payment_status)) return 0;
  const paid = Number(booking.amount_paid ?? 0);
  const refunded = Number(booking.refunded_amount ?? 0);
  if (!Number.isFinite(paid) || paid <= 0) return 0;
  return Math.max(0, paid - (Number.isFinite(refunded) ? refunded : 0));
}

async function roleFor(admin: SupabaseClient, email: string, ownerEmail: string): Promise<'owner' | 'finance' | 'support' | 'operations'> {
  if (email === ownerEmail) return 'owner';
  const staff = await admin.from('admin_staff').select('role, status').eq('email', email).maybeSingle();
  const status = String(staff.data?.status ?? 'active');
  if (status === 'suspended' || status === 'revoked') return 'support';
  const role = String(staff.data?.role ?? '');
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
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const jwt = authHeader.slice(7).trim();
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) return json({ error: 'Unauthorized' }, 401);
  if (!adminMfaChallengeSatisfied({ enforcement: Deno.env.get('ADMIN_MFA_ENFORCEMENT'), aal: jwtAssuranceLevel(jwt) })) {
    return json({ error: 'Multi-factor authentication is required.' }, 403);
  }
  if (userData.user.app_metadata?.role !== 'admin') return json({ error: 'Forbidden: Traverion admin role required.' }, 403);
  const email = authUserVerifiedEmail(userData.user);
  if (!email) return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);
  const { data: adminRows } = await admin.from('admin').select('email');
  if (!adminRows || adminRows.length !== 1) return json({ error: 'Admin API misconfigured.' }, 503);
  const ownerEmail = String(adminRows[0]?.email ?? '').trim().toLowerCase();
  const role = await roleFor(admin, email, ownerEmail);
  if (role !== 'owner') {
    const staff = await admin.from('admin_staff').select('email, role, status, permissions, use_custom_permissions').eq('email', email).maybeSingle();
    const staffRole = String(staff.data?.role ?? '');
    const status = String(staff.data?.status ?? '');
    if (!staff.data || status !== 'active' || !isStaffRole(staffRole === 'employee' ? 'operations' : staffRole)) {
      return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
    }
    const effectiveRole = (staffRole === 'employee' ? 'operations' : staffRole) as AdminRole;
    const permissions = effectivePermissions({
      role: effectiveRole,
      custom: staff.data.permissions,
      useCustom: Boolean(staff.data.use_custom_permissions),
    });
    if (!permissions.includes('customers')) {
      return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
    }
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    customerId?: string;
    query?: string;
    page?: number;
    pageSize?: number;
    sort?: string;
    status?: string;
    includeInternal?: boolean;
    note?: string;
    reason?: string;
  };

  if (body.action === 'add_note') {
    const customerId = String(body.customerId ?? '').trim();
    const note = String(body.note ?? '').trim();
    if (!customerId || note.length < 3) return json({ error: 'A note of at least 3 characters is required.' }, 400);
    const inserted = await admin.from('customer_admin_notes').insert({ customer_id: customerId, author_email: email, body: note });
    if (inserted.error) return json({ error: 'Could not save the note.' }, 500);
    await recordAdminAudit(admin, email, 'customer_note', customerId, {});
    return json({ ok: true });
  }

  if (body.action === 'restrict' || body.action === 'restore') {
    if (role !== 'owner') return json({ error: 'Only the owner can change account access.' }, 403);
    const customerId = String(body.customerId ?? '').trim();
    const reason = String(body.reason ?? '').trim();
    if (!customerId || reason.length < 8) return json({ error: 'A reason of at least 8 characters is required.' }, 400);
    if (customerId === userData.user.id) return json({ error: 'The owner account cannot be restricted here.' }, 400);
    const updated = await admin.auth.admin.updateUserById(customerId, {
      ban_duration: body.action === 'restrict' ? '876000h' : 'none',
    });
    if (updated.error) return json({ error: 'Could not update account access.' }, 500);
    await recordAdminAudit(admin, email, body.action === 'restrict' ? 'restrict_customer' : 'restore_customer', customerId, { reason });
    return json({ ok: true });
  }

  const { data: profiles, error } = await admin
    .from('consumer_profiles')
    .select('id, display_name, contact_phone, created_at')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return json({ error: error.message }, 500);

  const ids = (profiles ?? []).map((row) => String(row.id));
  const { data: bookings } = ids.length
    ? await admin
      .from('bookings')
      .select('id, guest_user_id, guest_name, guest_email, public_reference, status, payment_status, amount_paid, refunded_amount, booking_date, guests, special_requests, listing_id, created_at')
      .in('guest_user_id', ids)
      .limit(5000)
    : { data: [] };

  const listingIds = [...new Set((bookings ?? []).map((row) => String(row.listing_id)).filter(Boolean))];
  const { data: listings } = listingIds.length
    ? await admin.from('listings').select('id, title, supplier_id').in('id', listingIds)
    : { data: [] };
  const supplierIds = [...new Set((listings ?? []).map((row) => String(row.supplier_id)).filter(Boolean))];
  const { data: suppliers } = supplierIds.length
    ? await admin.from('supplier_profiles').select('id, display_name').in('id', supplierIds)
    : { data: [] };
  const listingById = new Map((listings ?? []).map((row) => [String(row.id), row]));
  const supplierById = new Map((suppliers ?? []).map((row) => [String(row.id), row.display_name]));

  const bookingsByCustomer = new Map<string, typeof bookings>();
  for (const booking of bookings ?? []) {
    const id = String(booking.guest_user_id ?? '');
    const list = bookingsByCustomer.get(id) ?? [];
    list.push(booking);
    bookingsByCustomer.set(id, list);
  }

  const rows = [];
  for (const profile of profiles ?? []) {
    const id = String(profile.id);
    let accountEmail: string | null = null;
    let banned = false;
    try {
      const user = await admin.auth.admin.getUserById(id);
      accountEmail = user.data.user?.email ?? null;
      banned = Boolean(user.data.user?.banned_until);
    } catch {
      accountEmail = null;
    }
    const customerBookings = bookingsByCustomer.get(id) ?? [];
    const confirmed = customerBookings.filter(confirmedBooking);
    const legitimate = confirmed.some((booking) => Number(booking.amount_paid ?? 0) > 0);
    const internal = !legitimate && (
      String(accountEmail ?? '').toLowerCase() === ownerEmail ||
      String(accountEmail ?? '').toLowerCase().endsWith('@traverion.invalid') ||
      String(profile.display_name ?? '').trim().toLowerCase() === 'traverion admin'
    );
    const last = [...customerBookings].sort((a, b) => String(b.booking_date ?? '').localeCompare(String(a.booking_date ?? '')))[0];
    const country = customerBookings.map((booking) => countryFromNotes(booking.special_requests)).find(Boolean) ?? null;
    rows.push({
      id,
      name: profile.display_name || customerBookings[0]?.guest_name || 'Customer',
      email: accountEmail,
      phone: profile.contact_phone ?? null,
      country,
      confirmed_bookings: confirmed.length,
      net_spending: confirmed.reduce((sum, booking) => sum + spend(booking), 0),
      last_booking: last?.booking_date ?? null,
      registered_at: profile.created_at,
      account_status: banned ? 'Restricted' : 'Active',
      internal,
      booking_references: customerBookings.map((booking) => String(booking.public_reference ?? '')),
      guest_phones: customerBookings.map((booking) => guestPhone(booking.special_requests)).filter(Boolean),
    });
  }

  if (body.action === 'detail') {
    const customerId = String(body.customerId ?? '').trim();
    const item = rows.find((row) => row.id === customerId);
    if (!item) return json({ error: 'Customer not found' }, 404);
    const customerBookings = bookingsByCustomer.get(customerId) ?? [];
    const today = new Date().toISOString().slice(0, 10);
    const history = customerBookings.map((booking) => {
      const listing = listingById.get(String(booking.listing_id));
      return {
        id: booking.id,
        reference: booking.public_reference,
        experience: listing?.title ?? 'Experience',
        supplier: supplierById.get(String(listing?.supplier_id ?? '')) || 'Supplier',
        travel_date: booking.booking_date,
        participants: booking.guests,
        amount: failedPayment(booking.payment_status) ? 0 : Number(booking.amount_paid ?? 0),
        refunded: Number(booking.refunded_amount ?? 0),
        booking_status: booking.status,
        payment_status: booking.payment_status,
        lead_guest_phone: guestPhone(booking.special_requests),
        refund_eligible: confirmedBooking(booking) && String(booking.payment_status) === 'paid' && Number(booking.refunded_amount ?? 0) === 0,
      };
    });
    const { data: cases } = await admin
      .from('booking_support_cases')
      .select('public_reference, status, reported_at, booking_id')
      .in('booking_id', customerBookings.map((booking) => booking.id))
      .limit(20);
    const notes = await admin
      .from('customer_admin_notes')
      .select('id, body, created_at')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(50);
    const canFinance = role === 'owner' || role === 'finance';
    return json({
      role,
      item: {
        id: item.id,
        name: item.name,
        email: item.email,
        phone: item.phone,
        country: item.country,
        confirmed_bookings: item.confirmed_bookings,
        net_spending: item.net_spending,
        last_booking: item.last_booking,
        registered_at: item.registered_at,
        account_status: item.account_status,
        lead_guest_phone: history.find((row) => row.lead_guest_phone)?.lead_guest_phone ?? null,
      },
      summary: {
        upcoming: history.filter((row) => confirmedBooking({ status: row.booking_status, payment_status: row.payment_status }) && String(row.travel_date ?? '') >= today).length,
        completed: history.filter((row) => confirmedBooking({ status: row.booking_status, payment_status: row.payment_status }) && String(row.travel_date ?? '') < today).length,
        cancelled: history.filter((row) => String(row.booking_status) === 'cancelled').length,
        spending: canFinance ? history.reduce((sum, row) => sum + (failedPayment(row.payment_status) ? 0 : Math.max(0, row.amount - row.refunded)), 0) : null,
        refunded: canFinance ? history.reduce((sum, row) => sum + row.refunded, 0) : null,
      },
      bookings: history,
      payments: canFinance ? history.map((row) => ({
        reference: row.reference,
        amount: row.amount,
        refunded: row.refunded,
        payment_status: row.payment_status,
        refund_eligible: row.refund_eligible,
        booking_id: row.id,
      })) : [],
      support: cases ?? [],
      notes: notes.error ? [] : (notes.data ?? []),
      notes_available: !notes.error,
      activity: [
        { at: item.registered_at, label: 'Account created' },
        ...history.map((row) => ({ at: row.travel_date, label: `Booking ${row.reference} · ${row.booking_status}` })),
      ],
    });
  }

  const needle = String(body.query ?? '').trim().toLowerCase();
  const includeInternal = body.includeInternal === true && role === 'owner';
  let filtered = rows.filter((row) => includeInternal || !row.internal);
  if (body.status === 'restricted') filtered = filtered.filter((row) => row.account_status === 'Restricted');
  if (body.status === 'active') filtered = filtered.filter((row) => row.account_status === 'Active');
  if (needle) {
    filtered = filtered.filter((row) =>
      [row.id, row.name, row.email, row.phone, ...row.booking_references, ...row.guest_phones].some((value) => String(value ?? '').toLowerCase().includes(needle))
    );
  }
  const sort = String(body.sort ?? 'registered_desc');
  filtered.sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'spending') return b.net_spending - a.net_spending;
    if (sort === 'last_booking') return String(b.last_booking ?? '').localeCompare(String(a.last_booking ?? ''));
    return String(b.registered_at ?? '').localeCompare(String(a.registered_at ?? ''));
  });
  const pageSize = Math.min(50, Math.max(1, Number(body.pageSize ?? 20)));
  const page = Math.max(1, Number(body.page ?? 1));
  const start = (page - 1) * pageSize;
  return json({
    role,
    total: filtered.length,
    page,
    pageSize,
    items: filtered.slice(start, start + pageSize).map((entry) => {
      const row = { ...entry };
      delete row.booking_references;
      delete row.guest_phones;
      delete row.internal;
      return row;
    }),
  });
});
