import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export default function AdminMfaChallenge({ onVerified }: { onVerified: () => void }) {
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.mfa.listFactors().then(({ data }) => {
      const verified = (data?.totp ?? []).find((factor) => factor.status === 'verified');
      setFactorId(verified?.id ?? null);
      if (!verified) setMessage('Set up an authenticator before continuing.');
    });
  }, []);

  return (
    <div className="min-h-screen bg-paper flex items-center justify-center p-4">
      <div className="tv-card w-full max-w-md p-8">
        <h1 className="text-xl font-semibold text-ink mb-2">Authenticator required</h1>
        <p className="text-ink-muted text-sm mb-4">
          Enter the 6-digit code from your authenticator app to continue to Admin.
        </p>
        <input
          className="tv-input h-10 text-sm w-full"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="6-digit code"
          aria-label="Authenticator code"
        />
        <button
          type="button"
          className="tv-btn-secondary mt-3 h-9 px-3 text-[13px]"
          disabled={busy || !factorId}
          onClick={() => {
            if (!supabase || !factorId) return;
            setBusy(true);
            setMessage(null);
            void supabase.auth.mfa.challenge({ factorId }).then(async ({ data, error }) => {
              if (error || !data) {
                setBusy(false);
                setMessage('Could not start the authenticator check.');
                return;
              }
              const verified = await supabase!.auth.mfa.verify({ factorId, challengeId: data.id, code });
              setBusy(false);
              if (verified.error) setMessage('That code was not accepted.');
              else onVerified();
            });
          }}
        >
          Confirm authenticator
        </button>
        {message ? <p className="mt-3 text-sm text-[#b91c1c]">{message}</p> : null}
      </div>
    </div>
  );
}
