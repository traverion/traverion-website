import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import type { ListingBookingOption } from '../types/listingExtras';
import { monthGrid } from '../lib/stay-calendar';
import { formatBookingDateDisplay } from '../lib/booking-flow';
import {
  formatTourDayAria,
  tourDayIsUnbookable,
  tourDayState,
  tourMonthAvailabilityNote,
  type TourDayAvailabilityReason,
} from '../lib/tour-calendar';
import { localYmd } from '../lib/local-ymd';
import { handleCalendarGridKeyDown } from '../lib/calendar-grid-keys';
import {
  TraverionCalendarDayButton,
  TraverionCalendarMonth,
  type TraverionCalendarDayVisual,
} from './calendar/TraverionCalendarMonth';

type Props = {
  id: string;
  label?: string;
  value: string;
  onChange: (iso: string) => void;
  options: ListingBookingOption[];
  todayIso?: string;
  hint?: string;
  soldOutDates?: ReadonlySet<string>;
  dayReasons?: ReadonlyMap<string, TourDayAvailabilityReason> | Record<string, TourDayAvailabilityReason>;
  /** inline keeps the month open. field opens it from the selected date. */
  presentation?: 'inline' | 'field';
  dayPriceLabels?: Record<string, string>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  calendarOpen?: boolean;
  onCalendarOpenChange?: (open: boolean) => void;
};

function reasonForDay(
  iso: string,
  dayReasons?: ReadonlyMap<string, TourDayAvailabilityReason> | Record<string, TourDayAvailabilityReason>
): TourDayAvailabilityReason | null {
  if (!dayReasons) return null;
  if (typeof (dayReasons as ReadonlyMap<string, TourDayAvailabilityReason>).get === 'function') {
    return (dayReasons as ReadonlyMap<string, TourDayAvailabilityReason>).get(iso) ?? null;
  }
  return (dayReasons as Record<string, TourDayAvailabilityReason>)[iso] ?? null;
}

function visualForTourState(state: ReturnType<typeof tourDayState>): TraverionCalendarDayVisual {
  switch (state) {
    case 'selected':
      return 'selected';
    case 'past':
    case 'closed':
    case 'season':
    case 'started':
    case 'cutoff':
    case 'full':
    case 'unavailable':
      return 'disabled';
    default:
      return 'default';
  }
}

