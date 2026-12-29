import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  clampDobDay,
  daysInMonth,
  formatDobNumeric,
  formatIsoDob,
  latestDobMeetingMinAge,
  maskDobInput,
  maxSelectableDob,
  minSelectableDob,
  parseDobNumeric,
  parseIsoDob,
  DOB_MIN_AGE_YEARS,
  type IsoDobParts,
} from '../../lib/date-of-birth';
import { computeDateFieldPopover } from '../../lib/anchored-popover';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

type MenuOption = { value: string; label: string };

function DobMenu({
  label,
  value,
  options,
  variant,
  open,
  onOpenChange,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly MenuOption[];
  variant: 'month' | 'year';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (value: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = options.find((option) => option.value === value) ?? null;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || rootRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    if (!open || !listRef.current) return;
    const current = listRef.current.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!current) return;
    const list = listRef.current;
    const rows = [...list.querySelectorAll('li')];
    const index = rows.findIndex((row) => row.contains(current));
    const row = rows[index];
    if (!row || index < 0) return;
    const rowHeight = row.getBoundingClientRect().height;
    if (rowHeight <= 0) return;
    const visible = Math.max(1, Math.round(list.clientHeight / rowHeight));
    const start = Math.max(0, Math.min(index - Math.floor((visible - 1) / 2), rows.length - visible));
    list.scrollTop = start * rowHeight;
  }, [open]);

  return (
    <div ref={rootRef} className={`tv-dob-menu tv-dob-menu--${variant}`}>
      <button
        type="button"
        className="tv-dob-menu__trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => onOpenChange(!open)}
      >
        <span>{selected?.label ?? label}</span>
        <ChevronDown className="tv-dob-menu__chevron" aria-hidden />
      </button>
      {open ? (
        <ul ref={listRef} id={listId} className="tv-dob-menu__list" role="listbox" aria-label={label}>
          {options.map((option) => {
            const isSelected = option.value === value;
            return (
              <li key={option.value} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={isSelected ? 'is-selected' : undefined}
                  onClick={() => {
                    onChange(option.value);
                    onOpenChange(false);
                  }}
                >
                  {option.label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

type Props = {
  value: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  className?: string;
  minAge?: number;
};

function toViewMonth(parts: IsoDobParts | null): { year: number; month: number } {
  if (parts) return { year: parts.year, month: parts.month };
  const latest = latestDobMeetingMinAge();
  return { year: latest.year, month: latest.month };
}

function isBefore(a: IsoDobParts, b: IsoDobParts): boolean {
  if (a.year !== b.year) return a.year < b.year;
  if (a.month !== b.month) return a.month < b.month;
  return a.day < b.day;
}

function isAfter(a: IsoDobParts, b: IsoDobParts): boolean {
  if (a.year !== b.year) return a.year > b.year;
  if (a.month !== b.month) return a.month > b.month;
  return a.day > b.day;
}

function entryKey(id?: string): string | null {
  return id ? `traverion.dob-entry.${id}` : null;
}

function readEntry(id?: string): string {
  const key = entryKey(id);
  if (!key || typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeEntry(id: string | undefined, text: string) {
  const key = entryKey(id);
  if (!key || typeof window === 'undefined') return;
  try {
    if (!text) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, text);
  } catch {
    // Private mode can block session storage. The date stays in this view.
  }
}

function footerInset(): number {
  const footer = document.querySelector('.listing-creation-footer');
  if (!(footer instanceof HTMLElement)) return 0;
  const rect = footer.getBoundingClientRect();
  if (rect.height < 8 || rect.top >= window.innerHeight) return 0;
  return Math.max(0, window.innerHeight - rect.top);
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    node = node.parentElement;
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null;
}

/**
 * Traverion date-of-birth field. Typed dates use DD/MM/YYYY.
 * The stored value remains ISO `YYYY-MM-DD`.
 */
export default function DateOfBirthPicker({
  value,
  onChange,
  disabled = false,
  required = false,
  id,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  className = '',
  minAge = DOB_MIN_AGE_YEARS,
}: Props) {
  const selected = parseIsoDob(value);
  const [text, setText] = useState(() => formatDobNumeric(value) || readEntry(id));
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<'month' | 'year' | null>(null);
  const [view, setView] = useState(() => toViewMonth(selected ?? parseDobNumeric(text)));
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);
  const panelId = useId();
  const [box, setBox] = useState<ReturnType<typeof computeDateFieldPopover> | null>(null);

  const minParts = useMemo(() => minSelectableDob(), []);
  const maxParts = useMemo(() => latestDobMeetingMinAge(minAge), [minAge]);
  const todayCap = useMemo(() => maxSelectableDob(), []);

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = maxParts.year; y >= minParts.year; y -= 1) list.push(y);
    return list;
  }, [maxParts.year, minParts.year]);

  const monthOptions = useMemo(
    () => MONTHS.map((label, index) => ({ value: String(index + 1), label })),
    []
  );
  const yearOptions = useMemo(
    () => years.map((year) => ({ value: String(year), label: String(year) })),
    [years]
  );

  const close = useCallback(() => {
    setMenu(null);
    setOpen(false);
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const reposition = useCallback(() => {
    const el = rootRef.current;
    if (!el || !open) return;
    const inset = footerInset();
    const footerTop = window.innerHeight - inset;
    let rect = el.getBoundingClientRect();
    const usable = 240;
    const space = footerTop - rect.bottom - 16;
    if (space < usable) {
      const scroller = scrollParent(el);
      if (scroller) {
        const remaining = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        const delta = Math.min(usable - space, remaining);
        if (delta > 1) {
          scroller.style.overflowAnchor = 'none';
          scroller.scrollTop += delta;
          rect = el.getBoundingClientRect();
        }
      }
    }
    setBox(
      computeDateFieldPopover({
        anchorRect: rect,
        viewportWidth: window.innerWidth,
        viewportHeight: footerTop,
        preferredWidth: Math.max(rect.width, 384),
      })
    );
  }, [open]);

  const canSelect = useCallback(
    (parts: IsoDobParts): boolean => {
      if (isBefore(parts, minParts)) return false;
      if (isAfter(parts, maxParts)) return false;
      if (isAfter(parts, todayCap)) return false;
      return true;
    },
    [minParts, maxParts, todayCap]
  );

  useEffect(() => {
    if (document.activeElement === inputRef.current) return;
    const next = formatDobNumeric(value);
    if (next) setText(next);
    else if (!readEntry(id)) setText('');
  }, [value, id]);

  useEffect(() => {
    if (!open) setMenu(null);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      openedRef.current = false;
      setBox(null);
      return;
    }
    if (!openedRef.current) {
      openedRef.current = true;
      const parts = parseIsoDob(value) ?? parseDobNumeric(text);
      if (parts && canSelect(parts)) setView({ year: parts.year, month: parts.month });
    }
    reposition();
  }, [open, reposition, value, text, canSelect]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.tv-dob-menu__list, .partner-select__menu')) return;
      e.preventDefault();
      close();
    };
    const onPointer = (e: globalThis.MouseEvent | globalThis.TouchEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (t instanceof Element && t.closest('.partner-select__menu')) return;
      if (rootRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      close();
    };
    const onResize = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('.tv-dob-menu__list, .tv-dob-picker__panel')) return;
      reposition();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer, { passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    const scroller = rootRef.current ? scrollParent(rootRef.current) : null;
    const observer = new ResizeObserver(() => reposition());
    if (scroller) observer.observe(scroller);
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, close, reposition]);

  const grid = useMemo(() => {
    const first = new Date(Date.UTC(view.year, view.month - 1, 1));
    const startOffset = (first.getUTCDay() + 6) % 7;
    const dim = daysInMonth(view.year, view.month);
    const cells: Array<IsoDobParts | null> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let d = 1; d <= dim; d += 1) cells.push({ year: view.year, month: view.month, day: d });
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [view.year, view.month]);

  const commit = (parts: IsoDobParts | null, display: string) => {
    setText(display);
    writeEntry(id, display);
    if (!parts || !canSelect(parts)) {
      if (value) onChange('');
      return;
    }
    const iso = formatIsoDob(parts);
    if (iso !== value) onChange(iso);
  };

  const onType = (raw: string) => {
    const display = maskDobInput(raw);
    if (display.length < 10) {
      commit(null, display);
      return;
    }
    commit(parseDobNumeric(display), display);
  };

  const shiftMonth = (delta: number) => {
    setView((current) => {
      let month = current.month + delta;
      let year = current.year;
      if (month < 1) {
        month = 12;
        year -= 1;
      } else if (month > 12) {
        month = 1;
        year += 1;
      }
      if (year < minParts.year || year > maxParts.year) return current;
      return { year, month };
    });
  };

  const pick = (parts: IsoDobParts) => {
    if (!canSelect(parts)) return;
    const iso = formatIsoDob(parts);
    const display = formatDobNumeric(iso);
    setText(display);
    writeEntry(id, display);
    if (iso !== value) onChange(iso);
    setOpen(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && !disabled) {
      event.preventDefault();
      setOpen(true);
    }
  };

  const typedParts = parseDobNumeric(text);
  const completeInvalid = text.length === 10 && (!typedParts || !canSelect(typedParts));

  const panel =
    open && box ? (
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-modal="true"
        aria-label="Choose date of birth"
        tabIndex={-1}
        className="tv-dob-picker__panel tv-dob-picker__panel--popover"
        style={{
          position: 'fixed',
          top: box.top,
          left: box.left,
          width: box.width,
          maxHeight: box.maxHeight,
          boxSizing: 'border-box',
          zIndex: 80,
        }}
      >
        <div className="tv-dob-picker__toolbar">
          <button type="button" className="tv-dob-picker__nav" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          <div className="tv-dob-picker__selects">
            <DobMenu
              label="Month"
              variant="month"
              value={String(view.month)}
              options={monthOptions}
              open={menu === 'month'}
              onOpenChange={(next) => setMenu(next ? 'month' : null)}
              onChange={(next) => setView((current) => ({ ...current, month: Number(next) }))}
            />
            <DobMenu
              label="Year"
              variant="year"
              value={String(view.year)}
              options={yearOptions}
              open={menu === 'year'}
              onOpenChange={(next) => setMenu(next ? 'year' : null)}
              onChange={(next) => setView((current) => ({ ...current, year: Number(next) }))}
            />
          </div>
          <button type="button" className="tv-dob-picker__nav" aria-label="Next month" onClick={() => shiftMonth(1)}>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="tv-dob-picker__weekdays" aria-hidden>
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="tv-dob-picker__grid" role="grid" aria-label={`${MONTHS[view.month - 1]} ${view.year}`}>
          {grid.map((cell, index) => {
            if (!cell) return <span key={`empty-${index}`} className="tv-dob-picker__cell tv-dob-picker__cell--empty" />;
            const enabled = canSelect(cell);
            const isSelected = Boolean(
              selected && selected.year === cell.year && selected.month === cell.month && selected.day === cell.day
            );
            return (
              <button
                key={`${cell.year}-${cell.month}-${cell.day}`}
                type="button"
                role="gridcell"
                disabled={!enabled}
                aria-selected={isSelected || undefined}
                className={[
                  'tv-dob-picker__cell',
                  isSelected ? 'tv-dob-picker__cell--selected' : '',
                  !enabled ? 'tv-dob-picker__cell--muted' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => pick(cell)}
              >
                {cell.day}
              </button>
            );
          })}
        </div>
        <p className="tv-dob-picker__hint">Must be at least {minAge} years old</p>
      </div>
    ) : null;

  return (
    <div ref={rootRef} className={['tv-dob-picker', className].filter(Boolean).join(' ')}>
      <div className="tv-dob-picker__field">
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="bday"
          placeholder="DD/MM/YYYY"
          disabled={disabled}
          required={required || undefined}
          aria-required={required || undefined}
          aria-invalid={ariaInvalid || completeInvalid || undefined}
          aria-describedby={ariaDescribedBy}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          className="tv-dob-picker__input tv-input"
          value={text}
          onChange={(event) => onType(event.target.value)}
          onKeyDown={onInputKey}
        />
        <button
          type="button"
          className="tv-dob-picker__calendar no-lux-interaction"
          disabled={disabled}
          aria-label="Open calendar"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            if (!disabled) setOpen((current) => !current);
          }}
        >
          <Calendar className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <input type="hidden" name={id ? `${id}-iso` : undefined} value={value} readOnly />
      {typeof document !== 'undefined' && panel ? createPortal(panel, document.body) : null}
    </div>
  );
}

/** Ensure day stays valid when month/year changes programmatically. */
export function normalizeDobIso(year: number, month: number, day: number): string {
  return formatIsoDob({
    year,
    month,
    day: clampDobDay(year, month, day),
  });
}
