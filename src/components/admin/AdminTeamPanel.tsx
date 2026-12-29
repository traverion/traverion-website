import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import ConfirmDialog from '../feedback/ConfirmDialog';
import { supabase } from '../../lib/supabase';
import {
  ADMIN_PERMISSIONS,
  STAFF_ROLES,
  permissionLabel,
  roleLabel,
  type AdminPermission,
  type StaffRole,
} from '../../lib/admin-team';

type TeamRow = {
  name: string;
  email: string;
  role: string;
  status: string;
  last_sign_in_at: string | null;
  protected: boolean;
  permissions: string[];
  use_custom_permissions: boolean;
};

async function invokeTeam<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Not signed in.');
  const { data, error } = await supabase.functions.invoke<T>('admin-team', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message || 'Could not load the team');
  if (!data) throw new Error('Could not load the team');
  return data;
}

export default function AdminTeamPanel() {
  const [items, setItems] = useState<TeamRow[]>([]);
  const [audit, setAudit] = useState<Array<{ action: string; actor_email: string; target_email: string | null; created_at: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('operations');
  const [selected, setSelected] = useState<TeamRow | null>(null);
  const [custom, setCustom] = useState<AdminPermission[]>([]);
  const [useCustom, setUseCustom] = useState(false);
  const [pending, setPending] = useState<'suspend' | 'revoke' | 'restore' | 'activate' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await invokeTeam<{ items: TeamRow[]; audit: typeof audit }>({ action: 'team_list' });
      setItems(payload.items ?? []);
      setAudit(payload.audit ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the team');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Team & permissions</h1>
          <p className="text-sm text-[#52525b]">Individual employee accounts and access.</p>
        </div>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setInviteOpen((open) => !open)}>
          Invite employee
        </button>
      </div>
      {error ? <NoticeCallout title="Could not load the team" tone="danger">{error}</NoticeCallout> : null}
      {inviteOpen ? (
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <input className="tv-input h-9 text-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="Employee name" aria-label="Employee name" />
            <input className="tv-input h-9 text-sm" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Employee email" />
            <select className="tv-input h-9 text-sm" value={role} onChange={(e) => setRole(e.target.value as StaffRole)} aria-label="Role">
              {STAFF_ROLES.map((item) => <option key={item} value={item}>{roleLabel(item)}</option>)}
            </select>
          </div>
          <button
            type="button"
            className="tv-btn-secondary h-9 px-3 text-[13px]"
            disabled={name.trim().length < 2 || !email.includes('@')}
            onClick={() => {
              void invokeTeam({ action: 'invite', name, inviteEmail: email, role, confirmInvite: true })
                .then(() => {
                  setInviteOpen(false);
                  setName('');
                  setEmail('');
                  return load();
                })
                .catch((e) => setError(e instanceof Error ? e.message : 'Could not invite the employee'));
            }}
          >
            Send invitation
          </button>
        </section>
      ) : null}
      <div className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
        <table className="min-w-full text-left text-[13px]">
          <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
            <tr>
              <th className="px-3 py-2 font-medium">Employee</th>
              <th className="px-3 py-2 font-medium">Email</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 font-medium">Account status</th>
              <th className="px-3 py-2 font-medium">Last sign-in</th>
              <th className="px-3 py-2 font-medium">Access</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.email} className="border-b border-[#f4f4f5]">
                <td className="px-3 py-2 font-medium">{row.name}</td>
                <td className="px-3 py-2">{row.email}</td>
                <td className="px-3 py-2">{roleLabel(row.role)}</td>
                <td className="px-3 py-2">{row.status}</td>
                <td className="px-3 py-2">{row.last_sign_in_at ? String(row.last_sign_in_at).slice(0, 10) : '—'}</td>
                <td className="px-3 py-2">
                  {row.protected ? (
                    <span className="text-[#71717a]">Protected</span>
                  ) : (
                    <button
                      type="button"
                      className="font-medium text-[#073b83]"
                      onClick={() => {
                        setSelected(row);
                        setUseCustom(row.use_custom_permissions);
                        setCustom(row.permissions as AdminPermission[]);
                        setRole((STAFF_ROLES as readonly string[]).includes(row.role) ? (row.role as StaffRole) : 'operations');
                      }}
                    >
                      Manage permissions
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading ? <p className="px-3 py-4 text-sm text-[#71717a]"><Loader2 className="inline h-4 w-4 animate-spin" /> Loading</p> : null}
      </div>
      {selected ? (
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold">Manage permissions · {selected.name}</h2>
          <select className="tv-input h-9 text-sm" value={role} onChange={(e) => setRole(e.target.value as StaffRole)} aria-label="Employee role">
            {STAFF_ROLES.map((item) => <option key={item} value={item}>{roleLabel(item)}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} />
            Customize permissions
          </label>
          {useCustom ? (
            <div className="grid gap-1 sm:grid-cols-2">
              {ADMIN_PERMISSIONS.map((permission) => (
                <label key={permission} className="flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={custom.includes(permission)}
                    onChange={(e) => setCustom((current) => e.target.checked ? [...current, permission] : current.filter((item) => item !== permission))}
                  />
                  {permissionLabel(permission)}
                </label>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="tv-btn-secondary h-9 px-3 text-[13px]"
              onClick={() => {
                void invokeTeam({ action: 'update_permissions', targetEmail: selected.email, role, permissions: custom, useCustom })
                  .then(() => {
                    setSelected(null);
                    return load();
                  })
                  .catch((e) => setError(e instanceof Error ? e.message : 'Could not update permissions'));
              }}
            >
              Save permissions
            </button>
            {selected.status === 'Invited' ? (
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setPending('activate')}>Activate access</button>
            ) : selected.status === 'Suspended' || selected.status === 'Revoked' ? (
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setPending('restore')}>Restore access</button>
            ) : (
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setPending('suspend')}>Suspend access</button>
            )}
            <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setPending('revoke')}>Revoke access</button>
          </div>
        </section>
      ) : null}
      <section className="rounded-lg border border-[#e5e7eb] bg-white p-4">
        <h2 className="text-sm font-semibold">Audit history</h2>
        <div className="mt-2 space-y-1 text-sm">
          {audit.map((row, index) => (
            <p key={`${row.created_at}-${index}`}>{String(row.created_at).slice(0, 10)} · {row.action.split('_').join(' ')}{row.target_email ? ` · ${row.target_email}` : ''}</p>
          ))}
          {audit.length === 0 ? <p className="text-[#71717a]">No sensitive actions recorded yet.</p> : null}
        </div>
      </section>
      <ConfirmDialog
        open={pending != null}
        title={pending === 'activate' ? 'Activate this employee?' : pending === 'restore' ? 'Restore this employee?' : pending === 'revoke' ? 'Revoke this employee?' : 'Suspend this employee?'}
        description="This changes Admin access only. The account record is kept."
        confirmLabel="Confirm"
        destructive={pending !== 'restore' && pending !== 'activate'}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending || !selected) return;
          void invokeTeam({ action: pending, targetEmail: selected.email })
            .then(() => {
              setPending(null);
              setSelected(null);
              return load();
            })
            .catch((e) => setError(e instanceof Error ? e.message : 'Could not update access'));
        }}
      />
    </div>
  );
}
