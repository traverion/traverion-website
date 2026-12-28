import { ChevronRight } from 'lucide-react';
import {
  partnerHomeBookedCapacityLabel,
  partnerHomeOccupancyRatio,
  type PartnerHomeDepartureCapacity,
} from '../../lib/partner-home-capacity';

export type PartnerHomeScheduleGuest = {
  id: string;
  name: string;
  detail: string;
};

type Props = {
  timeLabel: string;
  dateLabel?: string | null;
  kindLabel: string;
  title: string;
  optionLabel?: string | null;
  meetLabel?: string | null;
  bookingCountLabel: string;
  participantLabel: string;
  capacity: PartnerHomeDepartureCapacity;
  pickupMissing?: boolean;
  expanded?: boolean;
  guests?: PartnerHomeScheduleGuest[];
  onOpen: () => void;
  onOpenGuest?: (guestId: string) => void;
};

export default function PartnerHomeScheduleGroupRow({
  timeLabel,
  dateLabel,
  kindLabel,
  title,
  optionLabel,
  meetLabel,
  bookingCountLabel,
  participantLabel,
  capacity,
  pickupMissing,
  expanded,
  guests,
  onOpen,
  onOpenGuest,
}: Props) {
  const capacityLabel = partnerHomeBookedCapacityLabel(capacity);
  const ratio = partnerHomeOccupancyRatio(capacity);
  const showGuests = Boolean(expanded && guests && guests.length > 1);

  return (
    <li className="partner-home__sched-item">
      <button
        type="button"
        onClick={onOpen}
        className="partner-home__sched-row lux-flat"
        aria-expanded={guests && guests.length > 1 ? Boolean(expanded) : undefined}
      >
        <span className="partner-home__sched-when">
          <span className="partner-home__sched-time">{timeLabel}</span>
          {dateLabel ? <span className="partner-home__sched-date">{dateLabel}</span> : null}
          <span className="partner-home__sched-kind">{kindLabel}</span>
        </span>
        <span className="partner-home__sched-main">
          <span className="partner-home__sched-title" title={title}>
            {title}
          </span>
          {optionLabel ? (
            <span className="partner-home__sched-option" title={optionLabel}>
              {optionLabel}
            </span>
          ) : null}
          {meetLabel ? (
            <span className="partner-home__sched-meet" title={meetLabel}>
              {meetLabel}
            </span>
          ) : null}
          {pickupMissing ? (
            <span className="partner-home__sched-flag">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
              Pickup details missing
            </span>
          ) : null}
        </span>
        <span className="partner-home__sched-load">
          <span className="partner-home__sched-bookings">{bookingCountLabel}</span>
          <span className="partner-home__sched-pax">{participantLabel}</span>
        </span>
        <span className="partner-home__sched-cap">
          <span
            className={`partner-home__sched-cap-label${
              capacity.status === 'full' ? ' partner-home__sched-cap-label--full' : ''
            }`}
          >
            {capacityLabel}
          </span>
          {ratio != null ? (
            <span className="partner-home__sched-bar" aria-hidden>
              <span
                className={`partner-home__sched-bar-fill${
                  capacity.status === 'full' ? ' partner-home__sched-bar-fill--full' : ''
                }`}
                style={{ width: `${Math.round(ratio * 100)}%` }}
              />
            </span>
          ) : null}
        </span>
        <ChevronRight
          className={`partner-home__sched-chevron${showGuests ? ' partner-home__sched-chevron--open' : ''}`}
          aria-hidden
        />
      </button>
      {showGuests ? (
        <ul className="partner-home__sched-guests">
          {guests!.map((guest) => (
            <li key={guest.id}>
              <button
                type="button"
                className="partner-home__sched-guest lux-flat"
                onClick={() => onOpenGuest?.(guest.id)}
              >
                <span className="partner-home__sched-guest-name">{guest.name}</span>
                <span className="partner-home__sched-guest-detail">{guest.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
