import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { ChunkLoadErrorBoundary } from '../ChunkLoadErrorBoundary';
import {
  LayoutDashboard,
  MapPin,
  Calendar,
  CalendarDays,
  X,
  UserCircle2,
  Plus,
  Settings,
  ListChecks,
  LogOut,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { useSupplierAuth } from '../../contexts/SupplierAuthContext';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { useSupplierRole } from '../../hooks/useSupplierRole';
import { canManageBookings } from '../../lib/supplierTeamRoles';
import { supabase } from '../../lib/supabase';
import PartnerAuthPage from './PartnerAuthPage';
import PartnerLandingPage from './PartnerLandingPage';
import PartnerSidebar from './PartnerSidebar';
import PartnerToastViewport from './PartnerToastViewport';
import { beginAuthTransition, failAuthTransition, succeedAuthTransition } from '../../lib/auth-transition';
import {
  PARTNER_MORE_GROUPS,
  PARTNER_SIDEBAR_FOOTER,
  PARTNER_SIDEBAR_PRIMARY,
  partnerSectionTitle,
} from '../../lib/partnerNav';
import { partnerPageFrameClass } from './supplierUi';
import {
  authUserHasPartnerSignupMetadata,
  ensureSupplierProfile,
  ensureSupplierProfileFromAuthUser,
  fetchSupplierProfile,
  updateSupplierPayout,
  updateSupplierCompanyProfile,
  type SupplierProfileRow,
} from '../../data/supabase-supplier-profile';
import { type UnifiedSetupPhaseId } from '../../lib/partner-unified-setup';
import { supplierVerificationState } from '../../lib/supplier-verification-state';
import { partnerOnboardingPresence, supplierSetupResumeHref } from '../../lib/supplier-onboarding-progress';
import { subscribePartnerSetupSaved } from '../../lib/partner-setup-sync';
import PartnerSetupReminder from './PartnerSetupReminder';
import {
  applyLegalPlaceholders,
  applyLegalDate,
  defaultPrivacyPolicyTemplate,
  defaultTermsConditionsTemplate,
} from '../../lib/supplierLegalTemplates';
import { formatSupplierBusinessAddressFromParts } from '../../lib/supplierAddress';
import { fetchMyListings } from '../../data/supabase-listings';
import { inventoryFamilyFromListing } from '../../lib/inventory';
import { BRAND_LOGO_SRC } from '../../lib/brandAssets';
import {
  supplierOwnsAnyListing,
  supplierProfileAccess,
  userCanAccessPartnerPortal,
} from '../../lib/supplierPortalAccess';
import {
  partnerPortalAccessFalseShouldBlock,
  partnerPortalBlockedShouldSignOut,
} from '../../lib/partnerPortalGate';
import { isPartnerMarketingPathForCurrentHost } from '../../lib/partnerHost';
import {
  PARTNER_APP_BASE,
  PARTNER_CREATE_PATH,
  PARTNER_EMAIL_VERIFIED_PATH,
  PARTNER_HELP_PATH,
  PARTNER_SUPPORT_PATH,
  PARTNER_LANDING_DEV_PATH,
  PARTNER_LOGIN_PATH,
  PARTNER_RESET_PASSWORD_PATH,
  PARTNER_RESERVATIONS_PATH,
  PARTNER_SIGNUP_PATH,
  partnerMarketingPageFromPathname,
} from '../../lib/partnerPortalPaths';
import PartnerMarketingStaticPage from './PartnerMarketingStaticPage';
import PartnerEmailVerifiedPage from './PartnerEmailVerifiedPage';
import PartnerResetPasswordPage from './PartnerResetPasswordPage';
import { fetchConsumerProfile } from '../../data/supabase-consumer-profile';
import { partnerSignInTravelerOnlyEmailError } from '../../lib/customerSupplierAuthMessages';
import { setPartnerAuthFlash } from '../../lib/partnerAuthFlash';
import { leaveStuckPartnerSession, PARTNER_AUTH_GIVE_UP_MS } from '../../lib/clearSupabaseAuthStorage';
import { publicSiteBaseUrl } from '../../lib/publicSiteUrl';
import ErrorState from '../ErrorState';
import SkipLink from '../SkipLink';
import {
  pathEquals,
  replaceHrefIfChanged,
  replacePathIfChanged,
  softReplacePathIfChanged,
} from '../../lib/authNavigation';
import { partnerRedirectForSession } from '../../lib/partnerAuthState';
import {
  PARTNER_PRIMARY_NAV_SECTION_IDS,
  partnerMoreNavIncludesSection,
} from '../../lib/partner-primary-nav';
import {
  consumePartnerReturnPath,
  peekPartnerReturnPath,
  rememberPartnerReturnPath,
} from '../../lib/partnerReturnPath';
import { navigateSupplierUrl, openSupplierCalendar } from '../../lib/supplierPortalNavigation';
import { consumePartnerPageTransition } from '../../lib/partner-page-transition';
import { prefetchPartnerPrimarySections } from '../../lib/partner-section-prefetch';

const SupplierDashboard = lazy(() => import('../../pages/supplier/SupplierDashboard'));
const SupplierListings = lazy(() => import('../../pages/supplier/SupplierListings'));
const SupplierBookings = lazy(() => import('../../pages/supplier/SupplierBookings'));
const SupplierAvailability = lazy(() => import('../../pages/supplier/SupplierAvailability'));
const SupplierUnifiedCalendar = lazy(() => import('../../pages/supplier/SupplierUnifiedCalendar'));
const SupplierStayCalendar = lazy(() => import('../../pages/supplier/SupplierStayCalendar'));
const SupplierRentalCalendar = lazy(() => import('../../pages/supplier/SupplierRentalCalendar'));
const SupplierEarnings = lazy(() => import('../../pages/supplier/SupplierEarnings'));
const BusinessSetupPage = lazy(() => import('../../pages/supplier/BusinessSetupPage'));
const SupplierPerformance = lazy(() => import('../../pages/supplier/SupplierPerformance'));
const SupplierInbox = lazy(() => import('../../pages/supplier/SupplierInbox'));
const SupplierReviews = lazy(() => import('../../pages/supplier/SupplierReviews'));
const SupplierPickupPlanner = lazy(() => import('../../pages/supplier/SupplierPickupPlanner'));
const SupplierDiscountsOffers = lazy(() => import('../../pages/supplier/SupplierDiscountsOffers'));
const SupplierChangePassword = lazy(() => import('../../pages/supplier/SupplierChangePassword'));
const PartnerOnboarding = lazy(() => import('../../pages/supplier/PartnerOnboarding'));
const PartnerCreateListingPage = lazy(() => import('../../pages/supplier/PartnerCreateListingPage'));
const PartnerSupportPage = lazy(() => import('../../pages/supplier/PartnerSupportPage'));
const SupplierSettingsPages = lazy(() => import('./SupplierSettingsPages'));

function PartnerSectionFallback() {
  return (
    <div className="py-2" aria-busy="true" aria-label="Loading">
      <div className="h-10 w-48 rounded-lg bg-black/[0.06] animate-pulse" />
      <div className="mt-3 h-4 w-full max-w-md rounded bg-black/[0.04] animate-pulse" />
      <div className="mt-10 space-y-4">
        <div className="h-20 rounded-2xl bg-black/[0.04] animate-pulse" />
        <div className="h-20 rounded-2xl bg-black/[0.04] animate-pulse" />
        <div className="h-20 rounded-2xl bg-black/[0.04] animate-pulse" />
      </div>
    </div>
  );
}

function PartnerBusyScreen({ label }: { label: string }) {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const show = window.setTimeout(() => setStalled(true), 6_000);
    const leave = window.setTimeout(() => leaveStuckPartnerSession(), PARTNER_AUTH_GIVE_UP_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(leave);
    };
  }, []);
  if (stalled) {
    return (
      <div className="min-h-screen bg-paper flex items-center justify-center px-4">
        <ErrorState
          title="This is taking too long"
          body="Your partner session did not finish loading. Sign in again to continue."
          retry={{ label: 'Go to sign in', onClick: leaveStuckPartnerSession }}
          extra={
            <button type="button" className="tv-btn-ghost" onClick={() => window.location.reload()}>
              Reload
            </button>
          }
        />
      </div>
    );
  }
  return (
    <div className="partner-busy-screen min-h-screen" aria-busy="true" aria-label={label}>
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 pt-10 pb-16">
        <div className="inline-flex items-center gap-2 rounded-md bg-finland/10 px-3 py-2 ring-1 ring-finland/15">
          <div className="h-6 w-6 rounded-md bg-finland/25 animate-pulse" aria-hidden />
          <div className="h-3 w-24 rounded bg-black/[0.06] animate-pulse" aria-hidden />
        </div>
        <p className="mt-8 text-sm text-ink-muted">{label}</p>
        <div className="mt-6 max-w-xl">
          <div className="h-10 w-56 max-w-full rounded-md bg-black/[0.06] animate-pulse" />
          <div className="mt-3 h-4 w-72 max-w-full rounded bg-black/[0.04] animate-pulse" />
        </div>
        <div className="mt-10 space-y-3">
          <div className="tv-card h-24 animate-pulse" />
          <div className="tv-card h-24 animate-pulse" />
          <div className="tv-card h-24 animate-pulse" />
        </div>
      </div>
    </div>
  );
}

