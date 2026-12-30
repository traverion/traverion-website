import StarRatingDisplay from '../StarRatingDisplay';
import { reviewHasWrittenFeedback } from '../../lib/review-feedback';

export type BookingGuestReview = {
  id: string;
  rating: number;
  title: string | null;
  comment: string;
  created_at: string;
  reply_text?: string | null;
};

function formatReviewDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function BookingGuestReviewSection({
  review,
  canReply,
  onViewReview,
  onReplyToReview,
}: {
  review: BookingGuestReview;
  canReply: boolean;
  onViewReview: () => void;
  onReplyToReview: () => void;
}) {
  const written = reviewHasWrittenFeedback(review);
  const reply = (review.reply_text ?? '').trim();
  return (
    <section className="tour-ops-detail__section" aria-label="Guest review">
      <h2 className="tour-ops-detail__heading">Guest review</h2>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <StarRatingDisplay rating={Number(review.rating) || 0} size={13} />
        <span className="text-[12px] font-semibold tabular-nums text-[#18181b]">{review.rating}/5</span>
        <span className="text-[12px] text-[#a1a1aa]">{formatReviewDate(review.created_at)}</span>
      </div>
      {review.title ? (
        <p className="mt-2 text-[13px] font-semibold text-[#18181b]">{review.title}</p>
      ) : null}
      {written ? (
        <p className="mt-1 text-[13px] leading-snug text-[#3f3f46] whitespace-pre-wrap break-words">
          {review.comment}
        </p>
      ) : (
        <p className="mt-2 text-[12px] italic text-[#a1a1aa]">Rating only</p>
      )}
      {reply ? (
        <div className="mt-2 rounded-lg bg-[rgba(7,59,131,0.04)] px-3 py-2">
          <p className="text-xs font-semibold text-[#073b83]">Your response</p>
          <p className="mt-1 text-[12.5px] leading-snug text-[#18181b] whitespace-pre-wrap break-words">{reply}</p>
        </div>
      ) : null}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
        <button
          type="button"
          className="text-[12.5px] font-semibold text-[#073b83]"
          onClick={onViewReview}
        >
          View review
        </button>
        {canReply && !reply ? (
          <button
            type="button"
            className="text-[12.5px] font-semibold text-[#073b83]"
            onClick={onReplyToReview}
          >
            Reply to review
          </button>
        ) : null}
      </div>
    </section>
  );
}
