import { useState } from 'react';
import { X } from 'lucide-react';
import type { PartnerOnboardingPresence } from '../../lib/supplier-onboarding-progress';
import { navigateSupplierUrl } from '../../lib/supplierPortalNavigation';

function dismissKey(userId: string, kind: 'setup' | 'pending') {
  return `traverion_partner_setup_reminder_${kind}_${userId}`;
}

/** Compact reminder shown once per browser session when the partner opens the dashboard. */
export default function PartnerSetupReminder({
  userId,
  presence,
}: {
  userId: string;
  presence: Exclude<PartnerOnboardingPresence, { kind: 'clear' }>;
}) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(dismissKey(userId, presence.kind)) === '1';
    } catch {
      return false;
    }
  });
  if (dismissed) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem(dismissKey(userId, presence.kind), '1');
    } catch {
      /* The card on Home remains. */
    }
    setDismissed(true);
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-40 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-[0_8px_24px_rgba(15,23,42,0.12)]"
      role="status"
      data-setup-reminder={presence.kind}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-ink">
            {presence.kind === 'setup' ? 'Finish account setup' : presence.title}
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
            {presence.kind === 'setup'
              ? `Step ${presence.progress.index} of ${presence.progress.total} · ${presence.progress.title}`
              : presence.detail}
          </p>
          {presence.kind === 'setup' ? (
            <button
              type="button"
              className="tv-btn-primary mt-3 min-h-10 px-3 text-[13px]"
              onClick={() => navigateSupplierUrl(presence.href)}
            >
              Continue setup
            </button>
          ) : null}
        </div>
        <button type="button" className="tv-btn-ghost h-8 w-8 shrink-0 px-0" onClick={dismiss} aria-label="Dismiss verification reminder">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