type PartnerProfileGate =
  | { kind: 'pending'; forUserId: string }
  | { kind: 'resolved'; forUserId: string; allowed: boolean }
  | { kind: 'failed'; forUserId: string };

/** @deprecated Use PARTNER_LOGIN_PATH from partnerPortalPaths */
export const SUPPLIER_LOGIN_PATH = PARTNER_LOGIN_PATH;

type SupplierSection =
  | 'dashboard'
  | 'create'
  | 'onboarding'
  | 'listings'
  | 'calendar'
  | 'availability'
  | 'bookings'
  | 'reservations'
  | 'stay-calendar'
  | 'rental-calendar'
  | 'rental-bookings'
  | 'inbox'
  | 'earnings'
  | 'verification'
  | 'business-setup'
  | 'discounts'
  | 'reviews'
  | 'pickup'
  | 'performance'
  | 'support'
  | 'help'
  | 'business-profile'
  | 'account-settings'
  | 'change-password';
type AccountShortcutTarget = 'company' | 'legal' | 'account' | 'security' | 'payout';
type BusinessProfileTab = 'company' | 'legal' | 'team';

/**
 * Mobile bottom-tab nav. Fixed at 5 slots — a phone's thumb-reachable bar has no room
 * for more without crowding. Calendar must be one tap away for daily ops.
 * Income stays in the sidebar and More sheet. Kept in sync with
 * PARTNER_PRIMARY_NAV_SECTION_IDS (guard throws if they drift).
 */
const PRIMARY_NAV: { id: SupplierSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'bookings', label: 'Bookings', icon: Calendar },
  { id: 'listings', label: 'Listings', icon: MapPin },
  // Unified calendar (Mission 05.2); family calendars remain deep-linkable.
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
];

if (
  PARTNER_PRIMARY_NAV_SECTION_IDS.length !== PRIMARY_NAV.length ||
  PARTNER_PRIMARY_NAV_SECTION_IDS.some((id, i) => PRIMARY_NAV[i]?.id !== id)
) {
  throw new Error('PRIMARY_NAV out of sync with PARTNER_PRIMARY_NAV_SECTION_IDS');
}

const PATH_ALIASES: Record<string, SupplierSection> = {
  today: 'dashboard',
  home: 'dashboard',
  tours: 'listings',
  calendar: 'calendar',
  money: 'earnings',
  income: 'earnings',
  verification: 'verification',
  'business-setup': 'business-setup',
  listings: 'listings',
  availability: 'availability',
  bookings: 'bookings',
  reservations: 'reservations',
  'stay-calendar': 'stay-calendar',
  'rental-calendar': 'rental-calendar',
  'rental-bookings': 'rental-bookings',
  create: 'create',
  inbox: 'inbox',
  account: 'account-settings',
  earnings: 'earnings',
  discounts: 'discounts',
  offers: 'discounts',
  reviews: 'reviews',
  pickup: 'pickup',
  performance: 'performance',
  analytics: 'performance',
  'business-profile': 'business-profile',
  'account-settings': 'account-settings',
  'change-password': 'change-password',
  onboarding: 'onboarding',
  dashboard: 'dashboard',
  support: 'support',
  help: 'support',
};

function pathForSection(s: SupplierSection): string {
  if (s === 'dashboard') return PARTNER_APP_BASE;
  if (s === 'listings') return `${PARTNER_APP_BASE}/listings`;
  if (s === 'calendar') return `${PARTNER_APP_BASE}/calendar`;
  if (s === 'availability') return `${PARTNER_APP_BASE}/availability`;
  if (s === 'earnings') return `${PARTNER_APP_BASE}/money`;
  if (s === 'verification') return `${PARTNER_APP_BASE}/verification`;
  if (s === 'business-setup') return `${PARTNER_APP_BASE}/business-setup`;
  if (s === 'create') return PARTNER_CREATE_PATH;
  if (s === 'reservations') return PARTNER_RESERVATIONS_PATH;
  if (s === 'stay-calendar') return `${PARTNER_APP_BASE}/stay-calendar`;
  if (s === 'rental-calendar') return `${PARTNER_APP_BASE}/rental-calendar`;
  if (s === 'rental-bookings') return `${PARTNER_APP_BASE}/rental-bookings`;
  if (s === 'support' || s === 'help') return PARTNER_SUPPORT_PATH;
  return `${PARTNER_APP_BASE}/${s}`;
}

function getSectionFromPath(pathname: string): SupplierSection | null {
  const base = PARTNER_APP_BASE;
  if (pathname === base || pathname === `${base}/`) return 'dashboard';
  const match = pathname.match(new RegExp(`^${base}/([a-z-]+)`));
  if (!match) return null;
  if (match[1] === 'settings') return 'business-profile';
  const aliased = PATH_ALIASES[match[1]];
  if (aliased) return aliased;
  return null;
}

function isSupplierLoginPath(pathname: string): boolean {
  const p = pathname.replace(/\/$/, '') || '/';
  return p === PARTNER_LOGIN_PATH || p === PARTNER_SIGNUP_PATH;
}

function isPartnerLandingPath(pathname: string): boolean {
  const p = pathname.replace(/\/$/, '') || '/';
  if (p === PARTNER_LANDING_DEV_PATH) return true;
  if (typeof window === 'undefined') return false;
  return window.location.hostname === 'partner.traverion.com' && (p === '/' || p === '');
}

function isPartnerResetPasswordPath(pathname: string): boolean {
  const p = pathname.replace(/\/$/, '') || '/';
  return p === PARTNER_RESET_PASSWORD_PATH;
}

function isSupplierPortalPath(pathname: string): boolean {
  return (
    pathname === PARTNER_APP_BASE ||
    pathname === `${PARTNER_APP_BASE}/` ||
    pathname.startsWith(`${PARTNER_APP_BASE}/`)
  );
}

