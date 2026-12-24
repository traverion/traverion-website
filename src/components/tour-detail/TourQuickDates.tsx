import type { TourQuickDate } from '../../lib/tour-quick-dates';

type Props = {
  dates: TourQuickDate[];
  selected: string;
  loading?: boolean;
  error?: string | null;
  onSelect: (iso: string) => void;
  onOpenCalendar: () => void;
  onRetry?: () => void;
};

export default function TourQuickDates({
  dates,
  selected,
  loading = false,
  error = null,
  onSelect,
  onOpenCalendar,
  onRetry,
}: Props) {
  return (
    <div className="tv-tour-quick-dates">
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <p className="tv-booking-label text-sm tracking-tight">Date</p>
        <button
          type="button"
          className="text-sm font-semibold text-[#0758CB] hover:underline"
          onClick={onOpenCalendar}
        >
          Full calendar
        </button>
      </div>
      {loading ? (
        <p className="text-sm text-ink-muted">Checking dates…</p>
      ) : error ? (
        <p className="text-sm text-ink-muted">
          {error}{' '}
          {onRetry ? (
            <button type="button" className="font-semibold text-[#0758CB] hover:underline" onClick={onRetry}>
              Try again
            </button>
          ) : null}
        </p>
      ) : dates.length === 0 ? (
        <p className="text-sm text-ink-muted">No upcoming dates are open. Open the calendar to review later months.</p>
      ) : (
        <div className="tv-tour-quick-dates__row" role="listbox" aria-label="Upcoming dates">
          {dates.map((date) => {
            const isSelected = selected === date.iso;
            return (
              <button
                key={date.iso}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`tv-tour-quick-date${isSelected ? ' is-selected' : ''}`}
                onClick={() => onSelect(date.iso)}
              >
                <span className="tv-tour-quick-date__weekday">{date.weekday}</span>
                <span className="tv-tour-quick-date__day">{date.dayLabel}</span>
                {date.priceLabel ? (
                  <span className="tv-tour-quick-date__price">{date.priceLabel}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
