import { supabase } from '../lib/supabase';
import { userFacingError } from '../lib/userFacingError';

export const SUPPORT_CASE_REASONS = [
  { code: 'operator_no_show', label: 'Operator did not arrive' },
  { code: 'not_provided', label: 'Activity or accommodation not provided' },
  { code: 'operator_unresponsive', label: 'Operator unresponsive' },
  { code: 'refund_problem', label: 'Refund problem' },
  { code: 'pickup_meeting', label: 'Pickup or meeting point problem' },
  { code: 'not_as_described', label: 'Service not as described' },
  { code: 'safety', label: 'Safety concern' },
  { code: 'other', label: 'Other booking issue' },
] as const;

export type SupportCaseReasonCode = (typeof SUPPORT_CASE_REASONS)[number]['code'];

export type BookingSupportCaseRow = {
  id: string;
  public_reference: string;
  booking_id: string;
  listing_id: string;
  supplier_id: string;
  reason_code: string;
  description: string;
  evidence_notes?: string | null;
  status: string;
  priority: string;
  reported_at: string;
  response_due_at?: string | null;
  escalated_at?: string | null;
  supplier_response?: string | null;
  supplier_responded_at?: string | null;
  resolution_code?: string | null;
  resolved_at?: string | null;
  financial_hold_id?: string | null;
  currency?: string | null;
  amount_paid?: number | null;
  created_at: string;
};

export function supportCaseStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'submitted':
    case 'awaiting_review':
      return 'Awaiting review';
    case 'under_review':
      return 'Investigation in progress';
    case 'waiting_traveler':
      return 'Waiting for your information';
    case 'waiting_operator':
      return 'Waiting for operator response';
    case 'escalated':
      return 'Escalated — Traverion reviewing';
    case 'resolved':
      return 'Resolution reached';
    case 'closed':
      return 'Closed';
    default:
      return status || 'Open';
  }
}

export function supportCaseReasonLabel(code: string): string {
  return SUPPORT_CASE_REASONS.find((r) => r.code === code)?.label ?? code;
}

export function supportCaseIsOpen(status: string | null | undefined): boolean {
  return [
    'submitted',
    'awaiting_review',
    'under_review',
    'waiting_traveler',
    'waiting_operator',
    'escalated',
  ].includes(String(status ?? '').trim().toLowerCase());
}

export function isSupportCaseSystemMessage(role: string | null | undefined, body: string | null | undefined): boolean {
  const text = String(body ?? '');
  return (
    String(role ?? '').trim().toLowerCase() === 'system' &&
    (/^Traveler opened support case/i.test(text) || /opened support case SC-/i.test(text))
  );
}

function parseRpc(
  data: unknown,
  errMsg: string | undefined,
  fallback: string
): { ok: boolean; error?: string } & Record<string, unknown> {
  if (errMsg) return { ok: false, error: userFacingError(errMsg, fallback) };
  if (!data || typeof data !== 'object') return { ok: false, error: fallback };
  const row = data as Record<string, unknown>;
  if (row.ok === false) {
    return {
      ok: false,
      error: userFacingError(typeof row.error === 'string' ? row.error : fallback, fallback),
      ...row,
    };
  }
  return { ok: true, ...row };
}

export async function openBookingSupportCase(params: {
  bookingId: string;
  reasonCode: SupportCaseReasonCode;
  description: string;
  evidenceNotes?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  id?: string;
  publicReference?: string;
  already?: boolean;
}> {
  if (!supabase) return { ok: false, error: 'Could not open a support case.' };
  const { data, error } = await supabase.rpc('open_booking_support_case', {
    p_booking_id: params.bookingId,
    p_reason_code: params.reasonCode,
    p_description: params.description,
    p_evidence_notes: params.evidenceNotes ?? null,
  });
  const parsed = parseRpc(data, error?.message, 'Could not open a support case.');
  if (!parsed.ok) return parsed;
  const id = typeof parsed.id === 'string' ? parsed.id : undefined;
  const publicReference =
    typeof parsed.public_reference === 'string' ? parsed.public_reference : undefined;
  // Traveler confirmation + admin notice only. Never notify the supplier here.
  if (id && !parsed.already) {
    try {
      await supabase.functions.invoke('notify-booking-support-case', {
        body: { kind: 'opened', caseId: id },
      });
    } catch {
      // Case is already committed. Email retry uses the same idempotency keys.
    }
  }
  return {
    ok: true,
    already: parsed.already === true,
    id,
    publicReference,
  };
}

export async function respondBookingSupportCase(params: {
  caseId: string;
  response: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Could not send your response.' };
  const { data, error } = await supabase.rpc('respond_booking_support_case', {
    p_case_id: params.caseId,
    p_response: params.response,
  });
  return parseRpc(data, error?.message, 'Could not send your response.');
}

export async function fetchSupportCasesForBookings(
  bookingIds: string[]
): Promise<Record<string, BookingSupportCaseRow[]>> {
  if (!supabase || bookingIds.length === 0) return {};
  const { data, error } = await supabase
    .from('booking_support_cases')
    .select(
      'id, public_reference, booking_id, listing_id, supplier_id, reason_code, description, evidence_notes, status, priority, reported_at, response_due_at, escalated_at, supplier_response, supplier_responded_at, created_at'
    )
    .in('booking_id', bookingIds)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  const out: Record<string, BookingSupportCaseRow[]> = {};
  for (const row of (data ?? []) as BookingSupportCaseRow[]) {
    if (!supportCaseIsOpen(row.status)) continue;
    const bid = row.booking_id;
    if (!out[bid]) out[bid] = [];
    out[bid].push(row);
  }
  return out;
}

export type SupplierInvolvedSupportCase = {
  id: string;
  public_reference: string;
  booking_id: string;
  listing_id: string;
  status: string;
  reported_at: string;
  supplier_request_message?: string | null;
  supplier_response?: string | null;
  supplier_responded_at?: string | null;
  booking_reference?: string | null;
  booking_date?: string | null;
};

export async function fetchSupplierOpenSupportCases(
  supplierId: string
): Promise<SupplierInvolvedSupportCase[]> {
  void supplierId;
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('list_supplier_involved_support_cases');
  if (error) throw new Error(error.message);
  const row = data && typeof data === 'object' ? (data as { ok?: boolean; items?: unknown }) : null;
  if (!row || row.ok === false) throw new Error('Could not load support cases.');
  return Array.isArray(row.items) ? (row.items as SupplierInvolvedSupportCase[]) : [];
}
