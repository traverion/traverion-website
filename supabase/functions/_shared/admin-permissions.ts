export const STAFF_ROLES = ['operations', 'support', 'finance', 'content'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type AdminRole = 'owner' | StaffRole;

export const ADMIN_PERMISSIONS = [
  'bookings',
  'suppliers',
  'listings',
  'verification',
  'operations',
  'customers',
  'inquiries',
  'support',
  'communication',
  'finance_reports',
  'refunds',
  'payouts',
  'investigations',
  'destinations',
  'content',
  'reviews',
  'team',
  'technical',
  'financial_settings',
  'sensitive',
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  owner: ADMIN_PERMISSIONS,
  operations: ['bookings', 'suppliers', 'listings', 'verification', 'operations'],
  support: ['customers', 'bookings', 'inquiries', 'support', 'communication'],
  finance: ['finance_reports', 'refunds', 'payouts', 'investigations', 'bookings'],
  content: ['listings', 'destinations', 'content', 'reviews'],
};

const ACTION_PERMISSION: Record<string, AdminPermission | 'owner'> = {
  marketplace_reset: 'owner',
  users_list: 'technical',
  commercial_terms_set: 'financial_settings',
  traveler_checkout_set: 'financial_settings',
  traveler_checkout_allowlist_add: 'financial_settings',
  traveler_checkout_allowlist_remove: 'financial_settings',
  approve_live_v2_pilot: 'sensitive',
  prepare_refund_instruction: 'refunds',
  financial_hold_set: 'owner',
  financial_hold_release: 'owner',
  record_supplier_payout: 'owner',
  mark_payout_period_paid: 'owner',
  prepare_due_payouts: 'owner',
  approve_payout_period: 'owner',
  payout_ops_overview: 'payouts',
  payout_period_detail: 'payouts',
  commercial_directory: 'financial_settings',
  overdue_tour_completions_list: 'payouts',
  financial_job_runs_list: 'payouts',
  recovery_obligations_list: 'payouts',
  supplier_financial_readiness: 'payouts',
  pilot_payout_prepare: 'owner',
  live_payout_pilot_status: 'payouts',
  live_payout_pilot_authorize: 'owner',
  live_payout_pilot_disable: 'owner',
  inspect_connect_readiness: 'payouts',
  refresh_connect_status: 'verification',
  inspect_supplier_offboarding: 'owner',
  permanently_offboard_supplier: 'owner',
  inspect_connect_webhook_coverage: 'payouts',
  payout_readiness_status: 'payouts',
  platform_liquidity_status: 'payouts',
  platform_reserve_config_set: 'owner',
  approve_payout: 'payouts',
  reject_payout: 'payouts',
  finance_summary: 'finance_reports',
  finance_processing_fees_list: 'finance_reports',
  finance_ledger_list: 'finance_reports',
  booking_financial_investigation: 'investigations',
  tour_payment_ledger_reconcile: 'investigations',
  tour_payout_readiness: 'investigations',
  payout_periods_list: 'payouts',
  payout_exceptions_list: 'payouts',
  prepare_runs_list: 'payouts',
  bookings_list: 'bookings',
  booking_filter_options: 'bookings',
  booking_ops_detail: 'bookings',
  rental_ops_exceptions: 'operations',
  list: 'verification',
  detail: 'verification',
  list_verified: 'verification',
  approve_business: 'verification',
  reject_business: 'verification',
  request_changes_business: 'verification',
  suppliers_directory: 'suppliers',
  supplier_archive_detail: 'suppliers',
  archive_supplier: 'sensitive',
  restore_supplier: 'sensitive',
  suspend_supplier: 'sensitive',
  unsuspend_supplier: 'sensitive',
  listings_moderation_list: 'listings',
  force_unpublish_listing: 'content',
  content_reports_list: 'reviews',
  resolve_content_report: 'content',
  hide_review: 'reviews',
  restore_review: 'reviews',
  moderate_content_report: 'reviews',
  list_contact_inquiries: 'inquiries',
  update_contact_inquiry_status: 'inquiries',
  support_cases_list: 'support',
  support_case_resolve: 'support',
  support_case_action: 'support',
  support_case_email_retry: 'support',
  consumers_directory: 'customers',
  stats: 'operations',
  admin_session: 'operations',
};

export function isStaffRole(value: string): value is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(value);
}

export function defaultPermissions(role: AdminRole): AdminPermission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function effectivePermissions(input: {
  role: AdminRole;
  custom?: unknown;
  useCustom?: boolean;
}): AdminPermission[] {
  if (input.role === 'owner') return defaultPermissions('owner');
  if (!input.useCustom) return defaultPermissions(input.role);
  const allowed = new Set<string>(ADMIN_PERMISSIONS);
  const custom = Array.isArray(input.custom) ? input.custom : [];
  return custom.filter((item): item is AdminPermission => allowed.has(String(item)));
}

export function hasPermission(permissions: readonly string[], permission: AdminPermission): boolean {
  return permissions.includes(permission);
}

export function actionAllowed(action: string, role: AdminRole, permissions: readonly string[]): boolean {
  if (action === 'marketplace_reset') return false;
  if (action === 'admin_session') return true;
  if (role === 'owner') return true;
  const required = ACTION_PERMISSION[action];
  if (!required) return false;
  if (required === 'owner') return false;
  return permissions.includes(required);
}

export function protectsOwnerAccount(targetEmail: string, ownerEmail: string): boolean {
  return targetEmail.trim().toLowerCase() === ownerEmail.trim().toLowerCase();
}
