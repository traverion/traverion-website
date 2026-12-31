import type { ReactNode, Ref } from 'react';
import type {
  ListingCreationContextNav,
  ListingCreationNavItem,
} from '../../../lib/listing-creation-workspace';
import { ListingCreationColumn } from './ListingCreationColumn';
import { ListingCreationContextRail } from './ListingCreationContextRail';
import { ListingCreationMobileProgress } from './ListingCreationMobileProgress';
import { ListingCreationRail } from './ListingCreationRail';

export function ListingCreationWorkspace({
  title,
  titleId,
  persistLabel,
  progressCopy,
  items,
  navLabel,
  currentLabel,
  onSelectIndex,
  onExit,
  exitLabel = 'Exit',
  headerExit = true,
  exitDisabled,
  exitBusy,
  contextNav,
  banners,
  scrollRef,
  footer,
  overlay,
  focused,
  wide = false,
  onboardingColumn = false,
  children,
}: {
  title: string;
  titleId: string;
  persistLabel: string | null;
  progressCopy: string;
  items: ListingCreationNavItem[];
  navLabel: string;
  currentLabel: string;
  onSelectIndex: (index: number) => void;
  onExit: () => void;
  exitLabel?: string;
  /** Focused flows can keep exit in the footer and omit the header action. */
  headerExit?: boolean;
  exitDisabled: boolean;
  exitBusy: boolean;
  /** Nested creation rail. Omit until a real nested workflow exists. */
  contextNav?: ListingCreationContextNav | null;
  banners?: ReactNode;
  scrollRef?: Ref<HTMLDivElement>;
  footer: ReactNode;
  /** Level-3 nested configuration surface. Covers the working column only. */
  overlay?: ReactNode;
  /** Stay onboarding: one centered screen, no step rail. */
  focused?: boolean;
  /** Preview & Publish uses a wider traveler layout. */
  wide?: boolean;
  /** Supplier onboarding uses a wider workspace for the step rail and form. */
  onboardingColumn?: boolean;
  children: ReactNode;
}) {
  const headerProps = {
    title,
    persistLabel,
    progressCopy,
    items,
    navLabel,
    onSelectIndex,
    onExit,
    exitDisabled,
    exitBusy,
  };

  return (
    <div className="listing-creation-workspace flex h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden">
      <h2 id={titleId} className="sr-only">
        {title}
      </h2>
      {focused ? null : <ListingCreationRail {...headerProps} />}
      {!focused && contextNav ? <ListingCreationContextRail nav={contextNav} /> : null}
      <div className="listing-creation-main relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {focused ? (
          <div className="flex items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-2.5 pt-[max(0.6rem,env(safe-area-inset-top))] sm:px-6">
            {headerExit ? (
              <button type="button" className="min-h-11 text-sm font-semibold text-ink" onClick={onExit} disabled={exitDisabled}>
                {exitBusy ? 'Saving…' : exitLabel}
              </button>
            ) : (
              <span className="min-w-16" aria-hidden />
            )}
            <p className="supplier-onboarding-brand" aria-label="Traverion">
              TRAVERION
            </p>
            <p className={`min-w-16 text-right text-xs ${persistLabel === 'Save failed' ? 'text-red-700' : 'text-ink-muted'}`} aria-live="polite">{persistLabel ?? ''}</p>
          </div>
        ) : (
          <ListingCreationMobileProgress {...headerProps} currentLabel={currentLabel} />
        )}
        {banners}
        <div
          ref={scrollRef}
          className={`listing-creation-content min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5 lg:px-8 [-webkit-overflow-scrolling:touch] ${
            wide ? 'listing-creation-content--preview pb-10' : ''
          }`}
        >
          <ListingCreationColumn wide={wide} onboarding={onboardingColumn}>{children}</ListingCreationColumn>
        </div>
        <div className="listing-creation-footer relative z-10 shrink-0 border-t border-[#E5E7EB] px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-3 lg:px-8">
          {footer}
        </div>
        {overlay}
      </div>
    </div>
  );
}