export default function TourDatePicker({
  id,
  label = 'Date',
  value,
  onChange,
  options,
  todayIso: todayProp,
  hint,
  soldOutDates,
  dayReasons,
  presentation = 'inline',
  dayPriceLabels,
  loading = false,
  error = null,
  onRetry,
  calendarOpen,
  onCalendarOpenChange,
}: Props) {
  const todayIso = todayProp ?? localYmd();
  const rootRef = useRef<HTMLDivElement>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = calendarOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    onCalendarOpenChange?.(next);
    if (calendarOpen === undefined) setUncontrolledOpen(next);
  };
  const start = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : todayIso;
  const [cursor, setCursor] = useState(() => {
    const [y, m] = start.split('-').map(Number);
    return { y, m: (m ?? 1) - 1 };
  });
  const [focusIso, setFocusIso] = useState(start);

  const cells = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor.y, cursor.m]);
  const monthStates = useMemo(
    () =>
      cells
        .filter((iso): iso is string => Boolean(iso))
        .map((iso) =>
          tourDayState({
            iso,
            todayIso,
            selected: value,
            options,
            soldOut: soldOutDates?.has(iso),
            reason: reasonForDay(iso, dayReasons),
          })
        ),
    [cells, todayIso, value, options, soldOutDates, dayReasons]
  );
  const monthNote = useMemo(() => tourMonthAvailabilityNote(monthStates), [monthStates]);

  useEffect(() => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    const [y, m] = value.split('-').map(Number);
    setCursor({ y, m: (m ?? 1) - 1 });
    setFocusIso(value);
  }, [value]);

  useEffect(() => {
    if (presentation !== 'field' || !open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, presentation]);

  const shift = (delta: number) => {
    setCursor((c) => {
      const d = new Date(Date.UTC(c.y, c.m + delta, 1));
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
    });
  };

  const dayBlocked = (iso: string) => {
    const state = tourDayState({
      iso,
      todayIso,
      selected: value,
      options,
      soldOut: soldOutDates?.has(iso),
      reason: reasonForDay(iso, dayReasons),
    });
    return tourDayIsUnbookable(state);
  };

  const moveFocus = (iso: string) => {
    const [y, m] = iso.split('-').map(Number);
    if (y && m) setCursor({ y, m: m - 1 });
    setFocusIso(iso);
    window.requestAnimationFrame(() => {
      const el = rootRef.current?.querySelector(`[data-cal-day="${iso}"]`) as HTMLButtonElement | null;
      el?.focus();
    });
  };

  const month = (
      <div id={presentation === 'field' ? undefined : id} tabIndex={-1} className="outline-none focus-visible:ring-2 focus-visible:ring-finland/40 rounded-2xl">
        {loading ? <p className="mb-2 text-sm text-ink-muted">Checking dates…</p> : null}
        {error ? (
          <p className="mb-2 text-sm text-ink-muted">
            {error}{' '}
            {onRetry ? (
              <button type="button" className="font-semibold text-[#0758CB] hover:underline" onClick={onRetry}>
                Try again
              </button>
            ) : null}
          </p>
        ) : null}
        <TraverionCalendarMonth
          year={cursor.y}
          month0={cursor.m}
          onPrevMonth={() => shift(-1)}
          onNextMonth={() => shift(1)}
          labelledBy={`${id}-label`}
          onGridKeyDown={(event) => handleCalendarGridKeyDown(event, moveFocus, dayBlocked)}
          footer={
            <>
              <p>
                {value.trim()
                  ? `Selected · ${formatBookingDateDisplay(value)}`
                  : 'Open days can be booked. Faded days are unavailable.'}
              </p>
              {monthNote ? <p className="mt-1 text-ink-muted">{monthNote}</p> : null}
            </>
          }
        >
          {cells.map((iso, i) => {
            if (!iso) return <span key={`e-${i}`} />;
            const state = tourDayState({
              iso,
              todayIso,
              selected: value,
              options,
              soldOut: soldOutDates?.has(iso),
              reason: reasonForDay(iso, dayReasons),
            });
            const disabled = tourDayIsUnbookable(state);
            const tabIso = focusIso || value || todayIso;
            return (
              <TraverionCalendarDayButton
                key={iso}
                iso={iso}
                visual={visualForTourState(state)}
                disabled={disabled}
                today={iso === todayIso}
                tabIndex={iso === tabIso && !disabled ? 0 : -1}
                priceLabel={disabled ? null : dayPriceLabels?.[iso] ?? null}
                ariaLabel={formatTourDayAria(iso, state)}
                ariaPressed={state === 'selected'}
                onSelect={(next) => {
                  onChange(next);
                  if (presentation === 'field') setOpen(false);
                }}
              />
            );
          })}
        </TraverionCalendarMonth>
      </div>
  );

  if (presentation === 'field') {
    return (
      <div ref={rootRef} className="relative">
        <label htmlFor={id} id={`${id}-label`} className="tv-booking-label mb-1.5 block text-sm tracking-tight">
          {label}
        </label>
        <button
          id={id}
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen(!open)}
          className="tv-booking-field relative flex w-full min-h-11 items-center justify-between gap-3 px-3.5 text-left"
        >
          <span className={value.trim() ? 'font-medium text-ink' : 'text-ink-faint'}>
            {value.trim() ? formatBookingDateDisplay(value) : 'Select a date'}
          </span>
          <Calendar className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden />
        </button>
        {open ? (
          <div className="absolute z-30 mt-2 w-full max-w-md rounded-xl border border-black/10 bg-white p-3 shadow-lg">
            {month}
          </div>
        ) : null}
        {hint ? <p className="mt-1 text-xs text-ink-faint">{hint}</p> : null}
      </div>
    );
  }

  return (
    <div ref={rootRef}>
      <p id={`${id}-label`} className="mb-1.5 block text-sm font-medium tracking-tight text-ink">
        {label}
      </p>
      {month}
      {hint ? <p className="mt-1 text-xs text-ink-faint">{hint}</p> : null}
    </div>
  );
}
