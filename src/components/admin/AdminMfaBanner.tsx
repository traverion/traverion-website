import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export default function AdminMfaBanner() {
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.mfa.listFactors().then(({ data }) => {
      setEnrolled((data?.totp ?? []).some((factor) => factor.status === 'verified'));
    });
  }, []);

  if (enrolled !== false) return null;

  return (
    <div className="mb-4 rounded-lg border border-[#e5e7eb] bg-white px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>Privileged Admin access uses a second sign-in step. Set it up when you are ready. Your current access stays available during rollout.</p>
        <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" onClick={() => setOpen((value) => !value)}>
          Set up authenticator
        </button>
      </div>
      {open ? (
        <div className="mt-3 space-y-2">
          {!qr ? (
            <button
              type="button"
              className="tv-btn-secondary h-8 px-3 text-[13px]"
              onClick={() => {
                if (!supabase) return;
                void supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Traverion Admin' }).then(({ data, error }) => {
                  if (error || !data) {
                    setMessage('Could not start authenticator setup.');
                    return;
                  }
                  setFactorId(data.id);
                  setQr(data.totp.qr_code);
                });
              }}
            >
              Show authenticator code
            </button>
          ) : (
            <>
              <img src={qr} alt="Authenticator setup" className="h-36 w-36" />
              <input className="tv-input h-9 text-sm" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" aria-label="Authenticator code" />
              <button
                type="button"
                className="tv-btn-secondary h-8 px-3 text-[13px]"
                onClick={() => {
                  if (!supabase || !factorId) return;
                  void supabase.auth.mfa.challenge({ factorId }).then(async ({ data, error }) => {
                    if (error || !data) {
                      setMessage('Could not check the code.');
                      return;
                    }
                    const verified = await supabase!.auth.mfa.verify({ factorId, challengeId: data.id, code });
                    if (verified.error) setMessage('That code was not accepted.');
                    else {
                      setEnrolled(true);
                      setMessage(null);
                    }
                  });
                }}
              >
                Confirm authenticator
              </button>
            </>
          )}
          {message ? <p className="text-[#b91c1c]">{message}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
