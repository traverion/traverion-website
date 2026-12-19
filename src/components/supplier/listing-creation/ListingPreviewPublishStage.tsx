import { useState, type ReactNode } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import type { ListingPreviewStageRow } from '../../../lib/listing-preview-readiness';
import { ListingPublishReadinessPanel } from './ListingPublishReadinessPanel';

export type PreviewPublishReviewRow = {
  step: number;
  label: string;
  summary: string;
  ready: boolean;
  missing: string | null;
};

export type PreviewPublishTruth = {
  listingLine: string;
  accountLine: string | null;
  canPublish: boolean;
  bannerTitle: string | null;
  bannerBody: string | null;
};

export type ListingPreviewViewport = 'desktop' | 'mobile';

export function ListingPreviewPublishStage({
  preview,
  stages,
  truth,
  publishBlockers,
  listingPublished,
  publishOutcome,
  settingsHref,
  liveListingHref,
  onEditStage,
  onBackToListings,
}: {
  preview: (viewport: ListingPreviewViewport) => ReactNode;
  stages: ListingPreviewStageRow[];
  truth: PreviewPublishTruth;
  publishBlockers: string[];
  listingPublished: boolean;
  publishOutcome: 'published' | 'saved' | null;
  settingsHref: string;
  liveListingHref: string | null;
  onEditStage: (stageId: string) => void;
  onBackToListings?: () => void;
}) {
  const [viewport, setViewport] = useState<ListingPreviewViewport>('desktop');

  return (
    <div className="listing-preview-publish pb-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold tracking-tight text-ink">Preview & Publish</h3>
          <p className="mt-1 text-sm text-ink-muted">This is how travelers will see the listing.</p>
        </div>
        <div
          className="inline-flex rounded-full bg-[#F4F6F8] p-1"
          role="group"
          aria-label="Preview size"
        >
          <button
            type="button"
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold ${
              viewport === 'desktop' ? 'bg-white text-ink shadow-sm' : 'text-ink-muted'
            }`}
            aria-pressed={viewport === 'desktop'}
            onClick={() => setViewport('desktop')}
          >
            <Monitor className="h-3.5 w-3.5" aria-hidden />
            Desktop
          </button>
          <button
            type="button"
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold ${
              viewport === 'mobile' ? 'bg-white text-ink shadow-sm' : 'text-ink-muted'
            }`}
            aria-pressed={viewport === 'mobile'}
            onClick={() => setViewport('mobile')}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden />
            Mobile
          </button>
        </div>
      </div>

      <div className="listing-preview-publish__layout">
        <div
          className={`listing-preview-frame ${
            viewport === 'mobile' ? 'listing-preview-frame--mobile' : 'listing-preview-frame--desktop'
          }`}
        >
          {preview(viewport)}
        </div>
        <ListingPublishReadinessPanel
          stages={stages}
          truth={truth}
          publishBlockers={publishBlockers}
          listingPublished={listingPublished}
          publishOutcome={publishOutcome}
          settingsHref={settingsHref}
          liveListingHref={liveListingHref}
          onEditStage={onEditStage}
          onBackToListings={onBackToListings}
        />
      </div>
    </div>
  );
}
