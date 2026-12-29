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
  action?: unknown;
  eventId?: unknown;
  confirmReconcile?: unknown;
  manualAttestation?: unknown;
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

const EVENT_ID = /^evt_[A-Za-z0-9]+$/;

export function resetRequestDecision(body: ResetRequest):
  | {
    action: 'preflight' | 'execute' | 'reconcile_closed' | 'inspect_evidence';
    supplierId: string;
    stripeAccountId: string;
    reason: string;
    eventId: string | null;
  }
  | { action: 'block'; blocker: string } {
  const supplierId = typeof body.supplierId === 'string' ? body.supplierId.trim() : '';
  const stripeAccountId = typeof body.stripeAccountId === 'string' ? body.stripeAccountId.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const requested = typeof body.action === 'string' ? body.action.trim() : '';
  const eventId = typeof body.eventId === 'string' && EVENT_ID.test(body.eventId.trim()) ? body.eventId.trim() : null;
  if (!SUPPLIER_ID.test(supplierId)) return { action: 'block', blocker: 'supplier_id_required' };
  if (!ACCOUNT_ID.test(stripeAccountId)) return { action: 'block', blocker: 'stripe_account_id_required' };
  if (requested === 'inspect_evidence') {
    if (!eventId) return { action: 'block', blocker: 'closure_event_id_required' };
    return { action: 'inspect_evidence', supplierId, stripeAccountId, reason, eventId };
  }
  if (reason.length < 8) return { action: 'block', blocker: 'reset_reason_required' };
  if (requested === 'reconcile_closed') {
    if (body.confirmReconcile !== true) return { action: 'block', blocker: 'reconcile_confirmation_required' };
    return { action: 'reconcile_closed', supplierId, stripeAccountId, reason, eventId };
  }
  return {
    action: body.confirmReset === true ? 'execute' : 'preflight',
    supplierId,
    stripeAccountId,
    reason,
    eventId,
  };
}

/** A closed flag or a failed balance read is not a zero-balance proof. */
export function balanceFailureIsZeroProof(code: string | null, closed: boolean): boolean {
  void code;
  void closed;
  return false;
}

