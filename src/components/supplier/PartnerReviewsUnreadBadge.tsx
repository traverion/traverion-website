import { formatPartnerReviewsUnreadBadge } from '../../lib/partner-reviews-unread';

type Props = {
  count: number;
  compact?: boolean;
};

/** Unread review count. Hidden at zero. Matches Inbox badge treatment. */
export default function PartnerReviewsUnreadBadge({ count, compact }: Props) {
  const label = formatPartnerReviewsUnreadBadge(count);
  if (!label) return null;
  return (
    <span
      className={
        compact
          ? 'absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10px] font-bold leading-none text-white'
          : 'ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10px] font-bold leading-none text-white'
      }
      aria-hidden
    >
      {label}
    </span>
  );
}
