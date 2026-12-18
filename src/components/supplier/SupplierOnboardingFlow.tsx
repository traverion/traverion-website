import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useConfirmPrompt } from '../feedback/useConfirmPrompt';
import DateOfBirthPicker from './DateOfBirthPicker';
import DocumentDropzone, { DocumentTypeChoice } from './DocumentDropzone';
import OnboardingDocumentCard, { previewOnboardingDocument } from './OnboardingDocumentCard';
import OnboardingStepper from './OnboardingStepper';
import PartnerSelect from './PartnerSelect';
import RegisteredBusinessAddress from './RegisteredBusinessAddress';
import { ListingCreationWorkspace } from './listing-creation/ListingCreationWorkspace';
import { ButtonBusy } from '../ui/Spinner';
import { Skeleton, SkeletonFormFields } from '../ui/Skeleton';
import {
  fetchSupplierProfile,
  invalidateSupplierProfileCache,
  patchSupplierProfile,
  removeSupplierVerificationDocumentFile,
  updateSupplierCompanyProfile,
  updateSupplierSetupProgress,
  saveSupplierPayoutIban,
  fetchSupplierIdentityPrivate,
  saveSupplierIdentityPrivate,
  getVerificationDocumentFileInfo,
  uploadSupplierVerificationDocument,
  type SupplierProfileRow,
} from '../../data/supabase-supplier-profile';
import {
  connectOnboardingUserMessage,
  invokeConnectSupplierOnboarding,
} from '../../data/supabase-connect-onboarding';
import { BUSINESS_REGISTRATION_HELP, businessRegistrationPlaceholder, isValidFinnishBusinessId, normalizeCountryCode, normalizeFinnishBusinessId } from '../../lib/business-identity-validation';
import {
  addressFieldErrors,
  businessCountryCode,
  businessCountryName,
  type StructuredBusinessAddress,
} from '../../lib/business-address';
import { feedback } from '../../lib/feedback';
import { identityDocumentSlots } from '../../lib/identity-requirements';
import {
  identityDocumentOptions,
  identityDocumentTypeLabel,
  isIdentityDocumentType,
  requiredIdentitySideSlots,
  stripeIdentityFileError,
  type IdentityDocumentType,
  type IdentitySideSlot,
} from '../../lib/stripe-document-upload';
import { formatDobDisplay, validateIsoDob } from '../../lib/date-of-birth';
import {
  defaultPhoneCountry,
  formatStoredPhone,
  internationalPhone,
  phoneCountryOptions,
  splitStoredPhone,
} from '../../lib/contact-phone';
import { isSupplierContactPhoneAvailable } from '../../data/supabase-phone-availability';
import {
  PHONE_ALREADY_IN_USE,
  PHONE_CHECK_FAILED,
  contactPhoneContinueReady,
  isDuplicatePhoneConstraint,
  phoneFieldMessage,
  shouldApplyPhoneCheck,
  shouldApplyPhoneSave,
  type PhoneCheckState,
} from '../../lib/supplier-phone-availability';
import {
  onboardingBusinessReviewDraft,
  onboardingReviewBlocker,
  onboardingReviewIssues,
  payoutAccountDeferredUntilReview,
  type OnboardingReviewIssue,
} from '../../lib/onboarding-final-submission';
import { submitSupplierBusinessForReview } from '../../lib/submitSupplierBusinessForReview';
import { PARTNER_AFTER_EMAIL_CONFIRM_PATH, PARTNER_TERMS_OF_SERVICE_PATH, PARTNER_TERMS_VERSION } from '../../lib/partnerPortalPaths';
import { subscribePartnerSetupSaved } from '../../lib/partner-setup-sync';
import { remoteOnboardingScreenShouldApply } from '../../lib/supplier-onboarding-progress';
import {
  localDraftWouldEraseServer,
  onboardingDraftFlush,
  onboardingPopAction,
  adjacentOnboardingScreen,
  initialOnboardingJourney,
  onboardingMoveDirection,
  previousOnboardingScreen,
  reconcileOnboardingJourney,
} from '../../lib/supplier-onboarding-nav';
import {
  emptyBeneficialOwner,
  emptyPayoutWizardDraft,
  loadPayoutWizardDraft,
  mergeServerPayoutWizardDraft,
  nextOwnershipPercentInput,
  ownershipPercentForDraft,
  parseOwnershipPercent,
  otherOwnersIssues,
  parsePayoutWizardDob,
  savePayoutWizardDraft,
  suggestRepresentativeNameFromDirectors,
  toServerPayoutWizardDraft,
  compactIban,
  countryAcceptsIbanPayout,
  formatIban,
  formatIbanKeepingCaret,
  isVerifiedPayoutAccount,
  maskIban,
  validateIban,
  validateOwnershipPercent,
  type PayoutWizardDraft,
  type PayoutWizardStepId,
} from '../../lib/payout-setup-wizard';
import { createBankAccountToken } from '../../lib/stripe-js-client';
import {
  STRIPE_RECIPIENT_AGREEMENT,
  STRIPE_RECIPIENT_DISCLOSURE,
} from '../../lib/stripe-recipient-agreement';
import {
  SUPPLIER_ONBOARDING_SCREENS,
  companyOnboardingPresentation,
  canRevisitOnboardingPhase,
  onboardingOverallStep,
  onboardingPhaseEntryScreen,
  requirementFlags,
  screenFromOnboardingUrl,
  supplierOnboardingScreen,
  visibleSupplierOnboardingScreens,
  type SupplierOnboardingPhase,
  type SupplierOnboardingScreenId,
  type SupplierOnboardingVisibility,
} from '../../lib/supplier-onboarding-steps';
import {
  onboardingLanesVerified,
  supplierOnboardingSnapshot,
  supplierReviewSubmissionOpen,
  supplierSetupCompletionCopy,
} from '../../lib/supplier-onboarding-progress';
import { beginAuthTransition, failAuthTransition, succeedAuthTransition } from '../../lib/auth-transition';
import { supabase } from '../../lib/supabase';
import { supplierVerificationState } from '../../lib/supplier-verification-state';
import { partnerToast } from '../../lib/partner-toast';

function finishSupplierSetupStep(
  id: number,
  profile: SupplierProfileRow | null | undefined,
  pendingTitle: string,
  pendingMessage: string,
) {
  const verified = Boolean(profile && onboardingLanesVerified(supplierOnboardingSnapshot(profile)));
  const copy = supplierSetupCompletionCopy(verified, pendingTitle, pendingMessage);
  succeedAuthTransition(id, {
    title: copy.title,
    message: copy.message,
    page: 'partner',
  });
}

function ReviewSection({ title, onEdit, children }: { title: string; onEdit: () => void; children: ReactNode }) {
  return (
    <section className="supplier-review__section">
      <div className="supplier-review__head">
        <h2>{title}</h2>
        <button type="button" className="supplier-review__edit no-lux-interaction" onClick={onEdit}>
          Edit
        </button>
      </div>
      <div className="supplier-review__body">{children}</div>
    </section>
  );
}

function ReviewFact({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'supplier-review__wide' : undefined}>
      <dt>{label}</dt>
      <dd>{value.trim() || 'Not added yet'}</dd>
    </div>
  );
}

function ReviewDocument({ path }: { path: string }) {
  const fallback = path.split('/').filter(Boolean).pop() || 'Registration document';
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setName(null);
    void getVerificationDocumentFileInfo(path).then((info) => {
      if (!cancelled) setName(info.name || fallback);
    });
    return () => {
      cancelled = true;
    };
  }, [path, fallback]);
  return (
    <div className="supplier-review__file">
      <p className="supplier-review__filename" title={name || 'Registration document'}>{name || 'Registration document'}</p>
      <button
        type="button"
        className="supplier-review__preview no-lux-interaction"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          setError(null);
          void previewOnboardingDocument(path)
            .then((message) => {
              if (message) setError(message);
            })
            .finally(() => setBusy(false));
        }}
      >
        <ButtonBusy busy={busy}>Preview</ButtonBusy>
      </button>
      {error ? <p className="supplier-onboarding-field__error">{error}</p> : null}
    </div>
  );
}

function presentationLocked(profile: SupplierProfileRow | null | undefined) {
  const status = (profile?.verification_status ?? '').toLowerCase();
  const feedback = (profile?.business_verification_feedback ?? '').trim();
  if (feedback || status === 'rejected') return false;
  return status === 'verified' || (status === 'pending' && Boolean((profile?.verification_submitted_at ?? '').trim()));
}

function ibanKey(userId: string) {
  return `traverion.onboarding.iban.${userId}`;
}

function readStoredIban(userId: string): string {
  if (!userId || typeof window === 'undefined') return '';
  try {
    return formatIban(window.sessionStorage.getItem(ibanKey(userId)) ?? '');
  } catch {
    return '';
  }
}

function writeStoredIban(userId: string, value: string) {
  if (!userId || typeof window === 'undefined') return;
  try {
    const key = ibanKey(userId);
    const formatted = formatIban(value);
    if (!formatted) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, formatted);
  } catch {
    // Private mode can block session storage. The account stays in this view.
  }
}

function representativeDobKey(userId: string) {
  return `traverion.onboarding.rep-dob.${userId}`;
}

function readRepresentativeDob(userId: string): string {
  if (!userId || typeof window === 'undefined') return '';
  try {
    const value = window.sessionStorage.getItem(representativeDobKey(userId)) ?? '';
    return validateIsoDob(value, { required: true }) ? '' : value;
  } catch {
    return '';
  }
}

function writeRepresentativeDob(userId: string, value: string) {
  if (!userId || typeof window === 'undefined') return;
  try {
    const key = representativeDobKey(userId);
    if (validateIsoDob(value, { required: true })) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // Private mode can block session storage. The date stays in this view.
  }
}

function ownerDobsKey(userId: string) {
  return `traverion.onboarding.owner-dobs.${userId}`;
}

function readOwnerDobs(userId: string): Record<string, string> {
  if (!userId || typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(ownerDobsKey(userId));
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string' && !validateIsoDob(entry[1], { required: true });
      })
    );
  } catch {
    return {};
  }
}

function writeOwnerDob(userId: string, id: string, value: string) {
  if (!userId || typeof window === 'undefined') return;
  try {
    const current = readOwnerDobs(userId);
    if (validateIsoDob(value, { required: true })) delete current[id];
    else current[id] = value;
    window.sessionStorage.setItem(ownerDobsKey(userId), JSON.stringify(current));
  } catch {
    // The date stays in this view when storage is blocked.
  }
}

function clearOwnerDobs(userId: string) {
  if (!userId || typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ownerDobsKey(userId));
  } catch {
    // Ignore storage failures.
  }
}

function storedIdentityDocumentType(profile: SupplierProfileRow | null | undefined): IdentityDocumentType | null {
  const stored = profile?.payout_wizard_draft?.identity_files;
  const type = stored && typeof stored === 'object' && !Array.isArray(stored)
    ? (stored as { document_type?: unknown }).document_type
    : null;
  return isIdentityDocumentType(type) ? type : null;
}

