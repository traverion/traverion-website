/**
 * Decisions for the supplier payout-account reset.
 * Stripe I/O and the archive procedure stay in the edge function.
 * Nothing here accepts or returns a secret.
 */

const ACCOUNT_ID = /^acct_[A-Za-z0-9]+$/;
const SUPPLIER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ResetRequest = {
  supplierId?: unknown;
  stripeAccountId?: unknown;
  reason?: unknown;
  confirmReset?: unknown;
};

export type ResetSafety = {
  archive_blocker: string | null;
  bookings: number;
  transfers: number;
  bank_payouts: number;
  payout_periods: number;
  earning_items: number;
  ledger_entries: number;
  active_holds: number;
  open_payout_exceptions: number;
  recovery_minor: number;
};

export type BalanceSnapshot = {
  available?: { amount?: number | null; currency?: string | null }[] | null;
  pending?: { amount?: number | null; currency?: string | null }[] | null;
  instant_available?: { amount?: number | null }[] | null;
  connect_reserved?: { amount?: number | null }[] | null;
};

export function resetRequestDecision(body: ResetRequest):
  | { action: 'preflight' | 'execute'; supplierId: string; stripeAccountId: string; reason: string }
  | { action: 'block'; blocker: string } {
  const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
  const stripeAccountId = typeof body.stripeAccountId === 'string' ? body.stripeAccountId.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!SUPPLIER_ID.test(supplierId)) return { action: 'block', blocker: 'supplier_id_required' };
  if (!ACCOUNT_ID.test(stripeAccountId)) return { action: 'block', blocker: 'stripe_account_id_required' };
  if (reason.length < 8) return { action: 'block', blocker: 'reset_reason_required' };
  return {
    action: body.confirmReset === true ? 'execute' : 'preflight',
    supplierId,
    stripeAccountId,
    reason,
  };
}

export function supplierAccountMatches(input: {
  profileId: string | null;
  profileStripeAccountId: string | null;
  requestedSupplierId: string;
  requestedStripeAccountId: string;
}): { ok: true } | { ok: false; blocker: string } {
  if (!input.profileId || input.profileId !== input.requestedSupplierId) {
    return { ok: false, blocker: 'supplier_not_found' };
  }
  const stored = (input.profileStripeAccountId ?? '').trim();
  if (!stored || stored !== input.requestedStripeAccountId) {
    return { ok: false, blocker: 'supplier_stripe_account_mismatch' };
  }
  return { ok: true };
}

export function resetSafetyDecision(safety: ResetSafety): { ok: true } | { ok: false; blocker: string } {
  if (safety.archive_blocker) return { ok: false, blocker: safety.archive_blocker };
  const counts: [keyof ResetSafety, string][] = [
    ['bookings', 'bookings_present'],
    ['transfers', 'transfer_attempts_present'],
    ['bank_payouts', 'bank_payouts_present'],
    ['payout_periods', 'payout_periods_present'],
    ['earning_items', 'earning_items_present'],
    ['ledger_entries', 'ledger_entries_present'],
    ['active_holds', 'financial_holds_present'],
    ['open_payout_exceptions', 'payout_exceptions_present'],
    ['recovery_minor', 'outstanding_recovery_present'],
  ];
  for (const [key, blocker] of counts) {
    if (Number(safety[key]) !== 0) return { ok: false, blocker };
  }
  return { ok: true };
}

function amountsConfirmedZero(rows: { amount?: number | null }[] | null | undefined): boolean | null {
  if (!Array.isArray(rows)) return null;
  return rows.every((row) => Number(row?.amount ?? Number.NaN) === 0);
}

export function balanceDecision(balance: BalanceSnapshot | null):
  | { ok: true; availableMinor: number; pendingMinor: number }
  | { ok: false; blocker: string; availableMinor: number | null; pendingMinor: number | null } {
  const available = amountsConfirmedZero(balance?.available);
  const pending = amountsConfirmedZero(balance?.pending);
  if (available === null || pending === null) {
    return { ok: false, blocker: 'balance_unconfirmed', availableMinor: null, pendingMinor: null };
  }
  const availableMinor = (balance?.available ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const pendingMinor = (balance?.pending ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  if (!available) {
    return { ok: false, blocker: 'available_balance_not_zero', availableMinor, pendingMinor };
  }
  if (!pending) {
    return { ok: false, blocker: 'pending_balance_not_zero', availableMinor, pendingMinor };
  }
  const instant = amountsConfirmedZero(balance?.instant_available);
  if (instant === false) {
    return { ok: false, blocker: 'instant_available_balance_not_zero', availableMinor, pendingMinor };
  }
  const reserved = amountsConfirmedZero(balance?.connect_reserved);
  if (reserved === false) {
    return { ok: false, blocker: 'connect_reserved_balance_not_zero', availableMinor, pendingMinor };
  }
  return { ok: true, availableMinor, pendingMinor };
}

export function closePlan(account: {
  id?: string | null;
  closed?: boolean | null;
  livemode?: boolean | null;
  applied_configurations?: unknown;
}, expectedAccountId: string):
  | { action: 'skip'; reason: 'already_closed' }
  | { action: 'close'; configurations: string[] }
  | { action: 'block'; blocker: string } {
  if ((account.id ?? '').trim() !== expectedAccountId) {
    return { action: 'block', blocker: 'stripe_account_mismatch' };
  }
  if (account.livemode === false) return { action: 'block', blocker: 'stripe_account_not_live' };
  if (account.closed === true) return { action: 'skip', reason: 'already_closed' };
  if (!Array.isArray(account.applied_configurations) || account.applied_configurations.length === 0) {
    return { action: 'block', blocker: 'stripe_configurations_unconfirmed' };
  }
  const configurations = account.applied_configurations.filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0
  ).map((item) => item.trim());
  if (configurations.length !== account.applied_configurations.length) {
    return { action: 'block', blocker: 'stripe_configurations_unconfirmed' };
  }
  return { action: 'close', configurations };
}

export function closureConfirmed(account: { id?: string | null; closed?: boolean | null }, expectedAccountId: string): boolean {
  return (account.id ?? '').trim() === expectedAccountId && account.closed === true;
}

export function publicStripeFailure(payload: unknown): { code: string; message: string } {
  const error = payload && typeof payload === 'object'
    ? (payload as { error?: { code?: unknown; message?: unknown } }).error
    : undefined;
  const code = String(error?.code ?? 'stripe_error').replace(/[^a-z0-9_]/gi, '').slice(0, 80) || 'stripe_error';
  const message = String(error?.message ?? 'Stripe request failed')
    .replace(/sk_(live|test)_[A-Za-z0-9]+/g, '[redacted]')
    .replace(/rk_(live|test)_[A-Za-z0-9]+/g, '[redacted]')
    .slice(0, 180);
  return { code, message };
}
