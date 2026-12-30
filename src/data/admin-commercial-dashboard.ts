import { invokeAdminEdgeFunction } from '../lib/adminEdgeFunction';
import { supabase } from '../lib/supabase';

export type CommercialSupplierRow = {
  id: string;
  display_name: string | null;
  company_legal_name?: string | null;
  email: string | null;
  business_id: string | null;
  payout_threshold_min: number | null;
  verification_status?: string | null;
  payout_verification_status?: string | null;
  connect_onboarding_status?: string | null;
  connect_payouts_enabled?: boolean | null;
  connect_account_livemode?: boolean | null;
  connect_details_submitted?: boolean | null;
  connect_disabled_reason?: string | null;
  connect_account_closed_at?: string | null;
  connect_requirements_currently_due?: unknown;
  connect_requirements_past_due?: unknown;
  stripe_transfers_status?: string | null;
  stripe_connected_account_id?: string | null;
  archived_at?: string | null;
  suspended_at?: string | null;
  payout_iban_last4?: string | null;
  has_connect_account?: boolean;
  plan_code: string | null;
  commission_bps: number | null;
  payout_cadence: string | null;
  outstanding_minor: number | null;
  currency: string;
};

export type CommercialPeriodRow = {
  id: string;
  supplier_id: string;
  currency: string;
  cadence: string;
  period_key: string;
  period_start: string;
  period_end: string;
  scheduled_for: string;
  status: string;
  amount_minor: number;
  item_count: number;
  created_at: string;
  paid_at: string | null;
  paid_via?: string | null;
  note: string | null;
  connect_lifecycle?: string | null;
};

export type CommercialExceptionRow = {
  id: string;
  supplier_id: string | null;
  payout_period_id: string | null;
  reason_code: string;
  detail: string | null;
  status: string;
  created_at: string;
};

export type CommercialPrepareRunRow = {
  id: string;
  triggered_by: string;
  trigger_note: string | null;
  ok: boolean;
  error_message: string | null;
  created_at: string;
  result: Record<string, unknown> | null;
};

export type CommercialEarningRow = {
  booking_id: string;
  supplier_id: string;
  currency: string;
  amount_minor: number;
  status: string;
};

export type CommercialRuntimeStatus = {
  checkoutMode: 'closed' | 'restricted' | 'public' | null;
  payoutExecutionEnabled: boolean | null;
  connectTransfersEnabled: boolean | null;
  autoPrepareEnabled: boolean | null;
  pilotPrepareEnabled: boolean | null;
  holdHours: number | null;
};

export type CommercialAuditRow = {
  id: string;
  action: string;
  reason: string | null;
  created_at: string;
  supplier_id?: string | null;
  booking_id?: string | null;
};

type DirectoryItem = {
  id: string;
  display_name: string | null;
  email?: string | null;
  connect_account_livemode?: boolean | null;
  has_connect_account?: boolean;
};

async function loadRuntime(): Promise<CommercialRuntimeStatus> {
  const empty: CommercialRuntimeStatus = {
    checkoutMode: null,
    payoutExecutionEnabled: null,
    connectTransfersEnabled: null,
    autoPrepareEnabled: null,
    pilotPrepareEnabled: null,
    holdHours: null,
  };
  if (!supabase) return empty;
  const { data, error } = await supabase
    .from('commercial_runtime_config')
    .select('key, value_int')
    .in('key', [
      'traveler_checkout_mode',
      'payout_execution_enabled',
      'stripe_connect_transfers_enabled',
      'payout_auto_prepare_enabled',
      'payout_pilot_prepare_enabled',
      'payout_hold_hours',
    ]);
  if (error || !data) return empty;
  const value = (key: string) => data.find((row) => row.key === key)?.value_int;
  const checkout = Number(value('traveler_checkout_mode'));
  const flag = (key: string) => {
    const raw = value(key);
    return raw == null ? null : Number(raw) === 1;
  };
  return {
    checkoutMode: checkout === 2 ? 'public' : checkout === 1 ? 'restricted' : checkout === 0 ? 'closed' : null,
    payoutExecutionEnabled: flag('payout_execution_enabled'),
    connectTransfersEnabled: flag('stripe_connect_transfers_enabled'),
    autoPrepareEnabled: flag('payout_auto_prepare_enabled'),
    pilotPrepareEnabled: flag('payout_pilot_prepare_enabled'),
    holdHours: value('payout_hold_hours') == null ? null : Number(value('payout_hold_hours')),
  };
}

async function loadEarnings(): Promise<CommercialEarningRow[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('supplier_earning_items')
    .select('booking_id, supplier_id, currency, amount_minor, status')
    .limit(5000);
  if (error) return null;
  return (data ?? []) as CommercialEarningRow[];
}

async function loadAudit(): Promise<CommercialAuditRow[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('financial_audit_log')
    .select('id, action, reason, created_at, supplier_id, booking_id')
    .order('created_at', { ascending: false })
    .limit(80);
  if (error) return null;
  return (data ?? []) as CommercialAuditRow[];
}

