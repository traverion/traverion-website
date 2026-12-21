import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isUsableDestinationImage } from '../lib/destinationCover';

const MIN_COVER_EDGE = 240;

type Props = {
  src: string;
  alt?: string;
  fallbacks?: Array<string | null | undefined>;
  className?: string;
  loading?: 'eager' | 'lazy';
  fetchPriority?: 'high' | 'low' | 'auto';
  label?: string;
};

/** Destination cover with listing-photo fallbacks and a branded last resort. */
export function DestinationCoverImage({
  src,
  alt = '',
  fallbacks = [],
  className = '',
  loading = 'lazy',
  fetchPriority = 'low',
  label = '',
}: Props) {
  const candidates = useMemo(() => {
    const next: string[] = [];
    for (const raw of [src, ...fallbacks]) {
      if (!isUsableDestinationImage(raw)) continue;
      const url = raw.trim();
      if (!next.includes(url)) next.push(url);
    }
    return next;
  }, [src, fallbacks]);
  const candidateKey = candidates.join('|');
  const [index, setIndex] = useState(0);
  const [rejectedTiny, setRejectedTiny] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setIndex(0);
    setRejectedTiny(false);
  }, [candidateKey]);

  const advanceOrReject = useCallback(() => {
    setIndex((value) => {
      if (value < candidates.length - 1) return value + 1;
      setRejectedTiny(true);
      return value;
    });
  }, [candidates.length]);

  const current = rejectedTiny ? null : candidates[Math.min(index, Math.max(candidates.length - 1, 0))];

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !current) return;
    const rejectIfTiny = () => {
      if (img.naturalWidth > 0 && img.naturalWidth < MIN_COVER_EDGE) advanceOrReject();
    };
    if (img.complete) rejectIfTiny();
    else img.addEventListener('load', rejectIfTiny);
    return () => img.removeEventListener('load', rejectIfTiny);
  }, [current, advanceOrReject]);

  if (!current) {
    return (
      <span className={`tv-dest-fallback ${className}`.trim()} aria-hidden>
        {label ? <span className="tv-dest-fallback__mark">{label.slice(0, 1)}</span> : null}
      </span>
    );
  }

  return (
    <img
      ref={imgRef}
      src={current}
      alt={alt}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      width={1600}
      height={1000}
      className={className}
      onError={advanceOrReject}
    />
  );
}
