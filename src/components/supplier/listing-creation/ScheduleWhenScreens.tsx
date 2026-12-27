import { Plus, Trash2 } from 'lucide-react';
import type { ListingBookingOption, ListingOptionSchedule } from '../../../types/listingExtras';
import { TraverionSingleDateField } from '../../calendar/TraverionSingleDateField';
import { localYmd } from '../../../lib/local-ymd';
import {
  sanitizeWeekdayStartTimes,
  scheduleTimesOnWeekday,
  syncScheduleDeparturesFromWeekdayTimes,
} from '../../../lib/listing-option-schedules';

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const WEEKDAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

function weekdayTimesFromSchedule(schedule: ListingOptionSchedule, startMode?: ListingBookingOption['startMode']): string[][] {
  if (schedule.weekdayStartTimes) {
    return sanitizeWeekdayStartTimes(schedule.weekdayStartTimes, { sort: false });
  }
  return WEEKDAY_LABELS.map((_, i) => scheduleTimesOnWeekday(schedule, i, startMode));
}

export function ScheduleDetailsScreen({
  schedule,
  hasEndingDate,
  onHasEndingDateChange,
  onChange,
}: {
  schedule: ListingOptionSchedule;
  hasEndingDate: boolean;
  onHasEndingDateChange: (on: boolean) => void;
  onChange: (patch: Partial<ListingOptionSchedule>) => void;
}) {
  return (
    <div id="supplier-schedule-field-from" className="w-full max-w-xl space-y-6">
      <div>
        <label htmlFor="supplier-schedule-name" className="mb-1 block text-[13px] font-semibold text-ink">
          Schedule name
        </label>
        <input
          id="supplier-schedule-name"
          type="text"
          value={schedule.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className="tv-input w-full font-medium"
          placeholder="e.g. Winter evenings"
        />
        <p className="mt-1.5 text-[12px] leading-snug text-ink-muted">Shown to customers when they book.</p>
      </div>

      <div>
        <label htmlFor="booking-option-date-from" className="mb-1 block text-[13px] font-semibold text-ink">
          Starting date
        </label>
        <div className="tv-input !flex !min-h-11 !items-center !px-3 !py-1.5">
          <TraverionSingleDateField
            id="booking-option-date-from"
            label=""
            value={schedule.availabilityDateFrom}
            minIso={localYmd()}
            placeholder="Select a date"
            onChange={(iso) => onChange({ availabilityDateFrom: iso })}
            className="w-full [&_button]:h-8 [&_button]:text-[14px] [&_button]:font-medium"
          />
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 touch-manipulation">
          <input
            type="checkbox"
            checked={hasEndingDate}
            onChange={(e) => {
              const on = e.target.checked;
              onHasEndingDateChange(on);
              if (!on) onChange({ availabilityDateTo: '' });
            }}
            className="h-4 w-4 shrink-0 rounded border-black/35 text-finland focus:ring-finland"
          />
          <span className="text-[13px] font-semibold text-ink">Set an ending date</span>
        </label>
        {hasEndingDate ? (
          <div>
            <label htmlFor="booking-option-date-to" className="mb-1 block text-[13px] font-semibold text-ink">
              Ending date
            </label>
            <div className="tv-input !flex !min-h-11 !items-center !px-3 !py-1.5">
              <TraverionSingleDateField
                id="booking-option-date-to"
                label=""
                value={schedule.availabilityDateTo}
                minIso={
                  schedule.availabilityDateFrom.trim() && /^\d{4}-\d{2}-\d{2}$/.test(schedule.availabilityDateFrom)
                    ? schedule.availabilityDateFrom
                    : localYmd()
                }
                placeholder="Select a date"
                onChange={(iso) => onChange({ availabilityDateTo: iso })}
                className="w-full [&_button]:h-8 [&_button]:text-[14px] [&_button]:font-medium"
              />
            </div>
          </div>
        ) : (
          <p className="text-[12px] leading-snug text-ink-muted">Optional — leave off for an ongoing schedule.</p>
        )}
      </div>
    </div>
  );
}

export function ScheduleOperatingDaysScreen({
  schedule,
  startMode,
  attempted,
  onChange,
}: {
  schedule: ListingOptionSchedule;
  startMode?: ListingBookingOption['startMode'];
  attempted: boolean;
  onChange: (patch: Partial<ListingOptionSchedule>) => void;
}) {
  const flexible = startMode === 'flexible';
  const weekdayTimes = weekdayTimesFromSchedule(schedule, startMode);

  const commitTimes = (next: string[][]) => {
    onChange(syncScheduleDeparturesFromWeekdayTimes(next, { sort: true }));
  };

  const setDayOpen = (day: number, open: boolean) => {
    if (flexible) {
      const weekdays = [...schedule.weekdays];
      weekdays[day] = open;
      onChange({ weekdays });
      return;
    }
    const next = weekdayTimes.map((times) => [...times]);
    next[day] = open ? (next[day].length > 0 ? next[day] : ['09:00']) : [];
    commitTimes(next);
  };

  const applyPreset = (preset: 'all' | 'weekdays' | 'weekends') => {
    const open = WEEKDAY_LABELS.map((_, i) =>
      preset === 'all' ? true : preset === 'weekdays' ? i < 5 : i >= 5
    );
    if (flexible) {
      onChange({ weekdays: open });
      return;
    }
    const shared = weekdayTimes.find((times) => times.some((t) => t.trim())) ?? ['09:00'];
    const next = open.map((isOpen, i) => (isOpen ? (weekdayTimes[i].length > 0 ? weekdayTimes[i] : [...shared]) : []));
    commitTimes(next);
  };

  const applyTimesToOpenDays = (sourceDay: number) => {
    const source = weekdayTimes[sourceDay] ?? [];
    if (source.length === 0) return;
    const next = weekdayTimes.map((times, i) => (schedule.weekdays[i] || times.length > 0 ? [...source] : []));
    commitTimes(next);
  };

  const applyTimesToAllDays = (sourceDay: number) => {
    const source = weekdayTimes[sourceDay] ?? [];
    if (source.length === 0) return;
    commitTimes(WEEKDAY_LABELS.map(() => [...source]));
  };

  const addDayTime = (day: number) => {
    const next = weekdayTimes.map((row) => [...row]);
    const last = next[day][next[day].length - 1] || '09:00';
    const [hRaw, mRaw] = last.split(':');
    let hour = Number(hRaw);
    const minute = Number(mRaw);
    if (!Number.isFinite(hour)) hour = 9;
    const minuteStr = String(Number.isFinite(minute) ? minute : 0).padStart(2, '0');
    let candidate = '';
    for (let step = 1; step <= 24; step++) {
      const h = (hour + step) % 24;
      candidate = `${String(h).padStart(2, '0')}:${minuteStr}`;
      if (!next[day].includes(candidate)) break;
    }
    next[day] = [...next[day], candidate || '10:00'];
    commitTimes(next);
  };

  return (
    <div id="supplier-schedule-field-days" className="w-full space-y-5">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="lc-choice min-h-10 rounded-full px-3 text-[12.5px] font-semibold" onClick={() => applyPreset('all')}>
          Select all days
        </button>
        <button type="button" className="lc-choice min-h-10 rounded-full px-3 text-[12.5px] font-semibold" onClick={() => applyPreset('weekdays')}>
          Select weekdays
        </button>
        <button type="button" className="lc-choice min-h-10 rounded-full px-3 text-[12.5px] font-semibold" onClick={() => applyPreset('weekends')}>
          Select weekends
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {WEEKDAY_LABELS.map((label, day) => {
          const open = flexible ? Boolean(schedule.weekdays[day]) : (weekdayTimes[day] ?? []).length > 0;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setDayOpen(day, !open)}
              className={`lc-choice min-h-[44px] min-w-[2.75rem] rounded-full px-2.5 text-xs font-semibold ${
                open ? 'lc-choice--selected' : ''
              }`}
              aria-pressed={open}
            >
              {label}
            </button>
          );
        })}
      </div>

      {flexible ? (
        <div className="space-y-2">
          {WEEKDAY_FULL.map((label, day) => {
            const open = Boolean(schedule.weekdays[day]);
            return (
              <div
                key={label}
                className={`flex items-center justify-between rounded-lg border border-[#E5E7EB] px-3 py-2.5 ${
                  open ? 'bg-white' : 'bg-[#F5F6F8]/70'
                }`}
              >
                <p className="text-[13px] font-semibold text-ink">{label}</p>
                <p className="text-[12px] text-ink-muted">{open ? 'Flexible hours' : 'Closed'}</p>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
          {WEEKDAY_FULL.map((label, day) => {
            const times = weekdayTimes[day] ?? [];
            const open = times.length > 0;
            return (
              <div
                key={label}
                className={`flex flex-col gap-2 border-b border-[#E5E7EB] px-3 py-3 last:border-b-0 ${
                  open ? 'bg-white' : 'bg-[#F5F6F8]/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-semibold text-ink">{label}</p>
                  <p className="text-[12px] text-ink-muted">{open ? 'Open' : 'Closed'}</p>
                </div>
                {open ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {times.map((time, ti) => (
                      <div key={`${day}-${ti}`} className="flex items-center gap-0.5">
                        <input
                          type="time"
                          step={60}
                          value={time}
                          onChange={(e) => {
                            const next = weekdayTimes.map((row) => [...row]);
                            next[day][ti] = e.target.value;
                            onChange(syncScheduleDeparturesFromWeekdayTimes(next, { sort: false }));
                          }}
                          onBlur={() => commitTimes(weekdayTimes)}
                          className="schedule-time-input tv-input !min-h-9 w-[7.25rem] !rounded-lg !py-1.5 text-[13px] font-semibold tabular-nums"
                          aria-label={`${label} start time ${ti + 1}`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = weekdayTimes.map((row) => [...row]);
                            next[day] = next[day].filter((_, i) => i !== ti);
                            commitTimes(next);
                          }}
                          className="lux-flat inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-black/[0.05] hover:text-ink"
                          aria-label={`Remove ${label} time ${ti + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addDayTime(day)}
                      className="lux-flat inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-[12.5px] font-semibold text-finland hover:bg-finland/[0.06]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                      Add time
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDayOpen(day, true)}
                    className="lux-flat inline-flex min-h-9 w-fit items-center gap-1 rounded-md px-1.5 text-[12.5px] font-semibold text-finland hover:bg-finland/[0.06]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Add time
                  </button>
                )}
                {open ? (
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => applyTimesToOpenDays(day)}
                      className="lux-flat text-[12px] font-semibold text-finland hover:underline"
                    >
                      Use these times on open days
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimesToAllDays(day)}
                      className="lux-flat text-[12px] font-semibold text-finland hover:underline"
                    >
                      Use on all days
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {attempted && !flexible && weekdayTimes.every((times) => times.filter(Boolean).length === 0) ? (
        <p className="text-[12px] font-medium text-ink-muted" role="status">
          Add at least one start time on a day this schedule should run.
        </p>
      ) : null}
    </div>
  );
}
