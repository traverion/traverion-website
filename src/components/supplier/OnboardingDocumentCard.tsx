import { useEffect, useState } from 'react';
import { useConfirmPrompt } from '../feedback/useConfirmPrompt';
import { getSignedVerificationDocumentUrl, getVerificationDocumentFileInfo } from '../../data/supabase-supplier-profile';
import {
  formatDocumentSize,
  registrationDocumentGuidance,
} from '../../lib/onboarding-document';
import { STRIPE_REGISTRATION_FORMAT_LABEL, stripeRegistrationFileError } from '../../lib/stripe-document-upload';
import DocumentDropzone, { DocumentTypeChoice } from './DocumentDropzone';

/** Open the stored registration file in a new tab. Returns an error message, or null when it opens. */
export async function previewOnboardingDocument(path: string): Promise<string | null> {
  const tab = window.open('about:blank', '_blank');
  if (!tab) return 'Allow popups for this site to preview the document.';
  tab.opener = null;
  const fail = (message: string) => {
    tab.close();
    return message;
  };
  try {
    const signed = await getSignedVerificationDocumentUrl(path, 300);
    if (!signed) return fail('Could not open the document. Try Preview again.');
    const probe = await fetch(signed, { method: 'GET', headers: { Range: 'bytes=0-0' } });
    if (probe.status === 400 || probe.status === 401 || probe.status === 403) {
      return fail('This preview link expired. Try Preview again.');
    }
    if (!probe.ok && probe.status !== 206) return fail('Could not open the document. Try Preview again.');
    tab.location.replace(signed);
    return null;
  } catch {
    return fail('Could not open the document. Try Preview again.');
  }
}

type Props = {
  country: string | null;
  path: string | null;
  verificationStatus: string | null;
  submittedAt: string | null;
  busy: boolean;
  error: string | null;
  onUpload: (file: File, reportProgress?: (ratio: number) => void) => Promise<string | null>;
  onRemove: () => Promise<void>;
};

export default function OnboardingDocumentCard({
  country,
  path,
  verificationStatus: _verificationStatus,
  submittedAt: _submittedAt,
  busy,
  error,
  onUpload,
  onRemove,
}: Props) {
  const [localError, setLocalError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [sizeBytes, setSizeBytes] = useState<number | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const { ask, dialog } = useConfirmPrompt();
  const guidance = registrationDocumentGuidance(country);
  const saved = Boolean(path?.trim());
  const name = label || 'Business registration document';
  const sizeLabel = formatDocumentSize(sizeBytes);

  useEffect(() => {
    let cancelled = false;
    if (!path) {
      setLabel('');
      setSizeBytes(null);
      return;
    }
    void getVerificationDocumentFileInfo(path).then((info) => {
      if (cancelled) return;
      setLabel(info.name);
      setSizeBytes(info.sizeBytes);
    });
    return () => {
      cancelled = true;
    };
  }, [path]);

  async function preview() {
    if (!path || previewBusy) return;
    setPreviewBusy(true);
    setLocalError(null);
    const message = await previewOnboardingDocument(path);
    if (message) setLocalError(message);
    setPreviewBusy(false);
  }

  async function remove() {
    if (!path || busy) return;
    const confirmed = await ask({
      title: 'Remove this document?',
      description: 'It will be taken off this draft. You can upload another file before you submit.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    await onRemove();
  }

  return (
    <section className="supplier-document">
      <header className="supplier-document__head">
        <div className="supplier-onboarding-field__label">
          <h2>Business registration document</h2>
          <button type="button" className="supplier-onboarding-help" aria-label="About the business registration document">
            ?
            <span className="supplier-onboarding-help__tip" role="tooltip">
              {guidance.summary} {guidance.example} The legal name, business ID, and registered address need to be readable.
            </span>
          </button>
        </div>
      </header>

      <DocumentTypeChoice
        legend="Document type"
        value="registration_extract"
        options={[{
          id: 'registration_extract',
          label: guidance.example.includes('PRH') ? 'Trade register extract' : 'Company registration extract',
          detail: 'One file. Stripe does not ask for a back side.',
        }]}
        onChange={() => undefined}
      />
      <DocumentDropzone
        label="Registration document"
        description="The legal name, business ID, and registered address need to be readable."
        accept="application/pdf,image/jpeg,image/png"
        formatLabel={STRIPE_REGISTRATION_FORMAT_LABEL}
        illustration="document"
        disabled={busy}
        saved={saved ? { name, detail: sizeLabel || 'Saved' } : null}
        error={localError || error}
        validate={stripeRegistrationFileError}
        onPreview={saved ? () => void preview() : undefined}
        previewBusy={previewBusy}
        onUpload={async (file, reportProgress) => {
          setLocalError(null);
          const message = await onUpload(file, reportProgress);
          if (message) return message;
          setLabel(file.name.trim());
          setSizeBytes(file.size);
          return null;
        }}
        onRemove={async () => {
          await remove();
          return null;
        }}
      />
      {dialog}
    </section>
  );
}
