import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

type ListingCardGalleryProps = {
  photos: string[];
  title: string;
  eager?: boolean;
  onConsumedClick?: () => void;
};

/**
 * Card photography: first image immediately, later images only after navigation.
 * Swipe and arrows stay inside the card and do not open the listing.
 */
export function ListingCardGallery({
  photos,
  title,
  eager = false,
  onConsumedClick,
}: ListingCardGalleryProps) {
  const [index, setIndex] = useState(0);
  const [ready, setReady] = useState(() => new Set(photos.length > 0 ? [0] : []));
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const swiped = useRef(false);
  const count = photos.length;
  const current = photos[index] ?? null;
  const photoKey = photos.join('\0');

  useEffect(() => {
    setIndex(0);
    setReady(new Set(photos.length > 0 ? [0] : []));
  }, [photoKey, photos.length]);

  const reveal = (next: number) => {
    setReady((prev) => {
      if (prev.has(next)) return prev;
      const copy = new Set(prev);
      copy.add(next);
      return copy;
    });
  };

  const go = (next: number) => {
    if (count < 2) return;
    const wrapped = (next + count) % count;
    reveal(wrapped);
    setIndex(wrapped);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (count < 2) return;
    startX.current = event.clientX;
    startY.current = event.clientY;
    swiped.current = false;
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (count < 2 || startX.current == null || startY.current == null) return;
    const dx = event.clientX - startX.current;
    const dy = event.clientY - startY.current;
    startX.current = null;
    startY.current = null;
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy)) return;
    swiped.current = true;
    onConsumedClick?.();
    go(index + (dx < 0 ? 1 : -1));
  };

  if (!current) {
    return (
      <div className="tv-browse-card__placeholder" aria-hidden>
        Photo unavailable
      </div>
    );
  }

  return (
    <div
      className="tv-browse-card__gallery"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerEnter={() => {
        if (count > 1) reveal((index + 1) % count);
      }}
    >
      {photos.map((src, photoIndex) =>
        ready.has(photoIndex) ? (
          <img
            key={`${src}-${photoIndex}`}
            src={src}
            alt=""
            loading={eager && photoIndex === 0 ? 'eager' : 'lazy'}
            fetchPriority={eager && photoIndex === 0 ? 'high' : 'low'}
            decoding="async"
            width={800}
            height={600}
            sizes="(max-width: 640px) 92vw, (max-width: 1024px) 44vw, 280px"
            className={`tv-browse-card__photo${photoIndex === index ? ' is-active' : ''}`}
            onError={(event) => {
              event.currentTarget.style.display = 'none';
            }}
          />
        ) : null
      )}
      {count > 1 ? (
        <>
          <button
            type="button"
            className="tv-browse-card__nav tv-browse-card__nav--prev lux-flat"
            aria-label={`Previous photo of ${title}`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onConsumedClick?.();
              go(index - 1);
            }}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            className="tv-browse-card__nav tv-browse-card__nav--next lux-flat"
            aria-label={`Next photo of ${title}`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onConsumedClick?.();
              go(index + 1);
            }}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
          <div className="tv-browse-card__dots" aria-hidden>
            {photos.map((_, photoIndex) => (
              <span
                key={photoIndex}
                className={`tv-browse-card__dot${photoIndex === index ? ' is-active' : ''}`}
              />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
