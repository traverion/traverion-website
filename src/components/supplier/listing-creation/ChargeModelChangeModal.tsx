import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../../../hooks/useDialogFocus';
import { SUPPLIER_MODAL_OVERLAY_CLASS, SUPPLIER_MODAL_PANEL_CLASS } from '../supplierUi';

type Props = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  error?: string | null;
  blocked?: boolean;
  duplicateLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  onDuplicate?: () => void;
};

export function ChargeModelChangeModal({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  busy = false,
  error = null,
  blocked = false,
  duplicateLabel = 'Duplicate option',
  onConfirm,
  onCancel,
  onDuplicate,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, panelRef, () => {
    if (!busy) onCancel();
  });

  if (!open) return null;

  return createPortal(
    <div className={`${SUPPLIER_MODAL_OVERLAY_CLASS} z-[55000]`}>
      <button
        type="button"
        tabIndex={-1}
        className="absolute inset-0"
        aria-label="Close"
        onClick={() => !busy && onCancel()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tv-charge-model-title"
        className={`${SUPPLIER_MODAL_PANEL_CLASS} z-[55001] mx-auto w-full max-w-[26rem] p-4 sm:p-5`}
      >
        <h2
          id="tv-charge-model-title"
          className="text-[1rem] font-semibold tracking-tight text-[color:var(--partner-ink,#0c1118)]"
        >
          {title}
        </h2>
        <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-[color:var(--partner-ink-muted,#5a6472)]">
          {description}
        </p>
        {error ? (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-900 ring-1 ring-red-200/80" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="tv-btn-secondary !min-h-10"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          {blocked && onDuplicate ? (
            <button
              type="button"
              className="tv-btn-primary !min-h-10"
              disabled={busy}
              onClick={onDuplicate}
            >
              {duplicateLabel}
            </button>
          ) : (
            <button
              type="button"
              className="tv-btn-primary !min-h-10"
              disabled={busy}
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
