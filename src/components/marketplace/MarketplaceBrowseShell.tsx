import { useEffect, type ReactNode, type Ref } from 'react';
import { Filter, X } from 'lucide-react';

type Props = {
  headingId: string;
  resultTitle: ReactNode;
  resultCount?: ReactNode;
  familyNav?: ReactNode;
  search: ReactNode;
  mobileSearch: ReactNode;
  filterCount: number;
  filtersOpen: boolean;
  onOpenFilters: () => void;
  onCloseFilters: () => void;
  filterSheetRef: Ref<HTMLDivElement>;
  /** Stacked filter content for the mobile sheet. */
  filterPanel: ReactNode;
  /** Desktop secondary filter row (popovers) — replaces the left sidebar. */
  desktopFilters?: ReactNode;
  filterFooter?: ReactNode;
  sortControl?: ReactNode;
  activeChips?: ReactNode;
  children: ReactNode;
};

export function MarketplaceBrowseShell({
  headingId,
  resultTitle,
  resultCount,
  familyNav,
  search,
  mobileSearch,
  filterCount,
  filtersOpen,
  onOpenFilters,
  onCloseFilters,
  filterSheetRef,
  filterPanel,
  desktopFilters,
  filterFooter,
  sortControl,
  activeChips,
  children,
}: Props) {
  useEffect(() => {
    if (!filtersOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [filtersOpen]);

  return (
    <div className="min-h-screen bg-paper tv-page">
      <div className="tv-content pt-4 sm:pt-5 pb-12">
        <div className="mb-3 space-y-2.5">
          {familyNav}
          {mobileSearch}
          {search}
          <div className="flex min-w-0 items-stretch gap-2 lg:hidden">
            <button
              type="button"
              className="tv-btn-secondary h-11 shrink-0"
              onClick={onOpenFilters}
              aria-expanded={filtersOpen}
              aria-controls={`${headingId}-filters`}
            >
              <Filter className="w-4 h-4" />
              Filters{filterCount > 0 ? ` · ${filterCount}` : ''}
            </button>
            {sortControl ? <div className="min-w-0 flex-1">{sortControl}</div> : null}
          </div>
        </div>

        {desktopFilters}

        {activeChips}

        <section className="min-w-0" aria-labelledby={headingId}>
          <div className="mb-4 relative z-10 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 id={headingId} className="tv-section-heading">
                {resultTitle}
              </h1>
              {resultCount ? (
                <p className="mt-1 text-sm text-ink-muted tabular-nums" aria-live="polite">
                  {resultCount}
                </p>
              ) : null}
            </div>
            {!desktopFilters && sortControl ? <div className="hidden lg:block shrink-0">{sortControl}</div> : null}
          </div>
          {children}
        </section>
      </div>

      {filtersOpen ? (
        <div ref={filterSheetRef} className="tv-sheet-overlay lg:hidden">
          <button type="button" tabIndex={-1} className="absolute inset-0" aria-label="Close filters" onClick={onCloseFilters} />
          <aside
            id={`${headingId}-filters`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${headingId}-filters-title`}
            className="tv-sheet-panel relative flex max-h-[min(92dvh,44rem)] flex-col overflow-hidden motion-safe:animate-slide-up"
          >
            <div className="mb-5 flex items-start justify-between gap-3 shrink-0">
              <div>
                <p className="tv-eyebrow">Browse</p>
                <h2 id={`${headingId}-filters-title`} className="tv-page-title mt-0.5 text-xl">
                  Filters
                  {filterCount > 0 ? (
                    <span className="ml-2 align-middle text-base font-sans font-semibold text-finland tabular-nums">
                      · {filterCount}
                    </span>
                  ) : null}
                </h2>
              </div>
              <button
                type="button"
                onClick={onCloseFilters}
                className="lux-tap-target inline-flex min-h-11 min-w-11 items-center justify-center p-2 -mr-1"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto">{filterPanel}</div>
            {filterFooter ? (
              <div className="mt-5 flex gap-2 shrink-0 pb-[max(0.25rem,env(safe-area-inset-bottom))]">{filterFooter}</div>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}

export function MarketplaceFamilySwitch({
  current,
  onTours,
  onStays,
  onRentals,
}: {
  current: 'tours' | 'stays' | 'rentals';
  onTours: () => void;
  onStays: () => void;
  onRentals: () => void;
}) {
  const tabClass = (selected: boolean) =>
    `lux-flat min-h-11 rounded-full px-4 py-1.5 text-sm font-medium transition-[background-color,color,box-shadow] duration-150 ${
      selected
        ? 'bg-white font-semibold text-finland shadow-sm ring-1 ring-finland/25'
        : 'text-ink-muted hover:bg-black/[0.04] hover:text-ink'
    }`;
  return (
    <div
      className="flex w-fit max-w-full flex-wrap gap-1 rounded-full bg-black/[0.04] p-1 ring-1 ring-black/[0.06]"
      role="tablist"
      aria-label="Listing type"
    >
      <button type="button" role="tab" aria-selected={current === 'tours'} onClick={onTours} className={tabClass(current === 'tours')}>
        Tours
      </button>
      <button type="button" role="tab" aria-selected={current === 'stays'} onClick={onStays} className={tabClass(current === 'stays')}>
        Stays
      </button>
      <button type="button" role="tab" aria-selected={current === 'rentals'} onClick={onRentals} className={tabClass(current === 'rentals')}>
        Rentals
      </button>
    </div>
  );
}

export function MarketplaceSortSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { id: string; label: string }[];
}) {
  return (
    <label className="flex h-11 w-full min-w-0 items-center gap-2 rounded-full border border-black/[0.1] bg-white px-3 text-sm text-ink-muted">
      <span className="shrink-0 text-[11px] font-semibold tracking-wide text-finland">Sort</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-sm font-medium text-ink"
        aria-label="Sort"
      >
        {options.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}
