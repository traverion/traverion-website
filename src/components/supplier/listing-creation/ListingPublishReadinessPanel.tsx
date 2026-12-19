import { AlertCircle, Check } from 'lucide-react';
import type { ListingPreviewStageRow } from '../../../lib/listing-preview-readiness';
import type { PreviewPublishTruth } from './ListingPreviewPublishStage';

export function ListingPublishReadinessPanel({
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
  const incomplete = stages.filter((stage) => !stage.ready);
  const blockers = publishBlockers.filter(Boolean);
  const publishedNow = publishOutcome === 'published' || listingPublished;
  const statusTitle = publishOutcome === 'published'
    ? 'Published'
    : publishOutcome === 'saved'
      ? 'Changes saved'
      : listingPublished
        ? 'Live listing'
        : truth.canPublish
          ? 'Ready to publish'
          : 'Not ready to publish';
  const statusBody = publishOutcome === 'published'
    ? 'This listing is live for travelers.'
    : publishOutcome === 'saved'
      ? 'Your latest changes are saved on the live listing.'
      : listingPublished
        ? incomplete.length > 0 || blockers.length > 0
          ? 'This listing is live. Finish the items below before saving changes.'
          : 'This listing is live. Save changes when you are done.'
        : truth.canPublish
          ? 'Every required stage is complete.'
          : truth.listingLine;

  return (
    <aside
      className="listing-preview-readiness lg:sticky lg:top-4"
      aria-label="Publishing readiness"
    >
      <div className="rounded-2xl bg-white p-4 ring-1 ring-[#E6EAF0]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#64748B]">
          Publishing readiness
        </p>
        <p
          className={`mt-2 text-base font-semibold ${
            publishedNow || truth.canPublish ? 'text-[#073b83]' : 'text-[#9f1239]'
          }`}
          role="status"
        >
          {statusTitle}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-ink-muted">{statusBody}</p>

        {truth.bannerTitle ? (
          <div className="mt-3 rounded-xl bg-[#FFF7ED] px-3 py-2.5 text-sm text-[#9A3412]">
            <p className="font-semibold">{truth.bannerTitle}</p>
            {truth.bannerBody ? <p className="mt-1">{truth.bannerBody}</p> : null}
            <a href={settingsHref} className="mt-2 inline-flex min-h-9 items-center font-semibold text-finland">
              Open business settings
            </a>
          </div>
        ) : null}

        {blockers.length > 0 ? (
          <div className="mt-3 rounded-xl bg-[#FFF1F2] px-3 py-2.5">
            <p className="text-sm font-semibold text-[#9f1239]">Preventing publication</p>
            <ul className="mt-1.5 space-y-1 text-sm text-[#9f1239]">
              {blockers.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <ul className="mt-4 divide-y divide-[#E6EAF0] overflow-hidden rounded-xl ring-1 ring-[#E6EAF0]">
          {stages.map((stage) => (
            <li key={stage.id} className="flex items-start gap-2.5 px-3 py-2.5">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                  stage.ready ? 'bg-[#EAF2FF] text-[#0758CB]' : 'bg-[#FFF1F2] text-[#9f1239]'
                }`}
                aria-hidden
              >
                {stage.ready ? <Check className="h-3 w-3" strokeWidth={2.5} /> : <AlertCircle className="h-3 w-3" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{stage.label}</p>
                <p className="text-xs text-ink-muted">
                  {stage.ready ? 'Complete' : stage.missing || 'Needs attention'}
                </p>
              </div>
              <button
                type="button"
                className="shrink-0 text-sm font-semibold text-finland"
                onClick={() => onEditStage(stage.id)}
              >
                Edit
              </button>
            </li>
          ))}
        </ul>

        {liveListingHref && publishedNow ? (
          <a
            href={liveListingHref}
            className="mt-3 inline-flex min-h-10 items-center text-sm font-semibold text-finland"
            target="_blank"
            rel="noreferrer"
          >
            View live listing
          </a>
        ) : null}

        {publishOutcome && onBackToListings ? (
          <button
            type="button"
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[#073b83] px-3 text-sm font-semibold text-white"
            onClick={onBackToListings}
          >
            Back to Listings
          </button>
        ) : null}
      </div>
    </aside>
  );
}
