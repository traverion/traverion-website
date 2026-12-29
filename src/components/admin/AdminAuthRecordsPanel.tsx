import { useCallback, useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import { supabase } from '../../lib/supabase';
import { roleLabel } from '../../lib/admin-team';

type RecordRow = {
  email: string | null;
  account_type: string;
  permissions: string;
  status: string;
  last_sign_in_at: string | null;
  technical_id: string | null;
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
  if (error) throw new Error(error.message || 'Could not load authentication records');
  if (!data) throw new Error('Could not load authentication records');
  return data;
}

export default function AdminAuthRecordsPanel() {
  const [items, setItems] = useState<RecordRow[]>([]);
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [technical, setTechnical] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await invokeTeam<{ items: RecordRow[] }>({
        action: 'auth_records',
        query,
        includeArchived,
        includeTechnical: technical,
      });
      setItems(payload.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load authentication records');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [query, includeArchived, technical]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Authentication records</h1>
        <p className="text-sm text-[#52525b]">Account type and administrative permissions are listed separately.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
          <input
            className="tv-input h-9 w-full pl-9 text-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search email or account type"
            aria-label="Search authentication records"
          />
        </label>
        <label className="flex items-center gap-2 text-[13px] text-[#52525b]">
          <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
          Show archived accounts
        </label>
        <label className="flex items-center gap-2 text-[13px] text-[#52525b]">
          <input type="checkbox" checked={technical} onChange={(e) => setTechnical(e.target.checked)} />
          Technical details
        </label>
      </div>
      {error ? <NoticeCallout title="Could not load authentication records" tone="danger">{error}</NoticeCallout> : null}
      <div className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
        <table className="min-w-full text-left text-[13px]">
          <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
            <tr>
              <th className="px-3 py-2 font-medium">Account</th>
              <th className="px-3 py-2 font-medium">Account type</th>
              <th className="px-3 py-2 font-medium">Administrative permissions</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Last sign-in</th>
              {technical ? <th className="px-3 py-2 font-medium">Record</th> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={`${row.email}-${row.account_type}`} className="border-b border-[#f4f4f5]">
                <td className="px-3 py-2">{row.email || 'No email'}</td>
                <td className="px-3 py-2">{row.account_type}</td>
                <td className="px-3 py-2">{row.permissions === 'None' || row.permissions === 'Owner' ? row.permissions : roleLabel(row.permissions)}</td>
                <td className="px-3 py-2">{row.status}</td>
                <td className="px-3 py-2">{row.last_sign_in_at ? String(row.last_sign_in_at).slice(0, 10) : '—'}</td>
                {technical ? <td className="px-3 py-2 font-mono text-[12px]">{row.technical_id}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
        {loading ? <p className="px-3 py-4 text-sm text-[#71717a]"><Loader2 className="inline h-4 w-4 animate-spin" /> Loading</p> : null}
        {!loading && items.length === 0 ? <p className="px-3 py-8 text-center text-sm text-[#71717a]">No authentication records match.</p> : null}
      </div>
    </div>
  );
}
