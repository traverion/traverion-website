import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useMemo,
  lazy,
  Suspense,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  LayoutGrid,
  Pencil,
  Trash2,
  EyeOff,
  Compass,
  Home,
  KeyRound,
  Copy,
  Search,
  CalendarDays,
  Eye,
  Info,
  Layers,
  MapPin,
  Star,
  X,
} from 'lucide-react';
import { TourPackage } from '../../types/tour';
import { getSupplierListings, setSupplierListings } from '../../data/listings';
import {
  fetchMyListings,
  fetchListingById,
  insertListing,
  updateListing,
  updateListingStatus,
  deleteListing,
} from '../../data/supabase-listings';
import { fetchBookingsForSupplier } from '../../data/supabase-bookings';
import { getReviewAggregatesForListingIds } from '../../data/supabase-reviews';
import {
  formatListingRatingLabel,
  partnerListingPublicationLabel,
  readListingSupplierVisibility,
} from '../../lib/partner-listing-publication';
import { parseListingExtras } from '../../types/listingExtras';
import {
  countUpcomingPaidTripsForListing,
  countBookingsForListing,
  deleteListingBlockedByBookingsNotice,
  partnerListingUpcomingPaidCheckPending,
  unpublishUpcomingBookingsCheckFailedNotice,
  unpublishUpcomingBookingsNotice,
} from '../../lib/listing-unpublish-impact';
import { fetchSupplierProfile } from '../../data/supabase-supplier-profile';
import { useSupplierAuth } from '../../contexts/SupplierAuthContext';
import type { ListingEditorSaveResult } from './SupplierListingForm';

const SupplierListingForm = lazy(() => import('./SupplierListingForm'));
import NoticeCallout from '../../components/NoticeCallout';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { PARTNER_APP_BASE, PARTNER_CREATE_PATH } from '../../lib/partnerPortalPaths';
import {
  adoptCanonicalListingId,
  createListingPersistGate,
  listingEditorPathAfterFirstPersist,
  newListingCreationId,
  runCanonicalListingPersist,
} from '../../lib/listing-creation-persist';
import {
  navigateSupplierUrl,
  openSupplierListingEditor,
  openSupplierCalendar,
} from '../../lib/supplierPortalNavigation';
import {
  isSupplierBusinessProfileCompleteForPublish,
  isSupplierPayoutConfigured,
  isSupplierReadyToPublishTours,
} from '../../lib/supplierOnboarding';

import { canManageBookings } from '../../lib/supplierTeamRoles';
import { useSupplierRole } from '../../hooks/useSupplierRole';
import { publicListingProductUrlFromListing } from '../../lib/publicSiteUrl';
import {
  getListingPublishBlockers,
  getListingLiveAttentionBlockers,
  listingAttentionFocus,
  partnerListingCardPresentation,
  partnerListingDraftPublishSubtitle,
} from '../../lib/listingPublishGate';
import {
  PARTNER_LISTINGS_BUSINESS_REVIEW_NOTE,
  PARTNER_LISTINGS_PAYOUT_REVIEW_NOTE,
} from '../../lib/booking-confirmation-copy';
import { listingHeroImageSrc } from '../../lib/listingPhotoGrid';
import { formatMoney } from '../../lib/money';
import { inventoryFamilyFromListing, PARTNER_CREATE_INVENTORY } from '../../lib/inventory';
import {
  filterPartnerListings,
  sortPartnerListings,
  type PartnerListingsSort,
  parsePartnerListingsFamilyFilter,
  parsePartnerListingsStatusFilter,
  parsePartnerListingsTypeFilter,
  parsePartnerListingsWorkspaceFilter,
  partnerListingCommerceSummary,
  partnerListingPriceUnitLabel,
  partnerListingsFamilyCounts,
  partnerListingsFiltersFromWorkspace,
  partnerListingsStatusCounts,
  type PartnerListingsFamilyFilter,
  type PartnerListingsStatusFilter,
} from '../../lib/partner-listings-filter';
import { normalizeListingForDraftSave } from '../../lib/listingDraftUtils';
import { SkeletonListItem } from '../../components/ui/Skeleton';
import ErrorState from '../../components/ErrorState';
import { USER_ERROR, userFacingError } from '../../lib/userFacingError';
import { SUPPLIER_PAGE_CLASS, SupplierEmptyState, SupplierModalHeader, SupplierPageHero } from '../../components/supplier/supplierUi';
import StatusChip from '../../components/StatusChip';
import PartnerSelect from '../../components/supplier/PartnerSelect';
import {
  partnerAccountStatus,
  partnerBusinessReviewState,
  partnerBusinessStatusChip,
  partnerPayoutReviewState,
  partnerPayoutStatusChip,
} from '../../lib/partnerVerificationStatus';
import { supplierFacingVerification } from '../../lib/supplier-verification-state';