export default function SupplierLayout() {
  const { user, loading, signOut, isSupabase } = useSupplierAuth();
  // Phase 1755: Create listing CTA is editor-only (matches listings write RLS).
  const { role, roleStatus } = useSupplierRole();
  const canCreateListings =
    (roleStatus === 'ready' || roleStatus === 'error') && canManageBookings(role);
  const [partnerProfileGate, setPartnerProfileGate] = useState<PartnerProfileGate | null>(null);
  const [partnerGateRetryKey, setPartnerGateRetryKey] = useState(0);
  const blockedRedirectStarted = useRef(false);
  const hadPartnerSessionRef = useRef(false);
  const partnerGateEpochRef = useRef(0);
  const [section, setSection] = useState<SupplierSection>(() => getSectionFromPath(window.location.pathname) ?? 'dashboard');

  useEffect(() => {
    document.title = `${partnerSectionTitle(section)} · Traverion Partner`;
  }, [section]);

  const [payoutIban, setPayoutIban] = useState('');
  const [payoutBic, setPayoutBic] = useState('');
  const [payoutVerificationStatus, setPayoutVerificationStatus] = useState('');
  const [payoutVerificationSubmittedAt, setPayoutVerificationSubmittedAt] = useState('');
  const [businessVerificationFeedback, setBusinessVerificationFeedback] = useState('');
  const [payoutVerificationFeedback, setPayoutVerificationFeedback] = useState('');
  const [payoutSaving, setPayoutSaving] = useState(false);
  const [payoutMessage, setPayoutMessage] = useState<'success' | 'error' | null>(null);
  const [paymentCycle, setPaymentCycle] = useState<'monthly' | 'biweekly' | ''>('');
  const [payoutThreshold, setPayoutThreshold] = useState<string>('');
  const [businessType, setBusinessType] = useState<'company' | 'individual' | ''>('');
  /** Last server-backed business_type for verification lock (not in-progress dropdown edits). */
  const [businessTypeAtLastFetch, setBusinessTypeAtLastFetch] = useState<'company' | 'individual' | ''>('');
  const [companyLegalName, setCompanyLegalName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [companyRegistrationNumber, setCompanyRegistrationNumber] = useState('');
  const [managingDirectors, setManagingDirectors] = useState('');
  const [addressStreet, setAddressStreet] = useState('');
  const [addressCountry, setAddressCountry] = useState('');
  const [addressCity, setAddressCity] = useState('');
  const [addressPostalCode, setAddressPostalCode] = useState('');
  const [taxId, setTaxId] = useState('');
  const [vatId, setVatId] = useState('');
  const [verificationStatus, setVerificationStatus] = useState<string>('');
  const [verificationSubmittedAt, setVerificationSubmittedAt] = useState<string>('');
  const [insurancePolicyNumber, setInsurancePolicyNumber] = useState('');
  const [insuranceCoverage, setInsuranceCoverage] = useState('');
  const [insuranceStart, setInsuranceStart] = useState('');
  const [insuranceEnd, setInsuranceEnd] = useState('');
  const [insuranceProvider, setInsuranceProvider] = useState('');
  const [companySaving, setCompanySaving] = useState(false);
  const [companyMessage, setCompanyMessage] = useState<'success' | 'error' | null>(null);
  const [onboardingListingCount, setOnboardingListingCount] = useState<number | null>(null);
  const [onboardingFirstTourListingId, setOnboardingFirstTourListingId] = useState<string | null>(null);
  const [onboardingProfile, setOnboardingProfile] = useState<SupplierProfileRow | null>(null);
  const [onboardingProfileReady, setOnboardingProfileReady] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('traverion_partner_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const mobileAccountRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(mobileAccountOpen, mobileAccountRef, () => setMobileAccountOpen(false));
  const [settingsFocus, setSettingsFocus] = useState<AccountShortcutTarget | null>(null);
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [businessProfileTab, setBusinessProfileTab] = useState<BusinessProfileTab>('company');
  const [privacyPolicyText, setPrivacyPolicyText] = useState('');
  const [termsConditionsText, setTermsConditionsText] = useState('');
  const [legalSaving, setLegalSaving] = useState(false);
  const [legalMessage, setLegalMessage] = useState<'success' | 'error' | null>(null);
  const [legalDocModal, setLegalDocModal] = useState<'privacy' | 'terms' | null>(null);
  const [verificationSending, setVerificationSending] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState<'sent' | 'error' | null>(null);
  const [businessLogoUrl, setBusinessLogoUrl] = useState<string>('');
  const [companyRegistrationPath, setCompanyRegistrationPath] = useState('');
  const [pathEpoch, setPathEpoch] = useState(0);
  const [pageEnterKey, setPageEnterKey] = useState(0);
  const [pageEnterClass, setPageEnterClass] = useState('lux-page-enter w-full min-w-0');
  const [unknownPartnerPath, setUnknownPartnerPath] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const mainPaneRef = useRef<HTMLDivElement>(null);
  const prevSectionRef = useRef<SupplierSection | null>(null);
  const partnerHubUserIdRef = useRef<string | null>(null);
  const partnerProfileGenRef = useRef(0);

  const supplierEmail = typeof user?.email === 'string' ? user.email : '';
  const supplierEmailVerified = Boolean((user as { email_confirmed_at?: string | null } | null)?.email_confirmed_at);

  /** Supabase may emit new `user` object references (e.g. auth refresh); gate only on stable id + retry. */
  const partnerGateUserRef = useRef(user);
  partnerGateUserRef.current = user;

  useEffect(() => {
    const client = supabase;
    if (!user?.id || !isSupabase || !client) {
      setPartnerProfileGate(null);
      return;
    }
    const uid = user.id;
    const epoch = ++partnerGateEpochRef.current;
    let cancelled = false;
    setPartnerProfileGate({ kind: 'pending', forUserId: uid });

    const stale = () => cancelled || epoch !== partnerGateEpochRef.current;

    /**
     * If `supplier_profiles` is missing, create it when we can prove partner intent:
     * - Fresh `getUser()` metadata (JWT/session can omit fields right after confirm), or
     * - Partner sign-up metadata on session user, or
     * - They already own listings as this supplier (RLS-safe).
     */
    const tryRepairPartnerProfileRow = async () => {
      if (stale()) return;
      const access = await supplierProfileAccess(client, uid);
      if (stale()) return;
      // Active, closed, and unreadable rows must not be upserted.
      if (access !== 'missing') return;

      const { data: freshAuth } = await client.auth.getUser();
      if (stale()) return;
      const fromServer = freshAuth.user;
      const sessionUser = partnerGateUserRef.current;
      const candidate = fromServer ?? sessionUser;
      if (!candidate) return;

      if (authUserHasPartnerSignupMetadata(candidate)) {
        const res = await ensureSupplierProfileFromAuthUser(candidate);
        if (!res.success && typeof console !== 'undefined') {
          console.warn('[Traverion partner] supplier_profiles repair (metadata) failed:', res.error);
        }
        return;
      }

      if (sessionUser && authUserHasPartnerSignupMetadata(sessionUser)) {
        const res = await ensureSupplierProfileFromAuthUser(sessionUser);
        if (!res.success && typeof console !== 'undefined') {
          console.warn('[Traverion partner] supplier_profiles repair (session metadata) failed:', res.error);
        }
        return;
      }

      const owns = await supplierOwnsAnyListing(client, uid);
      if (stale()) return;
      if (owns === true) {
          // Create the row without inventing a brand from the email local-part (e.g. "contact").
          const res = await ensureSupplierProfile(uid, {});
          if (!res.success && typeof console !== 'undefined') {
            console.warn('[Traverion partner] supplier_profiles repair (listings) failed:', res.error);
          }
        }
    };

    const run = async () => {
      const access = await supplierProfileAccess(client, uid);
      if (stale()) return;
      if (access === 'archived') {
        const email = typeof partnerGateUserRef.current?.email === 'string'
          ? partnerGateUserRef.current.email
          : undefined;
        setPartnerAuthFlash({
          message: 'This partner account was closed. Register again to start a new partner account.',
          email,
          tab: 'signup',
        });
        await signOut();
        return;
      }
      if (access === 'active') {
        setPartnerProfileGate({ kind: 'resolved', forUserId: uid, allowed: true });
        return;
      }
      if (access === 'unknown') {
        setPartnerProfileGate({ kind: 'failed', forUserId: uid });
        return;
      }
      if (access === 'missing') await tryRepairPartnerProfileRow();

      let falseStreak = 0;
      const maxPasses = 2;
      for (let attempt = 0; attempt < maxPasses && !stale(); attempt++) {
        // Phase 1201: allow team JWTs without inventing a supplier_profiles row.
        const ok = await userCanAccessPartnerPortal(client, uid);
        if (stale()) return;
        if (ok === true) {
          setPartnerProfileGate({ kind: 'resolved', forUserId: uid, allowed: true });
          return;
        }
        if (ok === false) {
          falseStreak += 1;
          // One cold false can be auth-header lag. A second false is a real block.
          if (partnerPortalAccessFalseShouldBlock({ falseStreak, attempt })) {
            setPartnerProfileGate({ kind: 'resolved', forUserId: uid, allowed: false });
            return;
          }
        } else {
          setPartnerProfileGate({ kind: 'failed', forUserId: uid });
          return;
        }
        if (attempt < maxPasses - 1) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      if (stale()) return;
      setPartnerProfileGate({ kind: 'failed', forUserId: uid });
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [user?.id, isSupabase, partnerGateRetryKey, signOut]);

  const partnerGateView = (() => {
    if (!user?.id) return 'anon' as const;
    if (!partnerProfileGate || partnerProfileGate.forUserId !== user.id) return 'checking' as const;
    if (partnerProfileGate.kind === 'pending') return 'checking' as const;
    if (partnerProfileGate.kind === 'failed') return 'error' as const;
    return partnerProfileGate.allowed ? ('allowed' as const) : ('blocked' as const);
  })();

  useEffect(() => {
    if (user && partnerGateView === 'allowed') hadPartnerSessionRef.current = true;
  }, [user, partnerGateView]);

  useEffect(() => {
    if (partnerGateView !== 'allowed') return;
    prefetchPartnerPrimarySections();
  }, [partnerGateView]);

  useEffect(() => {
    if (loading || signingOut) return;
    if (partnerGateView === 'blocked') return;
    const kind =
      !user ? 'anon'
      : partnerGateView === 'checking' ? 'checking-profile'
      : partnerGateView === 'error' ? 'error'
      : partnerGateView === 'allowed' ? 'partner'
      : 'unknown';
    const pathname = window.location.pathname;
    const returnPath = peekPartnerReturnPath();
    if (kind === 'anon' && isSupplierPortalPath(pathname)) {
      rememberPartnerReturnPath(pathname, window.location.search);
      if (hadPartnerSessionRef.current) {
        setPartnerAuthFlash({
          message: 'Your session ended. Sign in to continue where you left off.',
          tab: 'signin',
        });
      }
    }
    const dest = partnerRedirectForSession({
      kind,
      pathname,
      hostname: window.location.hostname,
      returnPath,
    });
    if (kind === 'partner' && returnPath) {
      const returnPathname = returnPath.split('?')[0] ?? returnPath;
      if (pathEquals(pathname, returnPathname)) consumePartnerReturnPath();
    }
    if (dest) replaceHrefIfChanged(dest);
  }, [loading, user, partnerGateView, signingOut]);

  useEffect(() => {
    if (!user?.id) blockedRedirectStarted.current = false;
  }, [user?.id]);

  useEffect(() => {
    if (partnerGateView !== 'blocked' || !user?.id) return;
    if (blockedRedirectStarted.current) return;
    blockedRedirectStarted.current = true;

    const email = typeof user.email === 'string' ? user.email.trim() : '';
    const travelerSignInUrl = `${publicSiteBaseUrl()}/log-in`;
    const partnerMeta = authUserHasPartnerSignupMetadata(user);

    void (async () => {
      // Phase 1857: partner-signup JWTs must not be auto-signed-out on a false-negative
      // portal gate — leave them on an error/retry surface instead.
      if (!partnerPortalBlockedShouldSignOut({ hasPartnerSignupMetadata: partnerMeta })) {
        blockedRedirectStarted.current = false;
        setPartnerProfileGate({ kind: 'failed', forUserId: user.id });
        return;
      }
      let message = partnerSignInTravelerOnlyEmailError(travelerSignInUrl);
      try {
        const consumerRow = await fetchConsumerProfile(user.id);
        if (!consumerRow) {
          message =
            'No Traverion partner profile is linked to this account. Sign in with a partner email or register as a partner below.';
        }
      } catch {
        /* keep traveler-oriented default */
      }
      setPartnerAuthFlash({ message, email: email || undefined, tab: 'signin' });
      await signOut();
      replacePathIfChanged(PARTNER_LOGIN_PATH);
    })();
  }, [partnerGateView, user?.id, user?.email, user, signOut]);

  useLayoutEffect(() => {
    const clearPartnerWorkspaceProfileState = () => {
      setProfileDisplayName('');
      setPayoutIban('');
      setPayoutBic('');
      setPayoutVerificationStatus('');
      setPayoutVerificationSubmittedAt('');
      setBusinessVerificationFeedback('');
      setPayoutVerificationFeedback('');
      setPaymentCycle('');
      setPayoutThreshold('');
      setBusinessType('');
      setBusinessTypeAtLastFetch('');
      setCompanyLegalName('');
      setContactPhone('');
      setCompanyRegistrationNumber('');
      setManagingDirectors('');
      setAddressStreet('');
      setAddressCountry('');
      setAddressCity('');
      setAddressPostalCode('');
      setTaxId('');
      setVatId('');
      setVerificationStatus('');
      setVerificationSubmittedAt('');
      setInsurancePolicyNumber('');
      setInsuranceCoverage('');
      setInsuranceStart('');
      setInsuranceEnd('');
      setInsuranceProvider('');
      setPrivacyPolicyText('');
      setTermsConditionsText('');
      setBusinessLogoUrl('');
      setCompanyRegistrationPath('');
      setPayoutMessage(null);
      setCompanyMessage(null);
      setLegalMessage(null);
    };
    if (!user?.id) {
      partnerHubUserIdRef.current = null;
      partnerProfileGenRef.current += 1;
      clearPartnerWorkspaceProfileState();
      return;
    }
    // Phase 1382 + layout: clear prior partner PII before paint on account switch (Account hub 1378 parity).
    if (partnerHubUserIdRef.current !== user.id) {
      partnerHubUserIdRef.current = user.id;
      partnerProfileGenRef.current += 1;
      clearPartnerWorkspaceProfileState();
    }
  }, [user?.id]);

  useEffect(() => {
    if ((section !== 'business-profile' && section !== 'account-settings') || !user?.id || !isSupabase) return;
    const uid = user.id;
    const gen = partnerProfileGenRef.current;
    fetchSupplierProfile(uid).then((p) => {
      if (gen !== partnerProfileGenRef.current) return;
      if (p) {
        setProfileDisplayName(p.display_name ?? '');
        setPayoutIban(p.payout_iban ?? '');
        setPayoutBic(p.payout_bic ?? '');
        setPayoutVerificationStatus((p.payout_verification_status ?? '').trim());
        setPayoutVerificationSubmittedAt(
          p.payout_verification_submitted_at ? String(p.payout_verification_submitted_at) : ''
        );
        setBusinessVerificationFeedback((p.business_verification_feedback ?? '').trim());
        setPayoutVerificationFeedback((p.payout_verification_feedback ?? '').trim());
        setPaymentCycle(p.payment_cycle ?? '');
        setPayoutThreshold(String(p.payout_threshold_min ?? ''));
        const bt = (p.business_type ?? '') as '' | 'company' | 'individual';
        setBusinessType(bt);
        setBusinessTypeAtLastFetch(bt);
        setCompanyLegalName(p.company_legal_name ?? '');
        setContactPhone(p.contact_phone ?? '');
        setCompanyRegistrationNumber(p.company_registration_number ?? '');
        setManagingDirectors(p.managing_directors ?? '');
        const hasStructured =
          (p.address_street ?? '').trim() ||
          (p.address_city ?? '').trim() ||
          (p.address_postal_code ?? '').trim() ||
          (p.address_country ?? '').trim();
        if (hasStructured) {
          setAddressStreet(p.address_street ?? '');
          setAddressCity(p.address_city ?? '');
          setAddressPostalCode(p.address_postal_code ?? '');
          setAddressCountry(p.address_country ?? '');
        } else {
          setAddressStreet((p.business_address ?? '').trim());
          setAddressCity('');
          setAddressPostalCode('');
          setAddressCountry('');
        }
        setTaxId(p.tax_id ?? '');
        setVatId(p.vat_id ?? '');
        setVerificationStatus(p.verification_status ?? '');
        setVerificationSubmittedAt(
          p.verification_submitted_at ? String(p.verification_submitted_at) : ''
        );
        setInsurancePolicyNumber(p.insurance_policy_number ?? '');
        setInsuranceCoverage(p.insurance_coverage ?? '');
        setInsuranceStart(p.insurance_start ?? '');
        setInsuranceEnd(p.insurance_end ?? '');
        setInsuranceProvider(p.insurance_provider ?? '');
        setPrivacyPolicyText(p.privacy_policy_text ?? '');
        setTermsConditionsText(p.terms_conditions_text ?? '');
        setBusinessLogoUrl((p.business_logo_url ?? '').trim());
        setCompanyRegistrationPath((p.company_registration_document_path ?? '').trim());
      }
    });
  }, [section, user?.id, isSupabase]);

  const refreshSupplierOnboardingSignals = useCallback(async () => {
    if (!user?.id || !isSupabase) {
      setOnboardingListingCount(null);
      setOnboardingFirstTourListingId(null);
      setOnboardingProfile(null);
      setOnboardingProfileReady(true);
      setVerificationStatus('');
      setVerificationSubmittedAt('');
      setPayoutVerificationStatus('');
      setPayoutVerificationSubmittedAt('');
      setBusinessVerificationFeedback('');
      setPayoutVerificationFeedback('');
      return;
    }
    const uid = user.id;
    const gen = partnerProfileGenRef.current;
    try {
      const [profile, listings] = await Promise.all([
        fetchSupplierProfile(uid),
        fetchMyListings(uid),
      ]);
      if (gen !== partnerProfileGenRef.current) return;
      setOnboardingListingCount(listings.length);
      const firstTour = listings.find((l) => inventoryFamilyFromListing(l) === 'tour');
      setOnboardingFirstTourListingId(firstTour?.id ?? null);
      if (profile?.archived_at) {
        setPartnerAuthFlash({
          message: 'This partner account was closed. Register again to start a new partner account.',
          email: typeof user.email === 'string' ? user.email : undefined,
          tab: 'signup',
        });
        await signOut();
        return;
      }
      setOnboardingProfile(profile);
      setOnboardingProfileReady(true);
      setProfileDisplayName((profile?.display_name ?? '').trim());
      setCompanyLegalName((profile?.company_legal_name ?? '').trim());
      setVerificationStatus((profile?.verification_status ?? '').trim());
      setVerificationSubmittedAt(
        profile?.verification_submitted_at ? String(profile.verification_submitted_at) : ''
      );
      setPayoutVerificationStatus((profile?.payout_verification_status ?? '').trim());
      setPayoutVerificationSubmittedAt(
        profile?.payout_verification_submitted_at ? String(profile.payout_verification_submitted_at) : ''
      );
      setBusinessVerificationFeedback((profile?.business_verification_feedback ?? '').trim());
      setPayoutVerificationFeedback((profile?.payout_verification_feedback ?? '').trim());
    } catch {
      if (gen !== partnerProfileGenRef.current) return;
      setOnboardingListingCount(null);
      setOnboardingProfileReady(true);
    }
  }, [user?.id, isSupabase, signOut]);

  useEffect(() => {
    void refreshSupplierOnboardingSignals();
  }, [refreshSupplierOnboardingSignals, section]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshSupplierOnboardingSignals();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshSupplierOnboardingSignals]);

  useEffect(() => {
    if (!user?.id) return;
    return subscribePartnerSetupSaved((detail) => {
      if (detail.userId === user.id) void refreshSupplierOnboardingSignals();
    });
  }, [user?.id, refreshSupplierOnboardingSignals]);

  useEffect(() => {
    if (verificationStatus !== 'pending') return;
    const timer = window.setInterval(() => void refreshSupplierOnboardingSignals(), 15000);
    return () => window.clearInterval(timer);
  }, [verificationStatus, refreshSupplierOnboardingSignals]);

  useEffect(() => {
    const ev = 'traverion:supplier-onboarding-refresh';
    const onRefresh = () => void refreshSupplierOnboardingSignals();
    window.addEventListener(ev, onRefresh);
    return () => window.removeEventListener(ev, onRefresh);
  }, [refreshSupplierOnboardingSignals]);

  useEffect(() => {
    const syncFromPath = (fromPop: boolean) => {
      const pathname = window.location.pathname.replace(/\/$/, '') || '/';
      // Legacy /partner/help → canonical /partner/support
      if (pathname === PARTNER_HELP_PATH || pathname.endsWith('/partner/help')) {
        replacePathIfChanged(PARTNER_SUPPORT_PATH);
      }
      const s = getSectionFromPath(window.location.pathname);
      if (s) {
        setSection(s);
        setUnknownPartnerPath(false);
      } else if (isSupplierPortalPath(pathname)) {
        setUnknownPartnerPath(true);
      } else {
        setUnknownPartnerPath(false);
      }
      if (fromPop) setPathEpoch((e) => e + 1);
    };
    syncFromPath(false);
    const onPop = () => syncFromPath(true);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Directional main-pane enter for Inbox ↔ Booking Details (sidebar stays put).
  useLayoutEffect(() => {
    const prev = prevSectionRef.current;
    prevSectionRef.current = section;
    if (prev == null || prev === section) return;
    const marked = consumePartnerPageTransition();
    let dir = marked;
    if (!dir && typeof window !== 'undefined') {
      const desk =
        section === 'bookings' || section === 'reservations' || section === 'rental-bookings';
      const wasDesk = prev === 'bookings' || prev === 'reservations' || prev === 'rental-bookings';
      if (prev === 'inbox' && desk) dir = 'forward';
      else if (wasDesk && section === 'inbox') dir = 'back';
    }
    const base = 'lux-page-enter w-full min-w-0';
    setPageEnterClass(
      dir === 'forward'
        ? `${base} lux-page-enter--forward`
        : dir === 'back'
          ? `${base} lux-page-enter--back`
          : base
    );
    setPageEnterKey((k) => k + 1);
  }, [section]);

  useEffect(() => {
    if (!settingsFocus) return;
    if (settingsFocus === 'legal' && section === 'business-profile' && businessProfileTab !== 'legal') return;
    const idMap: Record<AccountShortcutTarget, string> = {
      company: 'supplier-business-company',
      legal: 'supplier-business-legal',
      account: 'supplier-account-email',
      security: 'supplier-account-security',
      payout: 'supplier-business-payout',
    };
    const el = document.getElementById(idMap[settingsFocus]);
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    setSettingsFocus(null);
  }, [section, settingsFocus, businessProfileTab]);

  useEffect(() => {
    if (section !== 'business-profile') return;
    const applyHash = () => {
      const h = window.location.hash.replace(/^#/, '');
      if (h === 'supplier-business-payout') {
        navigateSupplierUrl(`${PARTNER_APP_BASE}/money?tab=settings`);
        return;
      }
      if (h === 'legal') setBusinessProfileTab('legal');
      else if (h === 'team') setBusinessProfileTab('team');
      else setBusinessProfileTab('company');
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [section]);

  // Prefer customer-facing brand (display_name); legal name is for verification only.
  const operatorDisplayName = profileDisplayName.trim() || companyLegalName.trim() || 'Your business';

  const formattedBusinessAddress = useMemo(
    () =>
      formatSupplierBusinessAddressFromParts({
        address_street: addressStreet,
        address_postal_code: addressPostalCode,
        address_city: addressCity,
        address_country: addressCountry,
      }),
    [addressStreet, addressPostalCode, addressCity, addressCountry]
  );

  const fillPrivacyTemplate = () => {
    const raw = applyLegalDate(defaultPrivacyPolicyTemplate());
    setPrivacyPolicyText(
      applyLegalPlaceholders(raw, {
        operatorName: operatorDisplayName,
        businessAddress: formattedBusinessAddress,
      })
    );
  };

  const fillTermsTemplate = () => {
    const raw = applyLegalDate(defaultTermsConditionsTemplate());
    setTermsConditionsText(
      applyLegalPlaceholders(raw, {
        operatorName: operatorDisplayName,
        businessAddress: formattedBusinessAddress,
      })
    );
  };

  useEffect(() => {
    mainPaneRef.current?.scrollTo({ top: 0 });
  }, [section]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const menu = accountMenuRef.current;
    const items = () =>
      Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    items()[0]?.focus();
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menu?.contains(target) || accountTriggerRef.current?.contains(target)) return;
      setAccountMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setAccountMenuOpen(false);
        accountTriggerRef.current?.focus();
        return;
      }
      const list = items();
      if (!list.length) return;
      const current = list.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        list[(current + 1) % list.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        list[(current <= 0 ? list.length - 1 : current - 1)]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        list[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        list[list.length - 1]?.focus();
      } else if (event.key === 'Tab') {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [accountMenuOpen]);

  const handleNavigate = (s: SupplierSection) => {
    setUnknownPartnerPath(false);
    setSection(s);
    window.history.pushState({}, '', pathForSection(s));
    window.dispatchEvent(new PopStateEvent('popstate'));
    setAccountMenuOpen(false);
    setMobileAccountOpen(false);
  };

  const openSettingsFocus = (target: AccountShortcutTarget) => {
    if (target === 'security') {
      handleNavigate('change-password');
      return;
    }
    if (target === 'payout') {
      navigateSupplierUrl(`${PARTNER_APP_BASE}/money?tab=settings`);
      return;
    }
    setSettingsFocus(target);
    if (target === 'account') {
      handleNavigate('account-settings');
    } else {
      handleNavigate('business-profile');
      if (target === 'legal') {
        window.location.hash = 'legal';
        setBusinessProfileTab('legal');
      } else {
        window.location.hash = 'company';
        setBusinessProfileTab('company');
      }
    }
  };

  const handleAuthenticated = () => {
    const ret = peekPartnerReturnPath();
    if (ret) {
      const pathOnly = ret.split('?')[0] ?? PARTNER_APP_BASE;
      setSection(getSectionFromPath(pathOnly) ?? 'dashboard');
      // Phase 1857: soft navigate — full location.replace remounts AuthProvider and raced a wipe.
      if (softReplacePathIfChanged(ret)) return;
      replaceHrefIfChanged(ret);
      return;
    }
    setSection('dashboard');
    if (!softReplacePathIfChanged(PARTNER_APP_BASE)) {
      replacePathIfChanged(PARTNER_APP_BASE);
    }
  };

  const handlePartnerSignOut = () => {
    if (signingOut) return;
    hadPartnerSessionRef.current = false;
    consumePartnerReturnPath();
    setSigningOut(true);
    setAccountMenuOpen(false);
    setMobileAccountOpen(false);
    const transitionId = beginAuthTransition({
      intent: 'logout',
      title: 'Signing you out...',
      message: 'Ending this session.',
    });
    void signOut()
      .then(() => {
        succeedAuthTransition(transitionId, {
          title: 'Successfully logged out!',
          message: 'See you on your next adventure.',
          page: 'login',
          navigate: () => window.location.replace(PARTNER_LOGIN_PATH),
        });
      })
      .catch(() => {
        setSigningOut(false);
        failAuthTransition(transitionId, 'Could not sign out. Try again.');
      });
  };

  void pathEpoch;
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const onLoginPath = isSupplierLoginPath(pathname);
  const onLandingPath = isPartnerLandingPath(pathname);
  const onPortalPath = isSupplierPortalPath(pathname);
  const partnerMarketingPage = partnerMarketingPageFromPathname(pathname);
  const onboardingHasListing = onboardingListingCount !== null && onboardingListingCount > 0;
  const verification = onboardingProfile ? supplierVerificationState(onboardingProfile) : null;
  const onboardingPresence = partnerOnboardingPresence(onboardingProfile);
  const setupMenuLabel = verification?.actionLabel || 'Continue setup';
  const showSetupEntry = onboardingPresence.kind === 'setup';
  const setupNotice = onboardingPresence.kind === 'pending' ? onboardingPresence.title : null;
  const openSavedSetup = () => {
    if (onboardingPresence.kind === 'setup') navigateSupplierUrl(onboardingPresence.href);
  };

  const continueUnifiedPhase = (phase: UnifiedSetupPhaseId) => {
    navigateSupplierUrl(`${PARTNER_APP_BASE}/onboarding?phase=${phase}`);
  };

  // A submitted review stays on Home. Payout setup stays available after the business is verified.
  useEffect(() => {
    if (section !== 'onboarding' || !onboardingProfileReady || !onboardingProfile) return;
    if (supplierSetupResumeHref(onboardingProfile)) return;
    navigateSupplierUrl(PARTNER_APP_BASE);
  }, [section, onboardingProfile, onboardingProfileReady]);

  // Legacy business-setup URLs still open onboarding. Verification opens the saved unified step.
  useEffect(() => {
    if (section === 'verification') {
      if (!onboardingProfileReady) return;
      const href = onboardingProfile ? supplierSetupResumeHref(onboardingProfile) : null;
      navigateSupplierUrl(href ?? `${PARTNER_APP_BASE}/settings`);
      return;
    }
    if (section !== 'business-setup') return;
    const params = new URLSearchParams(window.location.search);
    const step = (params.get('step') ?? '').trim();
    const phase: UnifiedSetupPhaseId =
      step === 'documents' || step === 'review' ? 'documents' : 'business';
    navigateSupplierUrl(`${PARTNER_APP_BASE}/onboarding?phase=${phase}`);
  }, [section, onboardingProfile, onboardingProfileReady]);

  const normalizedPathForVerify = pathname.replace(/\/$/, '') || '/';
  if (normalizedPathForVerify === PARTNER_EMAIL_VERIFIED_PATH) {
    return <PartnerEmailVerifiedPage />;
  }

  if (isPartnerResetPasswordPath(pathname)) {
    return <PartnerResetPasswordPage />;
  }

  if (loading || signingOut) {
    return <PartnerBusyScreen label={signingOut ? 'Signing out' : 'Loading partner workspace'} />;
  }

  if (partnerMarketingPage && isPartnerMarketingPathForCurrentHost(pathname)) {
    return <PartnerMarketingStaticPage pageId={partnerMarketingPage} />;
  }

  if (onLandingPath && !user) {
    return <PartnerLandingPage />;
  }

  if (onLandingPath && user && partnerGateView === 'allowed') {
    return <PartnerBusyScreen label="Opening partner workspace" />;
  }

  if (onPortalPath && !user) {
    return <PartnerBusyScreen label="Redirecting to login" />;
  }

  if (onLoginPath && user) {
    if (partnerGateView === 'checking' || partnerGateView === 'blocked') {
      return (
        <PartnerBusyScreen
          label={partnerGateView === 'blocked' ? 'Redirecting to sign in' : 'Checking partner account'}
        />
      );
    }
    if (partnerGateView === 'error') {
      return (
        <div className="min-h-screen bg-paper flex items-center justify-center px-4">
          <ErrorState
            title="Partner account unavailable"
            body="We could not verify your partner account. Check your connection and try again."
            retry={{ onClick: () => setPartnerGateRetryKey((k) => k + 1) }}
            extra={
              <button type="button" onClick={handlePartnerSignOut} className="tv-btn-ghost">
                Sign out
              </button>
            }
          />
        </div>
      );
    }
    if (partnerGateView === 'allowed') {
      return <PartnerBusyScreen label="Opening partner workspace" />;
    }
  }

  const needsPartnerProfileGate = Boolean(user && onPortalPath);
  if (needsPartnerProfileGate) {
    if (partnerGateView === 'checking') {
      return <PartnerBusyScreen label="Checking partner account" />;
    }
    if (partnerGateView === 'error') {
      return (
        <div className="min-h-screen bg-paper flex items-center justify-center px-4">
          <ErrorState
            title="Partner account unavailable"
            body="We could not verify your partner account. Check your connection and try again."
            retry={{ onClick: () => setPartnerGateRetryKey((k) => k + 1) }}
            extra={
              <button type="button" onClick={handlePartnerSignOut} className="tv-btn-ghost">
                Sign out
              </button>
            }
          />
        </div>
      );
    }
    if (partnerGateView === 'blocked') {
      return <PartnerBusyScreen label="Redirecting to sign in" />;
    }
  }

  if (onLoginPath && !user) {
    const p = pathname.replace(/\/$/, '') || '/';
    return (
      <PartnerAuthPage
        mode={p === PARTNER_SIGNUP_PATH ? 'signup' : 'signin'}
        onAuthenticated={handleAuthenticated}
        isSupabase={isSupabase}
      />
    );
  }

  return (
    <div className="partner-app-shell text-slate-900">
      <SkipLink />

      <div
        className={`partner-workspace${
          section === 'onboarding' || section === 'verification' || section === 'business-setup'
            ? ' partner-workspace--focus'
            : ''
        }`}
      >
        {section === 'onboarding' ||
        section === 'verification' ||
        section === 'business-setup' ? null : (
          <PartnerSidebar
            primary={PARTNER_SIDEBAR_PRIMARY}
            footer={PARTNER_SIDEBAR_FOOTER}
            activeSection={section}
            businessLabel={operatorDisplayName}
            onNavigate={(id) => handleNavigate(id as SupplierSection)}
            onHome={() => handleNavigate('dashboard')}
            onCreate={() => handleNavigate('create')}
            canCreate={canCreateListings}
            showFinishSetup={showSetupEntry}
            finishSetupLabel={setupMenuLabel}
            setupNotice={setupNotice}
            onFinishSetup={openSavedSetup}
            collapsed={sidebarCollapsed}
            onToggleCollapsed={() =>
              setSidebarCollapsed((v) => {
                const next = !v;
                try {
                  localStorage.setItem('traverion_partner_sidebar_collapsed_v1', next ? '1' : '0');
                } catch {
                  /* ignore */
                }
                return next;
              })
            }
          />
        )}

        <div className="partner-main-pane" ref={mainPaneRef}>
          {section === 'onboarding' ||
          section === 'verification' ||
          section === 'business-setup' ? null : (
          <header className="partner-topbar sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
            <div className="partner-topbar__bar">
              <button
                type="button"
                onClick={() => handleNavigate('dashboard')}
                className="lux-flat md:hidden flex items-center gap-2 shrink-0"
                aria-label="Partner home"
              >
                <img src={BRAND_LOGO_SRC} alt="" className="h-7 w-7 object-contain" />
                <span className="font-sans text-[10px] font-semibold tracking-[0.18em] text-slate-800">TRAVERION</span>
              </button>
              <div className="partner-account">
                <button
                  type="button"
                  ref={accountTriggerRef}
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  onKeyDown={(event) => {
                    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !accountMenuOpen) {
                      event.preventDefault();
                      event.stopPropagation();
                      setAccountMenuOpen(true);
                    }
                  }}
                  className="partner-account-trigger"
                  aria-label={supplierEmail ? `Account menu, ${supplierEmail}` : 'Account menu'}
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  aria-controls="partner-account-menu"
                >
                  <span className="partner-account-trigger__mark">
                    {(user?.email ?? user?.id ?? 'S').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="partner-account-trigger__email" title={supplierEmail || undefined}>
                    {supplierEmail || 'Account'}
                  </span>
                </button>
                {accountMenuOpen && (
                  <div
                    id="partner-account-menu"
                    ref={accountMenuRef}
                    role="menu"
                    aria-label="Account"
                    className="partner-account-menu"
                  >
                    <div className="partner-account-menu__identity">
                      <p className="partner-account-menu__name">{operatorDisplayName}</p>
                      {supplierEmail ? (
                        <p className="partner-account-menu__email" title={supplierEmail}>
                          {supplierEmail}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      aria-current={section === 'account-settings' ? 'page' : undefined}
                      onClick={() => openSettingsFocus('account')}
                      className="partner-account-menu__item"
                    >
                      <Settings strokeWidth={1.75} aria-hidden />
                      Account settings
                    </button>
                    {showSetupEntry && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          openSavedSetup();
                        }}
                        className="partner-account-menu__item"
                      >
                        <ListChecks strokeWidth={1.75} aria-hidden />
                        {setupMenuLabel}
                      </button>
                    )}
                    <div className="partner-account-menu__signout">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handlePartnerSignOut}
                        className="partner-account-menu__item"
                      >
                        <LogOut strokeWidth={1.75} aria-hidden />
                        Sign out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>
          )}

          {section !== 'verification' && mobileAccountOpen && (
            <div
              ref={mobileAccountRef}
              className="md:hidden fixed inset-0 z-50 bg-white pt-[env(safe-area-inset-top)] motion-safe:animate-fade-in"
              role="dialog"
              aria-modal="true"
              aria-labelledby="partner-more-title"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200/80">
                <h2 id="partner-more-title" className="text-[17px] font-semibold text-slate-900">More</h2>
                <button
                  type="button"
                  onClick={() => setMobileAccountOpen(false)}
                  className="lux-tap-target inline-flex min-h-11 min-w-11 items-center justify-center p-2 text-slate-500"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="px-4 pb-10 overflow-y-auto max-h-[calc(100dvh-3.5rem)]">
                {canCreateListings ? (
                  <button
                    type="button"
                    onClick={() => handleNavigate('create')}
                    className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-md bg-finland px-3 py-3 text-[15px] font-semibold text-white"
                    aria-label="Create listing"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                    Create listing
                  </button>
                ) : null}
                {PARTNER_MORE_GROUPS.map((group) => (
                  <div key={group.id} className="pt-4">
                    <p className="pb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-slate-400">{group.label}</p>
                    {group.items.map((item) => {
                      const active = section === item.id;
                      return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id as SupplierSection)}
                        aria-current={active ? 'page' : undefined}
                        className={`partner-nav-item lux-flat w-full flex items-center gap-3 text-left rounded-md px-2 py-3 text-[15px] ${
                          active ? 'bg-finland/[0.07] text-finland font-medium' : 'text-slate-700'
                        }`}
                      >
                        <item.icon className={`w-4 h-4 shrink-0 ${active ? 'text-finland' : 'text-slate-400'}`} strokeWidth={1.7} aria-hidden />
                        {item.label}
                      </button>
                      );
                    })}
                  </div>
                ))}
                <div className="pt-4">
                  <p className="pb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-slate-400">Account</p>
                  {supplierEmail ? (
                    <p className="px-2 py-2 text-[13px] text-slate-500 truncate min-w-0" title={supplierEmail}>
                      {supplierEmail}
                    </p>
                  ) : null}
                  {showSetupEntry && (
                    <button type="button" onClick={openSavedSetup} className="partner-nav-item lux-flat w-full text-left rounded-md px-2 py-3 text-[15px] text-slate-700">
                      {setupMenuLabel}
                    </button>
                  )}
                  {!showSetupEntry && setupNotice ? (
                    <p className="px-2 py-3 text-[15px] font-semibold text-slate-600" role="status">
                      {setupNotice}
                    </p>
                  ) : null}
                  <button type="button" onClick={handlePartnerSignOut} className="partner-nav-item lux-flat w-full text-left rounded-md px-2 py-3 text-[15px] text-rose-700">
                    Sign out
                  </button>
                </div>
              </div>
            </div>
          )}

          <main
            id="main-content"
            tabIndex={-1}
            className={
              section === 'onboarding' || section === 'verification' || section === 'business-setup'
                ? 'flex min-h-0 flex-1 flex-col bg-white p-0'
                : partnerPageFrameClass(
                    section === 'availability' || section === 'calendar'
                      ? 'ops'
                      : section === 'dashboard'
                        ? 'home'
                        : 'default'
                  )
            }
          >
            <div
              key={pageEnterKey}
              className={`${pageEnterClass}${
                section === 'onboarding' || section === 'verification' || section === 'business-setup'
                  ? ' flex min-h-0 flex-1 flex-col'
                  : ''
              }`}
            >
              <ChunkLoadErrorBoundary resetKey={section}>
              <Suspense fallback={<PartnerSectionFallback />}>
                {unknownPartnerPath ? (
                  <div className="py-16 max-w-md">
                    <h1 className="font-display text-3xl text-ink">This page is not available</h1>
                    <p className="mt-3 text-ink-muted leading-relaxed">
                      That address is not a Partner workspace. Use Home, Listings, Bookings, or More.
                    </p>
                    <button type="button" className="tv-btn-primary mt-8" onClick={() => handleNavigate('dashboard')}>
                      Back to Today
                    </button>
                  </div>
                ) : (
                  <>
                    {section === 'onboarding' && (
                      <PartnerOnboarding
                        profile={onboardingProfile}
                        profileReady={onboardingProfileReady}
                        onSkip={() => handleNavigate('dashboard')}
                        onContinuePhase={continueUnifiedPhase}
                        onProfileRefresh={(next) => {
                          setOnboardingProfile(next);
                          void refreshSupplierOnboardingSignals();
                        }}
                        onTours={() => {
                          if (onboardingHasListing) {
                            handleNavigate('listings');
                          } else {
                            navigateSupplierUrl(PARTNER_CREATE_PATH);
                          }
                        }}
                        onDepartures={() => {
                          if (onboardingFirstTourListingId) {
                            openSupplierCalendar(onboardingFirstTourListingId);
                            return;
                          }
                          handleNavigate('availability');
                        }}
                        hasListing={onboardingHasListing}
                      />
                    )}
                    {section === 'dashboard' && <SupplierDashboard />}
                    {section === 'create' && <PartnerCreateListingPage />}
                    {section === 'listings' && <SupplierListings />}
                    {section === 'calendar' && <SupplierUnifiedCalendar />}
                    {section === 'availability' && <SupplierAvailability />}
                    {section === 'bookings' && <SupplierBookings />}
                    {section === 'reservations' && <SupplierBookings inventoryFamily="stay" />}
                    {section === 'rental-bookings' && <SupplierBookings inventoryFamily="rental" />}
                    {section === 'stay-calendar' && <SupplierStayCalendar />}
                    {section === 'rental-calendar' && <SupplierRentalCalendar />}
                    {section === 'inbox' && <SupplierInbox />}
                    {/* Keep Income hub mounted during verification so return never remounts 3 blank skeletons. */}
                    {(section === 'earnings' || section === 'verification') && (
                      <div
                        className={section === 'earnings' ? undefined : 'hidden'}
                        aria-hidden={section !== 'earnings'}
                      >
                        <SupplierEarnings />
                      </div>
                    )}
                    {section === 'business-setup' && <BusinessSetupPage />}
                    {section === 'discounts' && <SupplierDiscountsOffers />}
                    {section === 'reviews' && <SupplierReviews />}
                    {section === 'pickup' && <SupplierPickupPlanner />}
                    {section === 'performance' && <SupplierPerformance />}
                    {(section === 'support' || section === 'help') && <PartnerSupportPage />}
                    {section === 'change-password' && (
                      <SupplierChangePassword
                        onBack={() => handleNavigate('account-settings')}
                        userEmail={supplierEmail}
                        isSupabase={isSupabase}
                        supabase={supabase}
                      />
                    )}
                    {(section === 'business-profile' || section === 'account-settings') && (
                      <SupplierSettingsPages
                        variant={section === 'account-settings' ? 'account-settings' : 'business-profile'}
                        user={user as User | null}
                        isSupabase={isSupabase}
                        supabase={supabase}
                        supplierEmail={supplierEmail}
                        supplierEmailVerified={supplierEmailVerified}
                        verificationSending={verificationSending}
                        verificationMessage={verificationMessage}
                        setVerificationMessage={setVerificationMessage}
                        setVerificationSending={setVerificationSending}
                        handleNavigate={(s) => handleNavigate(s as SupplierSection)}
                        businessProfileTab={businessProfileTab}
                        setBusinessProfileTab={setBusinessProfileTab}
                        payoutIban={payoutIban}
                        setPayoutIban={setPayoutIban}
                        payoutBic={payoutBic}
                        setPayoutBic={setPayoutBic}
                        payoutVerificationStatus={payoutVerificationStatus}
                        payoutVerificationSubmittedAt={payoutVerificationSubmittedAt}
                        setPayoutVerificationStatus={setPayoutVerificationStatus}
                        setPayoutVerificationSubmittedAt={setPayoutVerificationSubmittedAt}
                        businessVerificationFeedback={businessVerificationFeedback}
                        payoutVerificationFeedback={payoutVerificationFeedback}
                        setBusinessVerificationFeedback={setBusinessVerificationFeedback}
                        setPayoutVerificationFeedback={setPayoutVerificationFeedback}
                        paymentCycle={paymentCycle}
                        setPaymentCycle={setPaymentCycle}
                        payoutThreshold={payoutThreshold}
                        setPayoutThreshold={setPayoutThreshold}
                        payoutSaving={payoutSaving}
                        payoutMessage={payoutMessage}
                        setPayoutSaving={setPayoutSaving}
                        setPayoutMessage={setPayoutMessage}
                        updateSupplierPayout={updateSupplierPayout}
                        businessType={businessType}
                        setBusinessType={setBusinessType}
                        profileDisplayName={profileDisplayName}
                        setProfileDisplayName={setProfileDisplayName}
                        companyLegalName={companyLegalName}
                        setCompanyLegalName={setCompanyLegalName}
                        contactPhone={contactPhone}
                        setContactPhone={setContactPhone}
                        companyRegistrationNumber={companyRegistrationNumber}
                        setCompanyRegistrationNumber={setCompanyRegistrationNumber}
                        managingDirectors={managingDirectors}
                        setManagingDirectors={setManagingDirectors}
                        addressStreet={addressStreet}
                        setAddressStreet={setAddressStreet}
                        addressCountry={addressCountry}
                        setAddressCountry={setAddressCountry}
                        addressCity={addressCity}
                        setAddressCity={setAddressCity}
                        addressPostalCode={addressPostalCode}
                        setAddressPostalCode={setAddressPostalCode}
                        taxId={taxId}
                        setTaxId={setTaxId}
                        vatId={vatId}
                        setVatId={setVatId}
                        verificationStatus={verificationStatus}
                        verificationSubmittedAt={verificationSubmittedAt}
                        setVerificationSubmittedAt={setVerificationSubmittedAt}
                        businessTypeAtLastFetch={businessTypeAtLastFetch}
                        companySaving={companySaving}
                        companyMessage={companyMessage}
                        setCompanySaving={setCompanySaving}
                        setCompanyMessage={setCompanyMessage}
                        updateSupplierCompanyProfile={updateSupplierCompanyProfile}
                        insurancePolicyNumber={insurancePolicyNumber}
                        setInsurancePolicyNumber={setInsurancePolicyNumber}
                        insuranceCoverage={insuranceCoverage}
                        setInsuranceCoverage={setInsuranceCoverage}
                        insuranceStart={insuranceStart}
                        setInsuranceStart={setInsuranceStart}
                        insuranceEnd={insuranceEnd}
                        setInsuranceEnd={setInsuranceEnd}
                        insuranceProvider={insuranceProvider}
                        setInsuranceProvider={setInsuranceProvider}
                        privacyPolicyText={privacyPolicyText}
                        setPrivacyPolicyText={setPrivacyPolicyText}
                        termsConditionsText={termsConditionsText}
                        setTermsConditionsText={setTermsConditionsText}
                        legalSaving={legalSaving}
                        legalMessage={legalMessage}
                        setLegalSaving={setLegalSaving}
                        setLegalMessage={setLegalMessage}
                        legalDocModal={legalDocModal}
                        setLegalDocModal={setLegalDocModal}
                        operatorDisplayName={operatorDisplayName}
                        fillPrivacyTemplate={fillPrivacyTemplate}
                        fillTermsTemplate={fillTermsTemplate}
                        businessLogoUrl={businessLogoUrl}
                        setBusinessLogoUrl={setBusinessLogoUrl}
                        companyRegistrationPath={companyRegistrationPath}
                        setCompanyRegistrationPath={setCompanyRegistrationPath}
                        setVerificationStatus={setVerificationStatus}
                        onCompanyProfileSaved={() => {
                          setBusinessTypeAtLastFetch(businessType);
                          void refreshSupplierOnboardingSignals();
                        }}
                        onPayoutSaved={() => {
                          void refreshSupplierOnboardingSignals();
                        }}
                      />
                    )}
                  </>
                )}
              </Suspense>
              </ChunkLoadErrorBoundary>
            </div>
          </main>
        </div>
      </div>

      <nav
        className={`partner-bottom-nav md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] border-t border-slate-200/80${
          section === 'onboarding' || section === 'verification' || section === 'business-setup'
            ? ' hidden'
            : ''
        }`}
        aria-label="Primary"
      >
        <div className="flex items-stretch justify-around max-w-lg mx-auto px-1">
          {PRIMARY_NAV.map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleNavigate(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`partner-nav-item lux-flat relative flex min-h-[52px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 py-2 ${
                  active ? 'text-finland' : 'text-slate-400'
                }`}
              >
                {active ? (
                  <span className="absolute inset-x-4 top-0 h-[2px] rounded-full bg-finland" aria-hidden />
                ) : null}
                <tab.icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.2 : 1.6} aria-hidden />
                <span className="text-[10px] font-medium tracking-wide">{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileAccountOpen(true)}
            aria-expanded={mobileAccountOpen}
            aria-haspopup="dialog"
            aria-label="More"
            aria-current={
              !PRIMARY_NAV.some((tab) => tab.id === section) && partnerMoreNavIncludesSection(section)
                ? 'page'
                : undefined
            }
            className={`partner-nav-item lux-flat flex min-h-[52px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 py-2 ${
              mobileAccountOpen || partnerMoreNavIncludesSection(section)
                ? 'text-finland'
                : 'text-slate-400'
            }`}
          >
            <UserCircle2
              className="w-[18px] h-[18px]"
              strokeWidth={
                mobileAccountOpen || partnerMoreNavIncludesSection(section) ? 2.2 : 1.6
              }
              aria-hidden
            />
            <span className="text-[10px] font-medium tracking-wide">More</span>
          </button>
        </div>
      </nav>
      {section === 'dashboard' && user?.id && onboardingPresence.kind !== 'clear' ? (
        <PartnerSetupReminder userId={user.id} presence={onboardingPresence} />
      ) : null}
      <PartnerToastViewport />
    </div>
  );
}
