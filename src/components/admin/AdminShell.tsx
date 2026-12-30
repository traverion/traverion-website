import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  BarChart3,
  CalendarDays,
  ClipboardCheck,
  Flag,
  History,
  Loader2,
  LogOut,
  Mail,
  MapPinned,
  Megaphone,
  Percent,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Store,
  UserCircle,
  Users,
  Wallet,
} from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import { useAuth } from '../../contexts/AuthContext';
import { invokeAdminEdgeFunction, type AdminStatsPayload } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import { publicMarketingSiteUrl } from '../../lib/adminHost';
import AdminStripeTestNotice from './AdminStripeTestNotice';
import { prefetchAdminTab } from '../../lib/admin-tab-prefetch';
import { fetchAdminAccess } from '../../lib/admin-staff-role';
import { tabAllowed, type AdminPermission, type AdminRole } from '../../lib/admin-team';
import AdminMfaBanner from './AdminMfaBanner';

const AdminSupplierVerificationPanel = lazy(() => import('./AdminSupplierVerificationPanel'));
const AdminSupplierDirectoryPanel = lazy(() => import('./AdminSupplierDirectoryPanel'));
const AdminCustomersPanel = lazy(() => import('./AdminCustomersPanel'));
const AdminPastVerificationsPanel = lazy(() => import('./AdminPastVerificationsPanel'));
const AdminSupplierPortalMessagesPanel = lazy(() => import('./AdminSupplierPortalMessagesPanel'));
const AdminBookingsPanel = lazy(() => import('./AdminBookingsPanel'));
const AdminFinancePanel = lazy(() => import('./AdminFinancePanel'));
const AdminCommercialPanel = lazy(() => import('./AdminCommercialPanel'));
const AdminLiveV2PilotPanel = lazy(() => import('./AdminLiveV2PilotPanel'));
const AdminInquiriesPanel = lazy(() => import('./AdminInquiriesPanel'));
const AdminListingsModerationPanel = lazy(() => import('./AdminListingsModerationPanel'));
const AdminDestinationsPanel = lazy(() => import('./AdminDestinationsPanel'));
const AdminContentReportsPanel = lazy(() => import('./AdminContentReportsPanel'));
const AdminSupportCasesPanel = lazy(() => import('./AdminSupportCasesPanel'));
const AdminTeamPanel = lazy(() => import('./AdminTeamPanel'));
const AdminAuthRecordsPanel = lazy(() => import('./AdminAuthRecordsPanel'));

function AdminPanelFallback() {
  return (
    <div
      className="min-h-[12rem] rounded-xl bg-black/[0.03] animate-pulse motion-reduce:animate-none"
      aria-busy="true"
      aria-label="Loading panel"
    />
  );
}

export type AdminTab =
  | 'overview'
  | 'bookings'
  | 'finance'
  | 'commercial'
  | 'live_v2_pilot'
  | 'team'
  | 'auth_records'
  | 'suppliers_dir'
  | 'supplier_archive'
  | 'customers'
  | 'suppliers'
  | 'past_verifications'
  | 'listings'
  | 'destinations'
  | 'inquiries'
  | 'reports'
  | 'support_cases'
  | 'portal_messages';

type NavItem = { id: AdminTab; label: string; icon: typeof BarChart3; group: string };

const NAV: NavItem[] = [
  { id: 'overview', label: 'Home', icon: BarChart3, group: 'Operations' },
  { id: 'bookings', label: 'Bookings', icon: CalendarDays, group: 'Operations' },
  { id: 'listings', label: 'Listings', icon: ShieldOff, group: 'Operations' },
  { id: 'destinations', label: 'Destinations', icon: MapPinned, group: 'Operations' },
  { id: 'suppliers', label: 'Supplier reviews', icon: ClipboardCheck, group: 'Operations' },
  { id: 'past_verifications', label: 'Past reviews', icon: History, group: 'Operations' },
  { id: 'finance', label: 'Finance', icon: Wallet, group: 'Money' },
  { id: 'commercial', label: 'Commercial', icon: Percent, group: 'Money' },
  { id: 'live_v2_pilot', label: 'Live payout accounts', icon: ShieldCheck, group: 'Money' },
  { id: 'suppliers_dir', label: 'Suppliers', icon: Store, group: 'People' },
  { id: 'customers', label: 'Customers', icon: UserCircle, group: 'People' },
  { id: 'inquiries', label: 'Inquiries', icon: Mail, group: 'People' },
  { id: 'reports', label: 'Reports', icon: Flag, group: 'People' },
  { id: 'support_cases', label: 'Support', icon: Flag, group: 'People' },
  { id: 'portal_messages', label: 'Announcements', icon: Megaphone, group: 'People' },
  { id: 'team', label: 'Team & permissions', icon: Users, group: 'System' },
  { id: 'auth_records', label: 'Authentication records', icon: ShieldCheck, group: 'Technical tools' },
];