export default function SupplierListings() {
  const { user, isSupabase } = useSupplierAuth();
  const { role, roleStatus } = useSupplierRole();
  const roleReady = roleStatus === 'ready' || roleStatus === 'error';
  const canEditListings = roleReady && canManageBookings(role);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formFocusSection, setFormFocusSection] = useState<string | null>(null);
  const [listings, setListings] = useState<TourPackage[]>([]);
  const [listingRatings, setListingRatings] = useState<Record<string, { rating: number; count: number }>>(
    {}
  );
  const [copiedInternalRefId, setCopiedInternalRefId] = useState<string | null>(null);
  const [familyFilter, setFamilyFilter] = useState<PartnerListingsFamilyFilter>(() => {
    if (typeof window === 'undefined') return 'all';
    const params = new URLSearchParams(window.location.search);
    const fromCategory = parsePartnerListingsFamilyFilter(params.get('category'));
    if (fromCategory !== 'all') return fromCategory;
    const legacy = parsePartnerListingsWorkspaceFilter(params.get('filter'));
    return partnerListingsFiltersFromWorkspace(legacy).family;
  });
  const [statusFilter, setStatusFilter] = useState<PartnerListingsStatusFilter>(() => {
    if (typeof window === 'undefined') return 'all';
    const params = new URLSearchParams(window.location.search);
    const legacy = parsePartnerListingsWorkspaceFilter(params.get('filter'));
    if (legacy === 'tour' || legacy === 'stay' || legacy === 'rental') {
      return parsePartnerListingsStatusFilter(params.get('status'));
    }
    if (params.get('status')) return parsePartnerListingsStatusFilter(params.get('status'));
    return partnerListingsFiltersFromWorkspace(legacy).status;
  });
  const [listQuery, setListQuery] = useState(() => {
    if (typeof window === 'undefined') return '';
    return (new URLSearchParams(window.location.search).get('q') ?? '').trim();
  });
  const [listSort, setListSort] = useState<PartnerListingsSort>(() => {
    if (typeof window === 'undefined') return 'updated';
    const raw = new URLSearchParams(window.location.search).get('sort');
    if (
      raw === 'title' ||
      raw === 'title_desc' ||
      raw === 'created' ||
      raw === 'price' ||
      raw === 'status' ||
      raw === 'family' ||
      raw === 'updated'
    ) {
      return raw;
    }
    return 'updated';
  });
  const [showCreateChooser, setShowCreateChooser] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Row id whose gear actions dropdown is open (Edit / Deactivate / Delete). */
  const [listingActionsMenuId, setListingActionsMenuId] = useState<string | null>(null);
  /** Fixed viewport position for portaled gear menu. */
  const [listingActionsMenuBox, setListingActionsMenuBox] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const [listingPendingDelete, setListingPendingDelete] = useState<TourPackage | null>(null);
  const [listingPendingDeactivate, setListingPendingDeactivate] = useState<TourPackage | null>(null);
  const [deactivateUpcomingPaid, setDeactivateUpcomingPaid] = useState<number | null>(null);
  const [deactivateUpcomingPaidCheckFailed, setDeactivateUpcomingPaidCheckFailed] = useState(false);
  const [deleteUpcomingPaid, setDeleteUpcomingPaid] = useState<number | null>(null);
  const [deleteBookingCount, setDeleteBookingCount] = useState<number | null>(null);
  const [deleteUpcomingPaidCheckFailed, setDeleteUpcomingPaidCheckFailed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  /** Verified profile + complete business details + payout saved — required to add or publish tours. */
  const [canPostNewListing, setCanPostNewListing] = useState(false);
  const [profileGateMessage, setProfileGateMessage] = useState<string | null>(null);
  const [missingBusinessDetails, setMissingBusinessDetails] = useState(false);
  /** Business verified and complete, but payout missing, rejected, or not yet verified by Traverion. */
  const [missingPayoutForPublish, setMissingPayoutForPublish] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<string | null>(null);
  const [verificationSubmittedAt, setVerificationSubmittedAt] = useState<string | null>(null);
  const [businessVerificationFeedback, setBusinessVerificationFeedback] = useState('');
  const [payoutVerificationStatus, setPayoutVerificationStatus] = useState<string | null>(null);
  const [payoutOnFile, setPayoutOnFile] = useState(false);
  const [publishGate, setPublishGate] = useState<{ listingId: string; title: string; blockers: string[] } | null>(null);
  const [justPublishedId, setJustPublishedId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [justDuplicatedId, setJustDuplicatedId] = useState<string | null>(null);
  const [createFamily, setCreateFamily] = useState<'tour' | 'stay' | 'rental'>('tour');
  const createChooserRef = useRef<HTMLDivElement>(null);
  const deleteSheetRef = useRef<HTMLDivElement>(null);
  const deactivateSheetRef = useRef<HTMLDivElement>(null);
  const closeCreateChooser = useCallback(() => setShowCreateChooser(false), []);
  const canonicalListingIdRef = useRef<string | null>(null);
  const listingPersistGateRef = useRef(createListingPersistGate());
  const [editorInstanceKey, setEditorInstanceKey] = useState(0);
  const showFormRef = useRef(false);
  const editorHistoryPushedRef = useRef(false);
  const editorSessionTokenRef = useRef<string | null>(null);
  const loadGenRef = useRef(0);
  const profileGateGenRef = useRef(0);
  const deactivateUpcomingGenRef = useRef(0);
  const deleteUpcomingGenRef = useRef(0);
  const listingPendingDeactivateRef = useRef<TourPackage | null>(null);
  const listingPendingDeleteRef = useRef<TourPackage | null>(null);
  const listingsHubUserIdRef = useRef<string | null>(null);

  listingPendingDeactivateRef.current = listingPendingDeactivate;
  listingPendingDeleteRef.current = listingPendingDelete;

  const bumpEditorInstanceIfOpening = useCallback(() => {
    if (!showFormRef.current) setEditorInstanceKey((n) => n + 1);
  }, []);

  const clearCanonicalListingSession = useCallback(() => {
    canonicalListingIdRef.current = null;
  }, []);
  useDialogFocus(showCreateChooser, createChooserRef, closeCreateChooser);
  useDialogFocus(listingPendingDelete !== null, deleteSheetRef, () => {
    if (!deleteBusy) {
      deleteUpcomingGenRef.current += 1;
      setListingPendingDelete(null);
      setDeleteUpcomingPaid(null);
      setDeleteBookingCount(null);
      setDeleteUpcomingPaidCheckFailed(false);
    }
  });
  useDialogFocus(listingPendingDeactivate !== null, deactivateSheetRef, () => {
    if (!deactivateBusy) {
      deactivateUpcomingGenRef.current += 1;
      setListingPendingDeactivate(null);
      setDeactivateUpcomingPaid(null);
      setDeactivateUpcomingPaidCheckFailed(false);
    }
  });

  const filteredListings = useMemo(
    () =>
      sortPartnerListings(
        filterPartnerListings(listings, 'all', listQuery, 'all', familyFilter, statusFilter),
        listSort
      ),
    [listings, listQuery, familyFilter, statusFilter, listSort]
  );

  const familyCounts = useMemo(() => partnerListingsFamilyCounts(listings), [listings]);
  const statusCounts = useMemo(() => partnerListingsStatusCounts(listings), [listings]);

  // Phase 1490: confirm must not run before upcoming-paid honesty (fast click ≠ zero trips).
  const deleteUpcomingPaidCheckPending = partnerListingUpcomingPaidCheckPending({
    requiresCheck: Boolean(isSupabase && user?.id && listingPendingDelete),
    count: deleteBookingCount,
    checkFailed: deleteUpcomingPaidCheckFailed,
  });
  const deleteBlockedByBookings =
    typeof deleteBookingCount === 'number' && deleteBookingCount > 0;  const deactivateUpcomingPaidCheckPending = partnerListingUpcomingPaidCheckPending({
    requiresCheck: Boolean(isSupabase && user?.id && listingPendingDeactivate),
    count: deactivateUpcomingPaid,
    checkFailed: deactivateUpcomingPaidCheckFailed,
  });

  const writeListingsFilterUrl = useCallback(
    (next: {
      family?: PartnerListingsFamilyFilter;
      status?: PartnerListingsStatusFilter;
      q?: string;
      sort?: PartnerListingsSort;
    }) => {
      if (typeof window === 'undefined') return;
      const url = new URL(window.location.href);
      const family = next.family ?? familyFilter;
      const status = next.status ?? statusFilter;
      const q = next.q ?? listQuery;
      const sort = next.sort ?? listSort;
      if (family === 'all') url.searchParams.delete('category');
      else url.searchParams.set('category', family);
      if (status === 'all') url.searchParams.delete('filter');
      else url.searchParams.set('filter', status);
      url.searchParams.delete('type');
      url.searchParams.delete('status');
      const trimmed = q.trim();
      if (!trimmed) url.searchParams.delete('q');
      else url.searchParams.set('q', trimmed);
      if (sort === 'updated') url.searchParams.delete('sort');
      else url.searchParams.set('sort', sort);
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    },
    [familyFilter, statusFilter, listQuery, listSort]
  );

  const setFamilyFilterAndUrl = useCallback(
    (next: PartnerListingsFamilyFilter) => {
      setFamilyFilter(next);
      writeListingsFilterUrl({ family: next });
    },
    [writeListingsFilterUrl]
  );

  const setStatusFilterAndUrl = useCallback(
    (next: PartnerListingsStatusFilter) => {
      setStatusFilter(next);
      writeListingsFilterUrl({ status: next });
    },
    [writeListingsFilterUrl]
  );

  const setListQueryAndUrl = useCallback(
    (next: string) => {
      setListQuery(next);
      writeListingsFilterUrl({ q: next });
    },
    [writeListingsFilterUrl]
  );

  const setListSortAndUrl = useCallback(
    (next: PartnerListingsSort) => {
      setListSort(next);
      writeListingsFilterUrl({ sort: next });
    },
    [writeListingsFilterUrl]
  );

  useEffect(() => {
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const legacy = parsePartnerListingsWorkspaceFilter(params.get('filter'));
      const fromCategory = parsePartnerListingsFamilyFilter(params.get('category'));
      if (fromCategory !== 'all') setFamilyFilter(fromCategory);
      else setFamilyFilter(partnerListingsFiltersFromWorkspace(legacy).family);
      if (legacy === 'tour' || legacy === 'stay' || legacy === 'rental') {
        setStatusFilter(parsePartnerListingsStatusFilter(params.get('status')));
      } else if (params.get('status')) {
        setStatusFilter(parsePartnerListingsStatusFilter(params.get('status')));
      } else {
        setStatusFilter(partnerListingsFiltersFromWorkspace(legacy).status);
      }
      // Preserve deep-link experience-type filters if present.
      void parsePartnerListingsTypeFilter(params.get('type'));
      setListQuery((params.get('q') ?? '').trim());
      const sortRaw = params.get('sort');
      if (
        sortRaw === 'title' ||
        sortRaw === 'title_desc' ||
        sortRaw === 'created' ||
        sortRaw === 'price' ||
        sortRaw === 'status' ||
        sortRaw === 'family' ||
        sortRaw === 'updated'
      ) {
        setListSort(sortRaw);
      } else {
        setListSort('updated');
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  const startNewTour = useCallback(() => {
    if (!canEditListings) return;
    bumpEditorInstanceIfOpening();
    clearCanonicalListingSession();
    setShowCreateChooser(false);
    setCreateFamily('tour');
    setEditingId(null);
    setShowForm(true);
    setFormFocusSection(null);
  }, [bumpEditorInstanceIfOpening, canEditListings, clearCanonicalListingSession]);

  const startNewStay = useCallback(() => {
    if (!canEditListings) return;
    bumpEditorInstanceIfOpening();
    clearCanonicalListingSession();
    setShowCreateChooser(false);
    setCreateFamily('stay');
    setEditingId(null);
    setShowForm(true);
    setFormFocusSection(null);
  }, [bumpEditorInstanceIfOpening, canEditListings, clearCanonicalListingSession]);

  const startNewRental = useCallback(() => {
    if (!canEditListings) return;
    bumpEditorInstanceIfOpening();
    clearCanonicalListingSession();
    setShowCreateChooser(false);
    setCreateFamily('rental');
    setEditingId(null);
    setShowForm(true);
    setFormFocusSection(null);
  }, [bumpEditorInstanceIfOpening, canEditListings, clearCanonicalListingSession]);

  const openCreateChooser = useCallback(() => {
    if (!canEditListings) return;
    navigateSupplierUrl(PARTNER_CREATE_PATH);
  }, [canEditListings]);

  const listingsRef = useRef(listings);
  listingsRef.current = listings;
  const editNotFoundCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    showFormRef.current = showForm;
  }, [showForm]);

  function newEditorSessionToken(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID();
    }
    return `ed-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  }

  /** Stack a history entry while the editor is open so Back closes the modal instead of jumping to /partner (dashboard). */
  useEffect(() => {
    if (!showForm) {
      editorHistoryPushedRef.current = false;
      editorSessionTokenRef.current = null;
      return;
    }
    if (typeof window === 'undefined') return;
    const st = window.history.state as { supplierListingEditor?: string | boolean } | null;
    const topToken = typeof st?.supplierListingEditor === 'string' ? st.supplierListingEditor : null;

    if (editorSessionTokenRef.current && topToken === editorSessionTokenRef.current) {
      editorHistoryPushedRef.current = true;
      return;
    }

    if (!editorSessionTokenRef.current && topToken && topToken.length > 0) {
      editorSessionTokenRef.current = topToken;
      editorHistoryPushedRef.current = true;
      return;
    }

    if (editorHistoryPushedRef.current) return;

    const url = window.location.pathname + window.location.search;
    const prev = window.history.state;
    const base =
      typeof prev === 'object' && prev !== null ? { ...(prev as Record<string, unknown>) } : ({} as Record<string, unknown>);
    delete base.supplierListingEditor;
    const token = newEditorSessionToken();
    editorSessionTokenRef.current = token;
    editorHistoryPushedRef.current = true;
    window.history.pushState({ ...base, supplierListingEditor: token }, '', url);
  }, [showForm]);

  useEffect(() => {
    const onPopCapture = () => {
      if (!showFormRef.current) return;
      const st = window.history.state as { supplierListingEditor?: string | boolean } | null;
      const token = editorSessionTokenRef.current;
      if (token && st?.supplierListingEditor === token) return;
      editorSessionTokenRef.current = null;
      showFormRef.current = false;
      setShowForm(false);
      setEditingId(null);
      setFormFocusSection(null);
      canonicalListingIdRef.current = null;
      const u = new URL(window.location.href);
      const path = u.pathname.replace(/\/$/, '') || '/';
      if (path === `${PARTNER_APP_BASE}/listings`) {
        u.searchParams.delete('edit');
        u.searchParams.delete('focus');
        const q = u.searchParams.toString();
        const next = q ? `${PARTNER_APP_BASE}/listings?${q}` : `${PARTNER_APP_BASE}/listings`;
        window.history.replaceState(window.history.state, '', next);
      }
    };
    window.addEventListener('popstate', onPopCapture, true);
    return () => window.removeEventListener('popstate', onPopCapture, true);
  }, []);

  const syncListingsUrlToState = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const edit = params.get('edit');
    const focus = params.get('focus');
    const wantsNew = params.get('new') === '1';
    const createFam = params.get('create');
    if (wantsNew && !edit && createFam !== 'tour' && createFam !== 'stay' && createFam !== 'rental') {
      window.history.replaceState(window.history.state, '', PARTNER_CREATE_PATH);
      window.dispatchEvent(new PopStateEvent('popstate'));
      return;
    }
    if ((createFam === 'tour' || createFam === 'stay' || createFam === 'rental') && !edit) {
      // Phase 1857: wait for shared role roster — do not strip ?create= while still loading.
      if (!roleReady || !user?.id) return;
      // Phase 1755: deep-link create must not open the editor for finance/viewer.
      if (!canEditListings) {
        window.history.replaceState(window.history.state, '', `${PARTNER_APP_BASE}/listings`);
        return;
      }
      if (canonicalListingIdRef.current) {
        const next = listingEditorPathAfterFirstPersist(
          window.location.pathname,
          canonicalListingIdRef.current,
          window.location.search
        );
        window.history.replaceState(window.history.state, '', next);
        setEditingId(canonicalListingIdRef.current);
        bumpEditorInstanceIfOpening();
        setShowForm(true);
        setShowCreateChooser(false);
        setFormFocusSection(null);
        return;
      }
      bumpEditorInstanceIfOpening();
      clearCanonicalListingSession();
      setCreateFamily(createFam as 'tour' | 'stay' | 'rental');
      setEditingId(null);
      setShowForm(true);
      setShowCreateChooser(false);
      setFormFocusSection(null);
    }
    if (edit) {
      canonicalListingIdRef.current = edit;
      bumpEditorInstanceIfOpening();
      setEditingId(edit);
      setShowForm(true);
      setFormFocusSection(focus && focus.length > 0 ? focus : null);
      /**
       * Remove `focus` from the address bar as soon as we read it into React state.
       * If we leave it in the URL, any synthetic `popstate` (e.g. partner nav) re-runs this
       * sync and reapplies `focus=title` / `focus=language` → wizard jumps back to step 1.
       */
      if (typeof window !== 'undefined' && focus && focus.length > 0) {
        const u = new URL(window.location.href);
        if (u.searchParams.has('focus')) {
          u.searchParams.delete('focus');
          const q = u.searchParams.toString();
          const next = q ? `${u.pathname}?${q}` : u.pathname;
          window.history.replaceState(window.history.state, '', next);
        }
      }
    } else {
      setFormFocusSection(null);
      // Keep local "Add listing" / edit-without-URL state; only URL drives deep links.
    }
  }, [bumpEditorInstanceIfOpening, canEditListings, clearCanonicalListingSession, roleReady, user?.id]);

  useEffect(() => {
    syncListingsUrlToState();
    const onPop = () => syncListingsUrlToState();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [syncListingsUrlToState]);

  useEffect(() => {
    // Phase 1857: only close editor / strip edit deep-links after roster is resolved.
    if (!user?.id || !roleReady || canEditListings) return;
    editorSessionTokenRef.current = null;
    showFormRef.current = false;
    setShowForm(false);
    setEditingId(null);
    setFormFocusSection(null);
    clearCanonicalListingSession();
    const params = new URLSearchParams(window.location.search);
    if (params.get('edit') || params.get('create')) {
      window.history.replaceState({}, '', `${PARTNER_APP_BASE}/listings`);
    }
  }, [canEditListings, clearCanonicalListingSession, roleReady, user?.id]);

  useEffect(() => {
    if (editNotFoundCloseTimerRef.current) {
      clearTimeout(editNotFoundCloseTimerRef.current);
      editNotFoundCloseTimerRef.current = null;
    }
    if (loading) return;
    const params = new URLSearchParams(window.location.search);
    const edit = params.get('edit');
    if (!edit) return;
    const found = listings.some((l) => l.id === edit);
    if (found) {
      canonicalListingIdRef.current = edit;
      setEditingId(edit);
      setShowForm(true);
      // Do not re-apply `focus` from the URL here — every loadListings() refetch would
      // resurrect ?focus= after onFocusConsumed cleared it and yank the wizard off Tour photos.
      return;
    }
    if (canonicalListingIdRef.current === edit && showFormRef.current) {
      return;
    }
    const listDefinitelyLoaded = listings.length > 0 || (listings.length === 0 && !error);
    if (!listDefinitelyLoaded) return;

    const editId = edit;
    // Grace period: first paint after load can race deep-link sync; do not strip ?edit=
    // before listings have settled (was 200ms — too short on slow networks / cold cache).
    editNotFoundCloseTimerRef.current = setTimeout(() => {
      editNotFoundCloseTimerRef.current = null;
      const p = new URLSearchParams(window.location.search);
      if (p.get('edit') !== editId) return;
      if (listingsRef.current.some((l) => l.id === editId)) return;
      if (canonicalListingIdRef.current === editId && showFormRef.current) return;
      editorSessionTokenRef.current = null;
      showFormRef.current = false;
      setShowForm(false);
      setEditingId(null);
      setFormFocusSection(null);
      canonicalListingIdRef.current = null;
      window.history.replaceState({}, '', `${PARTNER_APP_BASE}/listings`);
    }, 2500);

    return () => {
      if (editNotFoundCloseTimerRef.current) {
        clearTimeout(editNotFoundCloseTimerRef.current);
        editNotFoundCloseTimerRef.current = null;
      }
    };
  }, [listings, loading, error]);

  const loadListings = useCallback(() => {
    const uid = user?.id;
    if (isSupabase && uid) {
      const gen = ++loadGenRef.current;
      setLoading(true);
      setError(null);
      fetchMyListings(uid)
        .then(async (data) => {
          if (gen !== loadGenRef.current) return;
          setListings(data);
          try {
            const aggregates = await getReviewAggregatesForListingIds(data.map((l) => l.id));
            if (gen !== loadGenRef.current) return;
            const next: Record<string, { rating: number; count: number }> = {};
            for (const listing of data) {
              next[listing.id] = aggregates.get(listing.id) ?? { rating: 0, count: 0 };
            }
            setListingRatings(next);
          } catch {
            if (gen !== loadGenRef.current) return;
            // Keep prior ratings — failure must not look like every listing is unrated.
          }
        })
        .catch((e) => {
          if (gen !== loadGenRef.current) return;
          setError(userFacingError(e, USER_ERROR.listings));
        })
        .finally(() => {
          if (gen === loadGenRef.current) setLoading(false);
        });
    } else {
      loadGenRef.current += 1;
      setListings(getSupplierListings());
      setListingRatings({});
      setLoading(false);
    }
  }, [isSupabase, user?.id]);

  useLayoutEffect(() => {
    const clearListingsPartnerWorkspace = () => {
      setListings([]);
      setListingRatings({});
      setCopiedInternalRefId(null);
      setError(null);
      setListingActionsMenuId(null);
      setListingActionsMenuBox(null);
      deactivateUpcomingGenRef.current += 1;
      deleteUpcomingGenRef.current += 1;
      setListingPendingDelete(null);
      setDeleteUpcomingPaid(null);
      setDeleteBookingCount(null);
      setDeleteUpcomingPaidCheckFailed(false);
      setListingPendingDeactivate(null);
      setDeactivateUpcomingPaid(null);
      setDeactivateUpcomingPaidCheckFailed(false);
      setDeleteBusy(false);
      setDeactivateBusy(false);
      setDuplicatingId(null);
      setPublishGate(null);
      setJustPublishedId(null);
      setJustDuplicatedId(null);
      setShowCreateChooser(false);
      showFormRef.current = false;
      setShowForm(false);
      setEditingId(null);
      setFormFocusSection(null);
      editorSessionTokenRef.current = null;
      canonicalListingIdRef.current = null;
      setCanPostNewListing(false);
      setProfileGateMessage(null);
      setMissingBusinessDetails(false);
      setMissingPayoutForPublish(false);
      setVerificationStatus(null);
      setVerificationSubmittedAt(null);
      setBusinessVerificationFeedback('');
      setPayoutVerificationStatus(null);
      setPayoutOnFile(false);
    };
    if (!user?.id) {
      listingsHubUserIdRef.current = null;
      loadGenRef.current += 1;
      profileGateGenRef.current += 1;
      clearListingsPartnerWorkspace();
      setLoading(false);
      return;
    }
    // Phase 1389: clear prior partner listings before loading the next account (Bookings 1384 parity).
    if (listingsHubUserIdRef.current !== user.id) {
      listingsHubUserIdRef.current = user.id;
      loadGenRef.current += 1;
      profileGateGenRef.current += 1;
      clearListingsPartnerWorkspace();
    }
  }, [user?.id]);

  useEffect(() => {
    loadListings();
  }, [loadListings]);

  const closeListingActionsMenu = useCallback(() => {
    setListingActionsMenuId(null);
    setListingActionsMenuBox(null);
  }, []);

  const updateListingActionsMenuPosition = useCallback(() => {
    if (!listingActionsMenuId) return;
    const el = document.querySelector(`[data-listing-gear="${listingActionsMenuId}"]`);
    if (!(el instanceof HTMLElement)) return;
    const rect = el.getBoundingClientRect();
    const width = 200;
    const estimatedHeight = 340;
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const below = rect.bottom + 4;
    const top =
      below + estimatedHeight > window.innerHeight - 8
        ? Math.max(8, rect.top - estimatedHeight - 4)
        : below;
    setListingActionsMenuBox({ top, left, width });
  }, [listingActionsMenuId]);

  useEffect(() => {
    if (!listingActionsMenuId) {
      setListingActionsMenuBox(null);
      return;
    }
    updateListingActionsMenuPosition();
    const focusFirst = window.setTimeout(() => {
      const menu = document.querySelector<HTMLElement>('[data-listing-actions-menu]');
      menu?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    }, 0);
    window.addEventListener('resize', updateListingActionsMenuPosition);
    window.addEventListener('scroll', updateListingActionsMenuPosition, true);
    return () => {
      window.clearTimeout(focusFirst);
      window.removeEventListener('resize', updateListingActionsMenuPosition);
      window.removeEventListener('scroll', updateListingActionsMenuPosition, true);
    };
  }, [listingActionsMenuId, updateListingActionsMenuPosition]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (listingPendingDelete) {
        if (!deleteBusy) {
          setListingPendingDelete(null);
          setDeleteUpcomingPaid(null);
          setDeleteBookingCount(null);
          setDeleteUpcomingPaidCheckFailed(false);
        }
        return;
      }
      if (listingPendingDeactivate) {
        if (!deactivateBusy) setListingPendingDeactivate(null);
        return;
      }
      if (listingActionsMenuId) closeListingActionsMenu();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [
    listingPendingDelete,
    listingPendingDeactivate,
    deleteBusy,
    deactivateBusy,
    listingActionsMenuId,
    closeListingActionsMenu,
  ]);

  useEffect(() => {
    if (!isSupabase) {
      const onStorage = () => setListings(getSupplierListings());
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    }
  }, [isSupabase]);

  useEffect(() => {
    const loadProfileGate = async () => {
      if (!isSupabase || !user?.id) {
        setCanPostNewListing(true);
        setProfileGateMessage(null);
        setMissingBusinessDetails(false);
        setMissingPayoutForPublish(false);
        setVerificationStatus(null);
        setVerificationSubmittedAt(null);
        setBusinessVerificationFeedback('');
        setPayoutVerificationStatus(null);
        setPayoutOnFile(false);
        return;
      }
      const uid = user.id;
      const gen = ++profileGateGenRef.current;
      let profile: Awaited<ReturnType<typeof fetchSupplierProfile>>;
      try {
        profile = await fetchSupplierProfile(uid, { throwOnError: true });
      } catch (e) {
        if (gen !== profileGateGenRef.current) return;
        setCanPostNewListing(false);
        setProfileGateMessage(
          userFacingError(e, 'We could not load your verification status. Check your connection and try again.')
        );
        setMissingBusinessDetails(false);
        setMissingPayoutForPublish(false);
        setVerificationStatus(null);
        setVerificationSubmittedAt(null);
        setBusinessVerificationFeedback('');
        setPayoutVerificationStatus(null);
        setPayoutOnFile(false);
        return;
      }
      if (gen !== profileGateGenRef.current) return;
      const businessCompleteForPublish = isSupplierBusinessProfileCompleteForPublish(profile);
      const payoutConfigured = isSupplierPayoutConfigured(profile);
      const connectBankOnFile = Boolean(
        profile?.stripe_connected_account_id?.trim() && profile?.payout_iban_last4?.trim()
      );
      const payoutKnown = payoutConfigured || connectBankOnFile;
      const v = profile?.verification_status ?? null;
      const pv = profile?.payout_verification_status ?? null;
      const feedback = (profile?.business_verification_feedback ?? '').trim();
      setVerificationStatus(v);
      setVerificationSubmittedAt(profile?.verification_submitted_at ?? null);
      setBusinessVerificationFeedback(feedback);
      setPayoutVerificationStatus(pv);
      setMissingBusinessDetails(!businessCompleteForPublish);
      const businessVerified = v === 'verified';
      const payoutVerified = (pv ?? '').trim().toLowerCase() === 'verified';
      const businessNeedsAction =
        (v ?? '').trim().toLowerCase() === 'rejected' ||
        ((v ?? '').trim().toLowerCase() === 'pending' && feedback !== '');
      setPayoutOnFile(payoutKnown);
      setMissingPayoutForPublish(
        Boolean(businessCompleteForPublish && businessVerified && (!payoutKnown || !payoutVerified))
      );
      setCanPostNewListing(isSupplierReadyToPublishTours(profile));
      if (!businessCompleteForPublish) {
        setProfileGateMessage(
          'Complete your business profile in Settings: registered name, address, registration proof, and tax or company identifiers as required. Payout bank details (IBAN and BIC) are verified separately; you can add them anytime. Publishing requires Traverion to approve both business and payout.'
        );
      } else if (businessNeedsAction) {
        setProfileGateMessage(
          feedback ||
            'Business verification needs updates. Replace the registration document if asked, then resubmit from Business settings. Payout is separate.'
        );
      } else if (!businessVerified) {
        setProfileGateMessage(PARTNER_LISTINGS_BUSINESS_REVIEW_NOTE);
      } else if (!payoutKnown) {
        setProfileGateMessage(
          'Business is verified. Add IBAN and BIC in Income settings and save to submit your bank details for verification.'
        );
      } else if ((pv ?? '').trim().toLowerCase() === 'rejected') {
        setProfileGateMessage(
          'Payout verification was not approved. Update IBAN and BIC in Income settings and submit again.'
        );
      } else if (!payoutVerified) {
        setProfileGateMessage(PARTNER_LISTINGS_PAYOUT_REVIEW_NOTE);
      } else {
        setProfileGateMessage(null);
      }
    };
    loadProfileGate();
    const onFocus = () => void loadProfileGate();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [isSupabase, user?.id]);

  const consumeListingFormFocus = useCallback(() => {
    setFormFocusSection(null);
    if (typeof window === 'undefined') return;
    const u = new URL(window.location.href);
    if (!u.searchParams.has('focus')) return;
    u.searchParams.delete('focus');
    const q = u.searchParams.toString();
    const next = q ? `${u.pathname}?${q}` : u.pathname;
    window.history.replaceState(window.history.state, '', next);
  }, []);

  const refresh = () => {
    loadListings();
    editorSessionTokenRef.current = null;
    showFormRef.current = false;
    setShowForm(false);
    setEditingId(null);
    clearCanonicalListingSession();
    if (isSupabase) {
      window.dispatchEvent(new Event('traverion:supplier-onboarding-refresh'));
    }
  };

  const adoptCanonicalInEditor = useCallback((listingId: string) => {
    const nextId = adoptCanonicalListingId(canonicalListingIdRef.current, listingId);
    canonicalListingIdRef.current = nextId;
    setEditingId(nextId);
    if (typeof window === 'undefined') return;
    const next = listingEditorPathAfterFirstPersist(
      window.location.pathname,
      nextId,
      window.location.search
    );
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== next) {
      window.history.replaceState(window.history.state, '', next);
    }
  }, []);

  const persistListingRecord = useCallback(
    async (tour: TourPackage): Promise<ListingEditorSaveResult> => {
      try {
        return await listingPersistGateRef.current.run(async () => {
          const knownId = canonicalListingIdRef.current || editingId;
          const persistId = knownId || newListingCreationId();
          const payload = { ...tour, id: persistId };

          if (isSupabase && user) {
            const result = await runCanonicalListingPersist({
              canonicalId: knownId,
              insert: async () => {
                const res = await insertListing(payload, user.id);
                if (!res.ok) throw new Error(res.error);
                return res.tour;
              },
              update: async (id) => {
                const res = await updateListing(id, payload);
                if (!res.ok) throw new Error(res.error);
                return res.tour;
              },
            });
            adoptCanonicalInEditor(result.record.id);
            loadListings();
            window.dispatchEvent(new Event('traverion:supplier-onboarding-refresh'));
            if (tour.status === 'published') {
              window.dispatchEvent(new CustomEvent('traverion:published-listings-changed'));
            }
            return { success: true, listingId: result.record.id };
          }

          const list = getSupplierListings();
          const result = await runCanonicalListingPersist({
            canonicalId: knownId,
            insert: async () => {
              setSupplierListings([...list, payload]);
              return payload;
            },
            update: async (id) => {
              const index = list.findIndex((t) => t.id === id);
              const next = [...list];
              if (index >= 0) next[index] = { ...payload, id };
              else next.push({ ...payload, id });
              setSupplierListings(next);
              return { ...payload, id };
            },
          });
          adoptCanonicalInEditor(result.record.id);
          loadListings();
          if (tour.status === 'published') {
            window.dispatchEvent(new CustomEvent('traverion:published-listings-changed'));
          }
          return { success: true, listingId: result.record.id };
        });
      } catch (e) {
        const msg = userFacingError(e, USER_ERROR.listingSave);
        setError(msg);
        return { success: false, error: msg };
      }
    },
    [adoptCanonicalInEditor, editingId, isSupabase, loadListings, user]
  );

  const handleSave = async (tour: TourPackage): Promise<ListingEditorSaveResult> => {
    if (!canEditListings) {
      const msg = 'Your role can view listings but cannot create or edit them.';
      setError(msg);
      editorSessionTokenRef.current = null;
      showFormRef.current = false;
      setShowForm(false);
      return { success: false, error: msg };
    }
    if (tour.status === 'published' && !canPostNewListing) {
      const msg =
        'Publishing needs Traverion to verify your business and your payout (IBAN + BIC). Finish both in Settings, then try again.';
      setError(msg);
      return { success: false, error: msg };
    }
    setPublishGate(null);
    const res = await persistListingRecord(tour);
    if (!res.success) {
      setError(res.error ?? USER_ERROR.listingSave);
      return res;
    }
    setError(null);
    return res;
  };

  const confirmDeleteListing = async () => {
    if (!listingPendingDelete || !canEditListings || deleteUpcomingPaidCheckPending) return;
    // Phase 1734: never hard-delete when any booking exists (FK RESTRICT + Money/Trips).
    if (deleteBlockedByBookings) return;
    const id = listingPendingDelete.id;
    const pending = listingPendingDelete;
    setDeleteBusy(true);
    try {
      if (isSupabase) {
        const { collectListingStorageImageUrls } = await import('../../data/supabase-listing-images');
        const imageUrls = collectListingStorageImageUrls(pending);
        const res = await deleteListing(id, {
          ownerUserId: user?.id,
          imageUrls,
        });
        if (!res.ok) {
          setError(userFacingError(res.error, 'Could not remove listing. Try again.'));
          return;
        }
        refresh();
        setListingPendingDelete(null);
        setDeleteUpcomingPaid(null);
        setDeleteBookingCount(null);
        setDeleteUpcomingPaidCheckFailed(false);
      } else {
        const next = getSupplierListings().filter((t) => t.id !== id);
        setSupplierListings(next);
        refresh();
        setListingPendingDelete(null);
        setDeleteUpcomingPaid(null);
        setDeleteBookingCount(null);
        setDeleteUpcomingPaidCheckFailed(false);
      }
    } catch (e) {
      setError(userFacingError(e, 'Could not remove listing. Try again.'));
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleDuplicateListing = async (listing: TourPackage) => {
    if (!canEditListings || duplicatingId) return;
    setDuplicatingId(listing.id);
    setError(null);
    const freshId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `local-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const duplicate: TourPackage = {
      ...listing,
      id: freshId,
      status: 'draft',
      title: `${listing.title} (copy)`,
    };
    try {
      if (isSupabase && user) {
        const res = await insertListing(duplicate, user.id);
        if (!res.ok) {
          setError(userFacingError(res.error, 'Could not duplicate listing. Try again.'));
          return;
        }
      } else {
        setSupplierListings([...getSupplierListings(), duplicate]);
      }
      setStatusFilterAndUrl('draft');
      setJustDuplicatedId(freshId);
      window.setTimeout(() => setJustDuplicatedId((id) => (id === freshId ? null : id)), 8000);
      refresh();
    } catch (e) {
      setError(userFacingError(e, 'Could not duplicate listing. Try again.'));
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleStatusChange = async (
    listing: TourPackage,
    newStatus: 'draft' | 'published'
  ): Promise<boolean> => {
    if (!isSupabase || !user) return false;
    if (!canEditListings) {
      setError('Your role cannot change listing status.');
      return false;
    }
    if (publishingId) return false;
    if (newStatus === 'published' && !canPostNewListing) {
      setError(
        'Publishing needs a verified business and an enabled payout account. Check Settings.'
      );
      return false;
    }
    if (newStatus === 'published') {
      const fresh = await fetchListingById(listing.id);
      const toCheck = fresh ?? listing;
      const blockers = getListingPublishBlockers(toCheck);
      if (blockers.length > 0) {
        setPublishGate({ listingId: listing.id, title: toCheck.title, blockers });
        setError(null);
        return false;
      }
    }
    setPublishGate(null);
    setPublishingId(listing.id);
    try {
      const res = await updateListingStatus(
        listing.id,
        newStatus,
        newStatus === 'published' ? { supplierVisibility: null } : undefined
      );
      if (res.ok) {
        setError(null);
        if (newStatus === 'published') {
          setJustPublishedId(listing.id);
          window.setTimeout(() => setJustPublishedId((id) => (id === listing.id ? null : id)), 8000);
        }
        loadListings();
        window.dispatchEvent(new Event('traverion:supplier-onboarding-refresh'));
        window.dispatchEvent(new CustomEvent('traverion:published-listings-changed'));
        return true;
      }
      setError(userFacingError(res.error, USER_ERROR.listingSave));
      return false;
    } finally {
      setPublishingId(null);
    }
  };

  const takeListingOffline = async (
    listing: TourPackage,
    visibility: 'paused' | 'deactivated'
  ): Promise<boolean> => {
    if (!canEditListings) return false;
    if (isSupabase && user) {
      setPublishingId(listing.id);
      try {
        const res = await updateListingStatus(listing.id, 'draft', { supplierVisibility: visibility });
        if (!res.ok) {
          setError(userFacingError(res.error, USER_ERROR.listingSave));
          return false;
        }
        setError(null);
        loadListings();
        window.dispatchEvent(new CustomEvent('traverion:published-listings-changed'));
        return true;
      } finally {
        setPublishingId(null);
      }
    }
    const list = getSupplierListings();
    const idx = list.findIndex((t) => t.id === listing.id);
    if (idx < 0) return false;
    const extras = parseListingExtras(list[idx].listingExtras);
    const next = [...list];
    next[idx] = {
      ...next[idx],
      status: 'draft',
      listingExtras: { ...extras, supplierVisibility: visibility },
    };
    setSupplierListings(next);
    loadListings();
    window.dispatchEvent(new CustomEvent('traverion:published-listings-changed'));
    return true;
  };

  const confirmDeactivateListing = async () => {
    const listing = listingPendingDeactivate;
    if (!listing || !canEditListings || deactivateUpcomingPaidCheckPending) return;
    setDeactivateBusy(true);
    try {
      const ok = await takeListingOffline(listing, 'deactivated');
      if (ok) setListingPendingDeactivate(null);
    } finally {
      setDeactivateBusy(false);
    }
  };

  const listingsToolbar =
    !showForm ? (
      <div className="partner-listings-workspace__toolbar">
        <div className="partner-listings-workspace__controls">
          <label className="partner-listings-workspace__search">
            <span className="sr-only">Search listings</span>
            <Search
              className="partner-listings-workspace__search-icon pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
              aria-hidden
            />
            <input
              type="search"
              value={listQuery}
              onChange={(e) => setListQueryAndUrl(e.target.value)}
              placeholder="Search title, destination, or reference"
              className="tv-input partner-listings-workspace__search-input w-full !min-h-10"
              autoComplete="off"
            />
            {listQuery.trim() ? (
              <button
                type="button"
                onClick={() => setListQueryAndUrl('')}
                className="lux-flat partner-listings-workspace__search-clear absolute top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-black/[0.04] hover:text-ink"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : null}
          </label>
          <div className="partner-listings-workspace__filters">
            <PartnerSelect
              id="listings-sort"
              aria-label="Sort listings"
              value={listSort}
              onChange={(v) => setListSortAndUrl((v as PartnerListingsSort) || 'updated')}
              options={[
                { value: 'updated', label: 'Recently updated' },
                { value: 'title', label: 'Title A–Z' },
                { value: 'title_desc', label: 'Title Z–A' },
                { value: 'created', label: 'Creation date' },
                { value: 'price', label: 'Starting price' },
                { value: 'status', label: 'Live first' },
              ]}
            />
          </div>
        </div>
        <div className="partner-listings-workspace__tabs-row">
          <div className="partner-listings-workspace__tabs" role="tablist" aria-label="Listing category">
            {(
              [
                { id: 'all' as const, label: 'All' },
                { id: 'tour' as const, label: 'Tours' },
                { id: 'stay' as const, label: 'Stays' },
                { id: 'rental' as const, label: 'Rentals' },
              ] as const
            )
                .map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={familyFilter === tab.id}
                  onClick={() => setFamilyFilterAndUrl(tab.id)}
                  className="partner-listings-workspace__tab lux-flat"
                >
                  {tab.label}
                  <span className="partner-listings-workspace__tab-count">{familyCounts[tab.id]}</span>
                  {familyFilter === tab.id ? (
                    <span className="partner-listings-workspace__tab-indicator" aria-hidden />
                  ) : null}
                </button>
              ))}
          </div>
          <div
            className="partner-listings-workspace__status-tabs"
            role="tablist"
            aria-label="Publication status"
          >
            {(
              [
                { id: 'all' as const, label: 'Any status' },
                { id: 'published' as const, label: 'Live' },
                { id: 'draft' as const, label: 'Drafts' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.id}
                onClick={() => setStatusFilterAndUrl(tab.id)}
                className="partner-listings-workspace__status-tab lux-flat"
              >
                {tab.label}
                {tab.id !== 'all' ? (
                  <span className="partner-listings-workspace__tab-count">{statusCounts[tab.id]}</span>
                ) : null}
              </button>
            ))}
          </div>
          <p className="partner-listings-workspace__count" aria-live="polite">
            {filteredListings.length === listings.length
              ? `${listings.length} listing${listings.length === 1 ? '' : 's'}`
              : `${filteredListings.length} of ${listings.length}`}
          </p>
        </div>
      </div>
    ) : null;

  return (
    <div className={`${SUPPLIER_PAGE_CLASS} partner-listings`}>
      <SupplierPageHero
        title="Listings"
        sansTitle
        actions={
          <button
            type="button"
            onClick={openCreateChooser}
            disabled={!canEditListings}
            title={
              !canEditListings
                ? 'Your role can view listings but cannot add new ones.'
                : !canPostNewListing
                  ? 'You can draft listings now. Publishing requires a verified business and an enabled payout account.'
                  : undefined
            }
            className="tv-btn-primary w-full md:w-auto inline-flex items-center gap-1.5"
          >
            <Plus className="partner-icon-sm h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Create listing</span>
          </button>
        }
      />

      {roleReady && !canEditListings && (
        <div className="mb-4 rounded-lg border border-amber-200/80 border-l-[3px] border-l-amber-500 bg-amber-50/70 px-3.5 py-3 text-sm text-ink">
          <p className="font-semibold text-ink">View-only access</p>
          <p className="mt-0.5 text-xs text-ink-muted leading-snug">
            Browse listings here. Creating, editing, or publishing needs an owner, manager, or ops role.
          </p>
        </div>
      )}

      {canEditListings && !canPostNewListing && (() => {
        const facing = supplierFacingVerification({
          verification_status: verificationStatus,
          verification_submitted_at: verificationSubmittedAt,
          business_verification_feedback: businessVerificationFeedback,
        });
        if (facing.state === 'pending') {
          return (
            <div
              className="mb-4 rounded-lg border border-slate-200 bg-white px-3.5 py-3 text-sm"
              role="status"
              data-verification-status="pending"
            >
              <p className="font-semibold text-ink">Pending</p>
              <p className="mt-1 text-xs text-ink-muted leading-snug">
                You can save drafts. Publishing opens after Traverion verifies the business.
              </p>
            </div>
          );
        }
        if (facing.state === 'not_verified' && facing.explanation) {
          return (
            <div
              className="mb-4 rounded-lg border border-amber-200/80 border-l-[3px] border-l-amber-500 bg-amber-50/40 px-3.5 py-3 text-sm"
              role="status"
              data-verification-status="not_verified"
            >
              <p className="font-semibold text-ink">Not verified</p>
              <p className="mt-1 text-xs text-ink leading-snug">{facing.explanation}</p>
              <button
                type="button"
                onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/onboarding`)}
                className="tv-btn-primary mt-3"
              >
                Continue application
              </button>
            </div>
          );
        }
        if (facing.state === 'action_required') {
          return (
            <div
              className="mb-4 rounded-lg border border-amber-200/80 border-l-[3px] border-l-amber-500 bg-amber-50/40 px-3.5 py-3 text-sm"
              role="status"
              data-verification-status="action_required"
            >
              <p className="font-semibold text-ink">Action required</p>
              <p className="mt-1 text-xs text-ink leading-snug">
                {facing.explanation || 'Traverion asked for a correction.'}
              </p>
              <button
                type="button"
                onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/onboarding`)}
                className="tv-btn-primary mt-3"
              >
                Update application
              </button>
            </div>
          );
        }
        const businessReview = partnerBusinessReviewState({
          verificationStatus,
          submittedAt: verificationSubmittedAt,
          draftComplete: !missingBusinessDetails,
          feedback: businessVerificationFeedback,
        });
        const payoutReview = partnerPayoutReviewState({
          verificationStatus: payoutVerificationStatus,
          hasBankDetails: payoutOnFile,
        });
        const account = partnerAccountStatus({ business: businessReview, payout: payoutReview });
        const businessChip = partnerBusinessStatusChip(businessReview);
        const payoutChip = partnerPayoutStatusChip(payoutReview);
        const rejected = account.kind === 'rejected';
        const primaryHref =
          facing.state === 'verified'
            ? `${PARTNER_APP_BASE}/money?tab=settings#income-payout-account`
            : `${PARTNER_APP_BASE}/onboarding`;
        return (
          <div
            className={`mb-4 flex flex-col gap-3 rounded-lg border border-l-[3px] px-3.5 py-3 text-sm sm:flex-row sm:items-center sm:justify-between ${
              rejected
                ? 'border-red-200/80 border-l-red-500 bg-red-50/50'
                : 'border-amber-200/80 border-l-amber-500 bg-amber-50/40'
            }`}
            role="status"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-ink">
                  {rejected ? 'Publishing blocked — verification needs updates' : 'Publishing locked until Traverion verifies you'}
                </p>
                <StatusChip tone={account.tone}>{account.chipLabel}</StatusChip>
              </div>
              <p className="mt-1 text-xs text-ink-muted leading-snug">
                You can save drafts anytime. Live publishing needs approved business and payout verification.
              </p>
              {profileGateMessage ? (
                <p className="mt-1.5 text-xs font-medium text-ink leading-snug">{profileGateMessage}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <StatusChip tone={businessChip.tone}>{businessChip.label}</StatusChip>
                {facing.state === 'verified' ? (
                  <StatusChip tone={payoutChip.tone}>{payoutChip.label}</StatusChip>
                ) : null}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {missingBusinessDetails || businessReview === 'rejected' ? (
                  <button
                    type="button"
                    onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/business-profile#supplier-business-company`)}
                    className="tv-btn-ghost text-xs"
                  >
                    {businessReview === 'rejected' ? 'Fix business details' : 'Complete business profile'}
                  </button>
                ) : null}
                {facing.state === 'verified' && (missingPayoutForPublish || payoutReview === 'rejected') ? (
                  <button
                    type="button"
                    onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/money?tab=settings#income-payout-account`)}
                    className="tv-btn-ghost text-xs"
                  >
                    {payoutReview === 'rejected'
                      ? 'Fix payout details'
                      : payoutOnFile
                        ? 'Income settings'
                        : 'Add IBAN & BIC'}
                  </button>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigateSupplierUrl(primaryHref)}
              className="tv-btn-primary shrink-0"
            >
              {facing.state === 'verified' ? 'Income & Payouts' : rejected ? 'Update application' : 'Continue setup'}
            </button>
          </div>
        );
      })()}

      {publishGate && (
        // Phase 1644: warn callout + keep gate while editing (do not clear on Edit listing).
        <div className="mb-4" role="status" aria-live="polite">
          <NoticeCallout title={`Complete these before publishing “${publishGate.title}”`} tone="warn">
            <ul className="mt-1.5 list-disc list-inside space-y-0.5 text-xs">
              {publishGate.blockers.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  openSupplierListingEditor(publishGate.listingId);
                }}
                className="tv-btn-primary"
              >
                <Pencil className="w-4 h-4" />
                Edit listing
              </button>
              <button type="button" onClick={() => setPublishGate(null)} className="tv-btn-ghost">
                Dismiss
              </button>
            </div>
          </NoticeCallout>
        </div>
      )}

      {error && (
        <ErrorState
          className="py-6"
          title="Listings unavailable"
          body={userFacingError(error, USER_ERROR.listings)}
          retry={{ onClick: () => void loadListings() }}
        />
      )}

      {showCreateChooser && (
        <div ref={createChooserRef} className="tv-sheet-overlay z-[85]">
          <button type="button" tabIndex={-1} className="absolute inset-0" aria-label="Close" onClick={closeCreateChooser} />
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-listing-title"
            className="tv-sheet-panel relative max-w-xl motion-safe:animate-slide-up sm:max-w-2xl"
          >
            <h2 id="create-listing-title" className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              What do you want to sell?
            </h2>
            <p className="mt-1.5 text-sm leading-snug text-ink-muted">
              Tours, stays, and rentals use different booking rules.
            </p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2" role="list">
              {PARTNER_CREATE_INVENTORY.map((opt) => {
                const Icon = opt.family === 'stay' ? Home : opt.family === 'rental' ? KeyRound : Compass;
                if (!opt.canCreate) {
                  return (
                    <div
                      key={opt.family}
                      role="listitem"
                      className="flex h-full flex-col rounded-lg border border-black/[0.04] bg-paper px-3.5 py-3 text-left opacity-70"
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-md bg-black/[0.04] text-ink-faint">
                        <Icon className="h-4 w-4" aria-hidden />
                      </span>
                      <p className="mt-2 text-sm font-semibold text-ink">{opt.title}</p>
                      <p className="mt-1 text-xs text-ink-muted leading-snug">{opt.description}</p>
                      <span className="mt-2 text-[11px] font-medium text-ink-faint">Coming later</span>
                    </div>
                  );
                }
                return (
                  <button
                    key={opt.family}
                    type="button"
                    role="listitem"
                    onClick={
                      opt.family === 'stay'
                        ? startNewStay
                        : opt.family === 'rental'
                          ? startNewRental
                          : startNewTour
                    }
                    className="lux-flat group flex h-full flex-col rounded-lg border border-black/[0.06] bg-paper px-3.5 py-3 text-left transition-colors hover:border-finland/40 hover:bg-finland/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-finland"
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-md bg-finland/10 text-finland ring-1 ring-finland/15">
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="mt-2 text-xs font-semibold text-finland">
                      {opt.family === 'stay' ? 'Nights' : opt.family === 'rental' ? 'Equipment' : 'Departures'}
                    </span>
                    <p className="mt-1 text-sm font-semibold text-ink">{opt.title}</p>
                    <p className="mt-1 flex-1 text-xs text-ink-muted leading-snug">{opt.description}</p>
                    <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-finland">
                      Continue
                      <span aria-hidden className="transition-transform group-hover:translate-x-0.5">
                        →
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={closeCreateChooser} className="tv-btn-ghost mt-5">
              Cancel
            </button>
          </aside>
        </div>
      )}

      {showForm && (
        <Suspense fallback={<div className="py-10" aria-busy="true" aria-label="Loading editor" />}>
        <SupplierListingForm
          key={`${editorInstanceKey}-${createFamily}`}
          editingId={editingId}
          existingListings={listings}
          onSave={handleSave}
          canPostNewListing={canPostNewListing}
          publishAccountBlockedReason={!canPostNewListing ? profileGateMessage : null}
          createFamily={createFamily}
          enableDraftOnClose={Boolean(canEditListings)}
          onSaveDraft={async (tour) => {
            if (!canEditListings) return false;
            const draft = normalizeListingForDraftSave(tour);
            const res = await persistListingRecord(draft);
            return res.success;
          }}
          onCancel={() => {
            editorSessionTokenRef.current = null;
            showFormRef.current = false;
            setShowForm(false);
            setEditingId(null);
            setFormFocusSection(null);
            clearCanonicalListingSession();
            window.history.pushState({}, '', `${PARTNER_APP_BASE}/listings`);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }}
          focusSection={formFocusSection}
          onFocusConsumed={consumeListingFormFocus}
        />
        </Suspense>
      )}

      {!showForm && !error ? (
        <div className="partner-listings-workspace">
          {listingsToolbar}
          <div className="partner-listings-workspace__body">
            {loading && listings.length === 0 ? (
              <div className="space-y-3 animate-fade-in-up" aria-busy="true" aria-label="Loading listings">
                <SkeletonListItem />
                <SkeletonListItem />
                <SkeletonListItem />
              </div>
            ) : filteredListings.length === 0 ? (
              <div className="partner-listings-workspace__empty">
                <SupplierEmptyState
                  className="partner-empty--inset"
                  icon={LayoutGrid}
                  title={
                    listings.length === 0 &&
                    !listQuery.trim() &&
                    familyFilter === 'all' &&
                    statusFilter === 'all'
                      ? 'No listings yet'
                      : listQuery.trim()
                        ? 'No matching listings'
                        : 'Nothing in this view'
                  }
                  body={
                    listings.length === 0 && !listQuery.trim() && familyFilter === 'all' && statusFilter === 'all'
                      ? 'Tours, stays, and rentals you create will show up here.'
                      : 'Nothing matches these filters.'
                  }
                  action={
                    listQuery.trim() || familyFilter !== 'all' || statusFilter !== 'all' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setListQueryAndUrl('');
                          setFamilyFilterAndUrl('all');
                          setStatusFilterAndUrl('all');
                        }}
                        className="tv-btn-secondary"
                      >
                        Show all listings
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
          <div className="tv-ops-listings-table" aria-busy={loading || undefined}>
            {filteredListings.map((listing) => {
              const isLive = listing.status !== 'draft';
              const family = inventoryFamilyFromListing(listing);
              const isStay = family === 'stay';
              const commerce = partnerListingCommerceSummary(listing);
              const currency = listing.price?.currency ?? 'EUR';
              const money =
                commerce.amount == null || commerce.amount <= 0
                  ? null
                  : formatMoney(commerce.amount, currency);
              const unitLabel = money
                ? partnerListingPriceUnitLabel(family, commerce.qualifier)
                : null;
              const place = [listing.city, listing.country ?? listing.destination]
                .filter(Boolean)
                .join(', ');
              const heroSrc = listingHeroImageSrc(listing.image);
              const draftPublish = !isLive ? partnerListingDraftPublishSubtitle(listing) : null;
              const liveBlockers = isLive ? getListingLiveAttentionBlockers(listing) : [];
              const liveAttention = liveBlockers[0] ?? null;
              const card = partnerListingCardPresentation({
                isLive,
                publishBlockers: draftPublish?.blockers ?? [],
                accountEligible: canPostNewListing,
                liveAttention,
              });
              const publicationLabel = partnerListingPublicationLabel(listing);
              const needsUpdate = Boolean(isLive && liveAttention);
              const statusTone =
                publicationLabel === 'Live'
                  ? 'good'
                  : publicationLabel === 'Paused'
                    ? 'info'
                    : publicationLabel === 'Deactivated'
                      ? 'warn'
                      : 'neutral';
              const detailLine = !isLive
                ? card.primaryCta === 'verify'
                  ? 'Verification required before publish.'
                  : card.draftStateLabel === 'Incomplete'
                    ? draftPublish?.subtitle ?? card.publishDisabledReason
                    : readListingSupplierVisibility(listing)
                      ? null
                      : card.primaryCta === 'publish'
                        ? 'Ready to publish'
                        : null
                : null;
              const inventoryLine =
                commerce.optionsLine && !commerce.optionsLine.startsWith('No ')
                  ? commerce.optionsLine
                  : null;
              const openManage = () => {
                if (!canEditListings) return;
                const focus =
                  liveAttention != null ? listingAttentionFocus(liveAttention) ?? undefined : undefined;
                openSupplierListingEditor(listing.id, focus);
              };
              const publicUrl = publicListingProductUrlFromListing(listing);
              const ratingAgg = listingRatings[listing.id] ?? { rating: 0, count: 0 };
              const ratingLabel = formatListingRatingLabel(ratingAgg.rating, ratingAgg.count);
              const internalRef = (parseListingExtras(listing.listingExtras).internalReference ?? '').trim();
              const familyBadge =
                family === 'stay' ? 'STAY' : family === 'rental' ? 'RENTAL' : 'TOUR';
              const priceNode = money ? (
                <>
                  <span className="tv-ops-listing-row__price-from">From</span>
                  <span className="tv-ops-listing-row__price-emph">{money}</span>
                  {unitLabel ? (
                    <span className="tv-ops-listing-row__price-qual">{unitLabel}</span>
                  ) : null}
                </>
              ) : (
                <span className="tv-ops-listing-row__price-muted">Price not set</span>
              );
              const validationNote =
                needsUpdate && liveAttention ? liveAttention : detailLine ? detailLine : null;
              const showFlash =
                justPublishedId === listing.id || justDuplicatedId === listing.id;
              return (
                <article key={listing.id} className="tv-ops-listing-row min-w-0">
                  <div className="tv-ops-listing-row__grid">
                    <div className="tv-ops-listing-row__main">
                      <button
                        type="button"
                        className="tv-ops-listing-row__thumb relative shrink-0 overflow-hidden bg-black/[0.04] lux-flat"
                        onClick={openManage}
                        disabled={!canEditListings}
                        aria-label={`Open ${listing.title}`}
                      >
                        {heroSrc ? (
                          <img src={heroSrc} alt="" className="h-full w-full object-cover" draggable={false} />
                        ) : (
                          <span className="tv-ops-listing-row__thumb-empty">No photo</span>
                        )}
                        <span className="tv-ops-listing-row__family">{familyBadge}</span>
                      </button>
                      <div className="tv-ops-listing-row__copy min-w-0 flex-1">
                        <div className="tv-ops-listing-row__mobile-meta lg:hidden">
                          <StatusChip tone={statusTone}>{publicationLabel}</StatusChip>
                        </div>
                        <button
                          type="button"
                          className="tv-ops-listing-row__title-btn lux-flat"
                          onClick={openManage}
                          disabled={!canEditListings}
                          title={listing.title}
                        >
                          <h2 className="tv-ops-listing-row__title">{listing.title}</h2>
                        </button>
                        <div className="tv-ops-listing-row__meta">
                          <p className="tv-ops-listing-row__rating" aria-label={`Rating ${ratingLabel}`}>
                            <Star
                              className="tv-ops-listing-row__rating-icon"
                              fill="currentColor"
                              strokeWidth={0}
                              aria-hidden
                            />
                            <span>{ratingLabel}</span>
                          </p>
                          <span className="tv-ops-listing-row__pipe" aria-hidden />
                          <p className="tv-ops-listing-row__place">
                            <MapPin className="tv-ops-listing-row__place-icon" strokeWidth={2} aria-hidden />
                            <span className="truncate">{place || 'Destination not set'}</span>
                          </p>
                          {inventoryLine ? (
                            <>
                              <span className="tv-ops-listing-row__pipe" aria-hidden />
                              <p className="tv-ops-listing-row__inventory-inline">
                                <Layers
                                  className="tv-ops-listing-row__inventory-icon"
                                  strokeWidth={2}
                                  aria-hidden
                                />
                                <span className="truncate">{inventoryLine}</span>
                              </p>
                            </>
                          ) : null}
                        </div>
                        {internalRef ? (
                          <p className="tv-ops-listing-row__ref">
                            <span className="tv-ops-listing-row__ref-text" title={internalRef}>
                              {internalRef}
                            </span>
                            <button
                              type="button"
                              className="tv-ops-listing-row__ref-copy lux-flat"
                              aria-label={
                                copiedInternalRefId === listing.id
                                  ? 'Copied internal reference'
                                  : 'Copy internal reference'
                              }
                              onClick={() => {
                                void navigator.clipboard.writeText(internalRef).then(() => {
                                  setCopiedInternalRefId(listing.id);
                                  window.setTimeout(() => {
                                    setCopiedInternalRefId((id) => (id === listing.id ? null : id));
                                  }, 1500);
                                });
                              }}
                            >
                              <Copy className="h-3 w-3" strokeWidth={2} aria-hidden />
                            </button>
                          </p>
                        ) : null}
                        <div className="tv-ops-listing-row__commerce-row">
                          <p className="tv-ops-listing-row__price">{priceNode}</p>
                        </div>
                        {validationNote ? (
                          <p className="tv-ops-listing-row__note-line" title={validationNote}>
                            <Info className="tv-ops-listing-row__note-icon" strokeWidth={2} aria-hidden />
                            <span className="truncate">{validationNote}</span>
                          </p>
                        ) : null}
                        {showFlash ? (
                          <div className="tv-ops-listing-row__flash-row">
                            {justPublishedId === listing.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  openSupplierCalendar(listing.id, {
                                    category:
                                      family === 'stay'
                                        ? 'stay'
                                        : family === 'rental'
                                          ? 'rental'
                                          : 'tour',
                                  });
                                }}
                                className="tv-ops-listing-row__flash text-[11px] font-semibold text-finland hover:underline"
                              >
                                Published · Open calendar
                              </button>
                            ) : null}
                            {justDuplicatedId === listing.id ? (
                              <span className="tv-ops-listing-row__flash inline-block text-[11px] font-semibold text-finland">
                                Draft copy created
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div className="tv-ops-listing-row__status hidden lg:flex">
                      <StatusChip tone={statusTone}>{publicationLabel}</StatusChip>
                    </div>

                    <div className="tv-ops-listing-row__actions">
                      {publicUrl ? (
                        <a
                          href={publicUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tv-ops-listing-row__preview-btn lux-flat"
                          aria-label={`Preview ${listing.title}`}
                          title="Preview"
                        >
                          <Eye className="h-[1.05rem] w-[1.05rem]" strokeWidth={2} aria-hidden />
                          <span>Preview</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          className="tv-ops-listing-row__preview-btn lux-flat opacity-40"
                          disabled
                          title="No public product page for this listing type yet"
                          aria-label="Preview unavailable"
                        >
                          <Eye className="h-[1.05rem] w-[1.05rem]" strokeWidth={2} aria-hidden />
                          <span>Preview</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-listing-gear={listing.id}
                        onClick={() =>
                          setListingActionsMenuId((id) => (id === listing.id ? null : listing.id))
                        }
                        disabled={!canEditListings}
                        aria-expanded={listingActionsMenuId === listing.id}
                        aria-haspopup="menu"
                        aria-label={
                          isStay ? 'Stay actions' : family === 'rental' ? 'Rental actions' : 'Tour actions'
                        }
                        title="Edit"
                        className="tv-ops-listing-row__icon-btn lux-flat disabled:opacity-40"
                      >
                        <Pencil className="h-[1.05rem] w-[1.05rem]" strokeWidth={2} aria-hidden />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
            )}
          </div>
        </div>
      ) : null}

      {listingActionsMenuId &&
        listingActionsMenuBox &&
        canEditListings &&
        typeof document !== 'undefined' &&
        (() => {
          const menuListing = listings.find((l) => l.id === listingActionsMenuId);
          if (!menuListing) return null;
          const menuIsLive = menuListing.status !== 'draft';
          const menuFamily = inventoryFamilyFromListing(menuListing);
          const menuIsStay = menuFamily === 'stay';
          const menuIsRental = menuFamily === 'rental';
          const menuIsTour = !menuIsStay && !menuIsRental;
          const menuDraftPublish = !menuIsLive
            ? partnerListingDraftPublishSubtitle(menuListing)
            : null;
          const menuLiveAttention = menuIsLive
            ? getListingLiveAttentionBlockers(menuListing)[0] ?? null
            : null;
          const menuCard = partnerListingCardPresentation({
            isLive: menuIsLive,
            publishBlockers: menuDraftPublish?.blockers ?? [],
            accountEligible: canPostNewListing,
            liveAttention: menuLiveAttention,
          });
          const menuItemClass =
            'flex w-full px-3 py-2 text-left text-[13px] text-ink hover:bg-paper focus:bg-paper focus:outline-none';
          const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')
            );
            if (items.length === 0) return;
            const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            const idx = current ? items.indexOf(current) : -1;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              items[(idx + 1 + items.length) % items.length]?.focus();
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              items[(idx - 1 + items.length) % items.length]?.focus();
            } else if (event.key === 'Home') {
              event.preventDefault();
              items[0]?.focus();
            } else if (event.key === 'End') {
              event.preventDefault();
              items[items.length - 1]?.focus();
            }
          };
          return createPortal(
            <>
              <button
                type="button"
                className="fixed inset-0 z-[60] cursor-default bg-transparent"
                aria-label="Close menu"
                onClick={closeListingActionsMenu}
              />
              <div
                role="menu"
                data-listing-actions-menu
                aria-label={
                  menuIsStay ? 'Stay actions' : menuIsRental ? 'Rental actions' : 'Tour actions'
                }
                tabIndex={-1}
                onKeyDown={onMenuKeyDown}
                className="fixed z-[70] rounded-xl bg-paper-raised py-1 shadow-soft-lg ring-1 ring-black/[0.08] origin-top-right motion-safe:animate-slide-down"
                style={{
                  top: listingActionsMenuBox.top,
                  left: listingActionsMenuBox.left,
                  width: listingActionsMenuBox.width,
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemClass}
                  onClick={() => {
                    closeListingActionsMenu();
                    openSupplierListingEditor(menuListing.id);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={`${menuItemClass} items-center gap-2`}
                  onClick={() => {
                    closeListingActionsMenu();
                    openSupplierCalendar(menuListing.id, {
                      category: menuIsStay ? 'stay' : menuIsRental ? 'rental' : 'tour',
                    });
                  }}
                >
                  <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  Availability
                </button>
                {menuIsTour ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemClass}
                    onClick={() => {
                      closeListingActionsMenu();
                      openSupplierListingEditor(menuListing.id, 'schedule');
                    }}
                  >
                    Schedules
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  disabled={duplicatingId === menuListing.id}
                  className={`${menuItemClass} items-center gap-2 disabled:opacity-50`}
                  onClick={() => {
                    closeListingActionsMenu();
                    void handleDuplicateListing(menuListing);
                  }}
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {duplicatingId === menuListing.id ? 'Duplicating\u2026' : 'Duplicate as draft'}
                </button>
                {menuIsLive ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemClass}
                      disabled={publishingId === menuListing.id}
                      onClick={() => {
                        closeListingActionsMenu();
                        void takeListingOffline(menuListing, 'paused');
                      }}
                    >
                      Pause
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemClass}
                      onClick={() => {
                        closeListingActionsMenu();
                        setListingPendingDeactivate(menuListing);
                        setDeactivateUpcomingPaid(null);
                        setDeactivateUpcomingPaidCheckFailed(false);
                        if (isSupabase && user?.id) {
                          const listingId = menuListing.id;
                          const gen = ++deactivateUpcomingGenRef.current;
                          void fetchBookingsForSupplier(user.id)
                            .then((rows) => {
                              // Phase 1489: stale fetch must not paint another listing's upcoming-paid count.
                              if (gen !== deactivateUpcomingGenRef.current) return;
                              if (listingPendingDeactivateRef.current?.id !== listingId) return;
                              setDeactivateUpcomingPaidCheckFailed(false);
                              setDeactivateUpcomingPaid(countUpcomingPaidTripsForListing(rows, listingId));
                            })
                            .catch(() => {
                              if (gen !== deactivateUpcomingGenRef.current) return;
                              if (listingPendingDeactivateRef.current?.id !== listingId) return;
                              // Phase 1471: fetch failure ≠ zero upcoming paid trips.
                              setDeactivateUpcomingPaid(null);
                              setDeactivateUpcomingPaidCheckFailed(true);
                            });
                        }
                      }}
                    >
                      Deactivate
                    </button>
                  </>
                ) : null}
                {!menuIsLive &&
                isSupabase &&
                (menuCard.primaryCta === 'publish' ||
                  readListingSupplierVisibility(menuListing) != null) ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={publishingId === menuListing.id}
                    className={`${menuItemClass} disabled:opacity-50`}
                    onClick={() => {
                      closeListingActionsMenu();
                      void handleStatusChange(menuListing, 'published');
                    }}
                  >
                    {publishingId === menuListing.id
                      ? 'Publishing\u2026'
                      : readListingSupplierVisibility(menuListing)
                        ? 'Reactivate'
                        : 'Publish'}
                  </button>
                ) : null}
                {!menuIsLive && isSupabase && menuCard.primaryCta === 'verify' ? (
                  <button
                    type="button"
                    role="menuitem"
                    title={menuCard.publishDisabledReason ?? undefined}
                    className={menuItemClass}
                    onClick={() => {
                      closeListingActionsMenu();
                      navigateSupplierUrl(`${PARTNER_APP_BASE}/business-profile`);
                    }}
                  >
                    Verification required
                  </button>
                ) : null}
                <div className="my-1 border-t border-black/[0.06]" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-red-700 hover:bg-red-50 focus:bg-red-50 focus:outline-none"
                  onClick={() => {
                    closeListingActionsMenu();
                    setListingPendingDelete(menuListing);
                    setDeleteUpcomingPaid(null);
                    setDeleteBookingCount(null);
                    setDeleteUpcomingPaidCheckFailed(false);
                    if (isSupabase && user?.id) {
                      const listingId = menuListing.id;
                      const gen = ++deleteUpcomingGenRef.current;
                      void fetchBookingsForSupplier(user.id)
                        .then((rows) => {
                          // Phase 1489: stale fetch must not paint another listing's upcoming-paid count.
                          if (gen !== deleteUpcomingGenRef.current) return;
                          if (listingPendingDeleteRef.current?.id !== listingId) return;
                          setDeleteUpcomingPaidCheckFailed(false);
                          setDeleteBookingCount(countBookingsForListing(rows, listingId));
                          setDeleteUpcomingPaid(countUpcomingPaidTripsForListing(rows, listingId));
                        })
                        .catch(() => {
                          if (gen !== deleteUpcomingGenRef.current) return;
                          if (listingPendingDeleteRef.current?.id !== listingId) return;
                          // Phase 1471: fetch failure ≠ zero upcoming paid trips.
                          setDeleteUpcomingPaid(null);
                          setDeleteBookingCount(null);
                          setDeleteUpcomingPaidCheckFailed(true);
                        });
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  Delete listing
                </button>
              </div>
            </>,
            document.body
          );
        })()}

      {listingPendingDelete && typeof document !== 'undefined'
        ? createPortal(
            <div ref={deleteSheetRef} className="tv-sheet-overlay z-[80]">
              <button
                type="button"
                className="absolute inset-0"
                aria-label="Close"
                disabled={deleteBusy}
                onClick={() => {
                  if (deleteBusy) return;
                  setListingPendingDelete(null);
                  setDeleteUpcomingPaid(null);
                  setDeleteBookingCount(null);
                  setDeleteUpcomingPaidCheckFailed(false);
                }}
              />
              <aside
                role="dialog"
                aria-modal="true"
                aria-labelledby="supplier-delete-listing-title"
                className="tv-sheet-panel relative z-[81] motion-safe:animate-slide-up"
              >
                <SupplierModalHeader
                  icon={Trash2}
                  titleId="supplier-delete-listing-title"
                  title="Remove this listing?"
                  onClose={
                    deleteBusy
                      ? undefined
                      : () => {
                          setListingPendingDelete(null);
                          setDeleteUpcomingPaid(null);
                          setDeleteBookingCount(null);
                          setDeleteUpcomingPaidCheckFailed(false);
                        }
                  }
                />
                <div className="p-4 overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">
                <p className="text-sm text-ink-muted leading-snug">
                  <span className="font-medium text-ink">{listingPendingDelete.title}</span> will disappear from
                  Partner listings.
                  {/* Phase 1734: hard delete never preserves bookings — only empty listings may be removed. */}
                  {deleteBlockedByBookings
                    ? ' Bookings stay in Bookings and Income — remove is blocked while any booking exists.'
                    : ' Only listings with no bookings can be permanently removed. This cannot be undone.'}
                </p>
                {deleteUpcomingPaidCheckPending ? (
                  <p className="mt-3 text-sm text-ink-muted leading-relaxed" aria-busy="true">
                    Checking Bookings…
                  </p>
                ) : deleteUpcomingPaidCheckFailed ? (
                  <p className="mt-3 text-sm font-medium text-amber-900 leading-relaxed">
                    {unpublishUpcomingBookingsCheckFailedNotice()}
                  </p>
                ) : deleteBlockedByBookings ? (
                  <p className="mt-3 text-sm font-medium text-ink leading-relaxed">
                    {deleteListingBlockedByBookingsNotice(deleteBookingCount ?? 0)}
                  </p>
                ) : deleteUpcomingPaid !== null && deleteUpcomingPaid > 0 ? (
                  (() => {
                    const notice = unpublishUpcomingBookingsNotice(deleteUpcomingPaid);
                    return notice ? (
                      <p className="mt-3 text-sm font-medium text-ink leading-relaxed">{notice}</p>
                    ) : null;
                  })()
                ) : null}
                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    className="tv-btn-ghost"
                    disabled={deleteBusy}
                    onClick={() => {
                      setListingPendingDelete(null);
                      setDeleteUpcomingPaid(null);
                      setDeleteBookingCount(null);
                      setDeleteUpcomingPaidCheckFailed(false);
                    }}
                  >
                    Keep listing
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center justify-center min-h-[44px] rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                    disabled={deleteBusy || deleteUpcomingPaidCheckPending || deleteBlockedByBookings}
                    onClick={() => void confirmDeleteListing()}
                  >
                    {deleteBusy ? 'Removing…' : 'Remove listing'}
                  </button>
                </div>
                </div>
              </aside>
            </div>,
            document.body
          )
        : null}

      {listingPendingDeactivate && typeof document !== 'undefined'
        ? createPortal(
            <div ref={deactivateSheetRef} className="tv-sheet-overlay z-[80]">
              <button
                type="button"
                className="absolute inset-0"
                aria-label="Close"
                disabled={deactivateBusy}
                onClick={() => {
                  if (deactivateBusy) return;
                  setListingPendingDeactivate(null);
                  setDeactivateUpcomingPaid(null);
                  setDeactivateUpcomingPaidCheckFailed(false);
                }}
              />
              <aside
                role="dialog"
                aria-modal="true"
                aria-labelledby="supplier-deactivate-listing-title"
                className="tv-sheet-panel relative z-[81] motion-safe:animate-slide-up"
              >
                <SupplierModalHeader
                  icon={EyeOff}
                  titleId="supplier-deactivate-listing-title"
                  title="Take this listing offline?"
                  onClose={
                    deactivateBusy
                      ? undefined
                      : () => {
                          setListingPendingDeactivate(null);
                          setDeactivateUpcomingPaid(null);
                          setDeactivateUpcomingPaidCheckFailed(false);
                        }
                  }
                />
                <div className="p-4 sm:p-6 overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">
                <p className="text-sm text-ink-muted leading-relaxed">
                  <span className="font-medium text-ink">{listingPendingDeactivate.title}</span> will be hidden from
                  travelers. Existing bookings stay.
                  {inventoryFamilyFromListing(listingPendingDeactivate) === 'stay'
                    ? ' New stay checkouts stop until you publish it again.'
                    : ' New checkouts stop until you publish it again.'}
                </p>
                {deactivateUpcomingPaidCheckPending ? (
                  <p className="mt-3 text-sm text-ink-muted leading-relaxed" aria-busy="true">
                    Checking Bookings for upcoming paid trips…
                  </p>
                ) : deactivateUpcomingPaidCheckFailed ? (
                  <p className="mt-3 text-sm font-medium text-amber-900 leading-relaxed">
                    {unpublishUpcomingBookingsCheckFailedNotice()}
                  </p>
                ) : deactivateUpcomingPaid !== null ? (
                  (() => {
                    const notice = unpublishUpcomingBookingsNotice(deactivateUpcomingPaid);
                    return notice ? (
                      <p className="mt-3 text-sm font-medium text-ink leading-relaxed">{notice}</p>
                    ) : null;
                  })()
                ) : null}
                <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    className="tv-btn-ghost"
                    disabled={deactivateBusy}
                    onClick={() => {
                      setListingPendingDeactivate(null);
                      setDeactivateUpcomingPaid(null);
                      setDeactivateUpcomingPaidCheckFailed(false);
                    }}
                  >
                    Keep published
                  </button>
                  <button
                    type="button"
                    className="tv-btn-primary"
                    disabled={deactivateBusy || deactivateUpcomingPaidCheckPending}
                    onClick={() => void confirmDeactivateListing()}
                  >
                    {deactivateBusy ? 'Updating…' : 'Take offline'}
                  </button>
                </div>
                </div>
              </aside>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
