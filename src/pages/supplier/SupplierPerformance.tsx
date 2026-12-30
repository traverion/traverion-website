import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { BarChart3 } from 'lucide-react';
import { useSupplierAuth } from '../../contexts/SupplierAuthContext';
import { fetchMyListings } from '../../data/supabase-listings';
import {
  fetchPartnerAnalyticsDaily,
  fetchPartnerAnalyticsDistributions,
  type PartnerAnalyticsDistributionRow,
} from '../../data/supabase-earnings';
import { fetchReviewsForSupplierListings } from '../../data/supabase-reviews';
import { fetchListingTrafficCounts, type ListingTrafficCounts } from '../../data/supabase-listing-traffic';
import type { TourPackage } from '../../types/tour';
import {
  PartnerTabs,
  SUPPLIER_PAGE_CLASS,
  SupplierEmptyState,
  SupplierStatSkeletonGrid,
  SupplierListSkeleton,
} from '../../components/supplier/supplierUi';
import ErrorState from '../../components/ErrorState';
import PartnerSelect from '../../components/supplier/PartnerSelect';
import { TraverionDateRangeField } from '../../components/calendar/TraverionDateRangeField';
import { formatIncomeMoney } from '../../lib/money';
import { navigateSupplierUrl, openSupplierReviews } from '../../lib/supplierPortalNavigation';
import { PARTNER_APP_BASE, PARTNER_CREATE_PATH } from '../../lib/partnerPortalPaths';
import { AnalyticsBarChart, AnalyticsLineChart } from '../../components/supplier/analytics/AnalyticsCharts';
import AnalyticsListingTable from '../../components/supplier/analytics/AnalyticsListingTable';
import {
  ANALYTICS_RANGE_OPTIONS,
  ANALYTICS_SECTIONS,
  averagePartySize,
  completedCollectedFromDaily,
  funnelStepRate,
  listingMetaFromPackage,
  parseAnalyticsBasis,
  parseAnalyticsProductType,
  parseAnalyticsRange,
  parseAnalyticsSection,
  percentChange,
  previousAnalyticsRange,
  resolveAnalyticsDateRange,
  LEAD_TIME_LABELS,
  PARTY_SIZE_LABELS,
  summarizeAnalyticsDaily,
  type LeadTimeBucket,
  type PartySizeBucket,
  type PartnerAnalyticsDailyRow,
  type AnalyticsDateBasis,
  type AnalyticsListingMeta,
  type AnalyticsProductType,
  type AnalyticsRangeKey,
  type AnalyticsSection,
} from '../../lib/partner-analytics';

const PERFORMANCE_LOAD_ERROR =
  'We could not load analytics. Check your connection and try again.';

function Delta({
  current,
  previous,
  enabled,
}: {
  current: number;
  previous: number;
  enabled: boolean;
}) {
  if (!enabled) return null;
  const pct = percentChange(current, previous);
  if (pct == null) return null;
  const up = pct > 0.05;
  const down = pct < -0.05;
  return (
    <p className={`tv-analytics-delta ${up ? 'tv-analytics-delta--up' : down ? 'tv-analytics-delta--down' : 'tv-analytics-delta--flat'}`}>
      {up ? '↑' : down ? '↓' : '→'} {Math.abs(pct).toFixed(0)}% vs prior period
    </p>
  );
}

function MetricTile({
  label,
  value,
  hint,
  delta,
}: {
  label: string;
  value: string;
  hint?: string;
  delta?: { current: number; previous: number; enabled: boolean } | null;
}) {
  return (
    <div className="tv-metric-tile">
      <p className="tv-metric-tile__label">{label}</p>
      <p className="tv-metric-tile__value">{value}</p>
      {hint ? <p className="tv-analytics-metric-hint">{hint}</p> : null}
      {delta ? <Delta current={delta.current} previous={delta.previous} enabled={delta.enabled} /> : null}
    </div>
  );
}

function formatRate(rate: number | null): string {
  return rate == null ? '—' : `${Math.round(rate * 100)}%`;
}

function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  return {
    section: parseAnalyticsSection(params.get('section') ?? params.get('tab')),
    range: parseAnalyticsRange(params.get('range') ?? params.get('window')),
    basis: parseAnalyticsBasis(params.get('basis')),
    productType: parseAnalyticsProductType(params.get('type')),
    listingId: params.get('listing')?.trim() || '',
    customFrom: params.get('from')?.trim() || '',
    customTo: params.get('to')?.trim() || '',
    detailListing: params.get('detail')?.trim() || '',
  };
}

