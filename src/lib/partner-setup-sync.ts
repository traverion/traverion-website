/** Same-browser notice that setup progress was saved. The database row is the source of truth. */

export const PARTNER_SETUP_CHANNEL = 'traverion-partner-setup-v1';
const PING_KEY = 'traverion-partner-setup-ping';

export type PartnerSetupSaved = {
  userId: string;
  screen: string | null;
  updatedAt: string;
};

function isDetail(value: unknown): value is PartnerSetupSaved {
  if (!value || typeof value !== 'object') return false;
  const row = value as { userId?: unknown; screen?: unknown; updatedAt?: unknown };
  return typeof row.userId === 'string' && typeof row.updatedAt === 'string' && (row.screen === null || typeof row.screen === 'string');
}

export function publishPartnerSetupSaved(detail: PartnerSetupSaved) {
  if (typeof window === 'undefined') return;
  try {
    const channel = new BroadcastChannel(PARTNER_SETUP_CHANNEL);
    channel.postMessage(detail);
    channel.close();
  } catch {
    /* This browser has no BroadcastChannel. The storage ping still reaches other tabs. */
  }
  try {
    localStorage.setItem(PING_KEY, JSON.stringify({ ...detail, nonce: Date.now() }));
  } catch {
    /* Private mode can refuse storage. The other tab still refetches when it is opened. */
  }
}

export function subscribePartnerSetupSaved(onSaved: (detail: PartnerSetupSaved) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(PARTNER_SETUP_CHANNEL);
    channel.onmessage = (event) => {
      if (isDetail(event.data)) onSaved(event.data);
    };
  } catch {
    channel = null;
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== PING_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as unknown;
      if (isDetail(parsed)) onSaved(parsed);
    } catch {
      /* Ignore a malformed ping. */
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    channel?.close();
    window.removeEventListener('storage', onStorage);
  };
}
