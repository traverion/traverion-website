import { useRef, useState } from 'react';
import { Check, ExternalLink, FileText, RefreshCw, Trash2, Upload } from 'lucide-react';
import { ButtonBusy, Spinner } from '../ui/Spinner';
import { measuredUploadPercent } from '../../lib/upload-progress';

type SavedFile = {
  name: string;
  detail?: string | null;
};

type Props = {
  label: string;
  description?: string;
  accept: string;
  formatLabel: string;
  disabled?: boolean;
  saved: SavedFile | null;
  error?: string | null;
  validate: (file: File) => string | null;
  onUpload: (file: File, reportProgress: (ratio: number) => void) => Promise<string | null>;
  onRemove?: () => Promise<string | null>;
  onPreview?: () => void;
  previewBusy?: boolean;
  illustration?: 'front' | 'back' | 'document';
};

export function DocumentTypeChoice<T extends string>({
  legend,
  value,
  options,
  disabled,
  onChange,
}: {
  legend: string;
  value: T | null;
  options: Array<{ id: T; label: string; detail: string }>;
  disabled?: boolean;
  onChange: (id: T) => void;
}) {
  return (
    <fieldset className="supplier-uploads__types" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="supplier-uploads__type-list">
        {options.map((option) => (
          <label key={option.id} className={`supplier-uploads__type${value === option.id ? ' is-selected' : ''}`}>
            <input
              type="radio"
              name={legend}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
            />
            <span>
              <strong>{option.label}</strong>
              <small>{option.detail}</small>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function DocumentDropzone({
  label,
  description,
  accept,
  formatLabel,
  disabled,
  saved,
  error,
  validate,
  onUpload,
  onRemove,
  onPreview,
  previewBusy,
  illustration = 'document',
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const lastFile = useRef<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pendingName, setPendingName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const busy = uploading || removing;
  const shownError = localError || error;

  async function take(file: File | null) {
    if (!file || busy || disabled) return;
    const problem = validate(file);
    if (problem) {
      lastFile.current = null;
      setLocalError(problem);
      return;
    }
    lastFile.current = file;
    setLocalError(null);
    setPendingName(file.name);
    setProgress(null);
    setUploading(true);
    try {
      const message = await onUpload(file, (ratio) => {
        const percent = measuredUploadPercent(ratio);
        if (percent != null) setProgress(percent);
      });
      if (message) setLocalError(message);
    } finally {
      setUploading(false);
      setProgress(null);
      setPendingName(null);
    }
  }

  async function retry() {
    if (!lastFile.current) {
      inputRef.current?.click();
      return;
    }
    await take(lastFile.current);
  }

  return (
    <div className={`doc-drop${shownError ? ' doc-drop--error' : ''}${saved && !busy ? ' doc-drop--saved' : ''}`}>
      {label || description ? (
        <div className="doc-drop__label">
          {label ? <p>{label}</p> : null}
          {description ? <span>{description}</span> : null}
        </div>
      ) : null}
      {saved && !busy ? (
        <div className="doc-drop__saved">
          <span className="doc-drop__icon" aria-hidden>
            <FileText className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <div className="doc-drop__meta">
            <p className="doc-drop__name" title={saved.name}>
              <span>{saved.name}</span>
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-label="Uploaded" />
            </p>
            {saved.detail ? <p className="doc-drop__detail">{saved.detail}</p> : null}
          </div>
          <div className="doc-drop__actions">
            {onPreview ? (
              <button type="button" onClick={onPreview} disabled={disabled || previewBusy || busy} aria-busy={previewBusy || undefined}>
                <ButtonBusy busy={Boolean(previewBusy)}>
                  Preview
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                </ButtonBusy>
              </button>
            ) : null}
            <button type="button" onClick={() => inputRef.current?.click()} disabled={disabled || busy}>
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              Replace
            </button>
            {onRemove ? (
              <button
                type="button"
                className="doc-drop__remove"
                disabled={disabled || busy}
                onClick={() => {
                  setRemoving(true);
                  setLocalError(null);
                  void onRemove()
                    .then((message) => {
                      if (message) setLocalError(message);
                    })
                    .finally(() => setRemoving(false));
                }}
              >
                <ButtonBusy busy={removing}>
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                  Remove
                </ButtonBusy>
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={`doc-drop__zone${dragOver ? ' is-active' : ''}`}
          disabled={disabled || busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled && !busy) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            void take(event.dataTransfer.files?.[0] ?? null);
          }}
        >
          <DocumentArt kind={illustration} />
          <span className="doc-drop__icon" aria-hidden>
            {uploading && progress == null ? <Spinner /> : <Upload className="h-4 w-4" strokeWidth={1.85} />}
          </span>
          <span className="doc-drop__title">{uploading ? pendingName || 'Uploading' : 'Click to upload or drag and drop'}</span>
          <span className="doc-drop__hint">{progress != null ? `${progress}%` : formatLabel}</span>
          {progress != null ? (
            <span className="doc-drop__progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="Upload progress">
              <span style={{ width: `${progress}%` }} />
            </span>
          ) : null}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        accept={accept}
        aria-label={label}
        disabled={disabled || busy}
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          event.target.value = '';
          void take(file);
        }}
      />
      {shownError ? (
        <p className="doc-drop__error" role="alert">
          <span>{shownError}</span>
          <button type="button" onClick={() => void retry()} disabled={busy}>
            Retry
          </button>
        </p>
      ) : null}
    </div>
  );
}

function DocumentArt({ kind }: { kind: 'front' | 'back' | 'document' }) {
  return (
    <svg className="doc-drop__art" viewBox="0 0 72 48" aria-hidden>
      <rect x="1.5" y="1.5" width="69" height="45" rx="6" />
      {kind === 'document' ? (
        <>
          <path d="M46 2.5 V14 H60" />
          <path d="M14 20 H40 M14 28 H34 M14 36 H26" />
        </>
      ) : null}
      {kind === 'front' ? (
        <>
          <circle cx="22" cy="24" r="7" />
          <path d="M38 16 H58 M38 24 H54 M38 32 H48" />
        </>
      ) : null}
      {kind === 'back' ? (
        <>
          <path d="M12 14 H60 M12 22 H60 M12 30 H42" />
          <rect x="12" y="35" width="16" height="6" rx="1" />
        </>
      ) : null}
    </svg>
  );
}
