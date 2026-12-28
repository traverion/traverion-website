import { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock, RefreshCw } from 'lucide-react';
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
    <div className="tv-card p-4 sm:p-5 space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-finland/10 flex items-center justify-center shrink-0">
          <Lock className="w-4 h-4 text-finland" aria-hidden />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-lg text-ink tracking-tight">Traveler checkout</h2>
          <p className="text-sm text-ink-muted mt-1 leading-relaxed">
            Closed blocks every payment. Restricted allows only authorized travelers. Public opens
            checkout to signed-in travelers. Product publication stays independent of this control.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || !isSupabaseConfigured()}
          className="tv-btn-secondary text-sm inline-flex items-center gap-2 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <RefreshCw className="w-4 h-4" aria-hidden />}
          Refresh
        </button>
      </div>

      {error ? <NoticeCallout tone="danger" title="Checkout access">{error}</NoticeCallout> : null}
      {notice ? <NoticeCallout tone="info" title="Checkout access">{notice}</NoticeCallout> : null}

      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
          Current checkout status
        </p>
        <p className="mt-1 text-sm text-ink">
          <span className="font-medium">{payload ? modeLabel(mode) : loading ? 'Loading…' : 'Unavailable'}</span>
        </p>
        <div className="mt-3 flex flex-wrap gap-2" role="list" aria-label="Checkout statuses">
          {(['closed', 'restricted', 'public'] as CheckoutMode[]).map((next) => (
            <span
              key={next}
              role="listitem"
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                payload && mode === next
                  ? 'border-finland bg-[#f0f4fa] text-finland'
                  : 'border-black/10 bg-white text-ink-muted'
              }`}
            >
              {modeLabel(next)}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['closed', 'restricted', 'public'] as CheckoutMode[]).map((next) => (
          <button
            key={next}
            type="button"
            onClick={() => void setMode(next)}
            disabled={busy || loading || mode === next}
            className="tv-btn-secondary text-sm disabled:opacity-50"
          >
            Set {modeLabel(next)}
          </button>
        ))}
      </div>

      <label className="block max-w-md">
        <span className="text-xs font-medium text-ink-muted">
          Type CONFIRM for Closed or Restricted. Type OPEN PUBLIC CHECKOUT for Public.
        </span>
        <input
          type="text"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          className="tv-input mt-1 w-full text-sm"
          autoComplete="off"
        />
      </label>

      <div className="border-t border-black/5 pt-4 space-y-3">
        <h3 className="text-sm font-medium text-ink">Traveler email allowlist</h3>
        <div className="flex flex-wrap gap-2 items-end">
          <label className="block min-w-[14rem] flex-1">
            <span className="text-xs font-medium text-ink-muted">Traveler email</span>
            <input
              type="email"
              value={allowEmail}
              onChange={(e) => setAllowEmail(e.target.value)}
              className="tv-input mt-1 w-full text-sm"
            />
          </label>
          <label className="block min-w-[12rem] flex-1">
            <span className="text-xs font-medium text-ink-muted">Note</span>
            <input
              type="text"
              value={allowNote}
              onChange={(e) => setAllowNote(e.target.value)}
              className="tv-input mt-1 w-full text-sm"
            />
          </label>
          <button
            type="button"
            onClick={() => void addAllowlist()}
            disabled={busy}
            className="tv-btn-secondary text-sm disabled:opacity-50"
          >
            Add traveler
          </button>
        </div>
        {payload?.allowlist.length ? (
          <ul className="space-y-2">
            {payload.allowlist.map((row) => (
              <li key={row.user_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-mono text-ink">{row.email || row.user_id}</span>
                <button
                  type="button"
                  onClick={() => void removeAllowlist(row.user_id)}
                  disabled={busy}
                  className="tv-btn-secondary text-sm disabled:opacity-50"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">No authorized travelers yet.</p>
        )}
      </div>
    </div>
  );
}
