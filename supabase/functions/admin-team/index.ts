/**
 * Team permissions, authentication records, and audit history.
 * Does not delete accounts, reset authentication, or send invitations unless
 * the owner explicitly confirms an invite.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { adminMfaChallengeSatisfied, jwtAssuranceLevel } from '../_shared/admin-mfa.ts';
import {
  actionAllowed,
  defaultPermissions,
  effectivePermissions,
  isStaffRole,
  protectsOwnerAccount,
  type AdminRole,
} from '../_shared/admin-permissions.ts';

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

async function ownerEmail(admin: SupabaseClient): Promise<string | null> {
  const { data } = await admin.from('admin').select('email');
  if (!data || data.length !== 1) return null;
  return String(data[0]?.email ?? '').trim().toLowerCase() || null;
}

async function accessFor(admin: SupabaseClient, email: string, owner: string) {
  if (email === owner) {
    return { role: 'owner' as AdminRole, permissions: defaultPermissions('owner'), status: 'active' };
  }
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
    status,
  };
}

async function audit(admin: SupabaseClient, actor: string, action: string, target: string | null, detail: Record<string, unknown>) {
  await admin.from('admin_audit_events').insert({
    actor_email: actor,
    action,
    target_email: target,
    detail,
  });
}

function accountType(input: { owner: boolean; customer: boolean; supplier: boolean; administrator: boolean }): string {
  if (input.owner) return 'Owner';
  const kinds = [input.customer ? 'Customer' : '', input.supplier ? 'Supplier' : ''].filter(Boolean);
  if (input.administrator && kinds.length === 0) return 'Administrator';
  if (input.administrator && kinds.length > 0) return `${kinds.join(' and ')} · Administrator`;
  if (kinds.length === 2) return 'Customer and supplier';
  return kinds[0] || 'Account';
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

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    query?: string;
    includeArchived?: boolean;
    includeTechnical?: boolean;
    name?: string;
    inviteEmail?: string;
    role?: string;
    permissions?: unknown;
    useCustom?: boolean;
    targetEmail?: string;
    confirmInvite?: boolean;
  };

  if (body.action === 'session') {
    const factors = userData.user.factors ?? [];
    return json({
      role: access.role,
      permissions: access.permissions,
      status: access.status,
      mfa_enrolled: factors.some((factor) => factor.status === 'verified'),
      mfa_enforcement: Deno.env.get('ADMIN_MFA_ENFORCEMENT') ?? '',
      aal: jwtAssuranceLevel(jwt),
      owner_email: access.role === 'owner' ? owner : null,
    });
  }

  if (body.action === 'team_list') {
    if (!access.permissions.includes('team') && access.role !== 'owner') return json({ error: 'Forbidden' }, 403);
    const staff = await admin
      .from('admin_staff')
      .select('email, display_name, role, status, permissions, use_custom_permissions, invited_at, created_at')
      .order('created_at', { ascending: true });
    const users = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    const byEmail = new Map((users.data.users ?? []).map((user) => [String(user.email ?? '').toLowerCase(), user]));
    const ownerUser = byEmail.get(owner);
    const items = [
      {
        name: 'Owner',
        email: owner,
        role: 'owner',
        status: 'Active',
        last_sign_in_at: ownerUser?.last_sign_in_at ?? null,
        protected: true,
        permissions: defaultPermissions('owner'),
        use_custom_permissions: false,
      },
      ...(staff.data ?? []).map((row) => {
        const role = String(row.role) === 'employee' ? 'operations' : String(row.role);
        const user = byEmail.get(String(row.email).toLowerCase());
        return {
          name: row.display_name || 'Employee',
          email: row.email,
          role,
          status: String(row.status) === 'active' ? 'Active' : String(row.status) === 'invited' ? 'Invited' : String(row.status) === 'suspended' ? 'Suspended' : 'Revoked',
          last_sign_in_at: user?.last_sign_in_at ?? null,
          protected: false,
          permissions: effectivePermissions({
            role: isStaffRole(role) ? role : 'operations',
            custom: row.permissions,
            useCustom: Boolean(row.use_custom_permissions),
          }),
          use_custom_permissions: Boolean(row.use_custom_permissions),
        };
      }),
    ];
    const auditRows = await admin
      .from('admin_audit_events')
      .select('action, actor_email, target_email, created_at')
      .order('created_at', { ascending: false })
      .limit(20);
    return json({ role: access.role, items, audit: auditRows.data ?? [] });
  }

  if (body.action === 'invite' || body.action === 'update_permissions' || body.action === 'suspend' || body.action === 'restore' || body.action === 'activate' || body.action === 'revoke') {
    if (access.role !== 'owner') return json({ error: 'Only the owner can manage employees.' }, 403);
    const target = String(body.targetEmail ?? body.inviteEmail ?? '').trim().toLowerCase();
    if (!target) return json({ error: 'An employee email is required.' }, 400);
    if (protectsOwnerAccount(target, owner)) return json({ error: 'The owner account cannot be changed here.' }, 400);

    if (body.action === 'invite') {
      if (body.confirmInvite !== true) return json({ error: 'Confirm the invitation before it is sent.' }, 400);
      const name = String(body.name ?? '').trim();
      const role = String(body.role ?? '');
      if (name.length < 2 || !isStaffRole(role)) return json({ error: 'Enter a name and role.' }, 400);
      const inserted = await admin.from('admin_staff').upsert({
        email: target,
        display_name: name,
        role,
        status: 'invited',
        permissions: [],
        use_custom_permissions: false,
        invited_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      if (inserted.error) return json({ error: 'Could not save the employee.' }, 500);
      const invited = await admin.auth.admin.inviteUserByEmail(target, { data: { admin_invite: true } });
      if (invited.error) return json({ error: 'Could not send the invitation.' }, 500);
      if (invited.data.user) {
        await admin.auth.admin.updateUserById(invited.data.user.id, { app_metadata: { role: 'admin' } });
      }
      await audit(admin, email, 'invite_employee', target, { role });
      return json({ ok: true });
    }

    if (body.action === 'update_permissions') {
      const role = String(body.role ?? '');
      if (!isStaffRole(role)) return json({ error: 'Choose a role.' }, 400);
      const updated = await admin
        .from('admin_staff')
        .update({
          role,
          permissions: Array.isArray(body.permissions) ? body.permissions : [],
          use_custom_permissions: body.useCustom === true,
          updated_at: new Date().toISOString(),
        })
        .eq('email', target);
      if (updated.error) return json({ error: 'Could not update permissions.' }, 500);
      await audit(admin, email, 'update_permissions', target, { role, custom: body.useCustom === true });
      return json({ ok: true });
    }

    const nextStatus = body.action === 'suspend' ? 'suspended' : body.action === 'restore' || body.action === 'activate' ? 'active' : 'revoked';
    const updated = await admin.from('admin_staff').update({ status: nextStatus, updated_at: new Date().toISOString() }).eq('email', target);
    if (updated.error) return json({ error: 'Could not update access.' }, 500);
    const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    const match = (listed.data.users ?? []).find((user) => String(user.email ?? '').toLowerCase() === target);
    if (match && (body.action === 'suspend' || body.action === 'revoke')) {
      await admin.auth.admin.updateUserById(match.id, { ban_duration: '876000h' });
    }
    if (match && (body.action === 'restore' || body.action === 'activate')) {
      await admin.auth.admin.updateUserById(match.id, { ban_duration: 'none' });
    }
    await audit(admin, email, body.action, target, { status: nextStatus });
    return json({ ok: true });
  }

  if (body.action === 'auth_records') {
    if (!access.permissions.includes('technical')) return json({ error: 'Forbidden' }, 403);
    const users: Array<Record<string, unknown>> = [];
    let page = 1;
    for (;;) {
      const listed = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (listed.error) return json({ error: 'Could not load authentication records.' }, 500);
      const batch = listed.data.users ?? [];
      for (const user of batch) users.push(user as unknown as Record<string, unknown>);
      if (batch.length < 200) break;
      page += 1;
      if (page > 20) break;
    }
    const ids = users.map((user) => String(user.id));
    const [{ data: customers }, { data: suppliers }, { data: staff }] = await Promise.all([
      admin.from('consumer_profiles').select('id').in('id', ids),
      admin.from('supplier_profiles').select('id, archived_at').in('id', ids),
      admin.from('admin_staff').select('email, role, status'),
    ]);
    const customerIds = new Set((customers ?? []).map((row) => String(row.id)));
    const supplierById = new Map((suppliers ?? []).map((row) => [String(row.id), row]));
    const staffByEmail = new Map((staff ?? []).map((row) => [String(row.email).toLowerCase(), row]));
    const needle = String(body.query ?? '').trim().toLowerCase();
    const includeArchived = body.includeArchived === true;
    const items = users
      .map((user) => {
        const id = String(user.id);
        const accountEmail = String(user.email ?? '').trim().toLowerCase();
        const banned = Boolean(user.banned_until);
        const supplier = supplierById.get(id);
        const archived = banned || Boolean(supplier?.archived_at);
        const staffRow = staffByEmail.get(accountEmail);
        const isOwner = accountEmail === owner;
        const administrator = isOwner || Boolean(staffRow) || (user.app_metadata as { role?: string } | undefined)?.role === 'admin';
        return {
          email: user.email ?? null,
          account_type: accountType({
            owner: isOwner,
            customer: customerIds.has(id),
            supplier: Boolean(supplier),
            administrator,
          }),
          permissions: isOwner ? 'Owner' : staffRow ? String(staffRow.role) : 'None',
          status: archived ? 'Archived' : 'Active',
          last_sign_in_at: user.last_sign_in_at ?? null,
          created_at: user.created_at ?? null,
          archived,
          technical_id: body.includeTechnical === true ? id : null,
        };
      })
      .filter((row) => includeArchived || !row.archived)
      .filter((row) => !needle || String(row.email ?? '').toLowerCase().includes(needle) || String(row.account_type).toLowerCase().includes(needle));
    return json({
      role: access.role,
      total: items.length,
      archived_hidden: users.length - items.length,
      items,
    });
  }

  if (body.action === 'audit_list') {
    if (access.role !== 'owner') return json({ error: 'Forbidden' }, 403);
    const rows = await admin.from('admin_audit_events').select('action, actor_email, target_email, created_at, detail').order('created_at', { ascending: false }).limit(50);
    return json({ items: rows.data ?? [] });
  }

  if (body.action && !actionAllowed(body.action, access.role, access.permissions) && body.action !== 'session') {
    return json({ error: 'Forbidden' }, 403);
  }
  return json({ error: 'Unknown action' }, 400);
});