export default function SupplierPerformance() {
  const { user, isSupabase } = useSupplierAuth();
  const [listings, setListings] = useState<TourPackage[]>([]);
  const [reviews, setReviews] = useState<Awaited<ReturnType<typeof fetchReviewsForSupplierListings>>>([]);
  const [traffic, setTraffic] = useState<ListingTrafficCounts[]>([]);
  const [trafficAvailable, setTrafficAvailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dailyRows, setDailyRows] = useState<PartnerAnalyticsDailyRow[]>([]);
  const [distributions, setDistributions] = useState<PartnerAnalyticsDistributionRow[]>([]);
  const initial = typeof window !== 'undefined' ? readUrlState() : null;
  const [section, setSection] = useState<AnalyticsSection>(initial?.section ?? 'summary');
  const [rangeKey, setRangeKey] = useState<AnalyticsRangeKey>(initial?.range ?? '30d');
  const [basis, setBasis] = useState<AnalyticsDateBasis>(initial?.basis ?? 'booking');
  const [productType, setProductType] = useState<AnalyticsProductType>(initial?.productType ?? 'all');
  const [listingId, setListingId] = useState(initial?.listingId ?? '');
  const [customFrom, setCustomFrom] = useState(initial?.customFrom ?? '');
  const [customTo, setCustomTo] = useState(initial?.customTo ?? '');
  const [detailListingId, setDetailListingId] = useState(initial?.detailListing ?? '');
  const [salesSeries, setSalesSeries] = useState<'net' | 'gross' | 'commission'>('net');
  const loadGenRef = useRef(0);
  const hubUserIdRef = useRef<string | null>(null);
  const hasDataRef = useRef(false);

  const pushUrl = useCallback(
    (next: {
      section?: AnalyticsSection;
      range?: AnalyticsRangeKey;
      basis?: AnalyticsDateBasis;
      productType?: AnalyticsProductType;
      listingId?: string;
      customFrom?: string;
      customTo?: string;
      detailListingId?: string;
    }, replace = false) => {
      const url = new URL(window.location.href);
      const s = next.section ?? section;
      const r = next.range ?? rangeKey;
      const b = next.basis ?? basis;
      const t = next.productType ?? productType;
      const l = next.listingId ?? listingId;
      const from = next.customFrom ?? customFrom;
      const to = next.customTo ?? customTo;
      const detail = next.detailListingId ?? detailListingId;
      if (s === 'summary') url.searchParams.delete('section');
      else url.searchParams.set('section', s);
      url.searchParams.delete('tab');
      if (r === '30d') url.searchParams.delete('range');
      else url.searchParams.set('range', r);
      url.searchParams.delete('window');
      if (b === 'booking') url.searchParams.delete('basis');
      else url.searchParams.set('basis', b);
      if (t === 'all') url.searchParams.delete('type');
      else url.searchParams.set('type', t);
      if (!l) url.searchParams.delete('listing');
      else url.searchParams.set('listing', l);
      if (r === 'custom' && from) url.searchParams.set('from', from);
      else url.searchParams.delete('from');
      if (r === 'custom' && to) url.searchParams.set('to', to);
      else url.searchParams.delete('to');
      if (!detail) url.searchParams.delete('detail');
      else url.searchParams.set('detail', detail);
      const href = `${url.pathname}${url.search}`;
      if (replace) window.history.replaceState({}, '', href);
      else window.history.pushState({}, '', href);
    },
    [section, rangeKey, basis, productType, listingId, customFrom, customTo, detailListingId]
  );

  const load = useCallback(async () => {
    const uid = user?.id;
    if (!isSupabase || !uid) {
      setListings([]);
      setReviews([]);
      setTraffic([]);
      setTrafficAvailable(false);
      setError(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const gen = ++loadGenRef.current;
    if (hasDataRef.current) setRefreshing(true);
    else setLoading(true);
    setError(null);
    const range = resolveAnalyticsDateRange(rangeKey, customFrom, customTo);
    const prior = previousAnalyticsRange(range.from, range.to);
    const from = prior.from ?? range.from;
    const to = range.to;
    const analyticsRange = {
      from: from ?? null,
      to: to ?? null,
      basis,
    };
    const settled = await Promise.allSettled([
      fetchMyListings(uid),
      fetchPartnerAnalyticsDaily(analyticsRange),
      fetchPartnerAnalyticsDistributions({
        from: range.from,
        to: range.to,
        basis,
      }),
      fetchReviewsForSupplierListings(uid),
    ]);
    if (gen !== loadGenRef.current) return;
    if (settled[0].status === 'fulfilled') setListings(settled[0].value);
    if (settled[1].status === 'fulfilled') setDailyRows(settled[1].value);
    if (settled[2].status === 'fulfilled') setDistributions(settled[2].value);
    if (settled[3].status === 'fulfilled') setReviews(settled[3].value);
    if (settled[0].status === 'fulfilled' || settled[1].status === 'fulfilled') {
      hasDataRef.current = true;
    }
    if (settled[0].status === 'rejected' || settled[1].status === 'rejected' || settled[2].status === 'rejected') {
      setError(PERFORMANCE_LOAD_ERROR);
    }
    setLoading(false);
    setRefreshing(false);
  }, [isSupabase, user?.id, rangeKey, customFrom, customTo, basis]);

  useLayoutEffect(() => {
    if (!user?.id) {
      hubUserIdRef.current = null;
      loadGenRef.current += 1;
      hasDataRef.current = false;
      setListings([]);
      setReviews([]);
      setDailyRows([]);
      setDistributions([]);
      setTraffic([]);
      setLoading(false);
      return;
    }
    if (hubUserIdRef.current !== user.id) {
      hubUserIdRef.current = user.id;
      loadGenRef.current += 1;
      hasDataRef.current = false;
      setListings([]);
      setReviews([]);
      setDailyRows([]);
      setDistributions([]);
      setTraffic([]);
    }
  }, [user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onPop = () => {
      const state = readUrlState();
      setSection(state.section);
      setRangeKey(state.range);
      setBasis(state.basis);
      setProductType(state.productType);
      setListingId(state.listingId);
      setCustomFrom(state.customFrom);
      setCustomTo(state.customTo);
      setDetailListingId(state.detailListing);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const customRangeReady =
    rangeKey !== 'custom' ||
    (Boolean(customFrom) &&
      Boolean(customTo) &&
      /^\d{4}-\d{2}-\d{2}$/.test(customFrom) &&
      /^\d{4}-\d{2}-\d{2}$/.test(customTo) &&
      customFrom <= customTo);

  const dateRange = useMemo(
    () => resolveAnalyticsDateRange(rangeKey, customFrom || null, customTo || null),
    [rangeKey, customFrom, customTo]
  );
  const priorRange = useMemo(
    () => (rangeKey === 'all' ? { from: null, to: null } : previousAnalyticsRange(dateRange.from, dateRange.to)),
    [rangeKey, dateRange.from, dateRange.to]
  );
  const showPeriodDelta = rangeKey !== 'all' && Boolean(dateRange.from && dateRange.to);

  const listingsById = useMemo(() => {
    const map: Record<string, AnalyticsListingMeta> = {};
    for (const listing of listings) {
      map[listing.id] = listingMetaFromPackage(listing);
    }
    return map;
  }, [listings]);

  const dailySummary = useMemo(() => {
    if (!customRangeReady) return null;
    return summarizeAnalyticsDaily({
      rows: dailyRows,
      listingsById,
      basis,
      productType,
      listingId: listingId || null,
      rangeKey,
      from: dateRange.from,
      to: dateRange.to,
    });
  }, [customRangeReady, dailyRows, listingsById, basis, productType, listingId, rangeKey, dateRange.from, dateRange.to]);

  const priorSummary = useMemo(() => {
    if (!showPeriodDelta || !priorRange.from || !priorRange.to) return null;
    return summarizeAnalyticsDaily({
      rows: dailyRows,
      listingsById,
      basis,
      productType,
      listingId: listingId || null,
      rangeKey,
      from: priorRange.from,
      to: priorRange.to,
    });
  }, [showPeriodDelta, priorRange.from, priorRange.to, dailyRows, listingsById, basis, productType, listingId, rangeKey]);

  useEffect(() => {
    const ids = listings.map((l) => l.id);
    if (ids.length === 0) {
      setTraffic([]);
      setTrafficAvailable(false);
      return;
    }
    let cancelled = false;
    void fetchListingTrafficCounts({ listingIds: ids, from: dateRange.from, to: dateRange.to })
      .then((res) => {
        if (cancelled) return;
        setTraffic(res.counts);
        setTrafficAvailable(res.available);
      })
      .catch(() => {
        if (!cancelled) {
          setTraffic([]);
          setTrafficAvailable(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [listings, dateRange.from, dateRange.to]);

  const moneyNow = dailySummary?.money ?? [];
  const moneyPrior = priorSummary?.money ?? [];
  const primary = moneyNow[0] ?? null;
  const primaryPrior = moneyPrior.find((m) => m.currency === primary?.currency) ?? moneyPrior[0] ?? null;
  const listingRows = dailySummary?.listingRows ?? [];
  const series = dailySummary?.series ?? [];
  const cancelStats = dailySummary?.cancelStats ?? {
    cancelled: 0,
    supplierCancelled: 0,
    customerCancelled: 0,
    rate: null,
  };
  const paidBookings = primary?.bookings ?? 0;
  const guests = primary?.guests ?? 0;
  const partyAverage = averagePartySize(guests, paidBookings);

  const scopedDailyRows = useMemo(() => {
    return dailyRows.filter((row) => {
      if (listingId && row.listing_id !== listingId) return false;
      if (productType !== 'all' && listingsById[row.listing_id]?.family !== productType) return false;
      const day = String((basis === 'service' ? row.service_day : row.created_day) ?? '').slice(0, 10);
      if (dateRange.from && (!day || day < dateRange.from)) return false;
      if (dateRange.to && (!day || day > dateRange.to)) return false;
      return true;
    });
  }, [dailyRows, listingId, productType, listingsById, basis, dateRange.from, dateRange.to]);

  const scopedDistributions = useMemo(() => {
    return distributions.filter((row) => {
      if (listingId && row.listing_id !== listingId) return false;
      if (productType === 'all') return true;
      return listingsById[row.listing_id ?? '']?.family === productType;
    });
  }, [distributions, listingId, productType, listingsById]);

  const leadTimes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of scopedDistributions) {
      if (row.kind !== 'lead') continue;
      counts.set(row.bucket, (counts.get(row.bucket) ?? 0) + Number(row.booking_count || 0));
    }
    return (Object.keys(LEAD_TIME_LABELS) as LeadTimeBucket[])
      .filter((bucket) => bucket !== 'unknown' || (counts.get(bucket) ?? 0) > 0)
      .map((bucket) => ({ bucket, label: LEAD_TIME_LABELS[bucket], count: counts.get(bucket) ?? 0 }));
  }, [scopedDistributions]);

  const partySizes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of scopedDistributions) {
      if (row.kind !== 'party') continue;
      counts.set(row.bucket, (counts.get(row.bucket) ?? 0) + Number(row.booking_count || 0));
    }
    return (Object.keys(PARTY_SIZE_LABELS) as PartySizeBucket[]).map((bucket) => ({
      bucket,
      label: PARTY_SIZE_LABELS[bucket],
      count: counts.get(bucket) ?? 0,
    }));
  }, [scopedDistributions]);

  const avgLead = useMemo(() => {
    let days = 0;
    let count = 0;
    for (const row of scopedDistributions) {
      if (row.kind !== 'lead_sum') continue;
      days += Number(row.metric) || 0;
      count += Number(row.booking_count) || 0;
    }
    return count > 0 ? days / count : null;
  }, [scopedDistributions]);

  const busyDay = dailySummary?.busiest ?? null;
  const completed = useMemo(() => completedCollectedFromDaily(scopedDailyRows), [scopedDailyRows]);

  const trafficTotals = useMemo(() => {
    const scoped = listingId ? traffic.filter((t) => t.listingId === listingId) : traffic;
    return scoped.reduce(
      (acc, row) => ({
        impressions: acc.impressions + row.impressions,
        views: acc.views + row.views,
        bookStarts: acc.bookStarts + row.bookStarts,
        bookCompletes: acc.bookCompletes + row.bookCompletes,
      }),
      { impressions: 0, views: 0, bookStarts: 0, bookCompletes: 0 }
    );
  }, [traffic, listingId]);

  const reviewStats = useMemo(() => {
    if (reviews.length === 0) return null;
    const scoped = listingId ? reviews.filter((r) => r.listing_id === listingId) : reviews;
    if (scoped.length === 0) return null;
    const sum = scoped.reduce((a, r) => a + Number(r.rating || 0), 0);
    const dist = [0, 0, 0, 0, 0];
    for (const r of scoped) {
      const star = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 0)));
      dist[star - 1] += 1;
    }
    return {
      avg: sum / scoped.length,
      count: scoped.length,
      dist,
    };
  }, [reviews, listingId]);

  const highlights = useMemo(() => {
    const items: string[] = [];
    if (listingRows[0]) {
      items.push(
        `${listingRows[0].title} is your highest-earning listing at ${formatIncomeMoney(listingRows[0].net, listingRows[0].currency)}.`
      );
    }
    if (busyDay) {
      const label = new Date(`${busyDay.day}T12:00:00`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      items.push(`${label} was your busiest ${basis === 'service' ? 'service' : 'booking'} day (${busyDay.count}).`);
    }
    if (avgLead != null) {
      items.push(`Average booking lead time is ${avgLead.toFixed(1)} days.`);
    }
    if (primary && primaryPrior) {
      const pct = percentChange(primary.net, primaryPrior.net);
      if (pct != null) {
        items.push(
          `Net earnings ${pct >= 0 ? 'increased' : 'decreased'} ${Math.abs(pct).toFixed(0)}% versus the previous period.`
        );
      }
    }
    return items.slice(0, 4);
  }, [listingRows, busyDay, avgLead, primary, primaryPrior, basis]);

  const tourStaySplit = useMemo(() => {
    let tour = 0;
    let stay = 0;
    for (const row of listingRows) {
      if (primary && row.currency !== primary.currency) continue;
      if (row.productType === 'Stay') stay += row.net;
      else if (row.productType === 'Tour') tour += row.net;
    }
    return { tour, stay };
  }, [listingRows, primary]);

  const detailMeta = detailListingId ? listingsById[detailListingId] : null;
  const detailSummary = useMemo(() => {
    if (!detailListingId) return null;
    return summarizeAnalyticsDaily({
      rows: dailyRows,
      listingsById,
      basis,
      productType: 'all',
      listingId: detailListingId,
      rangeKey,
      from: dateRange.from,
      to: dateRange.to,
    });
  }, [detailListingId, dailyRows, listingsById, basis, rangeKey, dateRange.from, dateRange.to]);
  const detailRows = detailSummary?.listingRows ?? [];
  const detailPrimary = detailSummary?.money[0] ?? null;
  const detailSeries = detailSummary?.series ?? [];

  const openListingDetail = (id: string) => {
    setDetailListingId(id);
    pushUrl({ detailListingId: id });
  };

  const closeListingDetail = () => {
    setDetailListingId('');
    pushUrl({ detailListingId: '' }, true);
  };

  const hasAnyPaid = dailyRows.some((row) => row.bucket === 'collected' && Number(row.booking_count) > 0);
  const rangeLabel =
    dateRange.from && dateRange.to
      ? `${new Date(`${dateRange.from}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${new Date(`${dateRange.to}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : dateRange.label;

  const checkoutRate = funnelStepRate(trafficTotals.bookStarts, trafficTotals.views);
  const paidRate = funnelStepRate(paidBookings, trafficTotals.bookStarts);
  const viewToPaidRate = funnelStepRate(paidBookings, trafficTotals.views);

  return (
    <div className={`${SUPPLIER_PAGE_CLASS} tv-analytics font-sans`}>
      <div className="tv-analytics-stack">
        <div className="tv-analytics-header">
          <div className="min-w-0">
            <h1 className="tv-analytics-title">Analytics</h1>
            <p className="tv-analytics-subtitle">
              {rangeLabel}
              {refreshing ? ' · Updating…' : ''}
            </p>
          </div>
          <label className="tv-analytics-field">
            <span>Date range</span>
            <PartnerSelect
              className="mt-1 min-w-[11rem]"
              value={rangeKey}
              aria-label="Date range"
              options={ANALYTICS_RANGE_OPTIONS.map((opt) => ({ value: opt.id, label: opt.label }))}
              onChange={(next) => {
                const parsed = parseAnalyticsRange(next);
                setRangeKey(parsed);
                pushUrl({ range: parsed });
              }}
            />
          </label>
        </div>

        <PartnerTabs
          className="tv-analytics-tabs"
          label="Analytics sections"
          value={section}
          onChange={(id) => {
            setSection(id);
            pushUrl({ section: id });
          }}
          tabs={ANALYTICS_SECTIONS.map((tab) => ({ id: tab.id, label: tab.label }))}
        />

        <div className="tv-analytics-filters">
          <label className="tv-analytics-field tv-analytics-field--listing">
            <span>Listing</span>
            <PartnerSelect
              className="mt-1"
              value={listingId}
              aria-label="Listing filter"
              searchable="auto"
              options={[
                { value: '', label: 'All listings' },
                ...listings.map((l) => ({ value: l.id, label: l.title })),
              ]}
              onChange={(next) => {
                setListingId(next);
                pushUrl({ listingId: next });
              }}
            />
          </label>
          <label className="tv-analytics-field">
            <span>Product type</span>
            <PartnerSelect
              className="mt-1 min-w-[10rem]"
              value={productType}
              aria-label="Product type"
              options={[
                { value: 'all', label: 'All' },
                { value: 'tour', label: 'Tours & Activities' },
                { value: 'stay', label: 'Stays' },
              ]}
              onChange={(next) => {
                const parsed = parseAnalyticsProductType(next);
                setProductType(parsed);
                pushUrl({ productType: parsed });
              }}
            />
          </label>
          <label className="tv-analytics-field">
            <span>Date basis</span>
            <PartnerSelect
              className="mt-1 min-w-[11rem]"
              value={basis}
              aria-label="Date basis"
              options={[
                { value: 'booking', label: 'Booking date' },
                { value: 'service', label: 'Experience date' },
              ]}
              onChange={(next) => {
                const parsed = parseAnalyticsBasis(next);
                setBasis(parsed);
                pushUrl({ basis: parsed });
              }}
            />
          </label>
          {rangeKey === 'custom' ? (
            <div className="tv-analytics-field min-w-[14rem]">
              <span>Custom dates</span>
              <TraverionDateRangeField
                id="analytics-custom-range"
                className="mt-1"
                from={customFrom}
                to={customTo}
                placeholder="Start and end"
                aria-label="Custom date range"
                onChange={({ from, to }) => {
                  setCustomFrom(from);
                  setCustomTo(to);
                  pushUrl({ customFrom: from, customTo: to, range: 'custom' });
                }}
              />
            </div>
          ) : null}
        </div>

        {error ? (
          <ErrorState className="py-6" title="Analytics unavailable" body={error} retry={{ onClick: () => void load() }} />
        ) : null}

        {loading && !error && listings.length === 0 && dailyRows.length === 0 ? (
          <div className="space-y-6">
            <SupplierStatSkeletonGrid count={4} />
            <SupplierListSkeleton rows={3} />
          </div>
        ) : null}

        {!loading && !error && !hasAnyPaid && listings.length === 0 ? (
          <SupplierEmptyState
            icon={BarChart3}
            title="No listings yet"
            body="Analytics appears after a listing is live."
            action={
              <button type="button" onClick={() => navigateSupplierUrl(PARTNER_CREATE_PATH)} className="tv-btn-secondary">
                Create a listing
              </button>
            }
          />
        ) : null}

        {!loading && !error && !hasAnyPaid && listings.length > 0 ? (
          <SupplierEmptyState
            icon={BarChart3}
            title="No paid bookings yet"
            body="Paid bookings in this range will appear here."
            action={
              /* Phase 1652: View bookings when unpaid-only. Phase 1673: listings stay in navigation. */
              <button
                type="button"
                className="tv-btn-secondary"
                onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/bookings`)}
              >
                View bookings
              </button>
            }
          />
        ) : null}

        {!loading && !error && hasAnyPaid && paidBookings === 0 && !detailListingId ? (
          <SupplierEmptyState
            icon={BarChart3}
            title="No results for these filters"
            body="Try a wider date range or another listing."
            action={
              <button
                type="button"
                className="tv-btn-secondary"
                onClick={() => {
                  setRangeKey('all');
                  setListingId('');
                  pushUrl({ range: 'all', listingId: '' }, true);
                }}
              >
                Show all time
              </button>
            }
          />
        ) : null}

        {detailListingId && detailMeta ? (
          <div className="space-y-5">
            <button type="button" className="text-[13px] font-semibold text-[#073b83]" onClick={closeListingDetail}>
              ← Back to {ANALYTICS_SECTIONS.find((s) => s.id === section)?.label ?? 'Analytics'}
            </button>
            <div>
              <h2 className="tv-analytics-section-title">{detailMeta.title}</h2>
              <p className="tv-analytics-copy">
                {detailMeta.family === 'stay' ? 'Stay' : detailMeta.family === 'tour' ? 'Tour' : 'Listing'} · {rangeLabel}
              </p>
            </div>
            <div className="tv-analytics-metrics">
              <MetricTile
                label="Gross sales"
                value={formatIncomeMoney(detailRows.reduce((s, r) => s + r.gross, 0), detailPrimary?.currency ?? 'EUR')}
              />
              <MetricTile
                label="Net earnings"
                value={formatIncomeMoney(detailRows.reduce((s, r) => s + r.net, 0), detailPrimary?.currency ?? 'EUR')}
              />
              <MetricTile label="Paid bookings" value={String(detailPrimary?.bookings ?? 0)} />
              <MetricTile label="Guests" value={String(detailPrimary?.guests ?? 0)} />
            </div>
            <div className="tv-analytics-panel">
              <h3 className="tv-analytics-panel__title">Earnings trend</h3>
              <div className="mt-4">
                <AnalyticsLineChart
                  points={detailSeries.map((p) => ({ key: p.key, label: p.label, value: p.net }))}
                  currency={detailPrimary?.currency ?? 'EUR'}
                  ariaLabel="Listing earnings trend"
                />
              </div>
            </div>
            <div className="tv-analytics-panel">
              <h3 className="tv-analytics-panel__title">Lead time</h3>
              <div className="mt-4">
                <AnalyticsBarChart
                  bars={(Object.keys(LEAD_TIME_LABELS) as LeadTimeBucket[])
                    .map((bucket) => ({
                      key: bucket,
                      label: LEAD_TIME_LABELS[bucket],
                      value: distributions
                        .filter((row) => row.kind === 'lead' && row.bucket === bucket && row.listing_id === detailListingId)
                        .reduce((sum, row) => sum + Number(row.booking_count || 0), 0),
                    }))
                    .filter((bar) => bar.value > 0)}
                  ariaLabel="Listing lead time"
                  emptyLabel="No lead-time data for this listing"
                />
              </div>
            </div>
          </div>
        ) : null}

        {!detailListingId && hasAnyPaid && paidBookings > 0 ? (
          <div className="space-y-5">
            {section === 'summary' && primary ? (
              <>
                <div className="tv-analytics-metrics">
                  <MetricTile
                    label="Net earnings"
                    value={formatIncomeMoney(primary.net, primary.currency)}
                    delta={primaryPrior ? { current: primary.net, previous: primaryPrior.net, enabled: showPeriodDelta } : null}
                  />
                  <MetricTile
                    label="Paid bookings"
                    value={String(primary.bookings)}
                    delta={
                      primaryPrior
                        ? { current: primary.bookings, previous: primaryPrior.bookings, enabled: showPeriodDelta }
                        : null
                    }
                  />
                  <MetricTile
                    label="Guests"
                    value={String(primary.guests)}
                    delta={primaryPrior ? { current: primary.guests, previous: primaryPrior.guests, enabled: showPeriodDelta } : null}
                  />
                  <MetricTile
                    label="Average booking"
                    value={formatIncomeMoney(primary.bookings > 0 ? primary.net / primary.bookings : 0, primary.currency)}
                    hint="Net earnings per paid booking"
                  />
                </div>
                {moneyNow.length > 1 ? (
                  <p className="tv-analytics-copy">
                    This range includes more than one currency. Amounts stay in {primary.currency} and are not converted.
                  </p>
                ) : null}
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Earnings trend</h2>
                  <div className="mt-4">
                    <AnalyticsLineChart
                      points={series.map((p) => ({ key: p.key, label: p.label, value: p.net }))}
                      currency={primary.currency}
                      ariaLabel="Net earnings over time"
                    />
                  </div>
                </div>
                <div>
                  <h2 className="tv-analytics-section-title">Top listings</h2>
                  <div className="mt-3">
                    <AnalyticsListingTable rows={listingRows} mode="summary" onOpenListing={openListingDetail} />
                  </div>
                </div>
                {highlights.length > 0 ? (
                  <div>
                    <h2 className="tv-analytics-section-title">Highlights</h2>
                    <ul className="tv-analytics-highlights mt-3">
                      {highlights.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            ) : null}

            {section === 'sales' && primary ? (
              <>
                <div className="tv-analytics-metrics">
                  <MetricTile label="Gross sales" value={formatIncomeMoney(primary.gross, primary.currency)} />
                  <MetricTile label="Traverion commission" value={formatIncomeMoney(primary.commission, primary.currency)} />
                  <MetricTile label="Net earnings" value={formatIncomeMoney(primary.net, primary.currency)} />
                  <MetricTile
                    label="Average sale"
                    value={formatIncomeMoney(primary.bookings > 0 ? primary.gross / primary.bookings : 0, primary.currency)}
                  />
                </div>
                <div className="tv-analytics-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="tv-analytics-panel__title">Sales trend</h2>
                    <div className="tv-analytics-series-toggle">
                      {(['net', 'gross', 'commission'] as const).map((key) => (
                        <button
                          key={key}
                          type="button"
                          className={salesSeries === key ? 'is-active' : ''}
                          onClick={() => setSalesSeries(key)}
                        >
                          {key === 'net' ? 'Net' : key === 'gross' ? 'Gross' : 'Commission'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-4">
                    <AnalyticsLineChart
                      points={series.map((p) => ({
                        key: p.key,
                        label: p.label,
                        value: salesSeries === 'gross' ? p.gross : salesSeries === 'commission' ? p.commission : p.net,
                      }))}
                      currency={primary.currency}
                      ariaLabel="Sales trend"
                    />
                  </div>
                </div>
                <div>
                  <h2 className="tv-analytics-section-title">Sales by listing</h2>
                  <div className="mt-3">
                    <AnalyticsListingTable rows={listingRows} mode="sales" onOpenListing={openListingDetail} />
                  </div>
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Sales insights</h2>
                  <ul className="tv-analytics-insights">
                    {listingRows[0] ? (
                      <li>
                        Highest-earning listing: {listingRows[0].title} ({formatIncomeMoney(listingRows[0].net, listingRows[0].currency)})
                      </li>
                    ) : null}
                    {series.length > 0 ? (
                      <li>
                        Best period: {[...series].sort((a, b) => b.net - a.net)[0]?.label} (
                        {formatIncomeMoney([...series].sort((a, b) => b.net - a.net)[0]?.net ?? 0, primary.currency)})
                      </li>
                    ) : null}
                    {tourStaySplit.tour + tourStaySplit.stay > 0 ? (
                      <li>
                        Tours {formatIncomeMoney(tourStaySplit.tour, primary.currency)} · Stays{' '}
                        {formatIncomeMoney(tourStaySplit.stay, primary.currency)}
                      </li>
                    ) : null}
                  </ul>
                </div>
              </>
            ) : null}

            {section === 'bookings' ? (
              <>
                <div className="tv-analytics-metrics">
                  <MetricTile label="Paid bookings" value={String(paidBookings)} />
                  <MetricTile label="Guests" value={String(guests)} />
                  <MetricTile label="Cancellation rate" value={formatRate(cancelStats.rate)} />
                  <MetricTile label="Avg. lead time" value={avgLead == null ? '—' : `${avgLead.toFixed(1)} days`} />
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Booking funnel</h2>
                  {!trafficAvailable ? (
                    <p className="tv-analytics-copy mt-3">Listing traffic is not available for this period.</p>
                  ) : (
                    <>
                      <div className="tv-analytics-funnel mt-4">
                        <div className="tv-analytics-funnel__step">
                          <span>Listing views</span>
                          <strong>{trafficTotals.views}</strong>
                          <p className="tv-analytics-funnel__rate">
                            {trafficTotals.impressions} listing impressions
                          </p>
                        </div>
                        <div className="tv-analytics-funnel__step">
                          <span>Checkout started</span>
                          <strong>{trafficTotals.bookStarts}</strong>
                          <p className="tv-analytics-funnel__rate">
                            {checkoutRate == null ? '—' : `${formatRate(checkoutRate)} of views`}
                          </p>
                        </div>
                        <div className="tv-analytics-funnel__step">
                          <span>Paid bookings</span>
                          <strong>{paidBookings}</strong>
                          <p className="tv-analytics-funnel__rate">
                            {paidRate == null ? '—' : `${formatRate(paidRate)} of checkouts`}
                          </p>
                        </div>
                      </div>
                      <p className="tv-analytics-copy mt-3">
                        Overall conversion {viewToPaidRate == null ? '—' : formatRate(viewToPaidRate)} from listing views to paid bookings.
                      </p>
                    </>
                  )}
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Booking trend</h2>
                  <div className="mt-4">
                    <AnalyticsLineChart
                      points={series.map((p) => ({ key: p.key, label: p.label, value: p.bookings }))}
                      valueKind="count"
                      ariaLabel="Booking volume over time"
                      emptyLabel="No bookings in this range"
                    />
                  </div>
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Cancellations</h2>
                  <p className="tv-analytics-copy mt-3">
                    {cancelStats.cancelled} cancelled paid booking{cancelStats.cancelled === 1 ? '' : 's'}
                    {cancelStats.cancelled > 0
                      ? ` · ${cancelStats.customerCancelled} customer · ${cancelStats.supplierCancelled} supplier`
                      : ''}
                  </p>
                </div>
                <div>
                  <h2 className="tv-analytics-section-title">Listing performance</h2>
                  <div className="mt-3">
                    <AnalyticsListingTable rows={listingRows} mode="bookings" onOpenListing={openListingDetail} />
                  </div>
                </div>
              </>
            ) : null}

            {section === 'customers' ? (
              <>
                <div className="tv-analytics-metrics">
                  <MetricTile label="Guests" value={String(guests)} />
                  <MetricTile
                    label="Average party size"
                    value={partyAverage == null ? '—' : partyAverage.toFixed(1)}
                  />
                  <MetricTile label="Avg. lead time" value={avgLead == null ? '—' : `${avgLead.toFixed(1)} days`} />
                  <MetricTile
                    label="Same-day bookings"
                    value={
                      paidBookings
                        ? formatRate((leadTimes.find((b) => b.bucket === 'same_day')?.count ?? 0) / paidBookings)
                        : '—'
                    }
                  />
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Booking lead time</h2>
                  <div className="mt-4">
                    <AnalyticsBarChart
                      bars={leadTimes.filter((b) => b.count > 0).map((b) => ({ key: b.bucket, label: b.label, value: b.count }))}
                      ariaLabel="Lead time distribution"
                      emptyLabel="No lead-time data in this range"
                    />
                  </div>
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Party size</h2>
                  <div className="mt-4">
                    <AnalyticsBarChart
                      bars={partySizes.filter((b) => b.count > 0).map((b) => ({ key: b.bucket, label: b.label, value: b.count }))}
                      ariaLabel="Party size distribution"
                      emptyLabel="No party-size data in this range"
                    />
                  </div>
                </div>
              </>
            ) : null}

            {section === 'score' ? (
              <>
                <div className="tv-analytics-metrics">
                  <MetricTile
                    label="Customer rating"
                    value={reviewStats ? reviewStats.avg.toFixed(1) : '—'}
                    hint={reviewStats ? `${reviewStats.count} verified review${reviewStats.count === 1 ? '' : 's'}` : 'No reviews yet'}
                  />
                  <MetricTile label="Completed bookings" value={String(completed)} />
                  <MetricTile label="Supplier cancellations" value={String(cancelStats.supplierCancelled)} />
                  <MetricTile
                    label="Completion rate"
                    value={paidBookings ? formatRate(completed / paidBookings) : '—'}
                  />
                </div>
                <div className="mt-3">
                  <button
                    type="button"
                    className="text-[13px] font-semibold text-[#073b83]"
                    onClick={() => openSupplierReviews()}
                  >
                    View all reviews
                  </button>
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Rating distribution</h2>
                  {!reviewStats ? (
                    <p className="tv-analytics-copy mt-3">Reviews appear here after guests rate a completed experience.</p>
                  ) : (
                    <div className="mt-4">
                      <AnalyticsBarChart
                        bars={[5, 4, 3, 2, 1].map((star) => ({
                          key: String(star),
                          label: `${star} star${star === 1 ? '' : 's'}`,
                          value: reviewStats.dist[star - 1],
                        }))}
                        ariaLabel="Star rating distribution"
                      />
                    </div>
                  )}
                </div>
                <div className="tv-analytics-panel">
                  <h2 className="tv-analytics-panel__title">Reliability</h2>
                  <p className="tv-analytics-copy mt-3">
                    {cancelStats.supplierCancelled} supplier cancellation
                    {cancelStats.supplierCancelled === 1 ? '' : 's'}
                    {paidBookings + cancelStats.cancelled > 0
                      ? ` across ${paidBookings + cancelStats.cancelled} paid outcome${
                          paidBookings + cancelStats.cancelled === 1 ? '' : 's'
                        }`
                      : ''}
                    .
                  </p>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