export default function SupplierOnboardingFlow({
  userId,
  profile,
  canEdit,
  onProfile,
  onExit,
  onOpenListings,
  hasListing,
}: {
  userId: string;
  profile: SupplierProfileRow | null;
  canEdit: boolean;
  onProfile: (profile: SupplierProfileRow | null) => void;
  onExit: () => void;
  onOpenListings: () => void;
  hasListing: boolean;
}) {
  const [draft, setDraft] = useState<PayoutWizardDraft>(() => initialDraft(userId, profile));
  const [repDob, setRepDob] = useState(() => readRepresentativeDob(userId));
  const { ask, dialog } = useConfirmPrompt();
  useEffect(() => {
    if (!userId) return;
    setRepDob((current) => current || readRepresentativeDob(userId));
    let cancelled = false;
    void fetchSupplierIdentityPrivate(userId).then((saved) => {
      if (cancelled || !saved) return;
      const iso = saved.representative_date_of_birth ?? '';
      if (iso && !readRepresentativeDob(userId)) {
        writeRepresentativeDob(userId, iso);
        setRepDob((current) => current || iso);
      }
      if (saved.iban && !readStoredIban(userId)) {
        const formatted = formatIban(saved.iban);
        setIban(formatted);
        writeStoredIban(userId, formatted);
      }
      if (saved.owners.length === 0) return;
      saved.owners.forEach((owner) => writeOwnerDob(userId, owner.id, owner.date_of_birth));
      setDraft((current) => ({
        ...current,
        beneficial_owners: current.beneficial_owners.map((owner) => {
          if (owner.dob.trim()) return owner;
          const match = saved.owners.find((row) => row.id === owner.id);
          return match ? { ...owner, dob: match.date_of_birth } : owner;
        }),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  const [iban, setIban] = useState(() => readStoredIban(userId));
  useEffect(() => {
    if (!userId || readStoredIban(userId)) return;
    const stored = formatIban(profile?.payout_iban ?? '');
    if (!stored) return;
    setIban(stored);
    writeStoredIban(userId, stored);
  }, [userId, profile?.payout_iban]);
  const [companyLegal, setCompanyLegal] = useState(profile?.company_legal_name ?? '');
  const [companyReg, setCompanyReg] = useState(profile?.company_registration_number ?? '');
  const [companyCity, setCompanyCity] = useState(profile?.address_city ?? '');
  const [companyPostal, setCompanyPostal] = useState(profile?.address_postal_code ?? '');
  const [companyStreet, setCompanyStreet] = useState(profile?.address_street ?? '');
  const [companyCountry, setCompanyCountry] = useState(profile?.address_country ?? '');
  const phoneDirty = useRef(false);
  const dialTouched = useRef(false);
  const phoneEpoch = useRef(0);
  const [phoneCountry, setPhoneCountry] = useState(
    () => splitStoredPhone(profile?.contact_phone, profile?.address_country).country
  );
  const [phoneNational, setPhoneNational] = useState(
    () => splitStoredPhone(profile?.contact_phone, profile?.address_country).national
  );
  const phoneCountryRef = useRef(phoneCountry);
  const phoneNationalRef = useRef(phoneNational);
  phoneCountryRef.current = phoneCountry;
  phoneNationalRef.current = phoneNational;
  const [phoneCheck, setPhoneCheck] = useState<PhoneCheckState>({ phase: 'idle' });
  const [phoneRetry, setPhoneRetry] = useState(0);
  useEffect(() => {
    const business = companyCountry || profile?.address_country;
    const split = splitStoredPhone(profile?.contact_phone, business);
    if (profile?.contact_phone?.trim()) {
      if (!phoneDirty.current) {
        setPhoneCountry(split.country);
        setPhoneNational(split.national);
      }
      return;
    }
    if (!dialTouched.current) setPhoneCountry(defaultPhoneCountry(business));
  }, [profile?.contact_phone, companyCountry, profile?.address_country]);

  useEffect(() => {
    if (!error) {
      setErrorRetry(null);
      return;
    }
    if (error === PHONE_ALREADY_IN_USE || error === PHONE_CHECK_FAILED) {
      setErrorRetry(null);
      return;
    }
    setErrorRetry('draft');
  }, [error]);

  useEffect(() => {
    if (screen !== 'contact') return;
    const epoch = phoneEpoch.current;
    const country = phoneCountry;
    const national = phoneNational;
    const composed = internationalPhone(country, national);
    const publishCheck = (next: PhoneCheckState) => {
      setPhoneCheck((current) => {
        const currentKey = `${current.phase}:${'e164' in current ? current.e164 : ''}:${'message' in current ? current.message : ''}`;
        const nextKey = `${next.phase}:${'e164' in next ? next.e164 : ''}:${'message' in next ? next.message : ''}`;
        return currentKey === nextKey ? current : next;
      });
    };
    if (!national.trim()) {
      publishCheck({ phase: 'idle' });
      return;
    }
    if (!composed.ok) {
      const handle = window.setTimeout(() => {
        if (phoneEpoch.current !== epoch) return;
        publishCheck({ phase: 'invalid', message: composed.error });
      }, 500);
      return () => window.clearTimeout(handle);
    }
    const saved = (profile?.contact_phone ?? '').trim();
    if (saved === composed.e164) {
      publishCheck({ phase: 'available', e164: composed.e164 });
      return;
    }
    const handle = window.setTimeout(() => {
      if (phoneEpoch.current !== epoch) return;
      publishCheck({ phase: 'checking', e164: composed.e164 });
      void isSupplierContactPhoneAvailable(composed.e164, userId, country).then((result) => {
        const latest = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
        if (
          !shouldApplyPhoneCheck({
            startedEpoch: epoch,
            currentEpoch: phoneEpoch.current,
            requestedE164: composed.e164,
            currentE164: latest.ok ? latest.e164 : null,
          })
        ) {
          return;
        }
        if (result.error) {
          publishCheck({ phase: 'failed', e164: composed.e164 });
          return;
        }
        publishCheck(
          result.available
            ? { phase: 'available', e164: composed.e164 }
            : { phase: 'taken', e164: composed.e164 }
        );
      });
    }, 500);
    return () => window.clearTimeout(handle);
  }, [screen, phoneCountry, phoneNational, profile?.contact_phone, userId, phoneRetry]);
  const [screen, setScreen] = useState<SupplierOnboardingScreenId | null>(null);
  const [journey, setJourney] = useState<SupplierOnboardingScreenId[]>([]);
  const [motion, setMotion] = useState<'forward' | 'back'>('forward');
  const [error, setError] = useState<string | null>(null);
  const [errorRetry, setErrorRetry] = useState<'draft' | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [busyTarget, setBusyTarget] = useState<'primary' | 'back' | 'exit' | 'retry' | 'phase' | null>(null);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [identityBusy, setIdentityBusy] = useState(false);
  const [identityDocumentType, setIdentityDocumentType] = useState<IdentityDocumentType | null>(() =>
    storedIdentityDocumentType(profile)
  );
  const identityDocumentTypeRef = useRef<IdentityDocumentType | null>(identityDocumentType);
  useEffect(() => {
    const stored = profile?.payout_wizard_draft?.identity_files;
    const type = stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as { document_type?: unknown }).document_type
      : null;
    if (!isIdentityDocumentType(type)) return;
    identityDocumentTypeRef.current = identityDocumentTypeRef.current ?? type;
    setIdentityDocumentType((current) => current ?? type);
  }, [profile?.payout_wizard_draft]);
  const booted = useRef(false);
  const submitting = useRef(false);
  const finalizing = useRef(false);
  const navLock = useRef(false);
  const reviewReturn = useRef(false);
  const reviewReturnImmediate = useRef(false);
  const reviewEditStart = useRef<SupplierOnboardingScreenId | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [submissionLocked, setSubmissionLocked] = useState(false);
  const [reviewAttempted, setReviewAttempted] = useState(false);
  useEffect(() => {
    const submitted = Boolean((profile?.verification_submitted_at ?? '').trim());
    const status = (profile?.verification_status ?? '').toLowerCase();
    if (screenRef.current === 'status' && submitted && status === 'pending') {
      finalizing.current = false;
      setReviewBusy(false);
    }
  }, [profile?.verification_submitted_at, profile?.verification_status]);
  const historyPending = useRef(false);
  const journeyRef = useRef<SupplierOnboardingScreenId[]>([]);
  const companyEdited = useRef(false);
  const draftEdited = useRef(false);
  const historyStack = useRef<SupplierOnboardingScreenId[]>([]);
  const lastSavedSig = useRef<string | null>(null);
  const draftUpdatedAt = useRef<string | null>(profile?.payout_wizard_draft_updated_at ?? null);
  const draftSaveChain = useRef(Promise.resolve());
  useEffect(() => {
    const next = profile?.payout_wizard_draft_updated_at ?? null;
    if (!next) return;
    const current = Date.parse(draftUpdatedAt.current ?? '');
    const incoming = Date.parse(next);
    if (!Number.isFinite(current) || incoming >= current) draftUpdatedAt.current = next;
  }, [profile?.payout_wizard_draft_updated_at]);
  const draftTimer = useRef<number | null>(null);
  const docLock = useRef(false);
  const externalWrite = useRef(0);
  const screenRef = useRef<SupplierOnboardingScreenId | null>(null);
  const lastLocalProgressAt = useRef<string | null>(profile?.setup_progress_updated_at ?? null);
  const companySaveTimer = useRef<number | null>(null);
  const exitRef = useRef<() => Promise<void>>(async () => undefined);

  const due = useMemo(() => {
    const current = profile?.connect_requirements_currently_due ?? [];
    const past = profile?.connect_requirements_past_due ?? [];
    return [...current, ...past].map(String);
  }, [profile]);
  const hasAccount = Boolean(profile?.stripe_connected_account_id);
  const flags = requirementFlags(due, hasAccount);
  const isCompany = (profile?.business_type || draft.business_type) !== 'individual';
  const share = parseOwnershipPercent(draft.rep_percent_ownership);
  const hasFile = Boolean(profile?.company_registration_document_path?.trim());
  const visibility = useMemo<SupplierOnboardingVisibility>(
    () => ({
      isCompany,
      hasRegistrationFile: hasFile,
      businessRejected: profile?.verification_status === 'rejected',
      identityOpen: flags.identityOpen,
      owns: draft.rep_is_owner,
      share,
      others: draft.other_owners,
      hasExtraOwner: draft.beneficial_owners.some((row) => row.first_name.trim().length > 0),
      bankOpen: flags.bankOpen,
      termsOpen: flags.termsOpen,
      hasAccount,
      due,
      country: businessCountryCode(profile?.address_country || ''),
      identityDocumentType,
    }),
    [isCompany, hasFile, profile?.verification_status, flags, draft.rep_is_owner, share, draft.other_owners, draft.beneficial_owners, hasAccount, due, profile?.address_country, identityDocumentType]
  );
  const visible = useMemo(() => visibleSupplierOnboardingScreens(visibility), [visibility]);
  const snapshot = useMemo(() => supplierOnboardingSnapshot(profile), [profile]);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  screenRef.current = screen;

  const statusRefresh = useRef(false);
  useEffect(() => {
    if (screen !== 'status') {
      statusRefresh.current = false;
      return;
    }
    if (!hasAccount || !userId || statusRefresh.current) return;
    statusRefresh.current = true;
    let cancel = false;
    void (async () => {
      let result = await invokeConnectSupplierOnboarding('refresh');
      if (!result.success && /unauthorized|jwt|session/i.test(result.error ?? '')) {
        const session = await supabase.auth.refreshSession();
        if (!session.error && session.data.session) {
          result = await invokeConnectSupplierOnboarding('refresh');
        }
      }
      if (cancel) return;
      if (!result.success) {
        setError(connectOnboardingUserMessage(result.error));
        return;
      }
      const next = await fetchSupplierProfile(userId);
      if (!cancel && next) onProfile(next);
    })();
    return () => {
      cancel = true;
    };
  }, [screen, hasAccount, userId, onProfile]);

  useEffect(() => {
    if (!profile?.payout_wizard_draft || draftEdited.current) return;
    setDraft((current) => {
      if (
        current.rep_first_name.trim() &&
        current.rep_last_name.trim() &&
        current.rep_director_answered &&
        current.rep_owner_answered
      ) {
        return current;
      }
      const merged = mergeServerPayoutWizardDraft(current, profile.payout_wizard_draft ?? null, {
        serverUpdatedAt: profile.payout_wizard_draft_updated_at,
        localUpdatedAt: current.updatedAt,
      });
      const suggested = suggestRepresentativeNameFromDirectors(profile.managing_directors);
      if (!merged.rep_first_name.trim() && suggested?.first_name) merged.rep_first_name = suggested.first_name;
      if (!merged.rep_last_name.trim() && suggested?.last_name) merged.rep_last_name = suggested.last_name;
      if (
        merged.rep_first_name === current.rep_first_name &&
        merged.rep_last_name === current.rep_last_name &&
        merged.rep_director_answered === current.rep_director_answered &&
        merged.rep_owner_answered === current.rep_owner_answered &&
        merged.rep_is_owner === current.rep_is_owner &&
        merged.rep_percent_ownership === current.rep_percent_ownership
      ) {
        return current;
      }
      return merged;
    });
  }, [profile]);

  useEffect(() => {
    if (companyEdited.current || !profile) return;
    setCompanyLegal(profile.company_legal_name ?? '');
    setCompanyReg(profile.company_registration_number ?? '');
    setCompanyStreet(profile.address_street ?? '');
    setCompanyPostal(profile.address_postal_code ?? '');
    setCompanyCity(profile.address_city ?? '');
    setCompanyCountry(businessCountryName(profile.address_country ?? ''));
  }, [profile]);

  useEffect(() => {
    if (screen !== 'address' || companyCountry.trim()) return;
    if (!isValidFinnishBusinessId(companyReg)) return;
    setCompanyCountry(businessCountryName('FI') || 'Finland');
  }, [screen, companyCountry, companyReg]);

  const writeScreen = useCallback((next: SupplierOnboardingScreenId, mode: 'push' | 'replace') => {
    const phase = supplierOnboardingScreen(next).phase;
    const url = new URL(window.location.href);
    url.searchParams.set('phase', phase);
    url.searchParams.set('screen', next);
    const href = `${url.pathname}${url.search}`;
    const state = { onboardingScreen: next };
    if (mode === 'push') window.history.pushState(state, '', href);
    else window.history.replaceState(state, '', href);
  }, []);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const nextDraft = initialDraft(userId, profile);
    setDraft(nextDraft);
    const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
    const explicit = params.has('screen') || params.has('phase');
    const resume = supplierOnboardingSnapshot(profile).nextScreen;
    const requested = explicit ? screenFromOnboardingUrl(window.location.search, visible) : resume;
    const next = visible.includes(requested)
      ? requested
      : requested === 'identity-back' || requested === 'identity-front'
        ? visible.includes('identity-front')
          ? 'identity-front'
          : visible.includes('identity')
            ? 'identity'
            : visible[0] ?? 'company'
        : requested === 'company' ||
            requested === 'documents' ||
            requested === 'address' ||
            requested === 'bank' ||
            requested === 'identity'
          ? requested
          : visible[0] ?? 'company';
    const started = initialOnboardingJourney(visible, next);
    journeyRef.current = started;
    setJourney(started);
    setScreen(next);
    historyStack.current = [next];
    lastSavedSig.current = onboardingDraftSignature(nextDraft);
    writeScreen(next, 'replace');
    lastLocalProgressAt.current = profile?.setup_progress_updated_at ?? lastLocalProgressAt.current;
    if (userId && profile?.setup_progress?.screen !== next) {
      void updateSupplierSetupProgress(userId, progressRecord(profile, next)).then((result) => {
        if (result.updatedAt) lastLocalProgressAt.current = result.updatedAt;
      });
    }
    // The first saved step is chosen once. Later edits must not jump the supplier back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveCompanyDraft = async () => {
    if (!userId || !profile || presentationLocked(profile)) return;
    const countryCode = normalizeCountryCode(companyCountry);
    const registration = countryCode === 'FI' ? normalizeFinnishBusinessId(companyReg) : companyReg.trim();
    const patch: {
      company_legal_name?: string;
      company_registration_number?: string;
      address_city?: string;
      address_postal_code?: string;
      address_street?: string;
      address_country?: string;
      contact_phone?: string;
    } = {};
    if (companyLegal.trim() && companyLegal.trim() !== (profile.company_legal_name ?? '').trim()) {
      patch.company_legal_name = companyLegal.trim();
    }
    if (registration && (countryCode !== 'FI' || isValidFinnishBusinessId(registration))) {
      if (registration !== (profile.company_registration_number ?? '').trim()) {
        patch.company_registration_number = registration;
      }
    }
    if (companyStreet.trim() && companyStreet.trim() !== (profile.address_street ?? '').trim()) patch.address_street = companyStreet.trim();
    if (companyCity.trim() && companyCity.trim() !== (profile.address_city ?? '').trim()) patch.address_city = companyCity.trim();
    if (companyPostal.trim() && companyPostal.trim() !== (profile.address_postal_code ?? '').trim()) {
      patch.address_postal_code = companyPostal.trim();
    }
    if (companyCountry.trim() && businessCountryName(companyCountry) !== businessCountryName(profile.address_country ?? '')) {
      patch.address_country = companyCountry.trim();
    }
    const epochAtStart = phoneEpoch.current;
    const composed = internationalPhone(phoneCountry, phoneNational);
    const savedPhone = (profile.contact_phone ?? '').trim();
    const phoneConfirmed =
      composed.ok &&
      composed.e164 !== savedPhone &&
      phoneCheck.phase === 'available' &&
      phoneCheck.e164 === composed.e164;
    if (phoneDirty.current && phoneConfirmed) {
      patch.contact_phone = composed.e164;
    }
    if (Object.keys(patch).length === 0) return;
    const saved = await updateSupplierCompanyProfile(userId, patch);
    const latestPhone = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
    if (
      !shouldApplyPhoneSave({
        startedEpoch: epochAtStart,
        currentEpoch: phoneEpoch.current,
        attemptedE164: patch.contact_phone ?? null,
        currentE164: latestPhone.ok ? latestPhone.e164 : null,
      })
    ) {
      return;
    }
    if (!saved.success) return;
    const nextProfile = { ...profile, ...patch };
    onProfile(nextProfile);
    if (screen) {
      const progressSaved = await updateSupplierSetupProgress(userId, progressRecord(nextProfile, screen));
      if (progressSaved.updatedAt) lastLocalProgressAt.current = progressSaved.updatedAt;
    }
    const same = (left: string, right: string | null | undefined) => left.trim() === (right ?? '').trim();
    const registrationPending =
      Boolean(companyReg.trim()) && registration !== (nextProfile.company_registration_number ?? '').trim();
    const stillTyping =
      !same(companyLegal, nextProfile.company_legal_name) ||
      !same(companyStreet, nextProfile.address_street) ||
      !same(companyCity, nextProfile.address_city) ||
      !same(companyPostal, nextProfile.address_postal_code) ||
      registrationPending;
    if (!stillTyping) companyEdited.current = false;
    const currentPhone = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
    if (
      patch.contact_phone &&
      phoneEpoch.current === epochAtStart &&
      currentPhone.ok &&
      currentPhone.e164 === patch.contact_phone
    ) {
      phoneDirty.current = false;
    }
  };

  useEffect(() => {
    if (!booted.current) return;
    const raw =
      profile?.setup_progress && typeof profile.setup_progress === 'object' && !Array.isArray(profile.setup_progress)
        ? profile.setup_progress.screen
        : null;
    const remote = typeof raw === 'string' ? raw : null;
    const known = SUPPLIER_ONBOARDING_SCREENS.some((item) => item.id === remote);
    if (
      !known ||
      !remoteOnboardingScreenShouldApply({
        remoteUpdatedAt: profile?.setup_progress_updated_at ?? null,
        localUpdatedAt: lastLocalProgressAt.current,
        remoteScreen: remote,
        localScreen: screenRef.current,
        dirty: companyEdited.current || draftEdited.current || phoneDirty.current,
      })
    ) {
      return;
    }
    const next = remote as SupplierOnboardingScreenId;
    lastLocalProgressAt.current = profile?.setup_progress_updated_at ?? lastLocalProgressAt.current;
    screenRef.current = next;
    setScreen(next);
    writeScreen(next, 'replace');
  }, [profile?.setup_progress, profile?.setup_progress_updated_at, writeScreen]);

  useEffect(() => {
    if (!userId) return;
    return subscribePartnerSetupSaved((detail) => {
      if (detail.userId !== userId) return;
      if (
        !remoteOnboardingScreenShouldApply({
          remoteUpdatedAt: detail.updatedAt,
          localUpdatedAt: lastLocalProgressAt.current,
          remoteScreen: detail.screen,
          localScreen: screenRef.current,
          dirty: companyEdited.current || draftEdited.current || phoneDirty.current,
        })
      ) {
        return;
      }
      void fetchSupplierProfile(userId).then((row) => {
        if (row) onProfile(row);
      });
    });
  }, [userId, onProfile]);

  useEffect(() => {
    if (!userId || !booted.current) return;
    if (companySaveTimer.current) window.clearTimeout(companySaveTimer.current);
    companySaveTimer.current = window.setTimeout(() => {
      companySaveTimer.current = null;
      void saveCompanyDraft();
    }, 700);
    return () => {
      if (companySaveTimer.current) window.clearTimeout(companySaveTimer.current);
    };
    // Company fields autosave while the partner is still on the step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, companyLegal, companyReg, companyStreet, companyPostal, companyCity, companyCountry, phoneCountry, phoneNational, phoneCheck.phase, 'e164' in phoneCheck ? phoneCheck.e164 : '']);

  useEffect(() => {
    const onPop = () => {
      const pending = historyPending.current;
      historyPending.current = false;
      if (navLock.current && !pending) {
        const current = screenRef.current;
        if (current) writeScreen(current, 'push');
        return;
      }
      const action = onboardingPopAction({
        pathname: window.location.pathname,
        search: window.location.search,
        visible,
      });
      if (action.type === 'ignore-email') {
        const current = screenRef.current;
        if (current) writeScreen(current, 'push');
        window.location.replace(PARTNER_AFTER_EMAIL_CONFIRM_PATH);
        return;
      }
      if (action.type === 'leave') {
        const current = screenRef.current;
        if (current) writeScreen(current, 'push');
        void exitRef.current();
        return;
      }
      if (action.type === 'stay') {
        const leaving = screenRef.current;
        const stack = historyStack.current;
        const idx = stack.lastIndexOf(action.screen);
        if (idx >= 0) historyStack.current = stack.slice(0, idx + 1);
        else historyStack.current = [...stack, action.screen];
        const base = journeyRef.current.length ? journeyRef.current : visible;
        const synced = initialOnboardingJourney(base, action.screen);
        journeyRef.current = synced;
        setJourney(synced);
        if (leaving && leaving !== action.screen) {
          setMotion(onboardingMoveDirection(synced, leaving, action.screen));
          void persistDraft('quiet').then((result) => {
            if (result !== 'failed' || !leaving) return;
            setMotion('forward');
            setScreen(leaving);
            historyStack.current = [...historyStack.current, leaving];
            writeScreen(leaving, 'push');
          });
        }
        setScreen(action.screen);
        setDraft((current) => {
          const updated = { ...current, step: wizardStepForScreen(action.screen) };
          draftRef.current = updated;
          return updated;
        });
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [visible, writeScreen]);


  useEffect(() => {
    if (!screen) return;
    const node = document.querySelector('.partner-onboarding-frame .listing-creation-content');
    if (node instanceof HTMLElement) node.scrollTop = 0;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement
      ) {
        if (active.closest('.supplier-onboarding')) active.blur();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [screen]);

  useEffect(() => {
    if (screen !== 'status' || !userId) return;
    const timer = window.setInterval(() => {
      invalidateSupplierProfileCache(userId);
      void fetchSupplierProfile(userId).then((next) => {
        if (next) onProfile(next);
      });
    }, 20000);
    return () => window.clearInterval(timer);
  }, [screen, userId, onProfile]);

  useEffect(() => {
    if (!userId || !booted.current) return;
    const current = draft;
    const signature = onboardingDraftSignature(current);
    const erase =
      localDraftWouldEraseServer(
        { firstName: current.rep_first_name, lastName: current.rep_last_name },
        profile?.payout_wizard_draft ?? null
      ) && !draftEdited.current;
    if (onboardingDraftFlush(lastSavedSig.current, signature, erase) === 'skip') return;
    if (draftTimer.current) window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null;
      void persistDraft('quiet');
    }, 500);
    return () => {
      if (draftTimer.current) window.clearTimeout(draftTimer.current);
    };
  }, [userId, draft, profile?.payout_wizard_draft]);

  const persistDraft = (mode: 'quiet' | 'blocking' = 'blocking'): Promise<'current' | 'saved' | 'failed'> => {
    const run = draftSaveChain.current.then(() => persistDraftNow(mode));
    draftSaveChain.current = run.then(() => undefined, () => undefined);
    return run;
  };

  const persistDraftNow = async (mode: 'quiet' | 'blocking'): Promise<'current' | 'saved' | 'failed'> => {
    const current = draftRef.current;
    if (!validateIsoDob(current.rep_dob, { required: true })) writeRepresentativeDob(userId, current.rep_dob);
    const stored = {
      ...current,
      rep_dob: '',
      beneficial_owners: current.beneficial_owners.map((row) => ({ ...row, dob: '' })),
    };
    const signature = onboardingDraftSignature(stored);
    const erase =
      localDraftWouldEraseServer(
        { firstName: current.rep_first_name, lastName: current.rep_last_name },
        profile?.payout_wizard_draft ?? null
      ) && !draftEdited.current;
    if (onboardingDraftFlush(lastSavedSig.current, signature, erase) === 'skip') return 'current';
    if (draftTimer.current) {
      window.clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    if (mode === 'quiet' && externalWrite.current > 0) return 'current';
    const blocking = mode === 'blocking';
    if (blocking) setBusy(true);
    try {
    savePayoutWizardDraft(userId, stored);
    const writeDraft = () => invokeConnectSupplierOnboarding('save_wizard_draft', {
      wizard_draft: toServerPayoutWizardDraft(stored),
      wizard_draft_based_on: draftUpdatedAt.current,
    });
    let draftSaved = await writeDraft();
    if (!draftSaved.success && draftSaved.conflict && userId) {
      const fresh = await fetchSupplierProfile(userId);
      if (fresh?.payout_wizard_draft_updated_at) draftUpdatedAt.current = fresh.payout_wizard_draft_updated_at;
      if (fresh) onProfile(fresh);
      if (draftEdited.current) draftSaved = await writeDraft();
      else {
        setError(null);
        return 'current';
      }
    }
    if (!draftSaved.success) {
      setError(connectOnboardingUserMessage(draftSaved.error) || 'Progress could not be saved. Your entries are still on this page.');
      return 'failed';
    }
    if (draftSaved.wizard_draft_updated_at) draftUpdatedAt.current = draftSaved.wizard_draft_updated_at;
    lastSavedSig.current = signature;
    setError(null);
    return 'saved';
    } finally {
      if (blocking) setBusy(false);
    }
  };

  const revealFieldErrors = (errors: Record<string, string>) => {
    setFieldErrors(errors);
    setError(null);
    const first = Object.keys(errors)[0];
    if (!first) return;
    window.setTimeout(() => {
      const root = document.querySelector(`[data-field="${first}"]`);
      if (!(root instanceof HTMLElement)) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      root.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      const target = root.querySelector('input, select, button, textarea');
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    }, 120);
  };

  const clearFieldError = (id: string) => {
    setError(null);
    setFieldErrors((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const registrationValue = () => {
    const countryCode = normalizeCountryCode(companyCountry);
    return countryCode === 'FI' ? normalizeFinnishBusinessId(companyReg) : companyReg.trim();
  };

  const businessIdError = () => {
    const registration = companyReg.trim();
    if (!registration) return 'Enter the business registration number.';
    const countryCode = businessCountryCode(companyCountry);
    if (countryCode === 'FI' && !isValidFinnishBusinessId(registration)) {
      return 'Enter a valid Finnish business ID.';
    }
    if (countryCode !== 'FI' && registration.length < 3) {
      return 'Enter the business registration number.';
    }
    return null;
  };

  const sequence = (patch?: Partial<SupplierOnboardingVisibility>) =>
    visibleSupplierOnboardingScreens({ ...visibility, ...patch });

  const companyLocked = presentationLocked(profile);

  const publish = async (next: SupplierOnboardingScreenId, direction: 'forward' | 'back'): Promise<boolean> => {
    const result = await updateSupplierSetupProgress(userId, progressRecord(profile, next));
    if (!result.success) {
      setError(result.error || 'Progress could not be saved. Your entries are still on this page.');
      return false;
    }
    if (result.updatedAt) lastLocalProgressAt.current = result.updatedAt;
    setError(null);
    setMotion(direction);
    setDraft((current) => {
      const updated = { ...current, step: wizardStepForScreen(next) };
      draftRef.current = updated;
      savePayoutWizardDraft(userId, updated);
      return updated;
    });
    setScreen(next);
    historyStack.current = [...historyStack.current, next];
    writeScreen(next, 'push');
    return true;
  };

  const advance = async (id: SupplierOnboardingScreenId, patch?: Partial<SupplierOnboardingVisibility>) => {
    const saved = await persistDraft();
    if (saved === 'failed') return;
    const computed = sequence(patch);
    const nextJourney = reconcileOnboardingJourney(
      journeyRef.current.length ? journeyRef.current : computed,
      id,
      computed
    );
    journeyRef.current = nextJourney;
    setJourney(nextJourney);
    const next = adjacentOnboardingScreen(nextJourney, id, 1);
    if (
      reviewReturn.current &&
      (reviewReturnImmediate.current ||
        !next ||
        supplierOnboardingScreen(next).group !== supplierOnboardingScreen(id).group)
    ) {
      reviewReturn.current = false;
      reviewReturnImmediate.current = false;
      reviewEditStart.current = null;
      publish('status', 'forward');
      return;
    }
    if (!next) {
      setError('The next step could not be opened. Your answers are still on this page.');
      return;
    }
    await publish(next, 'forward');
  };

  const saveBusinessDetails = async (): Promise<boolean> => {
    const legal = companyLegal.trim();
    const idError = businessIdError();
    const errors: Record<string, string> = {};
    if (!legal) errors['company-legal'] = 'Enter the registered legal name.';
    if (idError) errors['company-reg'] = idError;
    if (Object.keys(errors).length > 0) {
      revealFieldErrors(errors);
      return false;
    }
    setFieldErrors({});
    setBusy(true);
    setError(null);
    let saved: { success: boolean; error?: string };
    try {
      saved = await updateSupplierCompanyProfile(userId, {
        company_legal_name: legal,
        company_registration_number: registrationValue(),
        business_type: profile?.business_type === 'individual' ? 'individual' : 'company',
      });
    } finally {
      setBusy(false);
    }
    if (!saved.success) {
      setError(saved.error || 'The company details could not be saved.');
      return false;
    }
    if (profile) {
      onProfile({
        ...profile,
        company_legal_name: legal,
        company_registration_number: registrationValue(),
        business_type: profile.business_type === 'individual' ? 'individual' : 'company',
      });
    }
    return true;
  };

  const saveBusinessAddress = async (): Promise<boolean> => {
    const address: StructuredBusinessAddress = {
      street: companyStreet.trim(),
      postal: companyPostal.trim(),
      city: companyCity.trim(),
      country: companyCountry.trim(),
    };
    const errors = addressFieldErrors(address);
    const idError = businessIdError();
    if (normalizeCountryCode(address.country) === 'FI' && idError) {
      revealFieldErrors({ 'company-reg': idError });
      publish('company', 'back');
      return false;
    }
    if (Object.keys(errors).length > 0) {
      revealFieldErrors(errors);
      return false;
    }
    setFieldErrors({});
    setBusy(true);
    setError(null);
    let saved: { success: boolean; error?: string };
    try {
      saved = await updateSupplierCompanyProfile(userId, {
        address_street: address.street,
        address_city: address.city,
        address_postal_code: address.postal,
        address_country: address.country,
      });
    } finally {
      setBusy(false);
    }
    if (!saved.success) {
      setError(saved.error || 'The address could not be saved.');
      return false;
    }
    if (profile) {
      onProfile({
        ...profile,
        address_street: address.street,
        address_city: address.city,
        address_postal_code: address.postal,
        address_country: address.country,
      });
    }
    return true;
  };

  const saveContactPhone = async (): Promise<boolean> => {
    const epochAtStart = phoneEpoch.current;
    const composed = internationalPhone(phoneCountry, phoneNational);
    if (!composed.ok) {
      setPhoneCheck({ phase: 'invalid', message: composed.error });
      revealFieldErrors({ 'contact-phone': composed.error });
      return false;
    }
    if ((profile?.contact_phone ?? '').trim() === composed.e164) {
      setFieldErrors({});
      setPhoneCheck({ phase: 'available', e164: composed.e164 });
      setError(null);
      return true;
    }
    if (phoneCheck.phase === 'taken' && phoneCheck.e164 === composed.e164) return false;
    setFieldErrors({});
    setError(null);
    let available = phoneCheck.phase === 'available' && phoneCheck.e164 === composed.e164;
    if (!available) {
      setPhoneCheck({ phase: 'checking', e164: composed.e164 });
      const checked = await isSupplierContactPhoneAvailable(composed.e164, userId, phoneCountry);
      const duringCheck = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
      if (
        !shouldApplyPhoneCheck({
          startedEpoch: epochAtStart,
          currentEpoch: phoneEpoch.current,
          requestedE164: composed.e164,
          currentE164: duringCheck.ok ? duringCheck.e164 : null,
        })
      ) {
        return false;
      }
      if (checked.error || !checked.available) {
        setPhoneCheck(checked.error ? { phase: 'failed', e164: composed.e164 } : { phase: 'taken', e164: composed.e164 });
        return false;
      }
      setPhoneCheck({ phase: 'available', e164: composed.e164 });
    }
    setBusy(true);
    let saved: { success: boolean; error?: string };
    try {
      saved = await updateSupplierCompanyProfile(userId, { contact_phone: composed.e164 });
    } finally {
      setBusy(false);
    }
    const latest = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
    if (
      !shouldApplyPhoneSave({
        startedEpoch: epochAtStart,
        currentEpoch: phoneEpoch.current,
        attemptedE164: composed.e164,
        currentE164: latest.ok ? latest.e164 : null,
      })
    ) {
      return false;
    }
    if (!saved.success) {
      setPhoneCheck(
        isDuplicatePhoneConstraint(saved.error)
          ? { phase: 'taken', e164: composed.e164 }
          : { phase: 'failed', e164: composed.e164 }
      );
      return false;
    }
    if (profile) onProfile({ ...profile, contact_phone: composed.e164 });
    phoneDirty.current = false;
    return true;
  };

  const exitAndSave = async () => {
    if (!screen || busy || documentBusy || busyTarget) return;
    setBusy(true);
    setBusyTarget('exit');
    setError(null);
    try {
    const countryCode = normalizeCountryCode(companyCountry);
    const registration = countryCode === 'FI' ? normalizeFinnishBusinessId(companyReg) : companyReg.trim();
    const companyOpen =
      (profile?.verification_status ?? '').toLowerCase() !== 'verified' &&
      !(
        (profile?.verification_status ?? '').toLowerCase() === 'pending' &&
        Boolean((profile?.verification_submitted_at ?? '').trim())
      );
    if ((screen === 'company' || screen === 'address') && companyOpen) {
      if (countryCode === 'FI' && companyReg.trim() && !isValidFinnishBusinessId(registration)) {
        setError('Enter a valid Finnish business ID before leaving, or clear it.');
        return;
      }
      const patch: {
        company_legal_name?: string;
        company_registration_number?: string;
        address_city?: string;
        address_postal_code?: string;
        address_street?: string;
        address_country?: string;
      } = {};
      if (companyLegal.trim()) patch.company_legal_name = companyLegal.trim();
      if (registration) patch.company_registration_number = registration;
      if (companyStreet.trim()) patch.address_street = companyStreet.trim();
      if (companyCity.trim()) patch.address_city = companyCity.trim();
      if (companyPostal.trim()) patch.address_postal_code = companyPostal.trim();
      if (companyCountry.trim()) patch.address_country = companyCountry.trim();
      if (Object.keys(patch).length > 0) {
        const saved = await updateSupplierCompanyProfile(userId, patch);
        if (!saved.success) {
          setError(saved.error || 'The company details could not be saved. They are still on this page.');
          return;
        }
      }
    }
    if (screen === 'contact') {
      const epochAtStart = phoneEpoch.current;
      const composed = internationalPhone(phoneCountry, phoneNational);
      if (phoneNational.trim() && !composed.ok) {
        setPhoneCheck({ phase: 'invalid', message: composed.error });
        return;
      }
      if (composed.ok && composed.e164 !== (profile?.contact_phone ?? '').trim()) {
        const confirmed = phoneCheck.phase === 'available' && phoneCheck.e164 === composed.e164;
        if (!confirmed) {
          const checked = await isSupplierContactPhoneAvailable(composed.e164, userId, phoneCountry);
          const duringCheck = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
          if (
            !shouldApplyPhoneCheck({
              startedEpoch: epochAtStart,
              currentEpoch: phoneEpoch.current,
              requestedE164: composed.e164,
              currentE164: duringCheck.ok ? duringCheck.e164 : null,
            })
          ) {
            return;
          }
          if (checked.error || !checked.available) {
            setPhoneCheck(checked.error ? { phase: 'failed', e164: composed.e164 } : { phase: 'taken', e164: composed.e164 });
            return;
          }
        }
        const phoneSaved = await updateSupplierCompanyProfile(userId, { contact_phone: composed.e164 });
        const latest = internationalPhone(phoneCountryRef.current, phoneNationalRef.current);
        if (
          !shouldApplyPhoneSave({
            startedEpoch: epochAtStart,
            currentEpoch: phoneEpoch.current,
            attemptedE164: composed.e164,
            currentE164: latest.ok ? latest.e164 : null,
          })
        ) {
          return;
        }
        if (!phoneSaved.success) {
          setPhoneCheck(
            isDuplicatePhoneConstraint(phoneSaved.error)
              ? { phase: 'taken', e164: composed.e164 }
              : { phase: 'failed', e164: composed.e164 }
          );
          return;
        }
        if (profile) onProfile({ ...profile, contact_phone: composed.e164 });
        phoneDirty.current = false;
      }
    }
    const draftSaved = await persistDraft('quiet');
    if (draftSaved === 'failed') return;
    const progressSaved = await updateSupplierSetupProgress(userId, progressRecord(profile, screen, true));
    if (progressSaved.updatedAt) lastLocalProgressAt.current = progressSaved.updatedAt;
    if (!progressSaved.success) {
      setError(progressSaved.error || 'Progress could not be saved. Your entries are still on this page.');
      return;
    }
    feedback.success('Saved');
    onExit();
    } finally {
      setBusy(false);
      setBusyTarget(null);
    }
  };
  exitRef.current = exitAndSave;

  const back = async () => {
    if (reviewReturn.current && screen && screen === reviewEditStart.current) {
      reviewReturn.current = false;
      reviewReturnImmediate.current = false;
      reviewEditStart.current = null;
      publish('status', 'back');
      return;
    }
    const route = journeyRef.current.length ? journeyRef.current : visible;
    const previous = previousOnboardingScreen(route, screen);
    if (!previous || busy || documentBusy || busyTarget || navLock.current) return;
    navLock.current = true;
    setBusyTarget('back');
    try {
      setError(null);
      const saved = await persistDraft();
      if (saved === 'failed') return;
      const stack = historyStack.current;
      if (stack.length > 1 && stack[stack.length - 2] === previous) {
        const progressSaved = await updateSupplierSetupProgress(userId, progressRecord(profile, previous));
        if (!progressSaved.success) {
          setError(progressSaved.error || 'Progress could not be saved. Your entries are still on this page.');
          return;
        }
        if (progressSaved.updatedAt) lastLocalProgressAt.current = progressSaved.updatedAt;
        // Apply the previous screen before history moves. A late popstate must not
        // leave the URL on one step and the form on another.
        historyStack.current = stack.slice(0, -1);
        screenRef.current = previous;
        setMotion('back');
        setDraft((current) => {
          const updated = { ...current, step: wizardStepForScreen(previous) };
          draftRef.current = updated;
          return updated;
        });
        setScreen(previous);
        historyPending.current = true;
        window.history.back();
        return;
      }
      await publish(previous, 'back');
    } finally {
      navLock.current = false;
      setBusyTarget(null);
    }
  };

  const openPhase = async (phase: SupplierOnboardingPhase) => {
    if (!screen || busy || documentBusy || busyTarget || navLock.current) return;
    navLock.current = true;
    setBusyTarget('phase');
    try {
      const route = journeyRef.current.length ? journeyRef.current : visible;
      const currentPhase = supplierOnboardingScreen(screen).phase;
      if (!canRevisitOnboardingPhase(phase, currentPhase, route)) return;
      const target = onboardingPhaseEntryScreen(phase, route);
      if (!target || target === screen) return;
      setError(null);
      const saved = await persistDraft();
      if (saved === 'failed') return;
      publish(target, 'back');
    } finally {
      navLock.current = false;
      setBusyTarget(null);
    }
  };

  const editStep = (next: SupplierOnboardingScreenId, immediate = false) => {
    if (navLock.current) return;
    reviewReturn.current = true;
    reviewReturnImmediate.current = immediate;
    reviewEditStart.current = next;
    const route = journeyRef.current.length ? journeyRef.current : visible;
    const nextJourney = initialOnboardingJourney(route, next);
    journeyRef.current = nextJourney;
    setJourney(nextJourney);
    publish(next, onboardingMoveDirection(nextJourney, screen, next));
  };

  const onContinue = async () => {
    if (busy || documentBusy || busyTarget || submitting.current || finalizing.current || reviewBusy || navLock.current) return;
    navLock.current = true;
    setBusyTarget('primary');
    try {
    await continueFromScreen();
    } finally {
      navLock.current = false;
      setBusyTarget(null);
    }
  };

  const continueFromScreen = async () => {
    if (!canEdit && screen !== 'company' && screen !== 'address' && screen !== 'status') {
      setError('Your role can view setup but cannot change it.');
      return;
    }
    if (screen === 'company') {
      if (presentationLocked(profile)) {
        await advance('company');
        return;
      }
      const ok = await saveBusinessDetails();
      if (ok) await advance('company');
      return;
    }
    if (screen === 'address') {
      if (presentationLocked(profile)) {
        await advance('address');
        return;
      }
      const ok = await saveBusinessAddress();
      if (ok) await advance('address');
      return;
    }
    if (screen === 'contact') {
      const ok = await saveContactPhone();
      if (ok) await advance('contact');
      return;
    }
    if (screen === 'documents') {
      if (!hasFile) {
        revealFieldErrors({ documents: 'Add the registration document.' });
        return;
      }
      await advance('documents');
      return;
    }
    if (screen === 'person') {
      const errors: Record<string, string> = {};
      if (!draft.rep_first_name.trim()) errors['rep-first'] = 'Enter the first name.';
      if (!draft.rep_last_name.trim()) errors['rep-last'] = 'Enter the last name.';
      const dobErr = validateIsoDob(repDob, { required: true });
      if (dobErr) errors['rep-dob'] = dobErr;
      if (Object.keys(errors).length > 0) {
        revealFieldErrors(errors);
        return;
      }
      const updated = {
        ...draftRef.current,
        rep_first_name: draft.rep_first_name.trim(),
        rep_last_name: draft.rep_last_name.trim(),
        rep_dob: repDob,
      };
      draftRef.current = updated;
      setDraft(updated);
      writeRepresentativeDob(userId, repDob);
      const savedDob = await saveSupplierIdentityPrivate(userId, repDob, draft.beneficial_owners.map((owner) => ({ id: owner.id, dob: owner.dob })));
      if (!savedDob.success) {
        setError(savedDob.error || 'The date of birth could not be saved.');
        return;
      }
      await advance('person');
      return;
    }
    if (screen === 'director') {
      const errors: Record<string, string> = {};
      if (!draft.rep_director_answered) errors['rep-director'] = 'Choose yes or no.';
      if (!draft.rep_owner_answered) errors['rep-owner'] = 'Choose yes or no.';
      if (isCompany && draft.rep_owner_answered && draft.rep_is_owner) {
        const percentErr = validateOwnershipPercent(draft.rep_percent_ownership, { required: true });
        if (percentErr) errors['rep-share'] = percentErr;
      }
      if (Object.keys(errors).length > 0) {
        revealFieldErrors(errors);
        return;
      }
      const soleOwner = isCompany && draft.rep_is_owner && share === 100;
      if (soleOwner) clearOwnerDobs(userId);
      const updated = {
        ...draftRef.current,
        rep_is_director: draft.rep_is_director,
        rep_is_owner: draft.rep_is_owner,
        rep_director_answered: true,
        rep_owner_answered: true,
        rep_percent_ownership: ownershipPercentForDraft(draft.rep_percent_ownership, draft.rep_is_owner),
        representativeSavedAt: new Date().toISOString(),
        ...(soleOwner ? { other_owners: false as const, beneficial_owners: [] } : {}),
      };
      draftRef.current = updated;
      setDraft(updated);
      await advance('director', {
        owns: draft.rep_is_owner,
        share,
        others: soleOwner ? false : draft.other_owners,
      });
      return;
    }
    if (screen === 'others') {
      const errors = otherOwnersIssues({
        otherOwners: draft.other_owners,
        repIsOwner: draft.rep_is_owner,
        repPercent: draft.rep_percent_ownership,
        repFirst: draft.rep_first_name,
        repLast: draft.rep_last_name,
        owners: draft.beneficial_owners,
      });
      if (Object.keys(errors).length > 0) {
        revealFieldErrors(errors);
        return;
      }
      const kept = draft.other_owners
        ? draft.beneficial_owners.map((row) => ({
            ...row,
            first_name: row.first_name.trim(),
            last_name: row.last_name.trim(),
            percent_ownership: ownershipPercentForDraft(row.percent_ownership, true),
          }))
        : [];
      if (!draft.other_owners) clearOwnerDobs(userId);
      const updated = { ...draftRef.current, other_owners: draft.other_owners, beneficial_owners: kept };
      draftRef.current = updated;
      setDraft(updated);
      const savedOwners = await saveSupplierIdentityPrivate(
        userId,
        repDob,
        kept.map((owner) => ({ id: owner.id, dob: owner.dob }))
      );
      if (!savedOwners.success) {
        setError(savedOwners.error || 'The owner details could not be saved.');
        return;
      }
      await advance('others', {
        others: draft.other_owners,
        hasExtraOwner: kept.some((row) => row.first_name.length > 0),
      });
      return;
    }
    if (screen === 'identity') {
      if (!identityDocumentType) {
        revealFieldErrors({ identity: 'Choose the type of identity document.' });
        return;
      }
      await advance('identity', { identityDocumentType });
      return;
    }
    if (screen === 'identity-front' || screen === 'identity-back') {
      const slot: IdentitySideSlot = screen === 'identity-front' ? 'person_primary' : 'person_secondary';
      if (!identityFileIds[slot]) {
        revealFieldErrors({
          identity: screen === 'identity-front' ? 'Upload the front of the document.' : 'Upload the back of the document.',
        });
        return;
      }
      await advance(screen);
      return;
    }
    if (screen === 'bank') {
      if (isVerifiedPayoutAccount(profile) || (!iban.trim() && draft.bankSavedAt)) {
        await advance('bank');
        return;
      }
      const ibanError = validateIban(iban, businessCountryCode(companyCountry || profile?.address_country || ''));
      if (ibanError) {
        revealFieldErrors({ iban: ibanError });
        return;
      }
      writeStoredIban(userId, iban);
      await advance('bank');
      return;
    }
    if (draftReview) {
      if (submissionIssues.length > 0) {
        setReviewAttempted(true);
        return;
      }
      void completeSetup();
      return;
    }
    if (verification.actionLabel && snapshot.nextScreen !== screen) {
      const route = journeyRef.current.length ? journeyRef.current : visible;
      const nextJourney = initialOnboardingJourney(route, snapshot.nextScreen);
      journeyRef.current = nextJourney;
      setJourney(nextJourney);
      publish(snapshot.nextScreen, onboardingMoveDirection(nextJourney, screen, snapshot.nextScreen));
      return;
    }
    onExit();
  };

  const submitIdentity = async (quiet = false, dobSource?: string): Promise<string | null> => {
    if (submitting.current) return 'Submission is already in progress.';
    const dob = parsePayoutWizardDob(dobSource || repDob);
    if (!dob) return 'Enter a valid date of birth.';
    const country = businessCountryCode(profile?.address_country || companyCountry || '');
    if (isCompany && country === 'FI' && !isValidFinnishBusinessId(profile?.company_registration_number)) {
      return 'The Finnish Business ID on the company record needs to be corrected before it can be sent.';
    }
    if (!hasAccount) {
      const ensured = await invokeConnectSupplierOnboarding('ensure_account');
      if (!ensured.success) {
        return connectOnboardingUserMessage(ensured.error) || 'A payout account could not be opened yet.';
      }
      const refreshed = await fetchSupplierProfile(userId);
      if (refreshed) onProfile(refreshed);
      if (!refreshed?.stripe_connected_account_id) return 'A payout account could not be opened yet.';
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    const transitionId = quiet
      ? 0
      : beginAuthTransition({
          intent: 'setup',
          title: 'Sending your details...',
          message: 'One moment.',
        });
    const fail = (message: string) => {
      setBusy(false);
      submitting.current = false;
      setError(message);
      if (!quiet) failAuthTransition(transitionId, message);
      return message;
    };
    const business = await invokeConnectSupplierOnboarding('submit_business', {
      business: {
        legal_name: profile?.company_legal_name?.trim() || undefined,
        business_type: profile?.business_type || undefined,
        registration_number: profile?.company_registration_number?.trim() || undefined,
        phone: profile?.contact_phone?.trim() || undefined,
        address: {
          line1: (profile?.address_street ?? '').trim(),
          city: (profile?.address_city ?? '').trim(),
          postal_code: (profile?.address_postal_code ?? '').trim(),
          country,
        },
      },
    });
    if (!business.success) return fail(connectOnboardingUserMessage(business.error));
    const ownership = draft.rep_is_owner ? share : null;
    const person = await invokeConnectSupplierOnboarding('submit_representative', {
      representative: {
        first_name: draft.rep_first_name.trim(),
        last_name: draft.rep_last_name.trim(),
        email: draft.rep_email.trim() || undefined,
        phone: profile?.contact_phone?.trim() || undefined,
        title: draft.rep_title.trim() || undefined,
        dob,
        address: {
          line1: (profile?.address_street ?? '').trim(),
          city: (profile?.address_city ?? '').trim(),
          postal_code: (profile?.address_postal_code ?? '').trim(),
          country,
        },
        relationship: {
          owner: draft.rep_is_owner,
          executive: true,
          director: isCompany ? draft.rep_is_director : false,
          percent_ownership: ownership,
        },
      },
    });
    if (!person.success) return fail(connectOnboardingUserMessage(person.error));
    const extraOwners = draft.other_owners ? draft.beneficial_owners.filter((row) => row.first_name.trim()) : [];
    if (extraOwners.length > 0) {
      const payload = [];
      for (const row of extraOwners) {
        const ownerDob = parsePayoutWizardDob(row.dob);
        const ownerShare = parseOwnershipPercent(row.percent_ownership);
        if (!ownerDob || ownerShare == null) {
          return fail('Check each additional owner’s date of birth and share, then try again.');
        }
        payload.push({
          first_name: row.first_name.trim(),
          last_name: row.last_name.trim(),
          dob: ownerDob,
          percent_ownership: ownerShare,
          address: {
            line1: (profile?.address_street ?? '').trim(),
            city: (profile?.address_city ?? '').trim(),
            postal_code: (profile?.address_postal_code ?? '').trim(),
            country,
          },
        });
      }
      const owners = await invokeConnectSupplierOnboarding('submit_beneficial_owners', { owners: payload });
      if (!owners.success) return fail(connectOnboardingUserMessage(owners.error));
    }
    const next = await fetchSupplierProfile(userId);
    if (next) onProfile(next);
    setDraft((current) => ({ ...current, representativeSavedAt: new Date().toISOString(), rep_dob: '' }));
    if (!quiet) setRepDob('');
    setBusy(false);
    submitting.current = false;
    if (!quiet) {
      finishSupplierSetupStep(
        transitionId,
        next,
        'Verification sent',
        'We have your details for review. This is not an approval.',
      );
    }
    return null;
  };

  const submitBank = async (quiet = false, ibanSource?: string): Promise<string | null> => {
    if (submitting.current) return 'Submission is already in progress.';
    if (isVerifiedPayoutAccount(profile)) return null;
    const holder = (profile?.company_legal_name || companyLegal || '').trim();
    const storedIban = (ibanSource ?? '').trim() || (iban.trim() ? iban : readStoredIban(userId));
    const companyCode = businessCountryCode(companyCountry || profile?.address_country || '');
    const ibanCountry = compactIban(storedIban).slice(0, 2);
    const country = companyCode || (countryAcceptsIbanPayout(ibanCountry) ? ibanCountry : '');
    const ibanError = validateIban(storedIban, country);
    if (!holder || ibanError) return ibanError ?? 'The company legal name is missing.';
    submitting.current = true;
    setBusy(true);
    setError(null);
    const transitionId = quiet
      ? 0
      : beginAuthTransition({
          intent: 'setup',
          title: 'Saving your payout account...',
          message: 'One moment.',
        });
    const fail = (message: string) => {
      setBusy(false);
      submitting.current = false;
      setError(message);
      if (!quiet) failAuthTransition(transitionId, message);
      return message;
    };
    const tokenized = await createBankAccountToken({
      country,
      currency: profile?.connect_default_currency || 'eur',
      accountNumber: storedIban,
      accountHolderName: holder,
      accountHolderType: isCompany ? 'company' : 'individual',
    });
    if ('error' in tokenized) return fail(tokenized.error);
    const attached = await invokeConnectSupplierOnboarding('attach_bank_token', {
      bank_token: tokenized.tokenId,
    });
    if (!attached.success) return fail(connectOnboardingUserMessage(attached.error));
    writeStoredIban(userId, '');
    setIban('');
    const next = await fetchSupplierProfile(userId);
    if (next) onProfile(next);
    setDraft((current) => ({
      ...current,
      bankSavedAt: new Date().toISOString(),
      bankLast4: null,
    }));
    setBusy(false);
    submitting.current = false;
    if (!quiet) {
      finishSupplierSetupStep(
        transitionId,
        next,
        'Payout account saved',
        'The account is saved. This does not enable payouts or approve the company.',
      );
    }
    return null;
  };

  const completeSetup = async () => {
    if (submissionLocked || submitting.current || finalizing.current || busy) {
      setError('Submission is already in progress. Wait for it to finish.');
      return;
    }
    finalizing.current = true;
    try {
    if (!supabase) {
      setError('The application could not be submitted.');
      return;
    }
    const existingSession = await supabase.auth.getSession();
    const expiresAt = (existingSession.data.session?.expires_at ?? 0) * 1000;
    const sessionReady = Boolean(existingSession.data.session) && expiresAt > Date.now() + 60_000;
    if (!sessionReady) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error || !refreshed.data.session) {
        setError('Your partner session ended. Sign in again, then choose Submit for verification.');
        return;
      }
    }
    const representativeName = [draft.rep_first_name, draft.rep_last_name].filter(Boolean).join(' ').trim();
    let dobValue = repDob;
    let ibanValue = iban;
    if (userId && (!parsePayoutWizardDob(dobValue) || (!ibanValue.trim() && !draft.bankSavedAt))) {
      const stored = await fetchSupplierIdentityPrivate(userId);
      if (!parsePayoutWizardDob(dobValue) && stored?.representative_date_of_birth) {
        dobValue = stored.representative_date_of_birth;
      }
      if (!ibanValue.trim() && stored?.iban) ibanValue = stored.iban;
    }
    const supplierTermsAccepted =
      draft.supplier_terms_version === PARTNER_TERMS_VERSION && Boolean(draft.supplier_terms_accepted_at);
    const baseBlocker = onboardingReviewBlocker({
      legalName: companyLegal,
      registrationNumber: companyReg,
      street: companyStreet,
      postal: companyPostal,
      city: companyCity,
      country: companyCountry || profile?.address_country || '',
      phone: profile?.contact_phone || '',
      displayName: profile?.display_name || '',
      directors: profile?.managing_directors || '',
      vatId: profile?.vat_id || '',
      documentPath: profile?.company_registration_document_path || '',
      representativeName,
      consent: supplierTermsAccepted,
      termsAccepted: supplierTermsAccepted,
      ibanPresent: ibanValue.trim().length > 0 || Boolean(draft.bankSavedAt) || Boolean(profile?.payout_iban_last4?.trim()) || isVerifiedPayoutAccount(profile),
      dateOfBirthPresent: Boolean(parsePayoutWizardDob(dobValue)),
    });
    const ownsEntireCompany =
      isCompany && draft.rep_is_owner && parseOwnershipPercent(draft.rep_percent_ownership) === 100;
    const roleError = !isCompany
      ? null
      : !draft.rep_director_answered || !draft.rep_owner_answered
        ? 'Confirm the representative’s role and ownership.'
        : draft.rep_is_owner && validateOwnershipPercent(draft.rep_percent_ownership, { required: true })
          ? validateOwnershipPercent(draft.rep_percent_ownership, { required: true })
          : ownsEntireCompany
            ? null
            : Object.values(otherOwnersIssues({
              otherOwners: draft.other_owners,
              repIsOwner: draft.rep_is_owner,
              repPercent: draft.rep_percent_ownership,
              repFirst: draft.rep_first_name,
              repLast: draft.rep_last_name,
              owners: draft.beneficial_owners,
            }))[0] ?? null;
    const payoutError = isVerifiedPayoutAccount(profile) || (!ibanValue.trim() && (draft.bankSavedAt || profile?.payout_iban_last4?.trim()))
      ? null
      : validateIban(ibanValue, businessCountryCode(companyCountry || profile?.address_country || ''));
    const agreementError = draft.tos_accepted ? null : 'Accept the recipient agreement to submit this application.';
    const blocker = baseBlocker || roleError || payoutError || agreementError;
    if (blocker) {
      setError(blocker);
      return;
    }
    if (!isVerifiedPayoutAccount(profile)) {
      const compact = compactIban(ibanValue);
      if (compact) {
        const savedBank = await saveSupplierPayoutIban(userId, compact);
        if (!savedBank.success) {
          setError(savedBank.error || 'The bank account could not be saved.');
          return;
        }
        if (profile) onProfile({ ...profile, payout_iban: null, payout_iban_last4: compact.slice(-4), payout_method: 'bank' });
      }
    }
    const savedIdentity = await saveSupplierIdentityPrivate(
      userId,
      dobValue,
      draft.beneficial_owners.map((owner) => ({ id: owner.id, dob: owner.dob }))
    );
    if (!savedIdentity.success) {
      setError(savedIdentity.error || 'The representative details could not be saved.');
      return;
    }
    setReviewBusy(true);
    const saved = await persistDraft();
    if (saved === 'failed') return;
    const alreadyVerified = (profile?.verification_status ?? '').trim().toLowerCase() === 'verified';
    const review = alreadyVerified
      ? { ok: true as const, profile, submittedAt: profile?.verification_submitted_at ?? '', supplierId: userId }
      : await submitSupplierBusinessForReview(
      userId,
      onboardingBusinessReviewDraft({
        legalName: companyLegal,
        registrationNumber: companyReg,
        street: companyStreet,
        postal: companyPostal,
        city: companyCity,
        country: companyCountry || profile?.address_country || '',
        phone: profile?.contact_phone || '',
        displayName: profile?.display_name || '',
        directors: profile?.managing_directors || representativeName,
        vatId: profile?.vat_id || '',
        documentPath: profile?.company_registration_document_path || '',
        representativeName,
        consent: true,
        termsAccepted: true,
        ibanPresent: true,
        dateOfBirthPresent: true,
      })
    );
    if (!review.ok) {
      setError(review.error);
      return;
    }
    if (review.profile) onProfile(review.profile);
    const transitionId = beginAuthTransition({
      intent: 'setup',
      title: 'Submitting your application',
      message: 'Saving your application.',
    });
    const queued = await invokeConnectSupplierOnboarding('queue_onboarding', {
      tos_accepted: draft.tos_accepted === true,
      agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
      supplier_terms_accepted: supplierTermsAccepted,
      supplier_terms_version: draft.supplier_terms_version ?? undefined,
    });
    if (!queued.success || queued.queued !== true) {
      const message = 'Your application could not be saved. Nothing was submitted.';
      failAuthTransition(transitionId, message);
      setError(message);
      return;
    }
    setSubmissionLocked(true);
    const next = await fetchSupplierProfile(userId);
    if (next) onProfile(next);
    writeRepresentativeDob(userId, '');
    setRepDob('');
    setError(null);
    succeedAuthTransition(transitionId, {
      title: 'Application submitted',
      message:
        'Thank you for submitting your details. We are now reviewing your application. You will receive an email once your account has been verified.',
      page: 'partner',
      actionLabel: 'Go to dashboard',
      navigate: () => onExit(),
    });
    } finally {
      finalizing.current = false;
      setReviewBusy(false);
    }
  };

  const onUpload = async (file: File, reportProgress?: (ratio: number) => void): Promise<string | null> => {
    if (!canEdit || !userId || docLock.current) return 'This document cannot be changed right now.';
    docLock.current = true;
    externalWrite.current += 1;
    setDocumentBusy(true);
    setError(null);
    clearFieldError('documents');
    try {
      const up = await uploadSupplierVerificationDocument(userId, file, { onProgress: reportProgress });
      if (!up.path) return up.error || 'That document could not be uploaded.';
      const saved = await patchSupplierProfile(userId, { company_registration_document_path: up.path });
      if (!saved.success) return saved.error || 'That document could not be saved.';
      if (profile) onProfile({ ...profile, company_registration_document_path: up.path });
      setError(null);
      return null;
    } finally {
      setDocumentBusy(false);
      docLock.current = false;
      externalWrite.current = Math.max(0, externalWrite.current - 1);
    }
  };

  const onStageIdentity = async (
    slot: 'person_primary' | 'person_secondary',
    file: File,
    _reportProgress: (ratio: number) => void
  ): Promise<string | null> => {
    if (!userId || identityBusy) return 'Wait for the current upload to finish.';
    const problem = stripeIdentityFileError(file);
    if (problem) return problem;
    externalWrite.current += 1;
    const contentType = file.type === 'image/jpg' || file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg')
      ? 'image/jpeg'
      : file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'application/pdf');
    setIdentityBusy(true);
    setError(null);
    clearFieldError('identity');
    try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    const staged = await invokeConnectSupplierOnboarding('stage_identity_document', {
      identity_upload: {
        slot,
        filename: file.name,
        content_type: contentType,
        content_base64: btoa(binary),
        document_type: identityDocumentTypeRef.current ?? undefined,
      },
    });
    if (!staged.success || !staged.file_id) {
      return connectOnboardingUserMessage(staged.error) || 'That document could not be sent.';
    }
    if (staged.wizard_draft_updated_at) draftUpdatedAt.current = staged.wizard_draft_updated_at;
    const next = await fetchSupplierProfile(userId);
    const nameKey = slot === 'person_primary' ? 'person_primary_name' : 'person_secondary_name';
    const filesOf = (row: SupplierProfileRow | null | undefined) => {
      const raw = row?.payout_wizard_draft?.identity_files;
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    };
    const storedId = filesOf(next)[slot];
    const confirmed: SupplierProfileRow | null = storedId === staged.file_id && next
      ? next
      : profile
        ? {
            ...profile,
            ...(next ?? {}),
            payout_wizard_draft_updated_at: staged.wizard_draft_updated_at ?? next?.payout_wizard_draft_updated_at ?? profile.payout_wizard_draft_updated_at,
            payout_wizard_draft: {
              ...(next?.payout_wizard_draft ?? profile.payout_wizard_draft ?? {}),
              identity_files: {
                ...filesOf(profile),
                ...filesOf(next),
                [slot]: staged.file_id,
                [nameKey]: file.name,
              },
            },
          }
        : null;
    if (!confirmed || filesOf(confirmed)[slot] !== staged.file_id) {
      return 'The document reference could not be saved.';
    }
    onProfile(confirmed);
    setError(null);
    return null;
    } finally {
      setIdentityBusy(false);
      externalWrite.current = Math.max(0, externalWrite.current - 1);
    }
  };

  const clearIdentitySide = async (slot: IdentitySideSlot): Promise<string | null> => {
    if (!userId) return 'Sign in again to remove this document.';
    const stored = {
      ...draftRef.current,
      rep_dob: '',
      beneficial_owners: draftRef.current.beneficial_owners.map((row) => ({ ...row, dob: '' })),
    };
    const removed = await invokeConnectSupplierOnboarding('save_wizard_draft', {
      wizard_draft: {
        ...toServerPayoutWizardDraft(stored),
        identity_files: ((profile?.payout_wizard_draft?.identity_files ?? {}) as Record<string, unknown>),
      },
      identity_files_clear: [slot],
      wizard_draft_based_on: draftUpdatedAt.current,
    });
    if (removed.wizard_draft_updated_at) draftUpdatedAt.current = removed.wizard_draft_updated_at;
    if (!removed.success) return removed.error || 'The document could not be removed.';
    const next = await fetchSupplierProfile(userId);
    if (next) onProfile(next);
    return null;
  };

  const onRemoveDocument = async () => {
    const path = profile?.company_registration_document_path?.trim() ?? '';
    if (!canEdit || !userId || !path || docLock.current) return;
    docLock.current = true;
    setDocumentBusy(true);
    setError(null);
    try {
    const saved = await patchSupplierProfile(userId, { company_registration_document_path: null });
    if (!saved.success) {
      setError(saved.error || 'The document could not be removed.');
      return;
    }
    await removeSupplierVerificationDocumentFile(path);
    if (profile) onProfile({ ...profile, company_registration_document_path: null });
    } finally {
      setDocumentBusy(false);
      docLock.current = false;
    }
  };

  if (!screen) {
    return (
      <div className="supplier-onboarding-restore" data-cert="p953" data-onboarding-screen="loading" aria-busy="true" aria-live="polite">
        <span className="sr-only">Loading your details</span>
        <Skeleton className="h-3 w-24" />
        <Skeleton className="mt-3 h-8 w-56 max-w-full" />
        <Skeleton className="mt-3 h-4 w-full max-w-md" />
        <div className="mt-8 max-w-lg">
          <SkeletonFormFields count={3} />
        </div>
      </div>
    );
  }

  const meta = supplierOnboardingScreen(screen);
  const route = journey.length ? journey : visible;
  const overall = onboardingOverallStep(route, screen);
  const progressPct = (overall.index / Math.max(overall.total, 1)) * 100;
  const controlsLocked = busy || documentBusy || identityBusy || reviewBusy || submissionLocked || busyTarget !== null;
  const verification = supplierVerificationState(profile);
  const companyPresentation = companyOnboardingPresentation({
    verified: (profile?.verification_status ?? '').toLowerCase() === 'verified',
    pendingReview:
      (profile?.verification_status ?? '').toLowerCase() === 'pending' &&
      Boolean((profile?.verification_submitted_at ?? '').trim()),
    hasCompany: Boolean(profile?.company_legal_name?.trim() && profile?.company_registration_number?.trim()),
  });
  const submittedForReview = Boolean((profile?.verification_submitted_at ?? '').trim());
  const companyStatus = (profile?.verification_status ?? '').toLowerCase();
  const correctionOpen = companyStatus === 'rejected' || Boolean((profile?.business_verification_feedback ?? '').trim());
  const agreementDue = [
    ...(profile?.connect_requirements_currently_due ?? []),
    ...(profile?.connect_requirements_past_due ?? []),
  ].some((key) => /terms_of_service|tos_acceptance/i.test(String(key)));
  const draftReview = supplierReviewSubmissionOpen({
    screen,
    verificationStatus: companyStatus,
    submitted: submittedForReview,
    correctionOpen,
    agreementDue,
    recipientMissing: !hasAccount,
  });
  const title =
    draftReview
      ? 'Review and submit'
      : screen === 'status'
        ? verification.title
      : screen === 'company'
        ? companyPresentation.title
        : meta.title;
  const body = draftReview
    ? 'Review your information before submitting for verification.'
    : screen === 'status'
      ? verification.summary
      : screen === 'company'
        ? companyPresentation.body
        : meta.body;
  const addressLine = [profile?.address_street, profile?.address_postal_code, profile?.address_city, profile?.address_country]
    .filter(Boolean)
    .join(', ');
  const supplierTermsAccepted =
    draft.supplier_terms_version === PARTNER_TERMS_VERSION && Boolean(draft.supplier_terms_accepted_at);
  const ownsEntireCompany =
    isCompany && draft.rep_is_owner && parseOwnershipPercent(draft.rep_percent_ownership) === 100;
  const ownerIssue = isCompany && !ownsEntireCompany
    ? Object.values(otherOwnersIssues({
        otherOwners: draft.other_owners,
        repIsOwner: draft.rep_is_owner,
        repPercent: draft.rep_percent_ownership,
        repFirst: draft.rep_first_name,
        repLast: draft.rep_last_name,
        owners: draft.beneficial_owners,
      }))[0] ?? null
    : null;
  const payoutBlocker = isVerifiedPayoutAccount(profile) || (!iban.trim() && (draft.bankSavedAt || profile?.payout_iban_last4?.trim()))
    ? null
    : validateIban(iban, businessCountryCode(companyCountry || profile?.address_country || ''));
  const submissionIssues: OnboardingReviewIssue[] = draftReview
    ? [
        ...onboardingReviewIssues({
          legalName: companyLegal,
          registrationNumber: companyReg,
          street: companyStreet,
          postal: companyPostal,
          city: companyCity,
          country: companyCountry || profile?.address_country || '',
          phone: profile?.contact_phone || '',
          displayName: profile?.display_name || '',
          directors: profile?.managing_directors || '',
          vatId: profile?.vat_id || '',
          documentPath: profile?.company_registration_document_path || '',
          representativeName: [draft.rep_first_name, draft.rep_last_name].filter(Boolean).join(' ').trim(),
          consent: supplierTermsAccepted,
          termsAccepted: supplierTermsAccepted,
          ibanPresent: iban.trim().length > 0 || Boolean(draft.bankSavedAt) || Boolean(profile?.payout_iban_last4?.trim()) || isVerifiedPayoutAccount(profile),
          dateOfBirthPresent: Boolean(parsePayoutWizardDob(repDob)),
        }).filter((issue) => issue.screen !== 'bank' && issue.screen !== 'terms'),
        ...(isCompany && (!draft.rep_director_answered || !draft.rep_owner_answered)
          ? [{ message: 'Confirm the representative’s role and ownership.', screen: 'director' as const }]
          : []),
        ...(isCompany && draft.rep_is_owner && validateOwnershipPercent(draft.rep_percent_ownership, { required: true })
          ? [{ message: validateOwnershipPercent(draft.rep_percent_ownership, { required: true }) || '', screen: 'director' as const }]
          : []),
        ...(ownerIssue ? [{ message: ownerIssue, screen: 'others' as const }] : []),
        ...(payoutBlocker ? [{ message: payoutBlocker, screen: 'bank' as const }] : []),
        ...(supplierTermsAccepted
          ? []
          : [{ message: 'Agree to the Traverion Supplier Terms.', screen: 'terms' as const }]),
        ...(draft.tos_accepted
          ? []
          : [{ message: 'Accept the recipient agreement.', screen: 'terms' as const }]),
      ]
    : [];
  const submissionBlocker = submissionIssues[0]?.message ?? null;
  const updateOwner = (id: string, patch: Partial<PayoutWizardDraft['beneficial_owners'][number]>, errorKey?: string) => {
    draftEdited.current = true;
    if (errorKey) clearFieldError(errorKey);
    setDraft((current) => ({
      ...current,
      beneficial_owners: current.beneficial_owners.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  };
  const addOwner = () => {
    draftEdited.current = true;
    setDraft((current) => ({ ...current, other_owners: true, beneficial_owners: [...current.beneficial_owners, emptyBeneficialOwner()] }));
  };
  const removeOwner = (id: string) => {
    draftEdited.current = true;
    writeOwnerDob(userId, id, '');
    setDraft((current) => ({
      ...current,
      beneficial_owners: current.beneficial_owners.filter((row) => row.id !== id),
    }));
  };
  const chooseOtherOwners = async (yes: boolean) => {
    draftEdited.current = true;
    clearFieldError('other-owners');
    if (!yes) {
      const filled = draft.beneficial_owners.some((row) => row.first_name.trim() || row.last_name.trim() || row.dob || row.percent_ownership || row.controls);
      if (filled) {
        const confirmed = await ask({
          title: 'Remove additional owners?',
          description: 'Choosing No clears the other owners entered on this step.',
          confirmLabel: 'Remove owners',
          destructive: true,
        });
        if (!confirmed) return;
      }
      clearOwnerDobs(userId);
      setDraft((current) => ({ ...current, other_owners: false, beneficial_owners: [] }));
      return;
    }
    setDraft((current) => ({
      ...current,
      other_owners: true,
      beneficial_owners: current.beneficial_owners.length > 0 ? current.beneficial_owners : [emptyBeneficialOwner()],
    }));
  };
  const combinedOwnershipError = otherOwnersIssues({
    otherOwners: draft.other_owners,
    repIsOwner: draft.rep_is_owner,
    repPercent: draft.rep_percent_ownership,
    repFirst: draft.rep_first_name,
    repLast: draft.rep_last_name,
    owners: draft.beneficial_owners,
  })['other-owners'];
  const combinedOwnershipMessage = combinedOwnershipError?.includes('cannot exceed') ? combinedOwnershipError : null;
  const identityFileRecord = ((profile?.payout_wizard_draft?.identity_files ?? {}) as {
    person_primary?: string | null;
    person_secondary?: string | null;
    person_primary_name?: string | null;
    person_secondary_name?: string | null;
    document_type?: string | null;
  });
  const identityFileIds = identityFileRecord;
  const identityCountry = businessCountryCode(companyCountry || profile?.address_country || '');
  const personIdentitySlots = identityDocumentSlots({
    country: identityCountry,
    businessType: isCompany ? 'company' : 'individual',
    due,
    hasAccount,
  }).filter((slot): slot is 'person_primary' | 'person_secondary' => slot !== 'business_registration');
  const requiredIdentitySlots = requiredIdentitySideSlots({
    documentType: identityDocumentType,
    due,
    stripeSlots: personIdentitySlots,
  });
  const identityTypeName = identityDocumentType ? identityDocumentTypeLabel(identityDocumentType) : 'Not selected';
  const identityFrontStatus = identityFileIds.person_primary?.startsWith('file_') ? 'Saved' : 'Not saved';
  const identityBackStatus = identityFileIds.person_secondary?.startsWith('file_') ? 'Saved' : 'Not saved';
  const identityBackShown = requiredIdentitySlots.includes('person_secondary') || identityFileIds.person_secondary?.startsWith('file_') === true;
  const payoutCountry = identityCountry;
  const payoutsUseIban = !payoutCountry || countryAcceptsIbanPayout(payoutCountry);
  const primary = draftReview
    ? 'Submit for verification'
    : screen === 'status'
      ? verification.actionLabel ?? 'Done'
      : 'Continue';
  const composedPhone = internationalPhone(phoneCountry, phoneNational);
  const phoneMessage = phoneFieldMessage(phoneCheck);
  const beginPhoneEdit = () => {
    phoneEpoch.current += 1;
    phoneDirty.current = true;
    setError(null);
    clearFieldError('contact-phone');
    setPhoneCheck({ phase: 'editing' });
  };
  const mandatoryReady = screenReady({
    screen,
    companyLocked,
    companyLegal,
    businessIdError: businessIdError(),
    addressErrors: addressFieldErrors({
      street: companyStreet.trim(),
      postal: companyPostal.trim(),
      city: companyCity.trim(),
      country: companyCountry.trim(),
    }),
    hasFile,
    firstName: draft.rep_first_name,
    lastName: draft.rep_last_name,
    repDob,
    isCompany,
    directorAnswered: draft.rep_director_answered,
    ownerAnswered: draft.rep_owner_answered,
    owns: draft.rep_is_owner,
    shareInput: draft.rep_percent_ownership,
    otherOwners: draft.other_owners,
    owners: draft.beneficial_owners,
    repFirst: draft.rep_first_name,
    repLast: draft.rep_last_name,
    iban,
    bankSaved: Boolean(draft.bankSavedAt),
    payoutLocked: isVerifiedPayoutAccount(profile),
    country: businessCountryCode(companyCountry || profile?.address_country || ''),
    phoneReady: contactPhoneContinueReady({
      formatOk: composedPhone.ok,
      e164: composedPhone.ok ? composedPhone.e164 : null,
      savedE164: (profile?.contact_phone ?? '').trim(),
      phase: phoneCheck.phase,
      checkedE164: 'e164' in phoneCheck ? phoneCheck.e164 : null,
    }),
    draftReview,
    reviewBlocked: Boolean(submissionBlocker),
    identityReady:
      screen === 'identity'
        ? Boolean(identityDocumentType)
        : screen === 'identity-front'
          ? Boolean(identityFileIds.person_primary)
          : screen === 'identity-back'
            ? Boolean(identityFileIds.person_secondary)
            : true,
  });

  return (
    <div
      className="partner-unified-setup-shell payout-wizard partner-onboarding-frame flex h-full min-h-0 w-full flex-1 overflow-hidden"
      data-cert="p953"
      data-onboarding-screen={screen}
    >
      <ListingCreationWorkspace
        focused
        title="Get ready to host"
        titleId="supplier-onboarding-title"
        persistLabel={null}
        progressCopy=""
        items={[]}
        navLabel="Setup"
        currentLabel={meta.group}
        onSelectIndex={() => undefined}
        onExit={() => void exitAndSave()}
        headerExit={false}
        exitLabel="Exit & save"
        exitDisabled={controlsLocked}
        exitBusy={busyTarget === 'exit'}
        footer={
          <div className="listing-creation-footer-actions flex flex-col gap-2">
            {draftReview ? null : (
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-[#E6EAF0]"
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={Math.max(overall.total, 1)}
              aria-valuenow={overall.index}
              aria-label={`Step ${overall.index} of ${overall.total}`}
            >
              <div
                className="supplier-onboarding-progress h-full bg-[#073b83]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            )}
            <div className="supplier-onboarding-footer">
              <span className="supplier-onboarding-footer__rail" aria-hidden />
              <div className={`supplier-onboarding-footer__actions${draftReview ? ' supplier-onboarding-footer__actions--review' : ''}`}>
              {draftReview ? (
                <>
                  <button
                    type="button"
                    className="stay-nav-btn stay-nav-btn--start touch-manipulation tv-btn-ghost !min-h-11 disabled:opacity-40"
                    onClick={() => void back()}
                    disabled={controlsLocked || (!previousOnboardingScreen(route, screen) && !(reviewReturn.current && screen === reviewEditStart.current))}
                    aria-busy={busyTarget === 'back' || undefined}
                  >
                    <ButtonBusy busy={busyTarget === 'back'}>Back</ButtonBusy>
                  </button>
                  <button
                    type="button"
                    className="stay-nav-btn touch-manipulation tv-btn-ghost !min-h-11 disabled:opacity-40"
                    onClick={() => void exitAndSave()}
                    disabled={controlsLocked}
                    aria-busy={busyTarget === 'exit' || undefined}
                  >
                    <ButtonBusy busy={busyTarget === 'exit'}>Exit & save</ButtonBusy>
                  </button>
                </>
              ) : previousOnboardingScreen(route, screen) || (reviewReturn.current && screen === reviewEditStart.current) ? (
                <button
                  type="button"
                  className="stay-nav-btn stay-nav-btn--start touch-manipulation tv-btn-ghost !min-h-11 disabled:opacity-40"
                  onClick={() => void back()}
                  disabled={controlsLocked}
                  aria-busy={busyTarget === 'back' || undefined}
                >
                  <ButtonBusy busy={busyTarget === 'back'}>Back</ButtonBusy>
                </button>
              ) : (
                <button
                  type="button"
                  className="stay-nav-btn stay-nav-btn--start touch-manipulation tv-btn-ghost !min-h-11 disabled:opacity-40"
                  onClick={() => void exitAndSave()}
                  disabled={controlsLocked}
                  aria-busy={busyTarget === 'exit' || undefined}
                >
                  <ButtonBusy busy={busyTarget === 'exit'}>Exit & save</ButtonBusy>
                </button>
              )}
              <button
                type="button"
                className={`stay-nav-btn stay-nav-btn--end touch-manipulation tv-btn-primary !min-h-11 disabled:opacity-50${primary === 'Continue' ? ' supplier-onboarding-continue' : ''}`}
                onClick={() => void onContinue()}
                disabled={controlsLocked || !mandatoryReady || Boolean(error)}
                aria-busy={busyTarget === 'primary' || reviewBusy || submissionLocked || undefined}
              >
                <ButtonBusy busy={busyTarget === 'primary' || reviewBusy || submissionLocked}>{primary}</ButtonBusy>
              </button>
              </div>
            </div>
          </div>
        }
      >
        <div className="supplier-onboarding-shell">
          <OnboardingStepper
            phase={meta.phase}
            locked={controlsLocked}
            canSelect={(phase) => canRevisitOnboardingPhase(phase, meta.phase, route)}
            onSelect={(phase) => void openPhase(phase)}
          />
          <div className="supplier-onboarding">
          <header className="supplier-onboarding__head">
            <p className="supplier-onboarding__kicker">Step {overall.index} of {overall.total}</p>
            <h1 className="supplier-onboarding__title">{title}</h1>
          </header>
          <div key={screen} className={`supplier-onboarding-pane supplier-onboarding-pane--${motion}`}>
            {body ? <p className="supplier-onboarding__body">{body}</p> : null}
          {screen === 'company' && (companyPresentation.mode === 'form' || companyPresentation.mode === 'draft') ? (
            <div className="supplier-onboarding-grid">
              <OnboardingField id="company-legal" label="Registered legal business name" error={fieldErrors['company-legal']} className="supplier-onboarding-grid__wide">
                <input className="tv-input" value={companyLegal} aria-invalid={Boolean(fieldErrors['company-legal']) || undefined} onChange={(event) => { companyEdited.current = true; clearFieldError('company-legal'); setError(null); setCompanyLegal(event.target.value); }} autoComplete="organization" />
              </OnboardingField>
              <OnboardingField
                id="company-reg"
                label="Business ID"
                help={BUSINESS_REGISTRATION_HELP}
                error={fieldErrors['company-reg']}
              >
                <input className="tv-input" value={companyReg} placeholder={businessRegistrationPlaceholder(companyCountry || profile?.address_country)} aria-invalid={Boolean(fieldErrors['company-reg']) || undefined} onChange={(event) => { companyEdited.current = true; clearFieldError('company-reg'); setError(null); setCompanyReg(event.target.value); }} inputMode="text" />
              </OnboardingField>
            </div>
          ) : null}
          {screen === 'address' && !companyLocked ? (
            <RegisteredBusinessAddress
              value={{
                street: companyStreet,
                postal: companyPostal,
                city: companyCity,
                country: companyCountry,
              }}
              errors={fieldErrors}
              onChange={(next) => {
                companyEdited.current = true;
                setError(null);
                if (next.street !== companyStreet) clearFieldError('address-street');
                if (next.postal !== companyPostal) clearFieldError('address-postal');
                if (next.city !== companyCity) clearFieldError('address-city');
                if (next.country !== companyCountry) clearFieldError('address-country');
                setCompanyStreet(next.street);
                setCompanyPostal(next.postal);
                setCompanyCity(next.city);
                setCompanyCountry(next.country);
              }}
            />
          ) : null}
          {screen === 'address' && companyLocked ? (
            <dl className="supplier-onboarding-facts">
              <div>
                <dt>Registered business address</dt>
                <dd>{addressLine}</dd>
              </div>
            </dl>
          ) : null}
          {screen === 'company' && (companyPresentation.mode === 'verified' || companyPresentation.mode === 'pending') ? (
            <dl className="supplier-onboarding-facts">
              <div>
                <dt>Registered legal business name</dt>
                <dd>{profile?.company_legal_name}</dd>
              </div>
              <div>
                <dt>Business ID</dt>
                <dd>{profile?.company_registration_number}</dd>
              </div>
              <div>
                <dt>Registered business address</dt>
                <dd>{addressLine}</dd>
              </div>
            </dl>
          ) : null}
          {screen === 'contact' ? (
            <div className="supplier-onboarding-phone">
              <OnboardingField id="contact-country" label="Country code">
                <PartnerSelect
                  searchable
                  value={phoneCountry}
                  options={phoneCountryOptions()}
                  aria-label="Country code"
                  onChange={(next) => {
                    if (next === phoneCountry) return;
                    dialTouched.current = true;
                    beginPhoneEdit();
                    setPhoneCountry(next as typeof phoneCountry);
                  }}
                />
              </OnboardingField>
              <OnboardingField
                id="contact-phone"
                label="Phone number"
                help="Saved in international format."
                error={phoneMessage || fieldErrors['contact-phone']}
                status={
                  phoneCheck.phase === 'checking' ? (
                    <p className="supplier-onboarding-field__status" role="status">Checking availability…</p>
                  ) : phoneCheck.phase === 'failed' ? (
                    <button
                      type="button"
                      className="supplier-onboarding-field__retry"
                      onClick={() => setPhoneRetry((current) => current + 1)}
                    >
                      Try again
                    </button>
                  ) : null
                }
              >
                <input
                  className="tv-input"
                  value={phoneNational}
                  inputMode="tel"
                  autoComplete="tel-national"
                  aria-invalid={Boolean(phoneMessage || fieldErrors['contact-phone']) || undefined}
                  aria-describedby={phoneMessage ? 'contact-phone-error' : undefined}
                  placeholder="Enter your phone number"
                  onChange={(event) => {
                    beginPhoneEdit();
                    setPhoneNational(event.target.value);
                  }}
                />
              </OnboardingField>
            </div>
          ) : null}
          {screen === 'documents' ? (
            <div data-field="documents" className={fieldErrors.documents ? 'supplier-onboarding-field--invalid' : undefined}>
            <OnboardingDocumentCard
              country={companyCountry || profile?.address_country || null}
              path={profile?.company_registration_document_path ?? null}
              verificationStatus={profile?.verification_status ?? null}
              submittedAt={profile?.verification_submitted_at ?? null}
              busy={documentBusy}
              error={fieldErrors.documents || error}
              onUpload={onUpload}
              onRemove={onRemoveDocument}
            />
            </div>
          ) : null}
          {screen === 'person' ? (
            <div className="supplier-onboarding-grid">
              <OnboardingField id="rep-first" label="First name" error={fieldErrors['rep-first']}>
                <input
                  className="tv-input"
                  value={draft.rep_first_name}
                  autoComplete="given-name"
                  aria-invalid={Boolean(fieldErrors['rep-first']) || undefined}
                  onChange={(event) => { draftEdited.current = true; clearFieldError('rep-first'); setDraft((current) => ({ ...current, rep_first_name: event.target.value })); }}
                />
              </OnboardingField>
              <OnboardingField id="rep-last" label="Last name" error={fieldErrors['rep-last']}>
                <input
                  className="tv-input"
                  value={draft.rep_last_name}
                  autoComplete="family-name"
                  aria-invalid={Boolean(fieldErrors['rep-last']) || undefined}
                  onChange={(event) => { draftEdited.current = true; clearFieldError('rep-last'); setDraft((current) => ({ ...current, rep_last_name: event.target.value })); }}
                />
              </OnboardingField>
              <OnboardingField id="rep-dob" label="Date of birth" error={fieldErrors['rep-dob']}>
                <DateOfBirthPicker id="rep-dob" value={repDob} onChange={(value) => { clearFieldError('rep-dob'); writeRepresentativeDob(userId, value); setRepDob(value); }} required aria-invalid={Boolean(fieldErrors['rep-dob'])} />
              </OnboardingField>
            </div>
          ) : null}
          {screen === 'director' ? (
            <div className="supplier-onboarding-grid">
              <div className="supplier-onboarding-grid__wide" data-field="rep-director">
                <p className="supplier-onboarding-field__label">Is this person a director?</p>
                <Choice
                  label="Is this person a director?"
                  value={draft.rep_director_answered ? (draft.rep_is_director ? 'yes' : 'no') : ''}
                  onChange={(yes) => {
                    draftEdited.current = true;
                    clearFieldError('rep-director');
                    setDraft((current) => ({ ...current, rep_is_director: yes, rep_director_answered: true }));
                  }}
                />
                {fieldErrors['rep-director'] ? <p className="supplier-onboarding-field__error">{fieldErrors['rep-director']}</p> : null}
              </div>
              <div className="supplier-onboarding-grid__wide" data-field="rep-owner">
                <p className="supplier-onboarding-field__label">Do they own part of the company?</p>
                <Choice
                  label="Do they own part of the company?"
                  value={draft.rep_owner_answered ? (draft.rep_is_owner ? 'yes' : 'no') : ''}
                  onChange={(yes) => {
                    draftEdited.current = true;
                    clearFieldError('rep-owner');
                    if (!yes) clearFieldError('rep-share');
                    setDraft((current) => ({
                      ...current,
                      rep_is_owner: yes,
                      rep_owner_answered: true,
                      rep_percent_ownership: yes ? current.rep_percent_ownership : '',
                    }));
                  }}
                />
                {fieldErrors['rep-owner'] ? <p className="supplier-onboarding-field__error">{fieldErrors['rep-owner']}</p> : null}
                <div
                  className={`supplier-onboarding-share${draft.rep_owner_answered && draft.rep_is_owner ? ' is-open' : ''}`}
                  inert={!(draft.rep_owner_answered && draft.rep_is_owner) || undefined}
                >
                  <div className="supplier-onboarding-share__clip">
                    <OnboardingField id="rep-share" label="Ownership percent" help="The share of the company this person owns. Use 100 if they own it outright." error={fieldErrors['rep-share']} className="supplier-onboarding-field--short">
                      <OwnershipPercentField
                        value={draft.rep_percent_ownership}
                        invalid={Boolean(fieldErrors['rep-share'])}
                        onChange={(next, error) => {
                          draftEdited.current = true;
                          setFieldErrors((current) => {
                            const updated = { ...current };
                            if (error) updated['rep-share'] = error;
                            else delete updated['rep-share'];
                            return updated;
                          });
                          setDraft((current) => ({ ...current, rep_percent_ownership: next }));
                        }}
                      />
                    </OnboardingField>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
          {screen === 'others' ? (
            <div className="supplier-onboarding-grid">
              <div className="supplier-onboarding-grid__wide" data-field="other-owners">
                <p className="supplier-onboarding-field__label">Does anyone else own 25% or more?</p>
                <Choice
                  label="Does anyone else own 25% or more?"
                  value={draft.other_owners == null ? '' : draft.other_owners ? 'yes' : 'no'}
                  onChange={(yes) => { void chooseOtherOwners(yes); }}
                />
                <p className="supplier-onboarding-note">Include direct and indirect ownership. Also include anyone who controls the company even if their share is under 25%.</p>
                {combinedOwnershipMessage || fieldErrors['other-owners'] ? (
                  <p className="supplier-onboarding-field__error">{combinedOwnershipMessage || fieldErrors['other-owners']}</p>
                ) : null}
                <div className={`supplier-onboarding-share${draft.other_owners ? ' is-open' : ''}`}>
                  <div className="supplier-onboarding-share__clip">
                    <div className="supplier-onboarding-owners">
                      {draft.beneficial_owners.map((row, index) => (
                        <section key={row.id} className="supplier-onboarding-owner">
                          <div className="supplier-onboarding-owner__head">
                            <p>Owner {index + 1}</p>
                            <button type="button" className="supplier-onboarding-owner__remove" onClick={() => removeOwner(row.id)}>
                              Remove
                            </button>
                          </div>
                          <div className="supplier-onboarding-grid">
                            <OnboardingField id={`owner-${row.id}-first`} label="First name" error={fieldErrors[`owner-${row.id}-first`]}>
                              <input className="tv-input" value={row.first_name} autoComplete="given-name" aria-invalid={Boolean(fieldErrors[`owner-${row.id}-first`]) || undefined} onChange={(event) => updateOwner(row.id, { first_name: event.target.value }, `owner-${row.id}-first`)} />
                            </OnboardingField>
                            <OnboardingField id={`owner-${row.id}-last`} label="Last name" error={fieldErrors[`owner-${row.id}-last`]}>
                              <input className="tv-input" value={row.last_name} autoComplete="family-name" aria-invalid={Boolean(fieldErrors[`owner-${row.id}-last`]) || undefined} onChange={(event) => updateOwner(row.id, { last_name: event.target.value }, `owner-${row.id}-last`)} />
                            </OnboardingField>
                            <OnboardingField id={`owner-${row.id}-dob`} label="Date of birth" error={fieldErrors[`owner-${row.id}-dob`]}>
                              <DateOfBirthPicker id={`owner-dob-${row.id}`} value={row.dob} onChange={(value) => { writeOwnerDob(userId, row.id, value); updateOwner(row.id, { dob: value }, `owner-${row.id}-dob`); }} required />
                            </OnboardingField>
                            <OnboardingField id={`owner-${row.id}-share`} label="Ownership percent" help="Total share, including ownership through another company." error={fieldErrors[`owner-${row.id}-share`]} className="supplier-onboarding-field--short">
                              <OwnershipPercentField
                                value={row.percent_ownership}
                                invalid={Boolean(fieldErrors[`owner-${row.id}-share`])}
                                onChange={(next, error) => {
                                  const share = parseOwnershipPercent(next);
                                  const threshold = !error && share != null && share < 25 && !row.controls
                                    ? 'Enter at least 25%, including indirect ownership, or confirm that this person controls the company.'
                                    : error;
                                  setFieldErrors((current) => {
                                    const updated = { ...current };
                                    if (threshold) updated[`owner-${row.id}-share`] = threshold;
                                    else delete updated[`owner-${row.id}-share`];
                                    return updated;
                                  });
                                  updateOwner(row.id, { percent_ownership: next });
                                }}
                              />
                            </OnboardingField>
                            <label className="supplier-onboarding-control supplier-onboarding-grid__wide">
                              <input
                                type="checkbox"
                                checked={row.controls}
                                onChange={(event) => updateOwner(row.id, { controls: event.target.checked }, `owner-${row.id}-share`)}
                              />
                              <span>This person controls the company</span>
                            </label>
                          </div>
                        </section>
                      ))}
                      <button type="button" className="tv-btn-secondary supplier-onboarding-owner__add" onClick={addOwner}>
                        Add owner
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
          {screen === 'identity' ? (
            <div className="supplier-uploads" data-field="identity">
              <DocumentTypeChoice
                legend="Document type"
                value={identityDocumentType}
                options={identityDocumentOptions(identityCountry)}
                disabled={identityBusy}
                onChange={(type) => {
                  identityDocumentTypeRef.current = type;
                  setIdentityDocumentType(type);
                  clearFieldError('identity');
                  if (!userId) return;
                  const stored = {
                    ...draftRef.current,
                    rep_dob: '',
                    beneficial_owners: draftRef.current.beneficial_owners.map((row) => ({ ...row, dob: '' })),
                  };
                  void invokeConnectSupplierOnboarding('save_wizard_draft', {
                    wizard_draft: {
                      ...toServerPayoutWizardDraft(stored),
                      identity_files: {
                        ...identityFileRecord,
                        document_type: type,
                      },
                    },
                    wizard_draft_based_on: draftUpdatedAt.current,
                  }).then(async (saved) => {
                    if (saved.wizard_draft_updated_at) draftUpdatedAt.current = saved.wizard_draft_updated_at;
                    if (!saved.success) return;
                    const next = await fetchSupplierProfile(userId);
                    if (next) onProfile(next);
                  });
                }}
              />
              <p className="supplier-onboarding-note">
                {requiredIdentitySlots.includes('person_secondary')
                  ? 'This document needs a front and a back. Each side is uploaded on its own screen.'
                  : identityDocumentType
                    ? 'This document needs the photo page only. The back is skipped.'
                    : 'A passport uses the photo page. A card or license also needs the back.'}
              </p>
              {fieldErrors.identity ? <p className="doc-drop__error" role="alert">{fieldErrors.identity}</p> : null}
            </div>
          ) : null}
          {screen === 'identity-front' || screen === 'identity-back' ? (
            <IdentitySideUpload
              slot={screen === 'identity-front' ? 'person_primary' : 'person_secondary'}
              fileId={identityFileIds[screen === 'identity-front' ? 'person_primary' : 'person_secondary']}
              storedName={screen === 'identity-front' ? identityFileRecord.person_primary_name : identityFileRecord.person_secondary_name}
              busy={identityBusy}
              error={fieldErrors.identity}
              onUpload={(file, reportProgress) =>
                onStageIdentity(screen === 'identity-front' ? 'person_primary' : 'person_secondary', file, reportProgress)
              }
              onRemove={() =>
                clearIdentitySide(screen === 'identity-front' ? 'person_primary' : 'person_secondary')
              }
            />
          ) : null}
          {screen === 'bank' ? (
            <div className="supplier-onboarding-grid">
              <div className="supplier-onboarding-grid__wide">
                <p className="supplier-onboarding-field__label">Account holder</p>
                <p className="supplier-onboarding-account-holder">{(profile?.company_legal_name || companyLegal).trim() || '—'}</p>
              </div>
              {isVerifiedPayoutAccount(profile) ? (
                <p className="supplier-onboarding-note supplier-onboarding-grid__wide">This payout account is already verified.</p>
              ) : (
              <>
              {payoutsUseIban ? (
              <OnboardingField
                id="iban"
                label="IBAN"
                error={fieldErrors.iban}
                className="supplier-onboarding-grid__wide"
              >
                <input
                  id="iban"
                  className="tv-input supplier-onboarding-iban"
                  value={iban}
                  autoComplete="off"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="text"
                  placeholder="Enter your IBAN"
                  aria-invalid={Boolean(fieldErrors.iban) || undefined}
                  onChange={(event) => {
                    const next = formatIbanKeepingCaret(event.target.value, event.target.selectionStart ?? event.target.value.length);
                    clearFieldError('iban');
                    writeStoredIban(userId, next.value);
                    setIban(next.value);
                    requestAnimationFrame(() => {
                      const field = document.getElementById('iban');
                      if (field instanceof HTMLInputElement && document.activeElement === field) {
                        field.setSelectionRange(next.caret, next.caret);
                      }
                    });
                  }}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData('text');
                    if (!text) return;
                    event.preventDefault();
                    const el = event.currentTarget;
                    const start = el.selectionStart ?? el.value.length;
                    const end = el.selectionEnd ?? start;
                    const merged = `${el.value.slice(0, start)}${text}${el.value.slice(end)}`;
                    const next = formatIbanKeepingCaret(merged, start + text.length);
                    clearFieldError('iban');
                    writeStoredIban(userId, next.value);
                    setIban(next.value);
                    requestAnimationFrame(() => {
                      const field = document.getElementById('iban');
                      if (field instanceof HTMLInputElement) field.setSelectionRange(next.caret, next.caret);
                    });
                  }}
                />
              </OnboardingField>
              ) : (
                <p className="supplier-onboarding-note supplier-onboarding-grid__wide">
                  Payouts are not available for this country yet. Traverion pays supported countries by IBAN.
                </p>
              )}
              <p className="supplier-onboarding-note supplier-onboarding-grid__wide">
                {STRIPE_RECIPIENT_DISCLOSURE}{' '}
                <a href={STRIPE_RECIPIENT_AGREEMENT.url} target="_blank" rel="noreferrer">
                  Recipient agreement
                </a>
              </p>
              </>
              )}
            </div>
          ) : null}
          {screen === 'status' && draftReview ? (
            <div className="supplier-review">
              <ReviewSection title="Company" onEdit={() => editStep('company')}>
                <dl className="supplier-review__facts">
                  <ReviewFact label="Registered legal business name" value={companyLegal || profile?.company_legal_name || ''} />
                  <ReviewFact label="Business ID" value={companyReg || profile?.company_registration_number || ''} />
                  <ReviewFact label="Registered business address" value={addressLine} wide />
                  <ReviewFact label="Contact phone" value={formatStoredPhone(profile?.contact_phone)} />
                </dl>
              </ReviewSection>
              <ReviewSection title="Documents" onEdit={() => editStep('documents')}>
                <dl className="supplier-review__facts">
                  <div className="supplier-review__wide">
                    <dt>Registration document</dt>
                    <dd>
                      {profile?.company_registration_document_path ? (
                        <ReviewDocument path={profile.company_registration_document_path} />
                      ) : (
                        <span className="supplier-review__empty">Not uploaded</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </ReviewSection>
              <ReviewSection title="Identity" onEdit={() => editStep('person')}>
                <dl className="supplier-review__facts">
                  <ReviewFact label="Document" value={identityTypeName} />
                  <ReviewFact label="Front" value={identityFrontStatus} />
                  {identityBackShown ? <ReviewFact label="Back" value={identityBackStatus} /> : null}
                  <ReviewFact label="Representative" value={[draft.rep_first_name, draft.rep_last_name].filter(Boolean).join(' ')} />
                  <ReviewFact label="Date of birth" value={formatDobDisplay(repDob)} />
                  {isCompany ? (
                    <ReviewFact label="Director" value={draft.rep_director_answered ? (draft.rep_is_director ? 'Yes' : 'No') : ''} />
                  ) : null}
                  {isCompany ? (
                    <ReviewFact
                      label="Ownership"
                      value={
                        !draft.rep_owner_answered
                          ? ''
                          : draft.rep_is_owner
                            ? `${draft.rep_percent_ownership.trim()}%`
                            : 'No'
                      }
                    />
                  ) : null}
                  {isCompany ? (
                    <div className="supplier-review__wide">
                      <dt>Additional owners</dt>
                      {ownsEntireCompany || draft.other_owners === false ? <dd>None</dd> : null}
                      {!ownsEntireCompany && (draft.other_owners == null || (draft.other_owners && draft.beneficial_owners.length === 0)) ? <dd>Not added yet</dd> : null}
                      {draft.other_owners ? draft.beneficial_owners.map((owner) => (
                        <dd key={owner.id}>
                          {[owner.first_name, owner.last_name].filter(Boolean).join(' ') || 'Owner'}
                          {owner.percent_ownership.trim() ? ` · ${owner.percent_ownership.trim()}%` : ''}
                          {formatDobDisplay(owner.dob) ? ` · ${formatDobDisplay(owner.dob)}` : ''}
                          {owner.controls ? ' · Controls the company' : ''}
                        </dd>
                      )) : null}
                    </div>
                  ) : null}
                </dl>
              </ReviewSection>
              <ReviewSection title="Payouts" onEdit={() => editStep('bank')}>
                <dl className="supplier-review__facts">
                  <ReviewFact label="Account holder" value={(profile?.company_legal_name || companyLegal).trim()} />
                  <ReviewFact
                    label="IBAN"
                    value={
                      iban.trim()
                        ? maskIban(iban)
                        : draft.bankLast4 || profile?.payout_iban_last4
                          ? `Account ending ${draft.bankLast4 || profile?.payout_iban_last4}`
                          : isVerifiedPayoutAccount(profile) || draft.bankSavedAt
                            ? 'Payout account saved'
                            : ''
                    }
                  />
                </dl>
              </ReviewSection>
              <section className="supplier-review__section supplier-review__agreements" aria-labelledby="review-agreements">
                <h2 id="review-agreements">Agreements</h2>
                <div className="supplier-review__agreement" data-field="supplier-terms">
                  <h3>Supplier terms</h3>
                  <p className="supplier-review__support">These terms apply to your Traverion supplier account.</p>
                  <label className="supplier-review__agree">
                    <input
                      type="checkbox"
                      checked={supplierTermsAccepted}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        draftEdited.current = true;
                        clearFieldError('supplier-terms');
                        setDraft((current) => {
                          const updated = {
                            ...current,
                            verification_consent: checked,
                            supplier_terms_version: checked ? PARTNER_TERMS_VERSION : null,
                            supplier_terms_accepted_at: checked ? new Date().toISOString() : null,
                          };
                          draftRef.current = updated;
                          return updated;
                        });
                        void persistDraft('quiet');
                      }}
                    />
                    <span>
                      I have read and agree to the{' '}
                      <a href={PARTNER_TERMS_OF_SERVICE_PATH} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                        Traverion Supplier Terms
                      </a>
                      .
                    </span>
                  </label>
                </div>
                <div className="supplier-review__agreement" data-field="recipient-agreement">
                  <h3>Recipient agreement</h3>
                  <p className="supplier-review__disclosure">{STRIPE_RECIPIENT_DISCLOSURE}</p>
                  <label className="supplier-review__agree">
                    <input
                      type="checkbox"
                      required
                      aria-required="true"
                      checked={draft.tos_accepted}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        draftEdited.current = true;
                        clearFieldError('recipient-agreement');
                        setDraft((current) => {
                          const updated = { ...current, tos_accepted: checked };
                          draftRef.current = updated;
                          return updated;
                        });
                        void persistDraft('quiet');
                      }}
                    />
                    <span>
                      I agree to the{' '}
                      <a href={STRIPE_RECIPIENT_AGREEMENT.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                        Recipient agreement
                      </a>{' '}
                      and the{' '}
                      <a href={STRIPE_RECIPIENT_AGREEMENT.privacyUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                        Stripe Privacy Policy
                      </a>
                      .
                    </span>
                  </label>
                </div>
              </section>
              {reviewAttempted && submissionIssues.length > 0 ? (
                <div className="supplier-review__issues">
                  {submissionIssues.map((issue) => (
                    <button
                      key={`${issue.screen}:${issue.message}`}
                      type="button"
                      className="supplier-review__issue no-lux-interaction"
                      onClick={() => {
                        if (issue.message.toLowerCase().includes('recipient agreement')) {
                          document.querySelector<HTMLInputElement>('[data-field="recipient-agreement"] input')?.focus();
                          return;
                        }
                        if (issue.screen === 'terms') {
                          document.querySelector<HTMLInputElement>('[data-field="supplier-terms"] input')?.focus();
                          return;
                        }
                        editStep(issue.screen, true);
                      }}
                    >
                      {issue.message}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {screen === 'status' && !draftReview ? (
            <div className="supplier-onboarding-card supplier-onboarding-card--review">
              {verification.requirements.map((item) => (
                <p key={item}>{item}</p>
              ))}
              <p className="supplier-onboarding__body">{verification.next}</p>
            </div>
          ) : null}
          {error ? (
            <p className="supplier-onboarding-error" role="alert">
              <span>{error}</span>
              {errorRetry === 'draft' ? (
              <button
                type="button"
                disabled={controlsLocked}
                aria-busy={busyTarget === 'retry' || undefined}
                onClick={() => {
                  if (controlsLocked) return;
                  setBusyTarget('retry');
                  void persistDraft().finally(() => setBusyTarget(null));
                }}
              >
                <ButtonBusy busy={busyTarget === 'retry'}>Try again</ButtonBusy>
              </button>
              ) : null}
            </p>
          ) : null}
          </div>
          </div>
        </div>
      </ListingCreationWorkspace>
      {dialog}
    </div>
  );
}

function screenReady(input: {
  screen: SupplierOnboardingScreenId;
  companyLocked: boolean;
  companyLegal: string;
  businessIdError: string | null;
  addressErrors: Record<string, string>;
  hasFile: boolean;
  firstName: string;
  lastName: string;
  repDob: string;
  isCompany: boolean;
  directorAnswered: boolean;
  ownerAnswered: boolean;
  owns: boolean;
  shareInput: string;
  otherOwners: boolean | null;
  owners: PayoutWizardDraft['beneficial_owners'];
  repFirst: string;
  repLast: string;
  iban: string;
  bankSaved: boolean;
  payoutLocked: boolean;
  country: string;
  phoneReady: boolean;
  draftReview: boolean;
  reviewBlocked: boolean;
  identityReady: boolean;
}): boolean {
  if (input.screen === 'company') {
    if (input.companyLocked) return true;
    return input.companyLegal.trim().length > 0 && input.businessIdError == null;
  }
  if (input.screen === 'address') {
    if (input.companyLocked) return true;
    return Object.keys(input.addressErrors).length === 0;
  }
  if (input.screen === 'contact') return input.phoneReady;
  if (input.screen === 'documents') return input.hasFile;
  if (input.screen === 'identity' || input.screen === 'identity-front' || input.screen === 'identity-back') {
    return input.identityReady;
  }
  if (input.screen === 'person') {
    return (
      input.firstName.trim().length > 0 &&
      input.lastName.trim().length > 0 &&
      validateIsoDob(input.repDob, { required: true }) == null
    );
  }
  if (input.screen === 'director') {
    if (!input.directorAnswered || !input.ownerAnswered) return false;
    if (!(input.isCompany && input.owns)) return true;
    return validateOwnershipPercent(input.shareInput, { required: true }) == null;
  }
  if (input.screen === 'others') {
    return Object.keys(otherOwnersIssues({
      otherOwners: input.otherOwners,
      repIsOwner: input.owns,
      repPercent: input.shareInput,
      repFirst: input.repFirst,
      repLast: input.repLast,
      owners: input.owners,
    })).length === 0;
  }
  if (input.screen === 'bank') {
    if (input.payoutLocked) return true;
    if (!input.iban.trim() && input.bankSaved) return true;
    return validateIban(input.iban, input.country) == null;
  }
  if (input.draftReview) return !input.reviewBlocked;
  return true;
}

function progressRecord(
  profile: SupplierProfileRow | null,
  next: SupplierOnboardingScreenId,
  exited = false
) {
  const existing =
    profile?.setup_progress && typeof profile.setup_progress === 'object' && !Array.isArray(profile.setup_progress)
      ? profile.setup_progress
      : {};
  return {
    ...existing,
    version: 1,
    phase: supplierOnboardingScreen(next).phase,
    screen: next,
    exited,
    payout_step: wizardStepForScreen(next),
    updated_at: new Date().toISOString(),
  };
}

function wizardStepForScreen(id: SupplierOnboardingScreenId): PayoutWizardStepId {
  const phase = supplierOnboardingScreen(id).phase;
  if (phase === 'representative') return 'representative';
  if (phase === 'payout') return 'bank';
  if (phase === 'status') return 'review';
  return 'business';
}

function FieldHelp({ label, text }: { label: string; text: string }) {
  return (
    <button type="button" className="supplier-onboarding-help" aria-label={label}>
      ?
      <span className="supplier-onboarding-help__tip" role="tooltip">
        {text}
      </span>
    </button>
  );
}

function OwnershipPercentField({
  value,
  invalid,
  onChange,
}: {
  value: string;
  invalid?: boolean;
  onChange: (next: string, error: string | null) => void;
}) {
  const apply = (raw: string, input?: HTMLInputElement) => {
    const next = nextOwnershipPercentInput(value, raw);
    if (input && next.value === value) input.value = value;
    onChange(next.value, next.error);
  };
  return (
    <div className="supplier-onboarding-percent">
      <input
        className="tv-input"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        aria-invalid={invalid || undefined}
        onChange={(event) => apply(event.target.value, event.target)}
        onPaste={(event) => {
          event.preventDefault();
          apply(event.clipboardData.getData('text'), event.currentTarget);
        }}
      />
      <span className="supplier-onboarding-percent__suffix" aria-hidden>
        %
      </span>
    </div>
  );
}

function OnboardingField({
  id,
  label,
  help,
  error,
  status,
  className,
  children,
}: {
  id?: string;
  label: string;
  help?: string;
  error?: string | null;
  status?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`supplier-onboarding-field${error ? ' supplier-onboarding-field--invalid' : ''}${className ? ` ${className}` : ''}`}
      data-field={id}
    >
      <div className="supplier-onboarding-field__label">
        <span>{label}</span>
        {help ? <FieldHelp label={`About ${label}`} text={help} /> : null}
      </div>
      {children}
      {error ? <p id={id ? `${id}-error` : undefined} className="supplier-onboarding-field__error">{error}</p> : null}
      {status}
    </div>
  );
}

function Choice({
  label,
  value,
  yes = 'Yes',
  no = 'No',
  onChange,
}: {
  label: string;
  value: 'yes' | 'no' | '';
  yes?: string;
  no?: string;
  onChange: (yes: boolean) => void;
}) {
  return (
    <div className="supplier-onboarding-choices" role="radiogroup" aria-label={label}>
      {([true, false] as const).map((isYes) => {
        const selected = value === (isYes ? 'yes' : 'no');
        return (
          <button
            key={isYes ? 'yes' : 'no'}
            type="button"
            role="radio"
            className={`lc-choice supplier-onboarding-choice min-h-11 rounded-xl px-3.5 text-left text-sm font-semibold text-ink ${selected ? 'lc-choice--selected' : ''}`}
            aria-checked={selected}
            data-selected={selected ? 'true' : 'false'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(isYes)}
          >
            <span className="supplier-onboarding-choice__mark" aria-hidden />
            {isYes ? yes : no}
          </button>
        );
      })}
    </div>
  );
}

function IdentitySideUpload({
  slot,
  fileId,
  storedName,
  busy,
  error,
  onUpload,
  onRemove,
}: {
  slot: IdentitySideSlot;
  fileId?: string | null;
  storedName?: string | null;
  busy: boolean;
  error?: string | null;
  onUpload: (file: File, reportProgress: (ratio: number) => void) => Promise<string | null>;
  onRemove: () => Promise<string | null>;
}) {
  const front = slot === 'person_primary';
  return (
    <div className="supplier-uploads" data-field="identity">
      <DocumentDropzone
        label=""
        accept="image/jpeg,image/png,application/pdf"
        formatLabel="JPEG, PNG, or PDF · 8 MB maximum. Images must be under 8,000 px on each side."
        illustration={front ? 'front' : 'back'}
        disabled={busy}
        saved={fileId?.startsWith('file_') ? { name: storedName || 'Uploaded identity document', detail: 'Saved' } : null}
        error={error && !fileId ? error : null}
        validate={stripeIdentityFileError}
        onUpload={onUpload}
        onRemove={onRemove}
      />
    </div>
  );
}

function onboardingDraftSignature(current: PayoutWizardDraft): string {
  const payload = toServerPayoutWizardDraft({
    ...current,
    rep_dob: '',
    beneficial_owners: current.beneficial_owners.map((row) => ({ ...row, dob: '' })),
  });
  const { step: _step, ...rest } = payload;
  return JSON.stringify(rest);
}

function initialDraft(userId: string, profile: SupplierProfileRow | null): PayoutWizardDraft {
  const saved = userId ? loadPayoutWizardDraft(userId) : null;
  const suggested = suggestRepresentativeNameFromDirectors(profile?.managing_directors);
  let merged = emptyPayoutWizardDraft({
    ...(saved ?? {}),
    tos_accepted: false,
    verification_consent: false,
    rep_dob: '',
  });
  merged = mergeServerPayoutWizardDraft(merged, profile?.payout_wizard_draft ?? null, {
    serverUpdatedAt: profile?.payout_wizard_draft_updated_at,
    localUpdatedAt: saved?.updatedAt ?? null,
  });
  if (!merged.rep_first_name.trim() && suggested?.first_name) merged.rep_first_name = suggested.first_name;
  if (!merged.rep_last_name.trim() && suggested?.last_name) merged.rep_last_name = suggested.last_name;
  merged.rep_dob = '';
  const savedDobs = readOwnerDobs(userId);
  merged.beneficial_owners = merged.beneficial_owners.map((row) => ({
    ...row,
    dob: savedDobs[row.id] ?? '',
  }));
  return merged;
}
