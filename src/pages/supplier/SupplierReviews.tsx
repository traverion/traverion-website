/**
 * Supplier: view all reviews for my listings and reply.
 */
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { Star, MessageSquare, Check, Search, ChevronDown, Flag } from 'lucide-react';
import { useSupplierAuth } from '../../contexts/SupplierAuthContext';
import { useSupplierRole } from '../../hooks/useSupplierRole';
import { canManageBookings } from '../../lib/supplierTeamRoles';
import { SUPPLIER_PAGE_CLASS, SupplierEmptyState, SupplierListSkeleton } from '../../components/supplier/supplierUi';
import ErrorState from '../../components/ErrorState';
import NoticeCallout from '../../components/NoticeCallout';
import PartnerSelect from '../../components/supplier/PartnerSelect';
import PartnerConfirmModal from '../../components/supplier/PartnerConfirmModal';
import ReviewCommentClamp from '../../components/ReviewCommentClamp';
import StarRatingDisplay from '../../components/StarRatingDisplay';
import { TraverionDateRangeField } from '../../components/calendar/TraverionDateRangeField';
import { USER_ERROR, userFacingError } from '../../lib/userFacingError';
import {
  deleteReviewReply,
  fetchSupplierReviewsWorkspace,
  markAllSupplierReviewsRead,
  markSupplierReviewRead,
  submitReviewReply,
  supplierReportReview,
  REVIEW_REPLY_MAX_CHARS,
  SUPPLIER_REVIEW_REPORT_MIN_CHARS,
  type ReviewReplyRow,
  type SupplierReviewDisplay,
  type SupplierReviewReportReason,
  type SupplierReviewsOverview,
} from '../../data/supabase-reviews';
import { listingHeroImageSrc } from '../../lib/listingPhotoGrid';
import { notifyPartnerReviewsUnreadChanged } from '../../lib/partner-reviews-unread';
import {
  navigateSupplierUrl,
  openSupplierListingEditor,
} from '../../lib/supplierPortalNavigation';
import {
  currentPartnerReviewsHref,
  partnerBookingHrefFromReview,
  readPartnerReviewsReturn,
  readPartnerReviewsScrollTop,
  rememberPartnerReviewsReturn,
  restorePartnerReviewsScrollTop,
} from '../../lib/partner-reviews-return';
import { reviewHasWrittenFeedback, reviewNeedsSupplierReply } from '../../lib/review-feedback';
import {
  SUPPLIER_ANONYMOUS_PUBLIC_NOTE,
  supplierReviewCustomerName,
} from '../../lib/review-public-identity';

function formatCreatedAtDisplay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Booking travel date is a calendar date — format in UTC to avoid off-by-one. */
function formatTravelDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!m) return formatCreatedAtDisplay(ymd);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

type SupplierReviewRow = SupplierReviewDisplay;

type SortKey = 'newest' | 'oldest' | 'highest' | 'lowest';

const PAGE_SIZE = 20;

const EMPTY_OVERVIEW: SupplierReviewsOverview = {
  count: 0,
  avg: null,
  awaiting: 0,
  written: 0,
  repliedWritten: 0,
  unread: 0,
  dist: [0, 0, 0, 0, 0],
};

const REPORT_REASONS: { value: SupplierReviewReportReason; label: string }[] = [
  { value: 'offensive', label: 'Offensive content' },
  { value: 'spam', label: 'Spam' },
  { value: 'personal_info', label: 'Personal information' },
  { value: 'unrelated', label: 'Unrelated content' },
  { value: 'fraudulent', label: 'Suspected fraudulent review' },
  { value: 'other', label: 'Other' },
];

function guestInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export default function SupplierReviews() {
  const { user, isSupabase } = useSupplierAuth();
  const { role } = useSupplierRole();
  // Phase 1749: finance/viewer read reviews; public replies need editor roles (RLS 1748).
  const canReply = canManageBookings(role);
  const [reviews, setReviews] = useState<SupplierReviewRow[]>([]);
  const [overview, setOverview] = useState<SupplierReviewsOverview>(EMPTY_OVERVIEW);
  const [filteredCount, setFilteredCount] = useState(0);
  const [listings, setListings] = useState<{ id: string; title: string; image: string | null }[]>([]);
  const [optionChoices, setOptionChoices] = useState<string[]>([]);
  const [replies, setReplies] = useState<Record<string, ReviewReplyRow>>({});
  const [loading, setLoading] = useState(true);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [replySuccessId, setReplySuccessId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [highlightReviewId, setHighlightReviewId] = useState<string | null>(null);
  const [filterListingId, setFilterListingId] = useState('');
  const [filterOption, setFilterOption] = useState('');
  const [filterRating, setFilterRating] = useState<number | ''>('');
  const [filterReply, setFilterReply] = useState<'all' | 'unreplied' | 'replied'>('all');
  const [filterCommentsOnly, setFilterCommentsOnly] = useState(false);
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [editingReplyIds, setEditingReplyIds] = useState<Set<string>>(new Set());
  const [detailsOpenIds, setDetailsOpenIds] = useState<Set<string>>(new Set());
  const restoreScrollRef = useRef<number | null>(null);
  const pendingBookingScrollRef = useRef<number | null>(null);
  const [distOpen, setDistOpen] = useState(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [reportReviewId, setReportReviewId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<SupplierReviewReportReason>('offensive');
  const [reportDetails, setReportDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [removeReplyId, setRemoveReplyId] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const loadGenRef = useRef(0);
  const reviewsHubUserIdRef = useRef<string | null>(null);
  const submitLockRef = useRef<Set<string>>(new Set());
  const replyFocusRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    const uid = user?.id;
    if (!isSupabase || !uid) {
      setLoading(false);
      return;
    }
    const gen = ++loadGenRef.current;
    setLoading(true);
    setError(null);
    try {
      const workspace = await fetchSupplierReviewsWorkspace(uid, {
        listingId: filterListingId || undefined,
        optionLabel: filterOption || undefined,
        rating: filterRating,
        reply: filterReply,
        commentsOnly: filterCommentsOnly,
        from: filterFrom || undefined,
        to: filterTo || undefined,
        search: searchQuery || undefined,
        sort: sortKey,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        highlightId: highlightReviewId || undefined,
      });
      if (gen !== loadGenRef.current) return;
      const list = workspace.rows;
      const replyMap = workspace.replies;
      // Phase 1475: commit reviews + replies together — reply failure must not refresh reviews with a stale reply map.
      setReviews(list);
      setOverview(workspace.overview);
      setFilteredCount(workspace.filteredCount);
      setListings(workspace.listings);
      setOptionChoices(workspace.options);
      setReplies(replyMap);
      setReplyText(
        list.reduce<Record<string, string>>((acc, r) => {
          acc[r.id] = replyMap[r.id]?.reply_text ?? '';
          return acc;
        }, {})
      );
      if (workspace.offset !== page * PAGE_SIZE) {
        setPage(Math.floor(workspace.offset / PAGE_SIZE));
      }
      setError(null);
    } catch (e) {
      if (gen !== loadGenRef.current) return;
      // Keep prior reviews/replies — load failure ≠ empty Reviews.
      setError(userFacingError(e, USER_ERROR.reviews));
    } finally {
      if (gen === loadGenRef.current) setLoading(false);
    }
  }, [
    isSupabase,
    user?.id,
    filterListingId,
    filterOption,
    filterRating,
    filterReply,
    filterCommentsOnly,
    filterFrom,
    filterTo,
    searchQuery,
    sortKey,
    page,
    highlightReviewId,
  ]);

  // Phase 1476 + layout: clear prior partner reviews before paint on account switch (Bookings 1384 parity).
  useLayoutEffect(() => {
    const clearReviewsPartnerWorkspace = () => {
      setReviews([]);
      setOverview(EMPTY_OVERVIEW);
      setFilteredCount(0);
      setListings([]);
      setOptionChoices([]);
      setReplies({});
      setReplyText({});
      setReplyingId(null);
      setEditingReplyIds(new Set());
      setError(null);
      setReplyError(null);
      setReplySuccessId(null);
    };
    if (!user?.id) {
      reviewsHubUserIdRef.current = null;
      loadGenRef.current += 1;
      clearReviewsPartnerWorkspace();
      setLoading(false);
      return;
    }
    if (reviewsHubUserIdRef.current !== user.id) {
      reviewsHubUserIdRef.current = user.id;
      loadGenRef.current += 1;
      clearReviewsPartnerWorkspace();
    }
  }, [user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = window.setTimeout(() => setSearchQuery(searchInput.trim()), 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const readFiltersFromUrl = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('highlight');
    setHighlightReviewId(id && id.length > 0 ? id : null);
    const reply = params.get('reply');
    if (reply === 'unreplied' || reply === 'replied' || reply === 'all') {
      setFilterReply(reply);
    } else if (reply == null) {
      setFilterReply('all');
    }
    const listing = (params.get('listing') ?? '').trim();
    setFilterListingId(listing);
    setFilterOption((params.get('option') ?? '').trim());
    const ratingRaw = params.get('rating');
    const ratingNum = ratingRaw ? Number(ratingRaw) : NaN;
    setFilterRating(
      ratingNum === 1 || ratingNum === 2 || ratingNum === 3 || ratingNum === 4 || ratingNum === 5 ? ratingNum : ''
    );
    const sort = params.get('sort');
    if (sort === 'oldest' || sort === 'highest' || sort === 'lowest' || sort === 'newest') {
      setSortKey(sort);
    }
    setFilterCommentsOnly(params.get('comments') === '1');
    setFilterFrom((params.get('from') ?? '').trim());
    setFilterTo((params.get('to') ?? '').trim());
    const q = (params.get('q') ?? '').trim();
    setSearchInput(q);
    setSearchQuery(q);
    const pageRaw = Number(params.get('page') ?? '1');
    setPage(Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) - 1 : 0);
    const detailsId = (params.get('details') ?? '').trim();
    setDetailsOpenIds(detailsId ? new Set([detailsId]) : new Set());
    const composeId = (params.get('compose') ?? '').trim();
    if (composeId) {
      setEditingReplyIds((prev) => new Set(prev).add(composeId));
    }
  }, []);

  useEffect(() => {
    readFiltersFromUrl();
    const onPop = () => readFiltersFromUrl();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [readFiltersFromUrl]);

  const writeFiltersToUrl = useCallback(
    (next: {
      listingId?: string;
      option?: string;
      rating?: number | '';
      reply?: 'all' | 'unreplied' | 'replied';
      commentsOnly?: boolean;
      from?: string;
      to?: string;
      sort?: SortKey;
      q?: string;
      pageIndex?: number;
    }) => {
      const listingId = next.listingId !== undefined ? next.listingId : filterListingId;
      const option = next.option !== undefined ? next.option : filterOption;
      const rating = next.rating !== undefined ? next.rating : filterRating;
      const reply = next.reply !== undefined ? next.reply : filterReply;
      const commentsOnly = next.commentsOnly !== undefined ? next.commentsOnly : filterCommentsOnly;
      const from = next.from !== undefined ? next.from : filterFrom;
      const to = next.to !== undefined ? next.to : filterTo;
      const sort = next.sort !== undefined ? next.sort : sortKey;
      const q = next.q !== undefined ? next.q : searchInput;
      const pageIndex = next.pageIndex !== undefined ? next.pageIndex : page;
      if (next.listingId !== undefined) setFilterListingId(next.listingId);
      if (next.option !== undefined) setFilterOption(next.option);
      if (next.rating !== undefined) setFilterRating(next.rating);
      if (next.reply !== undefined) setFilterReply(next.reply);
      if (next.commentsOnly !== undefined) setFilterCommentsOnly(next.commentsOnly);
      if (next.from !== undefined) setFilterFrom(next.from);
      if (next.to !== undefined) setFilterTo(next.to);
      if (next.sort !== undefined) setSortKey(next.sort);
      if (next.q !== undefined) setSearchInput(next.q);
      if (next.pageIndex !== undefined) setPage(next.pageIndex);
      const url = new URL(window.location.href);
      if (!listingId) url.searchParams.delete('listing');
      else url.searchParams.set('listing', listingId);
      if (!option) url.searchParams.delete('option');
      else url.searchParams.set('option', option);
      url.searchParams.delete('family');
      if (rating === '') url.searchParams.delete('rating');
      else url.searchParams.set('rating', String(rating));
      if (reply === 'all') url.searchParams.delete('reply');
      else url.searchParams.set('reply', reply);
      if (!commentsOnly) url.searchParams.delete('comments');
      else url.searchParams.set('comments', '1');
      if (!from) url.searchParams.delete('from');
      else url.searchParams.set('from', from);
      if (!to) url.searchParams.delete('to');
      else url.searchParams.set('to', to);
      if (sort === 'newest') url.searchParams.delete('sort');
      else url.searchParams.set('sort', sort);
      const trimmedQ = q.trim();
      if (!trimmedQ) url.searchParams.delete('q');
      else url.searchParams.set('q', trimmedQ);
      if (pageIndex <= 0) url.searchParams.delete('page');
      else url.searchParams.set('page', String(pageIndex + 1));
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    },
    [
      filterListingId,
      filterOption,
      filterRating,
      filterReply,
      filterCommentsOnly,
      filterFrom,
      filterTo,
      sortKey,
      searchInput,
      page,
    ]
  );

  const listingOptions = useMemo(
    () => listings.map((l) => [l.id, l.title] as const).sort((a, b) => a[1].localeCompare(b[1])),
    [listings]
  );

  const summary = useMemo(() => {
    const responseRate =
      overview.written > 0 ? Math.round((overview.repliedWritten / overview.written) * 100) : null;
    return {
      avg: overview.avg ?? 0,
      count: overview.count,
      awaiting: overview.awaiting,
      responseRate,
      dist: overview.dist,
      unread: overview.unread,
    };
  }, [overview]);

  const pageCount = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);

  const hasActiveFilters =
    Boolean(filterListingId) ||
    Boolean(filterOption) ||
    filterRating !== '' ||
    filterReply !== 'all' ||
    filterCommentsOnly ||
    Boolean(filterFrom) ||
    Boolean(filterTo) ||
    Boolean(searchQuery) ||
    sortKey !== 'newest';

  const clearFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    writeFiltersToUrl({
      listingId: '',
      option: '',
      rating: '',
      reply: 'all',
      commentsOnly: false,
      from: '',
      to: '',
      sort: 'newest',
      q: '',
      pageIndex: 0,
    });
  };

  useEffect(() => {
    if (loading) return;
    if (restoreScrollRef.current != null) {
      const detailsId = new URLSearchParams(window.location.search).get('details');
      if (detailsId && !detailsOpenIds.has(detailsId)) return;
      const top = restoreScrollRef.current;
      restoreScrollRef.current = null;
      const restore = () => restorePartnerReviewsScrollTop(top);
      requestAnimationFrame(() => {
        restore();
        window.setTimeout(restore, 120);
        window.setTimeout(restore, 280);
      });
      return;
    }
    if (!highlightReviewId) return;
    const el = document.getElementById(`supplier-review-card-${highlightReviewId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightReviewId, loading, reviews, detailsOpenIds]);

  useEffect(() => {
    const saved = readPartnerReviewsReturn();
    if (!saved) return;
    restoreScrollRef.current = saved.scrollTop;
  }, []);

  const markRead = async (reviewId: string) => {
    if (!user?.id) return;
    try {
      await markSupplierReviewRead(user.id, reviewId);
      setReviews((prev) => prev.map((r) => (r.id === reviewId ? { ...r, unread: false } : r)));
      setOverview((prev) => ({ ...prev, unread: Math.max(0, prev.unread - 1) }));
      notifyPartnerReviewsUnreadChanged();
    } catch {
      /* unread stays until the next successful refresh */
    }
  };

  const handleSubmitReply = async (reviewId: string) => {
    if (!user) return;
    if (!canReply) {
      setReplyError('Your role can view reviews but cannot publish replies.');
      return;
    }
    const text = (replyText[reviewId] ?? '').trim();
    if (!text) return;
    if (submitLockRef.current.has(reviewId) || replyingId === reviewId) return;
    submitLockRef.current.add(reviewId);
    setReplyingId(reviewId);
    setReplyError(null);
    setReplySuccessId(null);
    const res = await submitReviewReply(reviewId, user.id, text);
    setReplyingId(null);
    submitLockRef.current.delete(reviewId);
    if (res.success) {
      setEditingReplyIds((prev) => {
        if (!prev.has(reviewId)) return prev;
        const next = new Set(prev);
        next.delete(reviewId);
        return next;
      });
      setReplySuccessId(reviewId);
      await load();
    } else {
      setReplyError(userFacingError(res.error, 'Could not save that reply. Try again.'));
    }
  };

  const startEditingReply = (reviewId: string) => {
    replyFocusRef.current = reviewId;
    setEditingReplyIds((prev) => new Set(prev).add(reviewId));
    setReplySuccessId(null);
    if (!replyText[reviewId] && replies[reviewId]?.reply_text) {
      setReplyText((prev) => ({ ...prev, [reviewId]: replies[reviewId]!.reply_text }));
    }
  };

  const cancelEditingReply = (reviewId: string) => {
    setEditingReplyIds((prev) => {
      if (!prev.has(reviewId)) return prev;
      const next = new Set(prev);
      next.delete(reviewId);
      return next;
    });
    setReplyText((prev) => ({ ...prev, [reviewId]: replies[reviewId]?.reply_text ?? '' }));
  };

  useLayoutEffect(() => {
    const id = replyFocusRef.current;
    if (!id || !editingReplyIds.has(id)) return;
    const el = document.getElementById(`review-reply-${id}`) as HTMLTextAreaElement | null;
    if (el) {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
    replyFocusRef.current = null;
  }, [editingReplyIds]);

  const toggleDetails = (id: string) => {
    setDetailsOpenIds((prev) => {
      const next = new Set(prev);
      const opening = !next.has(id);
      if (opening) next.add(id);
      else next.delete(id);
      const url = new URL(window.location.href);
      if (opening) url.searchParams.set('details', id);
      else if (url.searchParams.get('details') === id) url.searchParams.delete('details');
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
      return next;
    });
    const row = reviews.find((r) => r.id === id);
    if (row?.unread) void markRead(id);
  };

  const bookingFamily = (family: SupplierReviewRow['listing_family']): 'tour' | 'stay' | 'rental' =>
    family === 'stay' || family === 'rental' ? family : 'tour';

  const bookingHrefForReview = (row: SupplierReviewRow): string | null => {
    if (!row.booking_id || !row.booking_reference) return null;
    return partnerBookingHrefFromReview({
      bookingId: row.booking_id,
      reviewId: row.id,
      family: bookingFamily(row.listing_family),
      reviewsHref: currentPartnerReviewsHref({ detailsId: row.id }),
    });
  };

  const openBookingFromReview = (row: SupplierReviewRow) => {
    const href = bookingHrefForReview(row);
    if (!href || !row.booking_id) return;
    rememberPartnerReviewsReturn({
      bookingId: row.booking_id,
      reviewId: row.id,
      reviewsHref: currentPartnerReviewsHref({ detailsId: row.id }),
      scrollTop: pendingBookingScrollRef.current ?? readPartnerReviewsScrollTop(),
    });
    pendingBookingScrollRef.current = null;
    navigateSupplierUrl(href);
  };

  const handleRemoveReply = async () => {
    if (!user || !removeReplyId) return;
    setRemoveBusy(true);
    const res = await deleteReviewReply(removeReplyId, user.id);
    setRemoveBusy(false);
    if (!res.success) {
      setReplyError(userFacingError(res.error, 'Could not remove that response. Try again.'));
      return;
    }
    setRemoveReplyId(null);
    await load();
  };

  const handleSubmitReport = async () => {
    if (!user || !reportReviewId) return;
    setReportBusy(true);
    setReportError(null);
    const res = await supplierReportReview({
      supplierId: user.id,
      reviewId: reportReviewId,
      reason: reportReason,
      details: reportDetails,
    });
    setReportBusy(false);
    if (!res.success) {
      setReportError(res.error ?? 'Could not submit that report.');
      return;
    }
    setReviews((prev) => prev.map((r) => (r.id === reportReviewId ? { ...r, reported_by_me: true } : r)));
    setReportReviewId(null);
    setReportDetails('');
  };

  if (!user) return null;

  const filtersToolbar = (
    <div className="tv-reviews-filters" data-testid="reviews-filters-toolbar">
      <div className="tv-reviews-field tv-reviews-field--search">
        <span id="reviews-filter-search-label">Search</span>
        <span className="tv-reviews-search">
          <Search className="h-4 w-4 shrink-0 text-[#a1a1aa]" aria-hidden />
          <input
            type="search"
            className="tv-reviews-search__input"
            placeholder="Review text or booking reference"
            value={searchInput}
            aria-labelledby="reviews-filter-search-label"
            onChange={(e) => {
              setSearchInput(e.target.value);
              writeFiltersToUrl({ q: e.target.value, pageIndex: 0 });
            }}
          />
          {searchInput ? (
            <button
              type="button"
              className="text-[12px] font-semibold text-[#073b83]"
              onClick={() => {
                setSearchInput('');
                setSearchQuery('');
                writeFiltersToUrl({ q: '', pageIndex: 0 });
              }}
            >
              Clear
            </button>
          ) : null}
        </span>
      </div>
      <div className="tv-reviews-field">
        <span id="reviews-filter-listing-label">Listing</span>
        <PartnerSelect
          aria-labelledby="reviews-filter-listing-label"
          value={filterListingId}
          searchable="auto"
          options={[
            { value: '', label: 'All listings' },
            ...listingOptions.map(([id, title]) => ({ value: id, label: title })),
          ]}
          onChange={(listingId) => writeFiltersToUrl({ listingId, pageIndex: 0 })}
        />
      </div>
      <div className="tv-reviews-field">
        <span id="reviews-filter-reply-label">Reply status</span>
        <PartnerSelect
          aria-labelledby="reviews-filter-reply-label"
          value={filterReply}
          options={[
            { value: 'all', label: 'All reviews' },
            { value: 'unreplied', label: 'Awaiting reply' },
            { value: 'replied', label: 'Replied' },
          ]}
          onChange={(v) => writeFiltersToUrl({ reply: v as typeof filterReply, pageIndex: 0 })}
        />
      </div>
      <div className="tv-reviews-field tv-reviews-field--secondary">
        <span id="reviews-filter-rating-label">Rating</span>
        <PartnerSelect
          aria-labelledby="reviews-filter-rating-label"
          value={filterRating === '' ? '' : String(filterRating)}
          options={[
            { value: '', label: 'All ratings' },
            ...[5, 4, 3, 2, 1].map((n) => ({
              value: String(n),
              label: `${n} star${n === 1 ? '' : 's'}`,
            })),
          ]}
          onChange={(v) => writeFiltersToUrl({ rating: v === '' ? '' : Number(v), pageIndex: 0 })}
        />
      </div>
      <div className="tv-reviews-field tv-reviews-field--secondary">
        <span id="reviews-filter-sort-label">Sort</span>
        <PartnerSelect
          aria-labelledby="reviews-filter-sort-label"
          value={sortKey}
          options={[
            { value: 'newest', label: 'Newest first' },
            { value: 'oldest', label: 'Oldest first' },
            { value: 'highest', label: 'Highest rated' },
            { value: 'lowest', label: 'Lowest rated' },
          ]}
          onChange={(v) => writeFiltersToUrl({ sort: v as SortKey, pageIndex: 0 })}
        />
      </div>
      <div className="tv-reviews-field tv-reviews-field--secondary">
        <span className="sr-only">More filters</span>
        <button
          type="button"
          className="tv-btn-secondary h-10 px-3 text-[12.5px]"
          aria-expanded={moreFiltersOpen}
          onClick={() => setMoreFiltersOpen((v) => !v)}
        >
          More filters
        </button>
      </div>
      {moreFiltersOpen ? (
        <div className="tv-reviews-more-filters">
          <div className="tv-reviews-field">
            <span id="reviews-filter-option-label">Listing option</span>
            <PartnerSelect
              aria-labelledby="reviews-filter-option-label"
              value={filterOption}
              searchable="auto"
              options={[
                { value: '', label: 'All options' },
                ...optionChoices.map((label) => ({ value: label, label })),
              ]}
              onChange={(option) => writeFiltersToUrl({ option, pageIndex: 0 })}
            />
          </div>
          <div className="tv-reviews-field">
            <span id="reviews-filter-dates-label">Date range</span>
            <TraverionDateRangeField
              id="reviews-filter-dates"
              from={filterFrom}
              to={filterTo}
              aria-label="Review date range"
              placeholder="Any dates"
              onChange={(next) => writeFiltersToUrl({ from: next.from, to: next.to, pageIndex: 0 })}
            />
          </div>
          <label className="tv-reviews-comments-only">
            <input
              type="checkbox"
              checked={filterCommentsOnly}
              onChange={(e) => writeFiltersToUrl({ commentsOnly: e.target.checked, pageIndex: 0 })}
            />
            Reviews with comments
          </label>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className={`${SUPPLIER_PAGE_CLASS} tv-reviews`}>
      <div className="min-w-0">
        {/* Use non-h1 so global Fraunces heading rules cannot win. */}
        <p className="tv-reviews-title" role="heading" aria-level={1}>
          Reviews
        </p>
        {!loading && !error && overview.count > 0 ? (
          <p className="tv-reviews-subtitle">
            {summary.count} guest {summary.count === 1 ? 'review' : 'reviews'}
            {summary.awaiting > 0 ? ` · ${summary.awaiting} awaiting reply` : ''}
            {summary.unread > 0 ? ` · ${summary.unread} unread` : ''}
          </p>
        ) : null}
      </div>

      {!canReply ? (
        <NoticeCallout title="View only" tone="info">
          Your role can view reviews but cannot publish replies. Ask an owner, manager, or ops teammate.
        </NoticeCallout>
      ) : null}

      {error ? (
        <ErrorState
          className="py-6"
          title="Reviews unavailable"
          body={userFacingError(error, USER_ERROR.reviews)}
          retry={{ onClick: () => void load() }}
        />
      ) : null}

      {replyError ? (
        <ErrorState
          className="py-4"
          title="Reply not saved"
          body={userFacingError(replyError, 'Could not save that reply. Try again.')}
          back={{ onClick: () => setReplyError(null), label: 'Dismiss' }}
        />
      ) : null}

      {/* Toolbar is outside loading / empty conditionals so it always renders. */}
      <div className="mx-auto w-full max-w-[1180px] space-y-2">
        {filtersToolbar}

        {loading ? (
          <SupplierListSkeleton rows={3} />
        ) : error ? null : reviews.length === 0 && overview.count === 0 ? (
          <SupplierEmptyState
            testId="reviews-empty-zero"
            icon={Star}
            title="No reviews yet"
            body="Guest reviews appear here after a stay or tour."
          />
        ) : (
          <>
            <div className="tv-reviews-overview" role="group" aria-label="Review statistics">
              <div className="tv-reviews-overview__stat">
                <span className="tv-reviews-overview__value">
                  {summary.count > 0 && overview.avg != null ? overview.avg.toFixed(1) : '—'}
                </span>
                <span className="tv-reviews-overview__label">Average rating</span>
              </div>
              <div className="tv-reviews-overview__stat">
                <span className="tv-reviews-overview__value">{summary.count}</span>
                <span className="tv-reviews-overview__label">Total reviews</span>
              </div>
              <div className="tv-reviews-overview__stat">
                <span
                  className={`tv-reviews-overview__value ${
                    summary.awaiting > 0 ? 'tv-reviews-overview__value--accent' : ''
                  }`}
                >
                  {summary.awaiting}
                </span>
                <span className="tv-reviews-overview__label">Awaiting reply</span>
              </div>
              <div className="tv-reviews-overview__stat">
                <span className="tv-reviews-overview__value">
                  {summary.responseRate == null ? '—' : `${summary.responseRate}%`}
                </span>
                <span className="tv-reviews-overview__label">Response rate</span>
              </div>
              {summary.count >= 1 ? (
                <button
                  type="button"
                  className="tv-reviews-overview__dist-toggle"
                  aria-expanded={distOpen}
                  onClick={() => setDistOpen((v) => !v)}
                >
                  Distribution
                  <ChevronDown
                    className={`h-3.5 w-3.5 motion-safe:transition-transform motion-safe:duration-150 ${
                      distOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden
                  />
                </button>
              ) : null}
            </div>

            {summary.count >= 1 && distOpen ? (
              <div className="tv-reviews-panel tv-reviews-panel--compact">
                <ul className="tv-reviews-dist">
                  {[5, 4, 3, 2, 1].map((star) => {
                    const count = summary.dist[star - 1];
                    const width = summary.count > 0 ? (count / summary.count) * 100 : 0;
                    return (
                      <li key={star}>
                        <span className="tv-reviews-dist__label">{star}★</span>
                        <div className="tv-reviews-dist__track" aria-hidden>
                          <div className="tv-reviews-dist__fill" style={{ width: `${width}%` }} />
                        </div>
                        <span className="tv-reviews-dist__count tabular-nums">{count}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#71717a]">
              <span>
                Showing {reviews.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE + reviews.length, filteredCount)} of {filteredCount}
              </span>
              {hasActiveFilters ? (
                <button type="button" className="font-semibold text-[#073b83]" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : null}
              {summary.unread > 0 ? (
                <button
                  type="button"
                  className="font-semibold text-[#073b83]"
                  onClick={() => {
                    if (!user?.id) return;
                    void markAllSupplierReviewsRead(user.id).then(() => {
                      notifyPartnerReviewsUnreadChanged();
                      void load();
                    });
                  }}
                >
                  Mark all as read
                </button>
              ) : null}
              {summary.awaiting > 0 && filterReply !== 'unreplied' ? (
                <button
                  type="button"
                  className="font-semibold text-[#073b83]"
                  onClick={() => writeFiltersToUrl({ reply: 'unreplied', pageIndex: 0 })}
                >
                  Awaiting reply · {summary.awaiting}
                </button>
              ) : null}
            </div>

            {filteredCount === 0 ? (
              <SupplierEmptyState
                icon={Star}
                title="No matching reviews"
                body="Nothing matches these filters."
                action={
                  <button type="button" className="tv-btn-secondary" onClick={clearFilters}>
                    Clear filters
                  </button>
                }
              />
            ) : (
              <>
              <ul className="space-y-2">
                {reviews.map((r) => {
                  const needsReply = reviewNeedsSupplierReply(r, replies);
                  const isHighlighted = highlightReviewId === r.id;
                  const composing = editingReplyIds.has(r.id);
                  const detailsOpen = detailsOpenIds.has(r.id);
                  const hasReply = Boolean(replies[r.id]);
                  const canCompose = canReply;
                  const familyKind =
                    r.listing_family === 'stay' ? 'Stay' : r.listing_family === 'rental' ? 'Rental' : 'Tour';
                  const bookingHref = bookingHrefForReview(r);
                  const guestLabel = supplierReviewCustomerName(r);
                  const thumb = listingHeroImageSrc(r.listing_image);
                  return (
                    <li key={r.id}>
                      <article
                        id={`supplier-review-card-${r.id}`}
                        className={`tv-reviews-card ${isHighlighted ? 'tv-reviews-card--highlight' : ''} ${
                          r.unread ? 'tv-reviews-card--unread' : ''
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {thumb ? (
                            <img src={thumb} alt="" className="tv-reviews-thumb" />
                          ) : (
                            <span className="tv-reviews-avatar" aria-hidden>
                              {guestInitials(guestLabel)}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                              <p className="truncate text-[14px] font-semibold tracking-tight text-[#18181b]">
                                {guestLabel}
                              </p>
                              <span className="shrink-0 text-[12px] text-[#a1a1aa]">
                                {formatCreatedAtDisplay(r.created_at)}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                              <StarRatingDisplay rating={Number(r.rating) || 0} size={13} />
                              <span className="text-[12px] font-semibold tabular-nums text-[#18181b]">
                                {r.rating}/5
                              </span>
                              {r.verified ? (
                                <span className="tv-reviews-chip">Verified booking</span>
                              ) : null}
                              {r.unread ? (
                                <span className="tv-reviews-chip tv-reviews-chip--new">New review</span>
                              ) : null}
                              {needsReply ? (
                                <span className="tv-reviews-chip tv-reviews-chip--warn">Awaiting reply</span>
                              ) : null}
                              {r.hidden_at ? (
                                <span className="tv-reviews-chip">Hidden by Traverion</span>
                              ) : null}
                            </div>
                            <p
                              className="mt-1.5 line-clamp-1 text-[12.5px] text-[#71717a]"
                              title={r.listing_title}
                            >
                              {r.listing_title ?? 'Listing'}
                              {r.option_label ? ` · ${r.option_label}` : ''}
                              {r.booking_date ? ` · ${formatTravelDate(r.booking_date)}` : ''}
                            </p>
                          </div>
                        </div>
                        {r.title ? (
                          <p className="mt-2 text-[13px] font-semibold text-[#18181b] break-words">
                            {r.title}
                          </p>
                        ) : null}
                        {(r.comment ?? '').trim() ? (
                          <div className={r.title ? 'mt-1' : 'mt-2'}>
                            <ReviewCommentClamp
                              text={r.comment}
                              className="text-[13px] leading-snug text-[#3f3f46]"
                              toggleClassName="tv-reviews-see-more"
                            />
                          </div>
                        ) : !r.title ? (
                          <p className="mt-2 text-[12px] italic text-[#a1a1aa]">Rating only</p>
                        ) : null}

                        {hasReply && !composing ? (
                          <div className="tv-reviews-reply">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-semibold text-[#073b83]">
                                Your response
                              </p>
                              {canReply ? (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => startEditingReply(r.id)}
                                    className="text-[12px] font-semibold text-[#073b83]"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRemoveReplyId(r.id)}
                                    className="text-[12px] font-semibold text-[#71717a]"
                                  >
                                    Remove
                                  </button>
                                </div>
                              ) : null}
                            </div>
                            <p className="mt-1 text-[12.5px] leading-snug text-[#18181b] whitespace-pre-wrap break-words">
                              {replies[r.id].reply_text}
                            </p>
                            {replySuccessId === r.id ? (
                              <p className="mt-1 text-[12px] font-semibold text-[#047857]" role="status">
                                Reply saved.
                              </p>
                            ) : null}
                          </div>
                        ) : null}

                        {composing ? (
                          <div className="mt-2.5">
                            <label
                              htmlFor={`review-reply-${r.id}`}
                              className="mb-1 block text-[12px] font-semibold text-[#18181b]"
                            >
                              <MessageSquare className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                              {hasReply ? 'Edit reply' : 'Reply publicly'}
                            </label>
                            <p className="mb-1 text-[11.5px] text-[#71717a]">
                              This response is public on the listing and identified as coming from the experience provider.
                            </p>
                            <textarea
                              id={`review-reply-${r.id}`}
                              value={replyText[r.id] ?? ''}
                              onChange={(e) =>
                                setReplyText((prev) => ({
                                  ...prev,
                                  [r.id]: e.target.value.slice(0, REVIEW_REPLY_MAX_CHARS),
                                }))
                              }
                              placeholder="Thank the customer or answer a question…"
                              rows={3}
                              maxLength={REVIEW_REPLY_MAX_CHARS}
                              disabled={!canReply || replyingId === r.id}
                              className="tv-input text-[13px] disabled:opacity-50"
                              aria-describedby={`review-reply-hint-${r.id}`}
                            />
                            {/* Phase 1697: live length honesty on supplier review replies. */}
                            <p id={`review-reply-hint-${r.id}`} className="mt-1 text-[11px] text-[#a1a1aa]">
                              Up to 2000 characters
                              {(replyText[r.id] ?? '').length > 0
                                ? ` · ${(replyText[r.id] ?? '').length} used`
                                : ''}
                              .
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={
                                  !canReply || replyingId === r.id || !(replyText[r.id] ?? '').trim()
                                }
                                onClick={() => void handleSubmitReply(r.id)}
                                className="tv-btn-primary inline-flex h-8 items-center gap-1.5 px-2.5 text-[12.5px] disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden />
                                {replyingId === r.id ? 'Publishing…' : 'Publish response'}
                              </button>
                              <button
                                type="button"
                                disabled={replyingId === r.id}
                                onClick={() => cancelEditingReply(r.id)}
                                className="tv-btn-ghost h-8 px-2.5 text-[12.5px] disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
                            {canCompose && !hasReply ? (
                              <button
                                type="button"
                                onClick={() => startEditingReply(r.id)}
                                className="text-[12.5px] font-semibold text-[#073b83]"
                              >
                                Reply publicly
                              </button>
                            ) : null}
                            {!reviewHasWrittenFeedback(r) ? (
                              <span className="text-[11.5px] text-[#a1a1aa]">
                                Rating only
                              </span>
                            ) : null}
                            <button
                              type="button"
                              className="text-[12.5px] font-medium text-[#71717a] hover:text-[#073b83]"
                              aria-expanded={detailsOpen}
                              onClick={() => toggleDetails(r.id)}
                            >
                              {detailsOpen ? 'Hide details' : 'View details'}
                            </button>
                            {r.unread ? (
                              <button
                                type="button"
                                className="text-[12.5px] font-medium text-[#71717a] hover:text-[#073b83]"
                                onClick={() => void markRead(r.id)}
                              >
                                Mark as read
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="text-[12.5px] font-medium text-[#71717a] hover:text-[#073b83]"
                              onClick={() => {
                                setReportReviewId(r.id);
                                setReportReason('offensive');
                                setReportDetails('');
                                setReportError(null);
                              }}
                            >
                              <Flag className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                              {r.reported_by_me ? 'Reported' : 'Report review'}
                            </button>
                          </div>
                        )}

                        {detailsOpen ? (
                          <div className="tv-reviews-details" role="region" aria-label="Booking details">
                            {r.is_anonymous ? (
                              <p className="tv-reviews-details__note">{SUPPLIER_ANONYMOUS_PUBLIC_NOTE}</p>
                            ) : null}
                            <dl className="tv-reviews-details__grid">
                              {r.booking_reference && bookingHref ? (
                                <div>
                                  <dt>Booking reference</dt>
                                  <dd>
                                    <a
                                      href={bookingHref}
                                      className="tv-reviews-booking-link"
                                      onMouseDown={() => {
                                        pendingBookingScrollRef.current = readPartnerReviewsScrollTop();
                                      }}
                                      onClick={(event) => {
                                        if (
                                          event.metaKey ||
                                          event.ctrlKey ||
                                          event.shiftKey ||
                                          event.altKey ||
                                          event.button !== 0
                                        ) {
                                          rememberPartnerReviewsReturn({
                                            bookingId: r.booking_id!,
                                            reviewId: r.id,
                                            reviewsHref: currentPartnerReviewsHref({ detailsId: r.id }),
                                            scrollTop: pendingBookingScrollRef.current ?? readPartnerReviewsScrollTop(),
                                          });
                                          return;
                                        }
                                        event.preventDefault();
                                        openBookingFromReview(r);
                                      }}
                                    >
                                      {r.booking_reference}
                                      <span aria-hidden> ↗</span>
                                    </a>
                                  </dd>
                                </div>
                              ) : null}
                              {r.booking_date ? (
                                <div>
                                  <dt>{r.listing_family === 'stay' ? 'Stay dates' : 'Experience date'}</dt>
                                  <dd>{formatTravelDate(r.booking_date)}</dd>
                                </div>
                              ) : null}
                              {r.listing_title ? (
                                <div>
                                  <dt>Listing</dt>
                                  <dd>{r.listing_title}</dd>
                                </div>
                              ) : null}
                              {r.option_label ? (
                                <div className="tv-reviews-details__wide">
                                  <dt>{familyKind === 'Stay' ? 'Accommodation' : 'Option'}</dt>
                                  <dd className="line-clamp-2" title={r.option_label}>
                                    {r.option_label}
                                  </dd>
                                </div>
                              ) : null}
                              {typeof r.booking_guests === 'number' && r.booking_guests > 0 ? (
                                <div>
                                  <dt>Participants</dt>
                                  <dd>
                                    {r.booking_guests} {r.booking_guests === 1 ? 'participant' : 'participants'}
                                  </dd>
                                </div>
                              ) : null}
                              {r.is_anonymous ? (
                                <div>
                                  <dt>Public name</dt>
                                  <dd>Anonymous</dd>
                                </div>
                              ) : null}
                            </dl>
                            <div className="tv-reviews-details__actions">
                              {bookingHref ? (
                                <a
                                  href={bookingHref}
                                  className="tv-reviews-booking-link"
                                  onMouseDown={() => {
                                    pendingBookingScrollRef.current = readPartnerReviewsScrollTop();
                                  }}
                                  onClick={(event) => {
                                    if (
                                      event.metaKey ||
                                      event.ctrlKey ||
                                      event.shiftKey ||
                                      event.altKey ||
                                      event.button !== 0
                                    ) {
                                      rememberPartnerReviewsReturn({
                                        bookingId: r.booking_id!,
                                        reviewId: r.id,
                                        reviewsHref: currentPartnerReviewsHref({ detailsId: r.id }),
                                        scrollTop: pendingBookingScrollRef.current ?? readPartnerReviewsScrollTop(),
                                      });
                                      return;
                                    }
                                    event.preventDefault();
                                    openBookingFromReview(r);
                                  }}
                                >
                                  View booking
                                </a>
                              ) : null}
                              {r.listing_id ? (
                                <button
                                  type="button"
                                  className="text-[12px] font-medium text-[#71717a] hover:text-[#073b83]"
                                  onClick={() => openSupplierListingEditor(r.listing_id)}
                                >
                                  Open listing
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ) : null}

                        {reportReviewId === r.id ? (
                          <div className="tv-reviews-report" role="form" aria-label="Report review">
                            <p className="text-[12.5px] font-semibold text-[#18181b]">Report review</p>
                            <p className="mt-1 text-[12px] text-[#71717a]">
                              Reporting does not hide this review or change its rating. Traverion staff review reports.
                            </p>
                            <div className="mt-2">
                              <PartnerSelect
                                aria-label="Report reason"
                                value={reportReason}
                                options={REPORT_REASONS}
                                onChange={(v) => setReportReason(v as SupplierReviewReportReason)}
                              />
                            </div>
                            <label className="mt-2 block text-[12px] font-semibold text-[#18181b]" htmlFor={`review-report-${r.id}`}>
                              Explanation
                            </label>
                            <textarea
                              id={`review-report-${r.id}`}
                              className="tv-input mt-1 text-[13px]"
                              rows={3}
                              maxLength={2000}
                              value={reportDetails}
                              onChange={(e) => setReportDetails(e.target.value.slice(0, 2000))}
                            />
                            <p className="mt-1 text-[11px] text-[#a1a1aa]">
                              At least {SUPPLIER_REVIEW_REPORT_MIN_CHARS} characters · {reportDetails.trim().length} used
                            </p>
                            {reportError ? (
                              <p className="mt-1 text-[12px] text-[#b91c1c]">{reportError}</p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                className="tv-btn-primary h-8 px-2.5 text-[12.5px] disabled:opacity-50"
                                disabled={reportBusy || reportDetails.trim().length < SUPPLIER_REVIEW_REPORT_MIN_CHARS}
                                onClick={() => void handleSubmitReport()}
                              >
                                {reportBusy ? 'Submitting…' : 'Submit report'}
                              </button>
                              <button
                                type="button"
                                className="tv-btn-ghost h-8 px-2.5 text-[12.5px]"
                                onClick={() => setReportReviewId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </article>
                    </li>
                  );
                })}
              </ul>

              {pageCount > 1 ? (
                <div className="flex items-center justify-between text-[13px]">
                  <button
                    type="button"
                    className="tv-btn-secondary h-9 px-3"
                    disabled={safePage === 0}
                    onClick={() => writeFiltersToUrl({ pageIndex: Math.max(0, safePage - 1) })}
                  >
                    Previous
                  </button>
                  <span className="text-[#71717a]">
                    {safePage + 1} / {pageCount}
                  </span>
                  <button
                    type="button"
                    className="tv-btn-secondary h-9 px-3"
                    disabled={safePage + 1 >= pageCount}
                    onClick={() => writeFiltersToUrl({ pageIndex: safePage + 1 })}
                  >
                    Next
                  </button>
                </div>
              ) : null}
              </>
            )}
          </>
        )}
      </div>

      <PartnerConfirmModal
        open={Boolean(removeReplyId)}
        title="Remove public response?"
        description="Travelers will no longer see this response on the listing. The guest review stays published."
        confirmLabel="Remove response"
        destructive
        busy={removeBusy}
        onConfirm={() => void handleRemoveReply()}
        onCancel={() => setRemoveReplyId(null)}
      />
    </div>
  );
}
