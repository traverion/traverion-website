import { Star } from 'lucide-react';
import { isSupabaseListingId } from '../lib/discount-display';
import { SHOW_SEED_LISTINGS } from '../data/listings';
import type { TourPackage } from '../types/tour';

type TourRatingFields = Pick<TourPackage, 'id' | 'rating' | 'reviews'>;

type Props = {
  tour: TourRatingFields;
  /**
   * When set for a Supabase listing, overrides listing row defaults for display.
   * `undefined` = not loaded / load failed (Phase 1097: do not invent “No reviews yet”).
   * `{ count: 0 }` = loaded and truly empty.
   */
  aggregate?: { rating: number; count: number } | undefined;
  /** Slightly smaller text for compact grids */
  compact?: boolean;
};

/**
 * Honest ratings on cards: show a score only when genuine reviews exist.
 * Empty, loading, and zero-review listings omit the rating row entirely.
 */
export function ListingCardRating({ tour, aggregate, compact }: Props) {
  const isDb = isSupabaseListingId(tour.id);
  const hasReal = Boolean(aggregate && aggregate.count > 0 && aggregate.rating > 0);
  const showSeedRating = Boolean(
    SHOW_SEED_LISTINGS && !isDb && !aggregate && tour.reviews > 0 && tour.rating > 0
  );
  const textSize = compact ? 'text-[0.8125rem]' : 'text-sm';

  if (!hasReal && !showSeedRating) return null;

  const rating = hasReal ? aggregate!.rating : tour.rating;
  const count = hasReal ? aggregate!.count : tour.reviews;

  return (
    <div
      className={`flex items-center font-medium ${textSize} text-ink`}
      aria-label={`${rating} out of 5 from ${count} review${count === 1 ? '' : 's'}`}
    >
      <Star
        className={`mr-0.5 fill-[var(--tv-star,#C9A227)] text-[var(--tv-star,#C9A227)] ${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'}`}
      />
      <strong className="font-semibold text-ink">{rating}</strong>
      <span className="ml-1 font-normal text-ink-muted">({count})</span>
    </div>
  );
}