export function resetPreflightOk(input: { safetyOk: boolean; planBlocked: boolean; balanceOk: boolean }): boolean {
  return input.safetyOk && !input.planBlocked && input.balanceOk;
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

export type ClosureEventFacts = {
  id: string | null;
  type: string | null;
  livemode: boolean | null;
  created: string | null;
  relatedAccountId: string | null;
  balances: BalanceSnapshot | null;
};

export type BalanceProbe = {
  source: string;
  accountId: string | null;
  retrievedAt: string | null;
  requestId: string | null;
  errorCode: string | null;
  balance: BalanceSnapshot | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function balanceSnapshotFrom(value: unknown): BalanceSnapshot | null {
  const record = asRecord(value);
  if (!record) return null;
  if (!Array.isArray(record.available) || !Array.isArray(record.pending)) return null;
  return {
    available: record.available as BalanceSnapshot['available'],
    pending: record.pending as BalanceSnapshot['pending'],
    instant_available: Array.isArray(record.instant_available)
      ? record.instant_available as BalanceSnapshot['instant_available']
      : null,
    connect_reserved: Array.isArray(record.connect_reserved)
      ? record.connect_reserved as BalanceSnapshot['connect_reserved']
      : null,
  };
}

function findBalance(value: unknown, depth = 0): BalanceSnapshot | null {
  if (depth > 6) return null;
  const direct = balanceSnapshotFrom(value);
  if (direct) return direct;
  const record = asRecord(value);
  if (!record) return null;
  for (const child of Object.values(record)) {
    const found = findBalance(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function relatedAccountId(payload: Record<string, unknown>): string | null {
  const related = asRecord(payload.related_object);
  const relatedId = typeof related?.id === 'string' ? related.id.trim() : '';
  if (relatedId.startsWith('acct_')) return relatedId;
  const account = typeof payload.account === 'string' ? payload.account.trim() : '';
  if (account.startsWith('acct_')) return account;
  const data = asRecord(payload.data);
  const object = asRecord(data?.object);
  const objectId = typeof object?.id === 'string' ? object.id.trim() : '';
  return objectId.startsWith('acct_') ? objectId : null;
}

export function closureEventFacts(payload: unknown): ClosureEventFacts {
  const record = asRecord(payload) ?? {};
  const created = record.created;
  return {
    id: typeof record.id === 'string' ? record.id : null,
    type: typeof record.type === 'string' ? record.type : null,
    livemode: typeof record.livemode === 'boolean' ? record.livemode : null,
    created: typeof created === 'string'
      ? created
      : typeof created === 'number' && created > 0
        ? new Date(created * 1000).toISOString()
        : null,
    relatedAccountId: relatedAccountId(record),
    balances: findBalance(record),
  };
}

function coversClosure(retrievedAt: string | null, closureAt: string | null): boolean {
  if (!retrievedAt || !closureAt) return false;
  const retrieved = Date.parse(retrievedAt);
  const closure = Date.parse(closureAt);
  return Number.isFinite(retrieved) && Number.isFinite(closure) && retrieved <= closure;
}

export function historicalZeroBalanceEvidence(input: {
  expectedAccountId: string;
  expectedEventId: string;
  event: ClosureEventFacts;
  probes: BalanceProbe[];
}): { sufficient: boolean; missing: string[]; acceptedSource: string | null } {
  const missing: string[] = [];
  if (input.event.id !== input.expectedEventId) missing.push('closure_event_mismatch');
  if (input.event.type !== 'v2.core.account.closed') missing.push('closure_event_type');
  if (input.event.relatedAccountId !== input.expectedAccountId) missing.push('closure_event_account');
  if (input.event.livemode !== true) missing.push('closure_event_livemode');
  if (!input.event.created) missing.push('closure_event_timestamp');
  if (input.event.balances) {
    const embedded = balanceDecision(input.event.balances);
    if (!embedded.ok) {
      missing.push(embedded.blocker);
      return { sufficient: false, missing, acceptedSource: null };
    }
    return { sufficient: missing.length === 0, missing, acceptedSource: missing.length === 0 ? 'closure_event' : null };
  }
  const accepted = input.probes.find((probe) => (
    probe.accountId === input.expectedAccountId
    && Boolean(probe.requestId)
    && coversClosure(probe.retrievedAt, input.event.created)
    && balanceDecision(probe.balance).ok
  ));
  if (!accepted) missing.push('explicit_zero_available_and_pending');
  return {
    sufficient: missing.length === 0,
    missing,
    acceptedSource: accepted ? accepted.source : null,
  };
}

export function manualClosureAttestation(input: {
  administrator: boolean;
  supportReference: string;
  accountId: string;
  expectedAccountId: string;
  zeroAvailableConfirmed: boolean;
  zeroPendingConfirmed: boolean;
}): { ok: true } | { ok: false; missing: string[] } {
  const missing: string[] = [];
  if (!input.administrator) missing.push('administrator_approval');
  if (input.supportReference.trim().length < 6) missing.push('stripe_support_reference');
  if (input.accountId !== input.expectedAccountId) missing.push('attestation_account');
  if (input.zeroAvailableConfirmed !== true) missing.push('stripe_confirmed_zero_available');
  if (input.zeroPendingConfirmed !== true) missing.push('stripe_confirmed_zero_pending');
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

export function reconcileClosedDecision(input: {
  accountId: string | null;
  expectedAccountId: string;
  closed: boolean | null;
  livemode: boolean | null;
  alreadyReconciled: boolean;
}): { action: 'apply' | 'already_applied' } | { action: 'block'; blocker: string } {
  if ((input.accountId ?? '').trim() !== input.expectedAccountId) {
    return { action: 'block', blocker: 'stripe_account_mismatch' };
  }
  if (input.livemode === false) return { action: 'block', blocker: 'stripe_account_not_live' };
  if (input.closed !== true) return { action: 'block', blocker: 'stripe_account_not_closed' };
  return { action: input.alreadyReconciled ? 'already_applied' : 'apply' };
}

export function resetRecoveryDecision(input: {
  archived: boolean;
  stripeClosed: boolean;
  evidenceSufficient: boolean;
  safetyOk: boolean;
  safetyBlocker: string | null;
  openRuns: number;
}): { action: 'complete' | 'archive' | 'close_then_archive' | 'wait_for_evidence' | 'stop'; blocker: string | null } {
  if (input.openRuns > 0) return { action: 'stop', blocker: 'reset_in_progress' };
  if (input.archived) return { action: 'complete', blocker: null };
  if (!input.safetyOk) return { action: 'stop', blocker: input.safetyBlocker ?? 'financial_safety_unconfirmed' };
  if (!input.stripeClosed) return { action: 'close_then_archive', blocker: null };
  if (!input.evidenceSufficient) return { action: 'wait_for_evidence', blocker: 'explicit_zero_available_and_pending' };
  return { action: 'archive', blocker: null };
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
