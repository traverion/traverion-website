/**
 * Supplier announcement management for Traverion Admin.
 * Resolves supplier IDs on the server. Does not send email.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { recordAdminAudit } from '../_shared/admin-audit.ts';
import { adminMfaChallengeSatisfied, jwtAssuranceLevel } from '../_shared/admin-mfa.ts';
import {
  defaultPermissions,
  effectivePermissions,
  isStaffRole,
  type AdminRole,
} from '../_shared/admin-permissions.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type AudienceMode = 'all' | 'suppliers' | 'country' | 'destination' | 'verification' | 'product_type';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function isTestAccount(profile: Record<string, unknown>, email: string | null): boolean {
  const emails = [email, String(profile.archive_released_email ?? '')]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (emails.some((value) => value.endsWith('@traverion.invalid'))) return true;
  const reason = String(profile.archive_reason ?? '').trim().toLowerCase();
  if (reason === 'test account' || reason === 'incomplete certification account') return true;
  const name = `${profile.display_name ?? ''} ${profile.company_legal_name ?? ''}`.toLowerCase();
  return /\bp9\d{2,4}\b/.test(name) || name.includes('cert onboard') || name.includes('test supplier');
}

function productType(listing: { style?: string | null; experience_kind?: string | null }): string {
  const style = String(listing.style ?? '').trim().toLowerCase();
  const kind = String(listing.experience_kind ?? '').trim().toLowerCase();
  if (style.includes('stay') || kind === 'stay') return 'stay';
  if (style.includes('rental') || kind === 'rental') return 'rental';
  return 'tour';
}

function verificationLabel(status: string | null | undefined): string {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'verified') return 'Verified';
  if (value === 'rejected') return 'Rejected';
  if (value === 'pending') return 'Pending approval';
  return 'Not submitted';
}

function countryLabel(value: string | null | undefined): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/^[A-Za-z]{2}$/.test(raw)) {
    try {
      return new Intl.DisplayNames(['en'], { type: 'region' }).of(raw.toUpperCase()) || raw.toUpperCase();
    } catch {
      return raw.toUpperCase();
    }
  }
  return raw;
}

async function ownerEmail(admin: SupabaseClient): Promise<string | null> {
  const { data } = await admin.from('admin').select('email');
  if (!data || data.length !== 1) return null;
  return String(data[0]?.email ?? '').trim().toLowerCase() || null;
}

async function accessFor(admin: SupabaseClient, email: string, owner: string) {
  if (email === owner) return { role: 'owner' as AdminRole, permissions: defaultPermissions('owner') };
  const staff = await admin
    .from('admin_staff')
    .select('role, status, permissions, use_custom_permissions')
    .eq('email', email)
    .maybeSingle();
  const role = String(staff.data?.role ?? '');
  const status = String(staff.data?.status ?? '');
  if (!staff.data || status !== 'active' || !isStaffRole(role === 'employee' ? 'operations' : role)) {
    return null;
  }
  const normalized = (role === 'employee' ? 'operations' : role) as AdminRole;
  return {
    role: normalized,
    permissions: effectivePermissions({
      role: normalized,
      custom: staff.data.permissions,
      useCustom: Boolean(staff.data.use_custom_permissions),
    }),
  };
}

async function loadSuppliers(admin: SupabaseClient) {
  const { data: profiles, error } = await admin
    .from('supplier_profiles')
    .select(
      'id, display_name, company_legal_name, company_registration_number, address_country, address_city, contact_phone, business_logo_url, verification_status, archived_at, archive_reason, archive_released_email, suspended_at'
    )
    .limit(500);
  if (error) throw new Error('Could not load suppliers.');
  const listings = await admin.from('listings').select('supplier_id, destination, city, country, style, experience_kind, status');
  const bySupplier = new Map<string, Array<Record<string, unknown>>>();
  for (const listing of listings.data ?? []) {
    const id = String(listing.supplier_id ?? '');
    if (!id) continue;
    const current = bySupplier.get(id) ?? [];
    current.push(listing as Record<string, unknown>);
    bySupplier.set(id, current);
  }
  const items = await Promise.all((profiles ?? []).map(async (profile) => {
    const id = String(profile.id);
    let email: string | null = null;
    try {
      const user = await admin.auth.admin.getUserById(id);
      email = user.data.user?.email ?? null;
    } catch {
      email = null;
    }
    if (email?.endsWith('@archive.traverion.com')) email = String(profile.archive_released_email ?? '') || null;
    const supplierListings = bySupplier.get(id) ?? [];
    return {
      id,
      company_name: String(profile.display_name || profile.company_legal_name || 'Supplier'),
      legal_name: profile.company_legal_name ?? null,
      email,
      phone: profile.contact_phone ?? null,
      business_id: profile.company_registration_number ?? null,
      city: profile.address_city ?? null,
      country: countryLabel(profile.address_country) || profile.address_country || null,
      logo_url: profile.business_logo_url ?? null,
      verification_status: profile.verification_status ?? null,
      verification_label: verificationLabel(profile.verification_status),
      archived: Boolean(profile.archived_at),
      suspended: Boolean(profile.suspended_at),
      test_account: isTestAccount(profile as Record<string, unknown>, email),
      destinations: [...new Set(supplierListings.map((row) => String(row.destination || row.city || '')).filter(Boolean))],
      product_types: [...new Set(supplierListings.map((row) => productType(row as { style?: string | null; experience_kind?: string | null })))],
    };
  }));
  return items;
}

function eligible(supplier: Awaited<ReturnType<typeof loadSuppliers>>[number], includeTest: boolean) {
  if (supplier.archived || supplier.suspended) return false;
  if (!includeTest && supplier.test_account) return false;
  return true;
}

function resolveAudience(
  suppliers: Awaited<ReturnType<typeof loadSuppliers>>,
  mode: AudienceMode,
  filter: Record<string, unknown>,
  includeTest: boolean
) {
  const pool = suppliers.filter((supplier) => eligible(supplier, includeTest));
  if (mode === 'all') return pool;
  if (mode === 'suppliers') {
    const ids = new Set((Array.isArray(filter.supplier_ids) ? filter.supplier_ids : []).map((id) => String(id)));
    return pool.filter((supplier) => ids.has(supplier.id));
  }
  if (mode === 'country') {
    const country = String(filter.country ?? '').trim().toLowerCase();
    return pool.filter((supplier) => {
      const stored = String(supplier.country ?? '').trim().toLowerCase();
      return stored === country || countryLabel(supplier.country).toLowerCase() === country;
    });
  }
  if (mode === 'destination') {
    const destination = String(filter.destination ?? '').trim().toLowerCase();
    return pool.filter((supplier) =>
      supplier.destinations.some((value) => value.toLowerCase().includes(destination)) ||
      `${supplier.city ?? ''} ${supplier.country ?? ''}`.toLowerCase().includes(destination)
    );
  }
  if (mode === 'verification') {
    const verification = String(filter.verification ?? '').trim().toLowerCase();
    return pool.filter((supplier) => String(supplier.verification_status ?? '').trim().toLowerCase() === verification);
  }
  const product = String(filter.product_type ?? '').trim().toLowerCase();
  return pool.filter((supplier) => supplier.product_types.includes(product));
}

function tabFor(row: Record<string, unknown>, now = Date.now()) {
  const status = String(row.status ?? 'published').toLowerCase();
  if (status === 'archived') return 'archived';
  if (status === 'draft' || status === 'unpublished') return 'drafts';
  const expires = row.expires_at ? Date.parse(String(row.expires_at)) : NaN;
  if (Number.isFinite(expires) && expires <= now) return 'expired';
  const publishAt = row.publish_at ? Date.parse(String(row.publish_at)) : NaN;
  if (status === 'scheduled' || (Number.isFinite(publishAt) && publishAt > now)) return 'scheduled';
  return 'active';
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
  const owner = await ownerEmail(admin);
  if (!owner) return json({ error: 'Admin API misconfigured.' }, 503);
  const access = await accessFor(admin, email, owner);
  if (!access) return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
  if (access.role !== 'owner' && !access.permissions.includes('operations')) {
    return json({ error: 'Forbidden' }, 403);
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '').trim();
  const includeTest = body.includeTest === true;

  try {
    if (action === 'search_suppliers') {
      const query = String(body.query ?? '').trim().toLowerCase();
      const suppliers = await loadSuppliers(admin);
      const items = suppliers
        .filter((supplier) => {
          if (supplier.archived || supplier.test_account) return false;
          if (!query) return true;
          const hay = [
            supplier.company_name,
            supplier.legal_name,
            supplier.email,
            supplier.business_id,
            supplier.phone,
            supplier.id,
            supplier.city,
            supplier.country,
            ...supplier.destinations,
          ]
            .map((value) => String(value ?? '').toLowerCase())
            .join(' ');
          return hay.includes(query);
        })
        .sort((a, b) => Number(a.archived) - Number(b.archived) || Number(a.test_account) - Number(b.test_account))
        .slice(0, 12)
        .map((supplier) => ({
          id: supplier.id,
          company_name: supplier.company_name,
          legal_name: supplier.legal_name,
          email: supplier.email,
          city: supplier.city,
          country: supplier.country,
          logo_url: supplier.logo_url,
          verification_label: supplier.archived ? 'Archived' : supplier.test_account ? 'Test account' : supplier.verification_label,
          archived: supplier.archived,
          test_account: supplier.test_account,
        }));
      return json({ items });
    }

    if (action === 'audience_options') {
      const suppliers = (await loadSuppliers(admin)).filter((supplier) => eligible(supplier, includeTest));
      return json({
        countries: [...new Set(suppliers.map((supplier) => String(supplier.country ?? '').trim()).filter(Boolean))].sort(),
        destinations: [...new Set(suppliers.flatMap((supplier) => supplier.destinations))].sort(),
        verifications: [
          { id: 'verified', label: 'Verified' },
          { id: 'pending', label: 'Pending approval' },
          { id: 'rejected', label: 'Rejected' },
        ],
        product_types: [
          { id: 'tour', label: 'Tours' },
          { id: 'stay', label: 'Stays' },
          { id: 'rental', label: 'Rentals' },
        ],
      });
    }

    if (action === 'preview_audience') {
      const mode = String(body.audience ?? 'all') as AudienceMode;
      const filter = (body.filter && typeof body.filter === 'object' ? body.filter : {}) as Record<string, unknown>;
      const recipients = resolveAudience(await loadSuppliers(admin), mode, filter, includeTest);
      return json({
        recipient_count: recipients.length,
        recipients: recipients.map((supplier) => ({
          id: supplier.id,
          company_name: supplier.company_name,
          email: supplier.email,
        })),
      });
    }

    if (action === 'list') {
      const loaded = await admin
        .from('supplier_portal_notifications')
        .select('id, title, body, variant, audience, supplier_user_id, created_at, status, published_by, publish_at, expires_at, action_label, action_url, audience_filter, recipient_count')
        .order('created_at', { ascending: false })
        .limit(300);
      if (loaded.error) return json({ error: 'Could not load announcements.' }, 500);
      const items = (loaded.data ?? []).map((row) => ({ ...row, tab: tabFor(row as Record<string, unknown>) }));
      return json({ items });
    }

    if (action === 'save' || action === 'publish') {
      const id = String(body.id ?? '').trim();
      const title = String(body.title ?? '').trim();
      const message = String(body.message ?? '').trim();
      const variantRaw = String(body.variant ?? 'info').trim().toLowerCase();
      const variant = ['info', 'success', 'warning', 'urgent', 'maintenance'].includes(variantRaw) ? variantRaw : 'info';
      const audience = String(body.audience ?? 'all') as AudienceMode;
      const filter = (body.filter && typeof body.filter === 'object' ? body.filter : {}) as Record<string, unknown>;
      const actionLabel = String(body.actionLabel ?? '').trim() || null;
      const actionUrl = String(body.actionUrl ?? '').trim() || null;
      const publishAt = String(body.publishAt ?? '').trim() || null;
      const expiresAt = String(body.expiresAt ?? '').trim() || null;
      if (!title || !message) return json({ error: 'Add a title and message.' }, 400);
      if (actionUrl && !/^https?:\/\//i.test(actionUrl) && !actionUrl.startsWith('/')) {
        return json({ error: 'Use a full link or a path starting with /.' }, 400);
      }

      const recipients = resolveAudience(await loadSuppliers(admin), audience, filter, includeTest);
      if (action === 'publish') {
        if (recipients.length === 0) return json({ error: 'Choose at least one recipient before publishing.' }, 400);
        if (audience === 'all' && body.confirmBroadcast !== true) {
          return json({ error: 'Confirm the broadcast before publishing to all active suppliers.' }, 400);
        }
        if (body.confirmPublish !== true) return json({ error: 'Confirm publishing before sending this announcement.' }, 400);
      }

      const publishTime = publishAt ? new Date(publishAt) : new Date();
      const scheduled = action === 'publish' && publishTime.getTime() > Date.now() + 30_000;
      const status = action === 'publish' ? (scheduled ? 'scheduled' : 'published') : 'draft';
      const storedAudience = audience === 'suppliers' && recipients.length === 1 ? 'supplier' : audience === 'suppliers' ? 'suppliers' : audience;
      const payload = {
        title,
        body: message,
        variant,
        audience: storedAudience,
        supplier_user_id: storedAudience === 'supplier' ? recipients[0]?.id ?? null : null,
        status,
        published_by: action === 'publish' ? email : null,
        publish_at: action === 'publish' ? publishTime.toISOString() : publishAt,
        expires_at: expiresAt,
        action_label: actionLabel,
        action_url: actionUrl,
        audience_filter: filter,
        recipient_count: recipients.length,
        updated_at: new Date().toISOString(),
      };

      let notificationId = id;
      if (id) {
        const updated = await admin.from('supplier_portal_notifications').update(payload).eq('id', id).select('id').maybeSingle();
        if (updated.error || !updated.data) return json({ error: 'Could not save this announcement.' }, 500);
      } else {
        const inserted = await admin.from('supplier_portal_notifications').insert(payload).select('id').single();
        if (inserted.error || !inserted.data) return json({ error: 'Could not save this announcement.' }, 500);
        notificationId = String(inserted.data.id);
      }

      if (action === 'publish') {
        await admin.from('supplier_portal_notification_recipients').delete().eq('notification_id', notificationId);
        if (recipients.length) {
          const inserted = await admin.from('supplier_portal_notification_recipients').insert(
            recipients.map((supplier) => ({ notification_id: notificationId, supplier_id: supplier.id }))
          );
          if (inserted.error) return json({ error: 'Could not record recipients.' }, 500);
        }
      }
      if (action === 'publish') {
        await recordAdminAudit(admin, email, 'publish_announcement', notificationId, {
          audience: storedAudience,
          recipient_count: recipients.length,
        });
      }
      return json({ ok: true, id: notificationId, recipient_count: recipients.length, status });
    }

    if (action === 'duplicate') {
      const id = String(body.id ?? '').trim();
      const current = await admin.from('supplier_portal_notifications').select('*').eq('id', id).maybeSingle();
      if (!current.data) return json({ error: 'Announcement not found.' }, 404);
      const inserted = await admin
        .from('supplier_portal_notifications')
        .insert({
          title: `${current.data.title} (copy)`,
          body: current.data.body,
          variant: current.data.variant,
          audience: current.data.audience === 'supplier' ? 'suppliers' : current.data.audience,
          supplier_user_id: null,
          status: 'draft',
          publish_at: current.data.publish_at,
          expires_at: current.data.expires_at,
          action_label: current.data.action_label,
          action_url: current.data.action_url,
          audience_filter: current.data.audience_filter ?? {},
          recipient_count: current.data.recipient_count,
        })
        .select('id')
        .single();
      if (inserted.error) return json({ error: 'Could not duplicate this announcement.' }, 500);
      return json({ ok: true, id: inserted.data.id });
    }

    if (action === 'unpublish' || action === 'archive') {
      const id = String(body.id ?? '').trim();
      if (!id) return json({ error: 'Choose an announcement.' }, 400);
      const updated = await admin
        .from('supplier_portal_notifications')
        .update({ status: action === 'archive' ? 'archived' : 'unpublished', updated_at: new Date().toISOString() })
        .eq('id', id);
      if (updated.error) return json({ error: 'Could not update this announcement.' }, 500);
      await recordAdminAudit(admin, email, action === 'archive' ? 'archive_announcement' : 'unpublish_announcement', id, {});
      return json({ ok: true });
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Could not update announcements.' }, 500);
  }
});
