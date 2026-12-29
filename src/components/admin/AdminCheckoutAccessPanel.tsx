import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import NoticeCallout from '../NoticeCallout';

type CheckoutMode = 'closed' | 'restricted' | 'public';

type AllowlistRow = {
  user_id: string;
  email: string | null;
  note: string | null;
  created_at: string;
};

type CheckoutPayload = {
  mode: CheckoutMode;
  allowlist: AllowlistRow[];
};

function modeLabel(mode: CheckoutMode): string {
  if (mode === 'public') return 'Public';
  if (mode === 'restricted') return 'Restricted';
  return 'Closed';
}

export default function AdminCheckoutAccessPanel() {
  const [payload, setPayload] = useState<CheckoutPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [allowEmail, setAllowEmail] = useState('');
  const [allowNote, setAllowNote] = useState('');

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<CheckoutPayload>({ action: 'traveler_checkout_get' });
      setPayload({
        mode: data.mode === 'public' || data.mode === 'restricted' ? data.mode : 'closed',
        allowlist: Array.isArray(data.allowlist) ? data.allowlist : [],
      });
    } catch (e) {
      setPayload(null);
      setError(e instanceof Error ? e.message : 'Could not load checkout access');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setMode = async (mode: CheckoutMode) => {
    const expected = mode === 'public' ? 'OPEN PUBLIC CHECKOUT' : 'CONFIRM';
    if (confirmText.trim().toUpperCase() !== expected) {
      setNotice(`Type ${expected} to set checkout to ${modeLabel(mode)}.`);
      return;
    }
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'traveler_checkout_set',
        checkoutMode: mode,
        checkoutConfirm: confirmText.trim(),
      });
      setConfirmText('');
      setNotice(`Checkout is now ${modeLabel(mode)}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update checkout access');
    } finally {
      setBusy(false);
    }
  };

  const addAllowlist = async () => {
    const email = allowEmail.trim().toLowerCase();
    if (!email) {
      setNotice('Enter the traveler email to authorize.');
      return;
    }
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'traveler_checkout_allowlist_add',
        checkoutEmail: email,
        checkoutNote: allowNote.trim() || undefined,
      });
      setAllowEmail('');
      setAllowNote('');
      setNotice('Traveler added to the restricted checkout allowlist.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add traveler');
    } finally {
      setBusy(false);
    }
  };

  const removeAllowlist = async (userId: string) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'traveler_checkout_allowlist_remove',
        checkoutUserId: userId,
      });
      setNotice('Traveler removed from the restricted checkout allowlist.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove traveler');
    } finally {
      setBusy(false);
    }
  };

  const mode = payload?.mode ?? 'closed';

  return (
    <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#18181b]">Traveler checkout</h2>
        <button type="button" onClick={() => void load()} disabled={loading} className="text-[13px] font-medium text-[#073b83]">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
        </button>
      </div>
      {error ? <div className="mt-2"><NoticeCallout tone="danger" title="Checkout access">{error}</NoticeCallout></div> : null}
      {notice ? <div className="mt-2"><NoticeCallout tone="info" title="Checkout access">{notice}</NoticeCallout></div> : null}
      <p className="mt-2 text-[13px] text-[#52525b]">
        Current checkout status: <span className="font-medium text-[#18181b]">{payload ? modeLabel(mode) : loading ? 'Loading…' : 'Unavailable'}</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {(['closed', 'restricted', 'public'] as CheckoutMode[]).map((next) => (
          <button
            key={next}
            type="button"
            onClick={() => void setMode(next)}
            disabled={busy || loading || mode === next}
            className={`h-8 rounded-md px-2.5 text-[13px] ${mode === next ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'} disabled:opacity-50`}
          >
            {modeLabel(next)}
          </button>
        ))}
      </div>
      <label className="mt-2 block max-w-md">
        <span className="text-[12px] text-[#71717a]">Type CONFIRM for Closed or Restricted. Type OPEN PUBLIC CHECKOUT for Public.</span>
        <input className="tv-input mt-1 w-full text-sm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
      </label>
      {mode === 'restricted' ? (
        <div className="mt-3 border-t border-[#f4f4f5] pt-3">
          <h3 className="text-[13px] font-medium">Traveler email allowlist</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            <input className="tv-input min-w-[12rem] flex-1 text-sm" type="email" placeholder="Traveler email" value={allowEmail} onChange={(e) => setAllowEmail(e.target.value)} />
            <input className="tv-input min-w-[10rem] flex-1 text-sm" placeholder="Note" value={allowNote} onChange={(e) => setAllowNote(e.target.value)} />
            <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={busy} onClick={() => void addAllowlist()}>Add traveler</button>
          </div>
          <ul className="mt-2 space-y-1">
            {(payload?.allowlist ?? []).map((row) => (
              <li key={row.user_id} className="flex items-center justify-between gap-2 text-[13px]">
                <span>{row.email || 'Authorized traveler'}</span>
                <button type="button" className="text-[#073b83]" disabled={busy} onClick={() => void removeAllowlist(row.user_id)}>Remove</button>
              </li>
            ))}
            {payload && payload.allowlist.length === 0 ? <li className="text-[13px] text-[#71717a]">No authorized travelers yet.</li> : null}
          </ul>
        </div>
      ) : (
        <p className="sr-only">Traveler email allowlist</p>
      )}
    </section>
  );
}