async function fallbackSuppliers(earnings: CommercialEarningRow[] | null): Promise<CommercialSupplierRow[]> {
  const directory = await invokeAdminEdgeFunction<{ items?: DirectoryItem[] }>({ action: 'suppliers_directory' });
  const items = directory.items ?? [];
  const outstanding = new Map<string, { minor: number; currencies: Set<string> }>();
  for (const item of earnings ?? []) {
    if (item.status !== 'pending' && item.status !== 'eligible' && item.status !== 'included') continue;
    const current = outstanding.get(item.supplier_id) ?? { minor: 0, currencies: new Set<string>() };
    current.minor += Number(item.amount_minor || 0);
    current.currencies.add(String(item.currency || 'EUR').trim().toUpperCase() || 'EUR');
    outstanding.set(item.supplier_id, current);
  }
  return Promise.all(
    items.map(async (item) => {
      let businessId: string | null = null;
      let legal: string | null = null;
      let connectStatus: string | null = null;
      let payoutsEnabled: boolean | null = null;
      let threshold: number | null = null;
      let plan: string | null = null;
      let bps: number | null = null;
      let cadence: string | null = null;
      try {
        const detail = await invokeAdminEdgeFunction<{
          profile?: {
            company_registration_number?: string | null;
            company_legal_name?: string | null;
            connect_onboarding_status?: string | null;
            connect_payouts_enabled?: boolean | null;
            payout_threshold_min?: number | string | null;
          };
        }>({ action: 'detail', supplierId: item.id });
        businessId = detail.profile?.company_registration_number ?? null;
        legal = detail.profile?.company_legal_name ?? null;
        connectStatus = detail.profile?.connect_onboarding_status ?? null;
        payoutsEnabled = detail.profile?.connect_payouts_enabled ?? null;
        threshold = detail.profile?.payout_threshold_min == null ? null : Number(detail.profile.payout_threshold_min);
      } catch {
        /* Directory still identifies the supplier. */
      }
      try {
        const terms = await invokeAdminEdgeFunction<{
          current?: { plan_code?: string; commission_bps?: number; payout_cadence?: string } | null;
        }>({ action: 'commercial_terms_get', supplierId: item.id });
        plan = terms.current?.plan_code ?? null;
        bps = terms.current?.commission_bps ?? null;
        cadence = terms.current?.payout_cadence ?? null;
      } catch {
        /* Terms stay blank until the supplier record loads. */
      }
      return {
        id: item.id,
        display_name: item.display_name,
        company_legal_name: legal,
        email: item.email ?? null,
        business_id: businessId,
        payout_threshold_min: Number.isFinite(threshold) ? threshold : null,
        connect_onboarding_status: connectStatus,
        connect_payouts_enabled: payoutsEnabled,
        connect_account_livemode: item.connect_account_livemode ?? null,
        has_connect_account: item.has_connect_account,
        plan_code: plan,
        commission_bps: bps,
        payout_cadence: cadence,
        outstanding_minor: earnings
          ? (outstanding.get(item.id)?.currencies.size ?? 0) > 1
            ? null
            : outstanding.get(item.id)?.minor ?? 0
          : null,
        currency: outstanding.get(item.id)?.currencies.size === 1
          ? [...(outstanding.get(item.id)?.currencies ?? ['EUR'])][0]
          : 'EUR',
      } satisfies CommercialSupplierRow;
    })
  );
}

export async function loadAdminCommercialSources(): Promise<{
  suppliers: CommercialSupplierRow[];
  periods: CommercialPeriodRow[];
  exceptions: CommercialExceptionRow[];
  prepareRuns: CommercialPrepareRunRow[];
  earnings: CommercialEarningRow[] | null;
  runtime: CommercialRuntimeStatus;
  audit: CommercialAuditRow[] | null;
  directoryComplete: boolean;
}> {
  const [earnings, runtime, audit, periodsPayload, exceptionsPayload, runsPayload] = await Promise.all([
    loadEarnings(),
    loadRuntime(),
    loadAudit(),
    invokeAdminEdgeFunction<{ items?: CommercialPeriodRow[] }>({ action: 'payout_periods_list' }).catch(() => ({ items: [] })),
    invokeAdminEdgeFunction<{ items?: CommercialExceptionRow[] }>({ action: 'payout_exceptions_list' }).catch(() => ({ items: [] })),
    invokeAdminEdgeFunction<{ items?: CommercialPrepareRunRow[] }>({ action: 'prepare_runs_list' }).catch(() => ({ items: [] })),
  ]);

  let suppliers: CommercialSupplierRow[] = [];
  let directoryComplete = false;
  try {
    const directory = await invokeAdminEdgeFunction<{ items?: CommercialSupplierRow[] }>({ action: 'commercial_directory' });
    if (Array.isArray(directory.items)) {
      suppliers = directory.items.map((row) => ({ ...row, currency: 'EUR' }));
      directoryComplete = true;
    }
  } catch {
    suppliers = await fallbackSuppliers(earnings);
  }
  if (!directoryComplete && suppliers.length === 0) suppliers = await fallbackSuppliers(earnings);

  return {
    suppliers,
    periods: periodsPayload.items ?? [],
    exceptions: exceptionsPayload.items ?? [],
    prepareRuns: runsPayload.items ?? [],
    earnings,
    runtime,
    audit,
    directoryComplete,
  };
}

export async function findBookingIdByReference(reference: string): Promise<string | null> {
  const q = reference.trim();
  if (!q) return null;
  if (/^[0-9a-f-]{36}$/i.test(q)) return q;
  const payload = await invokeAdminEdgeFunction<{ items?: Array<{ id: string; public_reference?: string | null }> }>({
    action: 'bookings_list',
    bookingSearch: q,
    bookingPage: 1,
    bookingPageSize: 10,
  });
  const match = (payload.items ?? []).find((row) => (row.public_reference ?? '').toUpperCase() === q.toUpperCase()) ?? payload.items?.[0];
  return match?.id ?? null;
}
