import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { pdpMosaicCount, pdpViewAllPhotosLabel } from '../lib/pdpGalleryLayout';

type Props = {
  photos: string[];
  title: string;
  /** Empty-state copy when no URLs (defaults to generic listing wording). */
  emptyLabel?: string;
  /** Force mosaic or stacked gallery. Traveler pages keep the responsive default. */
  layout?: 'responsive' | 'desktop' | 'mobile';
  /** Tour PDP immersive mosaic / mobile swipe. Stay and rental keep the default gallery. */
  presentation?: 'default' | 'immersive';
};

/**
 * Shared Tour / Stay / Rental PDP mosaic gallery.
 * Title stays above this block on the page. Filters broken URLs without inventing images.
 */
export default function ListingPdpPhotoGallery({
  photos,
  title,
  emptyLabel = 'No photos yet for this listing',
  layout = 'responsive',
  presentation = 'default',
}: Props) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [mobileIndex, setMobileIndex] = useState(0);
  const [touchX, setTouchX] = useState<number | null>(null);
  const [failed, setFailed] = useState<Record<string, true>>({});
  const dialogRef = useRef<HTMLDivElement>(null);
  const mobileTrackRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDialogFocus(open, dialogRef, close);

  useEffect(() => {
    setFailed({});
    setIndex(0);
    setMobileIndex(0);
    setOpen(false);
  }, [photos.join('|')]);

  const working = useMemo(() => photos.filter((url) => url && !failed[url]), [photos, failed]);
  const hadPhotos = photos.length > 0;
  const allBroken = hadPhotos && working.length === 0;

  const markFailed = (url: string) => {
    setFailed((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };

  const scrollMobileTo = (next: number) => {
    const track = mobileTrackRef.current;
    if (!track) return;
    const clamped = Math.max(0, Math.min(next, working.length - 1));
    const slide = track.children[clamped] as HTMLElement | undefined;
    slide?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
    setMobileIndex(clamped);
  };

  if (!hadPhotos || allBroken) {
    return (
      <div
        className="flex aspect-[16/10] max-h-[28rem] flex-col items-center justify-center gap-2 rounded-xl bg-ink/[0.06] px-4 ring-1 ring-black/[0.04]"
        role="status"
      >
        <ImageOff className="h-6 w-6 text-ink-faint" aria-hidden />
        <p className="text-center text-sm text-ink-muted">
          {allBroken
            ? 'Photos could not be loaded. The operator may need to re-upload them.'
            : emptyLabel}
        </p>
      </div>
    );
  }

  const openAt = (i: number) => {
    setIndex(Math.max(0, Math.min(i, working.length - 1)));
    setOpen(true);
  };
  const multi = working.length > 1;
  const photoCount = working.length;
  const mosaicCount = pdpMosaicCount(photoCount);
  const viewAllLabel = pdpViewAllPhotosLabel(photoCount);
  const immersive = presentation === 'immersive';
  const desktopGrid =
    photoCount === 2
      ? 'grid-cols-2 h-[21rem] gap-2'
      : photoCount === 3
        ? 'grid-cols-[minmax(0,2fr)_minmax(0,1fr)] grid-rows-2 h-[21rem] gap-2'
        : photoCount === 4
          ? 'grid-cols-[minmax(0,2fr)_minmax(0,1fr)] grid-rows-3 h-[21rem] gap-2'
          : 'grid-cols-4 grid-rows-2 h-[21rem] gap-2';
  const responsiveGrid =
    photoCount === 2
      ? 'lg:grid-cols-2 lg:h-[21rem] lg:gap-2'
      : photoCount === 3
        ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:grid-rows-2 lg:h-[21rem] lg:gap-2'
        : photoCount === 4
          ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:grid-rows-3 lg:h-[21rem] lg:gap-2'
          : 'lg:grid-cols-4 lg:grid-rows-2 lg:h-[21rem] lg:gap-2';
  const desktopHero =
    photoCount >= 5 ? 'col-span-2 row-span-2 aspect-auto h-full min-h-0' : 'row-span-full aspect-auto h-full min-h-0';
  const responsiveHero =
    photoCount >= 5
      ? 'lg:col-span-2 lg:row-span-2 aspect-[4/3] lg:aspect-auto lg:h-full lg:min-h-0'
      : 'aspect-[4/3] lg:row-span-full lg:aspect-auto lg:h-full lg:min-h-0';

  const lightbox = open ? (
    <div
      ref={dialogRef}
      className="tv-gallery-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} photos`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (working.length < 2) return;
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          setIndex((current) => (current + 1) % working.length);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          setIndex((current) => (current - 1 + working.length) % working.length);
        }
      }}
      onTouchStart={(event) => setTouchX(event.changedTouches[0]?.clientX ?? null)}
      onTouchEnd={(event) => {
        if (touchX == null) return;
        const dx = (event.changedTouches[0]?.clientX ?? touchX) - touchX;
        if (dx > 40) setIndex((current) => (current - 1 + working.length) % working.length);
        if (dx < -40) setIndex((current) => (current + 1) % working.length);
        setTouchX(null);
      }}
    >
      <div className="flex items-center justify-between px-4 py-3 text-white">
        <p className="text-sm tabular-nums">
          {index + 1} / {working.length}
        </p>
        <button type="button" className="tv-gallery-lightbox__close" aria-label="Close photos" onClick={close}>
          <X className="h-6 w-6" strokeWidth={2.25} aria-hidden />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6 sm:px-12">
        {working.length > 1 ? (
          <button
            type="button"
            className="tv-gallery-lightbox__nav absolute left-3 z-10 sm:left-6"
            aria-label="Previous photo"
            onClick={() => setIndex((current) => (current - 1 + working.length) % working.length)}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
        <img
          key={working[index]}
          src={working[index]}
          alt={`${title} photo ${index + 1} of ${working.length}`}
          className="tv-gallery-lightbox__image max-h-[min(78vh,900px)] max-w-full rounded-lg object-contain shadow-2xl"
          onError={() => markFailed(working[index])}
        />
        {working.length > 1 ? (
          <button
            type="button"
            className="tv-gallery-lightbox__nav absolute right-3 z-10 sm:right-6"
            aria-label="Next photo"
            onClick={() => setIndex((current) => (current + 1) % working.length)}
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  ) : null;

  if (immersive) {
    return (
      <>
        <div className="tv-pdp-gallery tv-pdp-gallery--immersive">
          <div
            className="tv-pdp-gallery-mobile lg:hidden"
            role="region"
            aria-roledescription="carousel"
            aria-label={`${title} photos`}
            onKeyDown={(event) => {
              if (!multi) return;
              if (event.key === 'ArrowRight') {
                event.preventDefault();
                scrollMobileTo(mobileIndex + 1);
              } else if (event.key === 'ArrowLeft') {
                event.preventDefault();
                scrollMobileTo(mobileIndex - 1);
              }
            }}
          >
            <div
              ref={mobileTrackRef}
              className="tv-pdp-gallery-mobile__track"
              tabIndex={0}
              onScroll={(event) => {
                const track = event.currentTarget;
                const width = track.clientWidth || 1;
                const next = Math.round(track.scrollLeft / width);
                setMobileIndex(Math.max(0, Math.min(next, working.length - 1)));
              }}
            >
              {working.map((url, photoIndex) => (
                <button
                  key={`mobile-${url}-${photoIndex}`}
                  type="button"
                  className="tv-pdp-gallery-mobile__slide"
                  onClick={() => openAt(photoIndex)}
                  aria-label={`Open gallery, photo ${photoIndex + 1} of ${working.length}`}
                >
                  <img
                    src={url}
                    alt={photoIndex === 0 ? title : `${title}, photo ${photoIndex + 1}`}
                    decoding="async"
                    fetchPriority={photoIndex === 0 ? 'high' : 'low'}
                    loading={photoIndex === 0 ? 'eager' : 'lazy'}
                    className="tv-pdp-gallery__image"
                    onError={() => markFailed(url)}
                  />
                </button>
              ))}
            </div>
            {multi ? (
              <>
                <p className="tv-pdp-gallery-mobile__counter" aria-live="polite">
                  {mobileIndex + 1} / {working.length}
                </p>
                <button
                  type="button"
                  className="tv-pdp-gallery-mobile__nav tv-pdp-gallery-mobile__nav--prev"
                  aria-label="Previous photo"
                  disabled={mobileIndex === 0}
                  onClick={() => scrollMobileTo(mobileIndex - 1)}
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden />
                </button>
                <button
                  type="button"
                  className="tv-pdp-gallery-mobile__nav tv-pdp-gallery-mobile__nav--next"
                  aria-label="Next photo"
                  disabled={mobileIndex === working.length - 1}
                  onClick={() => scrollMobileTo(mobileIndex + 1)}
                >
                  <ChevronRight className="h-5 w-5" aria-hidden />
                </button>
                <button
                  type="button"
                  className="tv-pdp-gallery__view-all tv-pdp-gallery__view-all--mobile"
                  onClick={() => openAt(mobileIndex)}
                >
                  {viewAllLabel}
                </button>
              </>
            ) : null}
          </div>

          <div
            className={`tv-pdp-gallery-desktop hidden lg:grid tv-pdp-mosaic tv-pdp-mosaic--${mosaicCount}`}
            role="region"
            aria-label={`${title} photos`}
          >
            {working.slice(0, mosaicCount === 1 ? 1 : Math.min(working.length, 5)).map((url, photoIndex) => {
              const isHero = photoIndex === 0;
              const showMore = photoIndex === 4 && working.length > 5;
              return (
                <button
                  key={`desktop-${url}-${photoIndex}`}
                  type="button"
                  onClick={() => openAt(photoIndex)}
                  className={`tv-pdp-mosaic__tile ${isHero ? 'tv-pdp-mosaic__tile--hero' : ''}`}
                  aria-label={`Open gallery, photo ${photoIndex + 1} of ${working.length}`}
                >
                  <img
                    src={url}
                    alt={isHero ? title : `${title}, photo ${photoIndex + 1}`}
                    decoding="async"
                    fetchPriority={isHero ? 'high' : 'low'}
                    loading={isHero ? 'eager' : 'lazy'}
                    className="tv-pdp-gallery__image"
                    onError={() => markFailed(url)}
                  />
                  {showMore ? (
                    <span className="tv-pdp-mosaic__more">+{working.length - 5} more</span>
                  ) : null}
                </button>
              );
            })}
            {multi ? (
              <button
                type="button"
                onClick={() => openAt(0)}
                className="tv-pdp-gallery__view-all tv-pdp-gallery__view-all--desktop"
              >
                {viewAllLabel}
              </button>
            ) : null}
          </div>
          {Object.keys(failed).length > 0 ? (
            <p className="mt-2 px-4 text-xs tabular-nums text-ink-faint lg:px-0">Some photos could not load</p>
          ) : null}
        </div>
        {lightbox}
      </>
    );
  }

  return (
    <>
      <div>
        <div
          className={`relative grid grid-cols-1 gap-2 ${
            multi ? (layout === 'mobile' ? '' : layout === 'desktop' ? desktopGrid : responsiveGrid) : ''
          }`}
        >
          <button
            type="button"
            onClick={() => openAt(0)}
            className={`relative overflow-hidden rounded-xl bg-ink/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0758CB] ${
              multi
                ? layout === 'mobile'
                  ? 'aspect-[4/3]'
                  : layout === 'desktop'
                    ? desktopHero
                    : responsiveHero
                : 'aspect-[16/10] max-h-[28rem]'
            }`}
            aria-label={`Open gallery, photo 1 of ${working.length}`}
          >
            <img
              src={working[0]}
              alt={title}
              decoding="async"
              fetchPriority="high"
              width={1600}
              height={1000}
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 motion-safe:hover:scale-[1.02]"
              onError={() => markFailed(working[0])}
            />
            {multi ? (
              <span className="pointer-events-none absolute bottom-3 right-3 z-10 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-[#0758CB] shadow-[0_1px_2px_rgba(15,23,42,0.12)] ring-1 ring-black/[0.06] lg:hidden">
                View all photos
              </span>
            ) : null}
          </button>
          {working.slice(1, 5).map((url, i) => (
            <button
              key={url}
              type="button"
              onClick={() => openAt(i + 1)}
              className={`relative overflow-hidden rounded-xl bg-ink/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0758CB] ${
                layout === 'mobile'
                  ? 'hidden'
                  : layout === 'desktop'
                    ? 'block h-full min-h-0'
                    : 'hidden lg:block lg:h-full lg:min-h-0'
              }`}
              aria-label={`Open gallery, photo ${i + 2} of ${working.length}`}
            >
              <img
                src={url}
                alt={`${title}, photo ${i + 2}`}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover"
                onError={() => markFailed(url)}
              />
              {i === 3 && working.length > 5 ? (
                <span className="absolute inset-0 flex items-center justify-center bg-ink/45 text-sm font-semibold text-white">
                  +{working.length - 5} more
                </span>
              ) : null}
            </button>
          ))}
          {multi ? (
            <div
              className={`-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 snap-x snap-mandatory ${
                layout === 'desktop' ? 'hidden' : layout === 'mobile' ? '' : 'lg:hidden'
              }`}
            >
              {working.map((url, photoIndex) => (
                <button
                  key={`m-${photoIndex}`}
                  type="button"
                  onClick={() => openAt(photoIndex)}
                  className={`relative shrink-0 snap-start overflow-hidden rounded-xl ${
                    photoIndex === 0 ? 'hidden' : 'aspect-[4/3] w-[42%]'
                  }`}
                  aria-label={`Photo ${photoIndex + 1} of ${working.length}`}
                >
                  <img
                    src={url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                    onError={() => markFailed(url)}
                  />
                </button>
              ))}
            </div>
          ) : null}
          {multi ? (
            <button
              type="button"
              onClick={() => openAt(0)}
              className="absolute bottom-3 right-3 z-10 hidden rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-[#0758CB] shadow-[0_1px_2px_rgba(15,23,42,0.12)] ring-1 ring-black/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0758CB] lg:inline-flex"
            >
              View all photos
            </button>
          ) : null}
        </div>
        {Object.keys(failed).length > 0 ? (
          <p className="mt-2 text-xs tabular-nums text-ink-faint">Some photos could not load</p>
        ) : null}
      </div>

      {lightbox}
    </>
  );
}
