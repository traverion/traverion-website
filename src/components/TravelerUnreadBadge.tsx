import { formatTravelerUnreadBadge } from '../lib/traveler-booking-unread';

type Props = {
  count: number;
  overlay?: boolean;
};

/** Red unread message count. Hidden at zero. */
export default function TravelerUnreadBadge({ count, overlay }: Props) {
  const label = formatTravelerUnreadBadge(count);
  if (!label) return null;
  return (
    <span
      className={
        overlay
          ? 'absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white'
          : 'inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10px] font-bold leading-none text-white'
      }
      aria-hidden
    >
      {label}
    </span>
  );
}
