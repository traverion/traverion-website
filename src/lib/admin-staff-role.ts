import { supabase } from './supabase';
import { invokeAdminEdgeFunction } from './adminEdgeFunction';
import { defaultPermissions, isStaffRole, type AdminPermission, type AdminRole } from './admin-team';

export type AdminStaffRole = AdminRole | 'employee';

export function adminRoleCanUseOwnerControls(role: AdminStaffRole | null): boolean {
  return role === 'owner';
}

export async function fetchAdminAccess(): Promise<{ role: AdminRole; permissions: AdminPermission[] }> {
  if (supabase) {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (token) {
      const { data, error } = await supabase.functions.invoke<{ role?: string; permissions?: string[] }>('admin-team', {
        body: { action: 'session' },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!error && data?.role === 'owner') return { role: 'owner', permissions: defaultPermissions('owner') };
      if (!error && data?.role && isStaffRole(data.role)) {
        return { role: data.role, permissions: (data.permissions ?? []) as AdminPermission[] };
      }
    }
    const { data, error } = await supabase.rpc('admin_staff_role');
    if (!error && data === 'owner') return { role: 'owner', permissions: defaultPermissions('owner') };
    if (!error && typeof data === 'string' && isStaffRole(data)) {
      return { role: data, permissions: [] };
    }
  }
  try {
    const session = await invokeAdminEdgeFunction<{ role?: string; permissions?: string[] }>({ action: 'admin_session' });
    if (session.role === 'owner') return { role: 'owner', permissions: defaultPermissions('owner') };
    if (session.role && isStaffRole(session.role)) {
      return { role: session.role, permissions: (session.permissions ?? []) as AdminPermission[] };
    }
  } catch {
    /* Role stays unresolved rather than escalating to owner. */
  }
  return { role: 'support', permissions: [] };
}

export async function fetchAdminStaffRole(): Promise<AdminStaffRole> {
  const access = await fetchAdminAccess();
  return access.role;
}
