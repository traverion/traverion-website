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

export function actionAllowed(action: string, role: AdminRole, permissions: readonly string[]): boolean {
  if (action === 'marketplace_reset') return false;
  if (action === 'admin_session') return true;
  if (role === 'owner') return true;
  const required: Record<string, AdminPermission | 'owner'> = {
    prepare_refund_instruction: 'refunds',
    financial_hold_set: 'owner',
    financial_hold_release: 'owner',
    record_supplier_payout: 'owner',
    mark_payout_period_paid: 'owner',
    prepare_due_payouts: 'owner',
    approve_payout_period: 'owner',
    live_payout_pilot_authorize: 'owner',
    live_payout_pilot_disable: 'owner',
    live_payout_pilot_status: 'payouts',
    inspect_connect_readiness: 'payouts',
    refresh_connect_status: 'verification',
    inspect_supplier_offboarding: 'owner',
    permanently_offboard_supplier: 'owner',
    inspect_connect_webhook_coverage: 'payouts',
    payout_readiness_status: 'payouts',
    platform_liquidity_status: 'payouts',
    platform_reserve_config_set: 'owner',
    payout_ops_overview: 'payouts',
    payout_period_detail: 'payouts',
    commercial_directory: 'financial_settings',
    bookings_list: 'bookings',
    booking_financial_investigation: 'investigations',
    consumers_directory: 'customers',
    users_list: 'technical',
    commercial_terms_set: 'financial_settings',
  };
  const permission = required[action];
  if (!permission || permission === 'owner') return false;
  return permissions.includes(permission);
}

export function protectsOwnerAccount(targetEmail: string, ownerEmail: string): boolean {
  return targetEmail.trim().toLowerCase() === ownerEmail.trim().toLowerCase();
}

export function accountTypeLabel(input: {
  owner: boolean;
  customer: boolean;
  supplier: boolean;
  administrator: boolean;
}): string {
  if (input.owner) return 'Owner';
  const kinds = [input.customer ? 'Customer' : '', input.supplier ? 'Supplier' : ''].filter(Boolean);
  if (input.administrator && kinds.length === 0) return 'Administrator';
  if (input.administrator && kinds.length > 0) return `${kinds.join(' and ')} · Administrator`;
  if (kinds.length === 2) return 'Customer and supplier';
  return kinds[0] || 'Account';
}

export function permissionLabel(permission: string): string {
  const labels: Record<string, string> = {
    bookings: 'Bookings',
    suppliers: 'Suppliers',
    listings: 'Listings',
    verification: 'Verification',
    operations: 'Operational issues',
    customers: 'Customers',
    inquiries: 'Inquiries',
    support: 'Support cases',
    communication: 'Customer communication',
    finance_reports: 'Financial reports',
    refunds: 'Refund management',
    payouts: 'Supplier payouts',
    investigations: 'Financial investigations',
    destinations: 'Destinations',
    content: 'Content moderation',
    reviews: 'Reviews',
    team: 'Employee management',
    technical: 'Technical diagnostics',
    financial_settings: 'Financial settings',
    sensitive: 'Sensitive actions',
  };
  return labels[permission] ?? permission;
}

export function roleLabel(role: string): string {
  const labels: Record<string, string> = {
    owner: 'Owner',
    operations: 'Operations',
    support: 'Customer support',
    finance: 'Finance',
    content: 'Content manager',
  };
  return labels[role] ?? 'Employee';
}

export function tabAllowed(tab: string, permissions: readonly string[]): boolean {
  const map: Record<string, AdminPermission | 'any'> = {
    overview: 'any',
    bookings: 'bookings',
    finance: 'finance_reports',
    commercial: 'financial_settings',
    live_v2_pilot: 'payouts',
    suppliers_dir: 'suppliers',
    customers: 'customers',
    team: 'team',
    auth_records: 'technical',
    suppliers: 'verification',
    past_verifications: 'verification',
    listings: 'listings',
    destinations: 'destinations',
    inquiries: 'inquiries',
    reports: 'reviews',
    support_cases: 'support',
    portal_messages: 'operations',
  };
  const required = map[tab];
  if (!required) return false;
  if (required === 'any') return permissions.length > 0;
  return permissions.includes(required);
}
