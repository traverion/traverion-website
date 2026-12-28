import { formatPartnerInboxUnreadBadge } from '../../lib/partner-inbox-unread';

type Props = {
  count: number;
  compact?: boolean;
};

/** Red unread conversation count. Hidden at zero. */
export default function PartnerInboxUnreadBadge({ count, compact }: Props) {
  const label = formatPartnerInboxUnreadBadge(count);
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
