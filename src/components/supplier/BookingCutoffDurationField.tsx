import { useEffect, useState } from 'react';
import PartnerSelect from './PartnerSelect';
import {
  BOOKING_CUTOFF_CHOICES,
  LATE_BOOKING_CUTOFF_CHOICES,
  bookingCutoffExplanation,
  cutoffAmountOptions,
  cutoffSelectionFromHours,
  hoursFromCutoffSelection,
  lateBookingCutoffExplanation,
  lateCutoffMoreRestrictive,
  type BookingCutoffChoice,
  type BookingCutoffUnit,
} from '../../lib/booking-cutoff-duration';
import { resolveLastMinuteCutoffHours, type LastMinuteUntil } from '../../lib/last-minute-booking';
import { normalizeBookingCutoffHours } from '../../lib/tour-departure-cutoff';

type Props = {
  id: string;
  /** Stored hours. Empty means this option still inherits the listing cutoff until the supplier picks a rule. */
  hours?: number;
  listingHours?: number;
  lastMinuteEnabled?: boolean;
  lastMinuteUntil?: LastMinuteUntil | null;
  lastMinuteCutoffHours?: number | null;
  onChange: (hours: number) => void;
  onLastMinuteChange: (enabled: boolean, cutoffHours: number) => void;
};

function choiceFromHours(hours: number): BookingCutoffChoice {
  if (hours <= 0) return 'none';
  return cutoffSelectionFromHours(hours)?.unit ?? 'hours';
}

function CutoffSelectors({
  id,
  hours,
  choices,
  onChange,
}: {
  id: string;
  hours: number;
  choices: { value: BookingCutoffChoice; label: string }[];
  onChange: (hours: number) => void;
}) {
  const selection = hours > 0 ? cutoffSelectionFromHours(hours) : null;
  const [pendingUnit, setPendingUnit] = useState<BookingCutoffUnit | null>(null);

  useEffect(() => {
    setPendingUnit(null);
  }, [hours]);

  const choice: BookingCutoffChoice = pendingUnit ?? choiceFromHours(hours);
  const unit = choice === 'none' ? 'hours' : choice;
  const defaultAmount = unit === 'minutes' ? 5 : 1;
  const amountValue =
    pendingUnit && pendingUnit !== selection?.unit
      ? String(defaultAmount)
      : selection
        ? String(selection.amount)
        : String(defaultAmount);

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <PartnerSelect
        id={`${id}-unit`}
        aria-label="Cutoff unit"
        searchable={false}
        value={choice}
        options={choices}
        onChange={(next) => {
          const nextChoice = next as BookingCutoffChoice;
          if (nextChoice === 'none') {
            setPendingUnit(null);
            onChange(0);
            return;
          }
          if (selection && selection.unit === nextChoice) {
            setPendingUnit(null);
            return;
          }
          setPendingUnit(nextChoice);
          onChange(hoursFromCutoffSelection(nextChoice, nextChoice === 'minutes' ? 5 : 1));
        }}
      />
      {choice !== 'none' ? (
        <PartnerSelect
          id={`${id}-amount`}
          aria-label="Cutoff amount"
          searchable={false}
          value={amountValue}
          options={cutoffAmountOptions(unit, hours > 0 ? hours : hoursFromCutoffSelection(unit, 1))}
          onChange={(next) => {
            const amount = Number(next);
            if (!Number.isFinite(amount) || amount <= 0) return;
            onChange(hoursFromCutoffSelection(unit, amount));
          }}
        />
      ) : null}
    </div>
  );
}

export default function BookingCutoffDurationField({
  id,
  hours,
  listingHours = 0,
  lastMinuteEnabled = false,
  lastMinuteUntil,
  lastMinuteCutoffHours,
  onChange,
  onLastMinuteChange,
}: Props) {
  const stored = typeof hours === 'number' ? normalizeBookingCutoffHours(hours) : null;
  const inherited = stored != null ? stored : normalizeBookingCutoffHours(listingHours);
  const lateHours = resolveLastMinuteCutoffHours({ lastMinuteCutoffHours, lastMinuteUntil });
  const lateInvalid = lastMinuteEnabled && lateCutoffMoreRestrictive(inherited, lateHours);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-[13px] font-semibold text-ink">Booking cutoff</p>
        <CutoffSelectors
          id={id}
          hours={inherited}
          choices={BOOKING_CUTOFF_CHOICES}
          onChange={onChange}
        />
        <p className="text-[12px] leading-snug text-ink-muted">{bookingCutoffExplanation(inherited)}</p>
      </div>

      <div className="space-y-2 border-t border-black/[0.06] pt-3">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            id={`${id}-last-minute`}
            type="checkbox"
            checked={lastMinuteEnabled}
            onChange={(e) => onLastMinuteChange(e.target.checked, e.target.checked ? Math.min(lateHours, inherited) : 0)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-black/35 text-finland focus:ring-finland"
          />
          <span>
            <span className="block text-[13px] font-semibold text-ink">
              Allow later bookings for confirmed departures
            </span>
            <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
              When enabled, a departure that already has a confirmed booking stays open after the
              standard cutoff if seats remain and the late booking cutoff has not passed.
            </span>
          </span>
        </label>
        {lastMinuteEnabled ? (
          <div className="space-y-2 pl-6">
            <p className="text-[13px] font-semibold text-ink">Late booking cutoff</p>
            <CutoffSelectors
              id={`${id}-late`}
              hours={lateHours}
              choices={LATE_BOOKING_CUTOFF_CHOICES}
              onChange={(next) => onLastMinuteChange(true, next)}
            />
            <p className="text-[12px] leading-snug text-ink-muted">{lateBookingCutoffExplanation(lateHours)}</p>
            {lateInvalid ? (
              <p className="text-[12px] leading-snug text-amber-900" role="alert">
                The late booking cutoff cannot close earlier than the standard cutoff.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