const TAB_IDS = new Set(NAV.map((n) => n.id));

function tabFromHash(): AdminTab {
  if (typeof window === 'undefined') return 'overview';
  const h = window.location.hash.replace(/^#/, '').split(/[?&]/)[0];
  if (h === 'supplier_archive') return 'suppliers_dir';
  return TAB_IDS.has(h as AdminTab) ? (h as AdminTab) : 'overview';
}

function MetricCard({
  label,
  value,
  hint,
  tone = 'default',
  onClick,
  delayMs = 0,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'warn' | 'danger' | 'ok';
  onClick?: () => void;
  delayMs?: number;
}) {
  const toneClass =
    tone === 'warn'
      ? 'text-amber-900'
      : tone === 'danger'
        ? 'text-red-800'
        : tone === 'ok'
          ? 'text-emerald-800'
          : 'text-ink';
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      style={{ animationDelay: `${delayMs}ms` }}
      className={`tv-card p-3.5 text-left w-full animate-fade-in-up motion-reduce:animate-none ${
        onClick
          ? 'hover:ring-1 hover:ring-finland/35 hover:-translate-y-0.5 transition-all duration-200 ease-lux'
          : ''
      }`}
    >
      <p className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums tracking-tight ${toneClass}`}>{value}</p>
      {hint ? <p className="mt-1.5 text-xs text-ink-muted leading-snug">{hint}</p> : null}
    </Wrapper>
  );
}

function PanelFrame({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4 animate-lux-page-in motion-reduce:animate-none">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">{title}</h1>
          {subtitle ? <p className="text-sm text-ink-muted mt-1 max-w-2xl leading-relaxed">{subtitle}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

function LiveOverview({ onJump }: { onJump: (tab: AdminTab) => void }) {
  const [stats, setStats] = useState<AdminStatsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<AdminStatsPayload>({ action: 'stats' });
      setStats(data);
      setUpdatedAt(data.generated_at ?? new Date().toISOString());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load live stats');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(id);
  }, [load]);

  const n = (v: number | undefined) => (loading && !stats ? '…' : String(v ?? '—'));

  return (
    <PanelFrame
      title="Home"
      subtitle="Open items that need attention. This page refreshes automatically."
      actions={
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="tv-btn-secondary text-sm inline-flex items-center gap-2 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <RefreshCw className="w-4 h-4" aria-hidden />}
          Refresh
        </button>
      }
    >
      <AdminStripeTestNotice />

      {error ? (
        <NoticeCallout title="Live stats unavailable" tone="danger">
          {error}
        </NoticeCallout>
      ) : null}

      <p className="text-xs text-ink-faint">
        Last update: {updatedAt ? new Date(updatedAt).toLocaleString() : '—'}
        {loading ? ' · refreshing…' : ''}
      </p>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <MetricCard
          label="Business review"
          value={n(stats?.pending_business_submissions)}
          tone={(stats?.pending_business_submissions ?? 0) > 0 ? 'warn' : 'ok'}
          onClick={() => onJump('suppliers')}
          delayMs={0}
        />
        <MetricCard
          label="Payout review"
          value={n(stats?.pending_payout_submissions)}
          tone={(stats?.pending_payout_submissions ?? 0) > 0 ? 'warn' : 'ok'}
          onClick={() => onJump('suppliers')}
          delayMs={40}
        />
        <MetricCard
          label="Refund due"
          value={n(stats?.refund_due_bookings)}
          tone={(stats?.refund_due_bookings ?? 0) > 0 ? 'danger' : 'default'}
          hint="Cancelled and still paid"
          onClick={() => onJump('bookings')}
          delayMs={80}
        />
        <MetricCard
          label="Open disputes"
          value={n(stats?.open_disputes)}
          tone={(stats?.open_disputes ?? 0) > 0 ? 'danger' : 'default'}
          onClick={() => onJump('commercial')}
          delayMs={120}
        />
        <MetricCard
          label="Financial holds"
          value={n(stats?.active_financial_holds)}
          tone={(stats?.active_financial_holds ?? 0) > 0 ? 'warn' : 'default'}
          onClick={() => onJump('commercial')}
          delayMs={160}
        />
        <MetricCard
          label="Payouts ready"
          value={n(stats?.ready_payout_periods)}
          onClick={() => onJump('commercial')}
          delayMs={200}
        />
        <MetricCard
          label="Open reports"
          value={n(stats?.open_content_reports)}
          onClick={() => onJump('reports')}
          delayMs={240}
        />
        <MetricCard
          label="New inquiries"
          value={n(stats?.open_inquiries)}
          onClick={() => onJump('inquiries')}
          delayMs={280}
        />
      </div>

      <h2 className="pt-2 text-sm font-semibold text-[#18181b]">Marketplace</h2>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <MetricCard label="Suppliers" value={n(stats?.total_suppliers)} onClick={() => onJump('suppliers_dir')} delayMs={0} />
        <MetricCard
          label="Published listings"
          value={n(stats?.published_listings)}
          hint={`of ${n(stats?.total_listings)} total`}
          onClick={() => onJump('listings')}
          delayMs={40}
        />
        <MetricCard
          label="Bookings"
          value={n(stats?.total_bookings)}
          hint={`${n(stats?.paid_bookings)} paid · ${n(stats?.cancelled_bookings)} cancelled`}
          onClick={() => onJump('bookings')}
          delayMs={80}
        />
        <MetricCard
          label="Customers"
          value={n(stats?.registered_customers)}
          hint={
            stats?.auth_users != null && stats.auth_users >= 0 ? `${stats.auth_users} accounts` : undefined
          }
          onClick={() => onJump('customers')}
          delayMs={120}
        />
      </div>
    </PanelFrame>
  );
}

export default function AdminShell() {
  const { user, signOut } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>(() => tabFromHash());
  const [navOpen, setNavOpen] = useState(false);
  const [role, setRole] = useState<AdminRole>('support');
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [accessReady, setAccessReady] = useState(false);
  const [unresolvedReports, setUnresolvedReports] = useState(0);

  useEffect(() => {
    void fetchAdminAccess().then((access) => {
      setRole(access.role);
      setPermissions(access.permissions);
      setAccessReady(true);
    });
  }, []);

  useEffect(() => {
    if (!accessReady || !permissions.includes('reviews') || !isSupabaseConfigured()) return;
    const refreshUnresolved = () => {
      void invokeAdminEdgeFunction<{ items?: { status?: string }[] }>({ action: 'content_reports_list' })
        .then((data) => {
          const items = Array.isArray(data.items) ? data.items : [];
          setUnresolvedReports(
            items.filter((row) => row.status === 'open' || row.status === 'submitted' || row.status === 'under_review').length
          );
        })
        .catch(() => setUnresolvedReports(0));
    };
    refreshUnresolved();
    const timer = window.setInterval(refreshUnresolved, 30000);
    return () => window.clearInterval(timer);
  }, [accessReady, permissions, activeTab]);

  const owner = role === 'owner';
  const visibleNav = NAV.filter((item) => tabAllowed(item.id, permissions));

  const setTab = useCallback((tab: AdminTab) => {
    setActiveTab(tab);
    setNavOpen(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', `#${tab}`);
    }
  }, []);

  useEffect(() => {
    const onHash = () => setActiveTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!tabAllowed(activeTab, permissions)) setTab('overview');
  }, [permissions, activeTab, setTab]);

  const groups = [...new Set(visibleNav.map((n) => n.group))];

  if (!accessReady) {
    return (
      <div className="admin-app-shell min-h-screen bg-[#f6f7f9] text-[#18181b] flex items-center justify-center">
        <p className="text-sm text-[#52525b]">Checking Admin access…</p>
      </div>
    );
  }

  return (
    <div className="admin-app-shell min-h-screen bg-[#f6f7f9] text-[#18181b] flex flex-col lg:flex-row">
      <div className="lg:hidden flex items-center justify-between gap-3 px-4 py-3 border-b border-[#e5e7eb] bg-white sticky top-0 z-20">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#073b83]">Traverion Admin</p>
          <p className="text-base font-semibold tracking-tight">Operations</p>
        </div>
        <button type="button" className="tv-btn-secondary text-sm" onClick={() => setNavOpen((v) => !v)}>
          {navOpen ? 'Close' : 'Menu'}
        </button>
      </div>

      <aside
        className={`${
          navOpen ? 'flex' : 'hidden'
        } lg:flex lg:w-60 shrink-0 flex-col border-b lg:border-b-0 lg:border-r border-[#e5e7eb] bg-white lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto`}
      >
        <div className="px-4 py-5 hidden lg:block">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#073b83]">Traverion</p>
          <h1 className="mt-0.5 text-lg font-semibold tracking-tight text-[#18181b]">Admin</h1>
          <p className="text-xs text-[#52525b] mt-1.5 truncate" title={user?.email ?? undefined}>
            {user?.email ?? '—'}
          </p>
          <p className="mt-1 text-[11px] text-[#71717a]">{owner ? 'Owner' : 'Employee'}</p>
          <AdminStripeTestNotice variant="chip" />
        </div>
        <nav className="px-2 pb-4 space-y-4 flex-1" aria-label="Admin">
          {groups.map((group) => (
            <div key={group}>
              <p className="px-2.5 mb-1.5 text-[11px] font-medium text-[#71717a]">{group}</p>
              <ul className="space-y-0.5">
                {visibleNav.filter((n) => n.group === group).map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setTab(item.id)}
                        onPointerEnter={() => prefetchAdminTab(item.id)}
                        onFocus={() => prefetchAdminTab(item.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-left ${
                          active
                            ? 'bg-[#f0f4fa] text-[#073b83] font-medium'
                            : 'text-[#3f3f46] hover:bg-[#f4f4f5]'
                        }`}
                      >
                        <item.icon className="w-4 h-4 shrink-0" aria-hidden />
                        <span className="truncate">{item.label}</span>
                        {item.id === 'reports' && unresolvedReports > 0 ? (
                          <span className="ml-auto rounded-full bg-[#073b83] px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                            {unresolvedReports}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="px-3 pb-5 flex flex-col gap-1.5 border-t border-black/[0.06] pt-3">
          <a href={publicMarketingSiteUrl()} className="tv-btn-ghost text-sm justify-start">
            Public site
          </a>
          <button
            type="button"
            onClick={() => void signOut()}
            className="tv-btn-secondary text-sm inline-flex items-center gap-2 justify-start"
          >
            <LogOut className="w-4 h-4" aria-hidden />
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-5 lg:py-6" key={activeTab}>
        <AdminMfaBanner />
        <Suspense fallback={<AdminPanelFallback />}>
          {activeTab === 'overview' && tabAllowed('overview', permissions) && <LiveOverview onJump={setTab} />}
          {activeTab === 'bookings' && tabAllowed('bookings', permissions) && <AdminBookingsPanel />}
          {activeTab === 'finance' && tabAllowed('finance', permissions) && <AdminFinancePanel />}
          {activeTab === 'commercial' && tabAllowed('commercial', permissions) && <AdminCommercialPanel />}
          {activeTab === 'live_v2_pilot' && tabAllowed('live_v2_pilot', permissions) && (
            <PanelFrame
              title="Live payout accounts"
              subtitle="Review and approve supplier payout accounts."
            >
              <AdminLiveV2PilotPanel />
            </PanelFrame>
          )}
          {activeTab === 'team' && tabAllowed('team', permissions) && <AdminTeamPanel />}
          {activeTab === 'auth_records' && tabAllowed('auth_records', permissions) && <AdminAuthRecordsPanel />}
          {activeTab === 'suppliers_dir' && tabAllowed('suppliers_dir', permissions) && (
            <Suspense fallback={<AdminPanelFallback />}>
              <AdminSupplierDirectoryPanel />
            </Suspense>
          )}
          {activeTab === 'customers' && tabAllowed('customers', permissions) && (
            <Suspense fallback={<AdminPanelFallback />}>
              <AdminCustomersPanel />
            </Suspense>
          )}
          {activeTab === 'suppliers' && tabAllowed('suppliers', permissions) && (
            <PanelFrame title="Supplier reviews" subtitle="Review business and payout submissions.">
              <AdminSupplierVerificationPanel />
            </PanelFrame>
          )}
          {activeTab === 'past_verifications' && tabAllowed('past_verifications', permissions) && (
            <PanelFrame title="Past reviews" subtitle="Previous verification decisions.">
              <AdminPastVerificationsPanel />
            </PanelFrame>
          )}
          {activeTab === 'listings' && tabAllowed('listings', permissions) && (
            <PanelFrame title="Listings" subtitle="Review published tours and stays.">
              <AdminListingsModerationPanel />
            </PanelFrame>
          )}
          {activeTab === 'destinations' && tabAllowed('destinations', permissions) && (
            <PanelFrame title="Destinations" subtitle="Country, region, and city pages.">
              <AdminDestinationsPanel />
            </PanelFrame>
          )}
          {activeTab === 'inquiries' && tabAllowed('inquiries', permissions) && <AdminInquiriesPanel />}
          {activeTab === 'reports' && tabAllowed('reports', permissions) && (
            <PanelFrame title="Reports" subtitle="Review reported content and reviews.">
              <AdminContentReportsPanel />
            </PanelFrame>
          )}
          {activeTab === 'support_cases' && tabAllowed('support_cases', permissions) && (
            <PanelFrame
              title="Support"
              subtitle="Customer booking protection cases."
            >
              <AdminSupportCasesPanel />
            </PanelFrame>
          )}
          {activeTab === 'portal_messages' && tabAllowed('portal_messages', permissions) && <AdminSupplierPortalMessagesPanel />}
        </Suspense>
      </main>
    </div>
  );
}
