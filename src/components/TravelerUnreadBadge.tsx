import { formatTravelerUnreadBadge } from '../lib/traveler-booking-unread';

type Props = {
  count: number;
};

/** Red unread message count. Hidden at zero. */
export default function TravelerUnreadBadge({ count }: Props) {
  const label = formatTravelerUnreadBadge(count);
  if (!label) return null;
  return (
    <span
      className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10px] font-bold leading-none text-white"
      aria-hidden
    >
      {label}
    </span>
  );
}
