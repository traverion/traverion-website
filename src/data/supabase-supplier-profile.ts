import { REGISTRATION_DOCUMENT_MAX_BYTES } from '../lib/onboarding-document';
import { publishPartnerSetupSaved } from '../lib/partner-setup-sync';
import { mergeSupplierSetupProgress } from '../lib/supplier-onboarding-progress';
import { supabase } from '../lib/supabase';
import { supplierProfileAccess } from '../lib/supplierPortalAccess';
import { normalizePhoneNumber } from '../lib/phoneNormalize';
import { createInflightCache } from '../lib/inflight-dedupe';
import { resolveSupplierId } from './supabase-supplier-team';
import {
  identityPrivateRecord,
  type IdentityPrivateRecord,
} from '../lib/supplier-identity-private';

export type SupplierProfileRow = {
  id: string;
  display_name: string | null;
  contact_phone: string | null;
  payout_method: string | null;
  payout_iban: string | null;
  payout_iban_last4?: string | null;
  payout_bic: string | null;
  payout_paypal_email: string | null;
  business_type: 'company' | 'individual' | null;
  company_legal_name: string | null;
  company_registration_number: string | null;
  managing_directors: string | null;
  business_address: string | null;
  address_street: string | null;
  address_country: string | null;
  address_city: string | null;
  address_postal_code: string | null;
  tax_id: string | null;
  vat_id: string | null;
  verification_status: 'pending' | 'verified' | 'rejected' | null;
  verification_submitted_at: string | null;
  /** Traverion approval of IBAN/BIC; independent from business verification_status. */
  payout_verification_status: 'pending' | 'verified' | 'rejected' | null;
  payout_verification_submitted_at: string | null;
  /** Staff note shown to supplier when business is rejected; cleared on resubmit. */
  business_verification_feedback: string | null;
  /** Staff note shown to supplier when payout is rejected; cleared on resubmit. */
  payout_verification_feedback: string | null;
  insurance_policy_number: string | null;
  insurance_coverage: string | null;
  insurance_start: string | null;
  insurance_end: string | null;
  insurance_provider: string | null;
  /** Operator-authored; public read for guests on listings/bookings */
  privacy_policy_text: string | null;
  /** Operator-authored; public read for guests on listings/bookings */
  terms_conditions_text: string | null;
  payment_cycle: 'monthly' | 'biweekly' | null;
  payout_threshold_min: number | null;
  /** Stripe Connect account id (acct_…). Null until onboarding starts. */
  stripe_connected_account_id?: string | null;
  archived_at?: string | null;
  suspended_at?: string | null;
  /** Mirrored account type: custom = Traverion API forms; express = legacy embedded path. */
  connect_account_type?: 'express' | 'custom' | 'standard' | null;
  /** Archived previous connected account when switching to native Custom (TEST). */
  connect_legacy_account_id?: string | null;
  /** True when stripe_connected_account_id is a LIVE Stripe account; false for TEST. */
  connect_account_livemode?: boolean | null;
  payout_rail?: 'manual_iban' | 'stripe_connect' | null;
  connect_onboarding_status?: 'not_started' | 'pending' | 'restricted' | 'complete' | 'rejected' | null;
  connect_charges_enabled?: boolean | null;
  connect_payouts_enabled?: boolean | null;
  connect_details_submitted?: boolean | null;
  connect_disabled_reason?: string | null;
  connect_requirements_currently_due?: string[] | null;
  connect_requirements_past_due?: string[] | null;
  connect_default_currency?: string | null;
  connect_country?: string | null;
  connect_debit_negative_balances?: boolean | null;
  connect_last_synced_at?: string | null;
  connect_last_sync_error?: string | null;
  stripe_transfers_status?: string | null;
  connect_account_closed_at?: string | null;
  welcome_email_sent_at: string | null;
  /** Set when approval email was delivered (admin retry idempotency). */
  business_verified_email_sent_at?: string | null;
  /** Set when rejection email was delivered (admin retry idempotency). */
  business_rejected_email_sent_at?: string | null;
  /** Public Storage URL; shown on tour page and supplier dashboard */
  business_logo_url: string | null;
  /** Optional traveler-facing business description (editable when legal identity is locked). */
  public_description: string | null;
  /** Private bucket path for ID proof */
  identity_document_path: string | null;
  /** Private bucket path for company registration extract (company suppliers) */
  company_registration_document_path: string | null;
  /** P9.40 unified onboarding progress (non-sensitive phase + redacted business draft). */
  setup_progress?: Record<string, unknown> | null;
  setup_progress_updated_at?: string | null;
  /** P9.32 payout wizard resume draft (non-sensitive; managed via connect-supplier-onboarding). */
  payout_wizard_draft?: Record<string, unknown> | null;
  payout_wizard_draft_updated_at?: string | null;
  created_at: string;
  updated_at: string;
};

/** Short TTL + coalescing — profile is read from many Partner surfaces on section hops. */
const supplierProfileCache = createInflightCache<SupplierProfileRow | null>({ ttlMs: 12_000 });

export function invalidateSupplierProfileCache(userId?: string): void {
  supplierProfileCache.invalidate(userId);
}

const SUPPLIER_LOGO_BUCKET = 'supplier-logos';
const VERIFICATION_BUCKET = 'supplier-verification';

const VERIFICATION_MIME: Record<string, 'pdf' | 'jpg' | 'png' | 'webp'> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Resolve a live authenticated user id for Storage RLS (path must be auth.uid()/…).
 * Storage sends the anon key when no session exists — that yields
 * "new row violates row-level security policy".
 */
async function requireAuthenticatedUserId(
  expectedUserId?: string
): Promise<{ userId: string } | { error: string }> {
  if (!supabase) return { error: 'Supabase not configured' };

  const sessionResult = await supabase.auth.getSession();
  let session = sessionResult.data.session;
  if (sessionResult.error) {
    console.warn('[Traverion] auth.getSession failed before upload:', sessionResult.error.message);
  }

  if (!session?.access_token) {
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.error) {
      console.warn('[Traverion] auth.refreshSession failed before upload:', refreshed.error.message);
    }
    session = refreshed.data.session;
  }

  if (!session?.access_token || !session.user?.id) {
    return { error: 'Your session ended. Sign in again to continue.' };
  }

  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user?.id) {
    console.warn('[Traverion] auth.getUser failed before upload:', userErr?.message);
    return { error: 'Your session ended. Sign in again to continue.' };
  }

  if (expectedUserId && expectedUserId !== user.id) {
    console.warn('[Traverion] upload userId mismatch', { expectedUserId, authUid: user.id });
    return { error: 'Your session ended. Sign in again to continue.' };
  }

  return { userId: user.id };
}

function verificationExtFromFile(file: File): 'pdf' | 'jpg' | 'png' | 'webp' | null {
  const fromMime = VERIFICATION_MIME[file.type];
  if (fromMime) return fromMime;
  // Mobile Safari often sends an empty MIME type; fall back to extension.
  const name = file.name.trim().toLowerCase();
  if (name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpg';
  if (name.endsWith('.png')) return 'png';
  if (name.endsWith('.webp')) return 'webp';
  return null;
}

/** Upload business registration proof (PDF or image). Returns storage path for DB. */
export async function uploadSupplierVerificationDocument(
  userId: string,
  file: File,
  options?: { onProgress?: (ratio: number) => void }
): Promise<{ path: string | null; error?: string }> {
  if (!supabase) return { path: null, error: 'Supabase not configured' };
  if (file.size > REGISTRATION_DOCUMENT_MAX_BYTES) return { path: null, error: 'File must be 10 MB or smaller.' };
  const ext = verificationExtFromFile(file);
  if (!ext) return { path: null, error: 'Use PDF, JPEG, PNG, or WebP.' };

  const auth = await requireAuthenticatedUserId(userId);
  if ('error' in auth) return { path: null, error: auth.error };

  const contentType =
    ext === 'pdf'
      ? 'application/pdf'
      : ext === 'jpg'
        ? 'image/jpeg'
        : ext === 'png'
          ? 'image/png'
          : 'image/webp';
  // Phase 1224: store under owner prefix so team uploads match owner profile document paths.
  const ownerSupplierId = await resolveSupplierId(auth.userId);
  const path = `${ownerSupplierId}/company-registration.${ext}`;
  const originalName =
    file.name.trim().slice(0, 200) || `company-registration.${ext}`;

  if (options?.onProgress && typeof XMLHttpRequest !== 'undefined') {
    return uploadVerificationObject(path, file, originalName, options.onProgress);
  }

  const { error: upErr } = await supabase.storage.from(VERIFICATION_BUCKET).upload(path, file, {
    upsert: true,
    contentType,
    cacheControl: '3600',
    metadata: { original_filename: originalName },
  });
  if (upErr) {
    console.warn('[Traverion] supplier-verification upload failed:', upErr.message, { path });
    return { path: null, error: upErr.message };
  }
  options?.onProgress?.(1);
  return { path };
}

function uploadVerificationObject(
  path: string,
  file: File,
  originalName: string,
  onProgress: (ratio: number) => void
): Promise<{ path: string | null; error?: string }> {
  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '');
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!supabase || !base || !anon) return Promise.resolve({ path: null, error: 'Supabase not configured' });
  return supabase.auth.getSession().then(({ data }) => {
    const token = data.session?.access_token;
    if (!token) return { path: null, error: 'Your session ended. Sign in again to continue.' };
    const endpoint = `${base}/storage/v1/object/${VERIFICATION_BUCKET}/${path
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`;
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('metadata', JSON.stringify({ original_filename: originalName }));
    body.append('', file, originalName);
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', endpoint);
      xhr.setRequestHeader('apikey', anon);
      xhr.setRequestHeader('authorization', `Bearer ${token}`);
      xhr.setRequestHeader('x-upsert', 'true');
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable || event.total <= 0) return;
        onProgress(Math.min(0.99, event.loaded / event.total));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(1);
          resolve({ path });
          return;
        }
        let message = 'That document could not be uploaded.';
        try {
          const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
          message = parsed.message || parsed.error || message;
        } catch {
          /* Storage returned a non-JSON error. */
        }
        console.warn('[Traverion] supplier-verification upload failed:', message, { path });
        resolve({ path: null, error: message });
      };
      xhr.onerror = () => resolve({ path: null, error: 'That document could not be uploaded.' });
      xhr.send(body);
    });
  });
}

export async function removeSupplierVerificationDocumentFile(path: string): Promise<void> {
  if (!supabase || !path.trim()) return;
  await supabase.storage.from(VERIFICATION_BUCKET).remove([path]);
}

export async function getSignedVerificationDocumentUrl(
  path: string,
  expiresIn = 3600
): Promise<string | null> {
  if (!supabase || !path.trim()) return null;
  const { data, error } = await supabase.storage
    .from(VERIFICATION_BUCKET)
    .createSignedUrl(path, expiresIn);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/** Last segment of a storage path (e.g. company-registration.pdf). */
export function verificationDocumentBasename(storagePath: string): string {
  const parts = storagePath.trim().split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1]! : '';
}

/**
 * Human-readable file label: original name from upload metadata when present, else storage basename.
 */
function storedOriginalFilename(metadata: Record<string, unknown> | null | undefined, fallback: string): string {
  const meta = metadata ?? {};
  const orig = meta.originalFilename ?? meta.original_filename;
  return typeof orig === 'string' && orig.trim() ? orig.trim() : fallback;
}

export async function getVerificationDocumentDisplayLabel(storagePath: string): Promise<string> {
  return (await getVerificationDocumentFileInfo(storagePath)).name;
}

export async function getVerificationDocumentFileInfo(
  storagePath: string
): Promise<{ name: string; sizeBytes: number | null }> {
  const fallback = verificationDocumentBasename(storagePath);
  if (!supabase || !storagePath.trim()) return { name: fallback, sizeBytes: null };
  const { data, error } = await supabase.storage.from(VERIFICATION_BUCKET).info(storagePath);
  if (error || !data) return { name: fallback, sizeBytes: null };
  const info = data as { size?: number; metadata?: Record<string, unknown> | null };
  const sizeBytes = typeof info.size === 'number' && Number.isFinite(info.size) ? info.size : null;
  return { name: storedOriginalFilename(info.metadata, fallback), sizeBytes };
}

/**
 * Open verification file in a new tab without navigating to supabase.co: fetch signed URL, then blob URL on this origin.
 */
export async function openVerificationDocumentPreview(storagePath: string): Promise<{ error?: string }> {
  const signed = await getSignedVerificationDocumentUrl(storagePath);
  if (!signed) return { error: 'Could not open document.' };

  try {
    const res = await fetch(signed);
    if (!res.ok) return { error: 'Could not load document.' };
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const win = window.open(objUrl, '_blank', 'noopener,noreferrer');
    if (!win) {
      URL.revokeObjectURL(objUrl);
      return { error: 'Popup blocked. Allow popups for this site to view the document.' };
    }
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 600_000);
    return {};
  } catch {
    window.open(signed, '_blank', 'noopener,noreferrer');
    return {};
  }
}

/** Upload a business profile photo; returns public URL to store on supplier_profiles.business_logo_url */
export async function uploadSupplierBusinessLogo(
  userId: string,
  file: File
): Promise<{ publicUrl: string | null; error?: string }> {
  if (!supabase) return { publicUrl: null, error: 'Supabase not configured' };
  const max = 2 * 1024 * 1024;
  if (file.size > max) return { publicUrl: null, error: 'Image must be 2 MB or smaller.' };
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  let mime = file.type;
  if (!allowed.includes(mime)) {
    const name = file.name.trim().toLowerCase();
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) mime = 'image/jpeg';
    else if (name.endsWith('.png')) mime = 'image/png';
    else if (name.endsWith('.webp')) mime = 'image/webp';
    else if (name.endsWith('.gif')) mime = 'image/gif';
    else return { publicUrl: null, error: 'Use JPEG, PNG, WebP, or GIF.' };
  }

  const auth = await requireAuthenticatedUserId(userId);
  if ('error' in auth) return { publicUrl: null, error: auth.error };

  const ext =
    mime === 'image/jpeg'
      ? 'jpg'
      : mime === 'image/png'
        ? 'png'
        : mime === 'image/webp'
          ? 'webp'
          : 'gif';
  // Phase 1218: store under owner prefix so team uploads match owner profile logo URL.
  const ownerSupplierId = await resolveSupplierId(auth.userId);
  const path = `${ownerSupplierId}/business-logo.${ext}`;

  const { error: upErr } = await supabase.storage
    .from(SUPPLIER_LOGO_BUCKET)
    .upload(path, file, { upsert: true, contentType: mime, cacheControl: '3600' });
  if (upErr) {
    console.warn('[Traverion] supplier-logos upload failed:', upErr.message, { path });
    return { publicUrl: null, error: upErr.message };
  }

  const { data } = supabase.storage.from(SUPPLIER_LOGO_BUCKET).getPublicUrl(path);
  return { publicUrl: data.publicUrl };
}

/** Remove all files in the supplier's logo folder (e.g. before clearing profile URL). */
export async function removeSupplierBusinessLogoFiles(userId: string): Promise<void> {
  if (!supabase) return;
  const ownerSupplierId = await resolveSupplierId(userId);
  const { data: files } = await supabase.storage.from(SUPPLIER_LOGO_BUCKET).list(ownerSupplierId);
  if (!files?.length) return;
  const paths = files.map((f) => `${ownerSupplierId}/${f.name}`);
  await supabase.storage.from(SUPPLIER_LOGO_BUCKET).remove(paths);
}

type PartnerSignupMeta = {
  supplier_business_name?: string;
  supplier_phone?: string;
  traverion_product?: string;
};

/** True when this auth user went through partner sign-up (metadata from SupplierAuth). */
export function authUserHasPartnerSignupMetadata(user: object | null | undefined): boolean {
  if (!user) return false;
  const m = (user as { user_metadata?: PartnerSignupMeta }).user_metadata;
  return (
    m?.traverion_product === 'partner' ||
    Boolean(m?.supplier_business_name?.trim()) ||
    Boolean(m?.supplier_phone?.trim())
  );
}

/**
 * Creates or updates `supplier_profiles` from partner sign-up metadata (same payload as post-login in SupplierAuth).
 * Use when the row is missing but the user is clearly a partner (e.g. after email-confirm deep link without re-running the login form).
 */
export async function ensureSupplierProfileFromAuthUser(
  user: { id: string; email?: string | null; user_metadata?: unknown }
): Promise<{ success: boolean; error?: string }> {
  const m = user.user_metadata as PartnerSignupMeta | undefined;
  /** Customer-facing brand name from partner signup — not the legal registered name. */
  const brandName = m?.supplier_business_name?.trim() || null;
  const phoneRaw = (m?.supplier_phone ?? '').trim();
  return ensureSupplierProfile(user.id, {
    display_name: brandName,
    contact_phone: phoneRaw ? normalizePhoneNumber(phoneRaw) : null,
  });
}

/**
 * Ensure base supplier profile row exists for authenticated supplier.
 * Safe to call multiple times.
 */
export async function ensureSupplierProfile(
  userId: string,
  payload?: {
    display_name?: string | null;
    company_legal_name?: string | null;
    contact_phone?: string | null;
  }
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const access = await supplierProfileAccess(supabase, userId);
  if (access === 'archived') {
    return { success: false, error: 'This partner account was closed.' };
  }
  if (access === 'unknown') {
    return { success: false, error: 'Could not check the partner account. Try again.' };
  }
  const normalizedCompanyName = payload?.company_legal_name?.trim() || null;
  // Brand (display_name) stays separate from legal name — do not fall back across fields.
  const normalizedDisplayName = payload?.display_name?.trim() || null;
  const normalizedContactPhone = payload?.contact_phone
    ? normalizePhoneNumber(payload.contact_phone)
    : '';
  const { error } = await supabase
    .from('supplier_profiles')
    .upsert(
      {
        id: userId,
        ...(normalizedDisplayName ? { display_name: normalizedDisplayName } : {}),
        ...(normalizedCompanyName ? { company_legal_name: normalizedCompanyName } : {}),
        ...(normalizedContactPhone ? { contact_phone: normalizedContactPhone } : {}),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  if (error) return { success: false, error: error.message };
  invalidateSupplierProfileCache(userId);
  return { success: true };
}

/** Fetch supplier profile (RLS: account-side after 154). */
export async function fetchSupplierProfile(
  userId: string,
  opts?: { throwOnError?: boolean }
): Promise<SupplierProfileRow | null> {
  if (!supabase) return null;
  const uid = userId.trim();
  if (!uid) return null;
  try {
    return await supplierProfileCache.get(uid, async () => {
      // Phase 1202: team JWT → owner profile id (verification/payout gates).
      const ownerSupplierId = await resolveSupplierId(uid);
      const { data, error } = await supabase!
        .from('supplier_profiles')
        .select('*')
        .eq('id', ownerSupplierId)
        .maybeSingle();
      // Transport failures must not cache as a null profile.
      if (error) throw new Error(error.message);
      if (!data) return null;
      return data as SupplierProfileRow;
    });
  } catch (e) {
    if (opts?.throwOnError) throw e;
    return null;
  }
}

export type SupplierSensitiveProfile = IdentityPrivateRecord & {
  iban: string | null;
  ibanLast4: string | null;
};

function ownerDatesFromUnknown(owners: unknown): { id: string; dob: string }[] {
  if (!Array.isArray(owners)) return [];
  return owners.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const record = row as { id?: unknown; date_of_birth?: unknown };
    if (typeof record.id !== 'string' || typeof record.date_of_birth !== 'string') return [];
    return [{ id: record.id, dob: record.date_of_birth }];
  });
}

/** Read decrypted dates of birth and the bank account for this supplier. Other accounts cannot. */
export async function fetchSupplierIdentityPrivate(userId: string): Promise<SupplierSensitiveProfile | null> {
  if (!supabase) return null;
  const ownerSupplierId = await resolveSupplierId(userId);
  const { data, error } = await supabase.rpc('read_supplier_sensitive_profile', {
    p_supplier_id: ownerSupplierId,
  });
  if (error || !data || typeof data !== 'object') return null;
  const row = data as {
    representative_date_of_birth?: unknown;
    owners?: unknown;
    iban?: unknown;
    iban_last4?: unknown;
  };
  const record = identityPrivateRecord(
    typeof row.representative_date_of_birth === 'string' ? row.representative_date_of_birth : null,
    ownerDatesFromUnknown(row.owners)
  );
  return {
    ...record,
    iban: typeof row.iban === 'string' ? row.iban : null,
    ibanLast4: typeof row.iban_last4 === 'string' ? row.iban_last4 : null,
  };
}

async function saveSensitivePatch(
  userId: string,
  patch: Record<string, unknown>
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const ownerSupplierId = await resolveSupplierId(userId);
  const { error } = await supabase.rpc('save_supplier_sensitive_profile', {
    p_supplier_id: ownerSupplierId,
    p_patch: patch,
  });
  if (error) return { success: false, error: error.message };
  invalidateSupplierProfileCache(userId);
  return { success: true };
}

/** Save dates of birth for payout setup. Does not write them into the shared onboarding draft. */
export async function saveSupplierIdentityPrivate(
  userId: string,
  representativeDob: string | null | undefined,
  owners: { id: string; dob: string | null | undefined }[]
): Promise<{ success: boolean; error?: string }> {
  const record = identityPrivateRecord(representativeDob, owners);
  return saveSensitivePatch(userId, {
    representative_date_of_birth: record.representative_date_of_birth,
    owners: record.owners,
  });
}

/** Save the bank account encrypted. The profile keeps only the last four characters. */
export async function saveSupplierPayoutIban(
  userId: string,
  iban: string
): Promise<{ success: boolean; error?: string }> {
  return saveSensitivePatch(userId, { iban });
}

/** Update payout fields on an existing supplier_profiles row (profile must already exist). */
export async function updateSupplierPayout(
  userId: string,
  payload: {
    payout_method?: 'bank' | 'paypal' | 'none' | null;
    payout_iban?: string | null;
    payout_bic?: string | null;
    payout_paypal_email?: string | null;
    payment_cycle?: 'monthly' | 'biweekly' | null;
    payout_threshold_min?: number | null;
    payout_verification_status?: 'pending' | 'verified' | 'rejected' | null;
    payout_verification_submitted_at?: string | null;
    payout_verification_feedback?: string | null;
  }
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  // Phase 1219: team JWT → owner profile id (parity with fetch after 154).
  const ownerSupplierId = await resolveSupplierId(userId);
  const { data, error } = await supabase
    .from('supplier_profiles')
    .update({
      ...payload,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ownerSupplierId)
    .select('id')
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  if (!data) return { success: false, error: 'Supplier profile not found' };
  invalidateSupplierProfileCache(userId);
  return { success: true };
}

/**
 * Partial update by id (no upsert). Prefer for single fields like business_logo_url so we do not rely on
 * upsert merge behaviour for optional columns.
 */
export async function patchSupplierProfile(
  userId: string,
  patch: Record<string, unknown>
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const ownerSupplierId = await resolveSupplierId(userId);
  const { data, error } = await supabase
    .from('supplier_profiles')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ownerSupplierId)
    .select('id')
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  // RLS-denied updates return zero rows with no error — treat as failure (no false success).
  if (!data) return { success: false, error: 'Supplier profile not found' };
  invalidateSupplierProfileCache(userId);
  return { success: true };
}

/** Update full company/business profile (business type, legal name, address, tax, verification, insurance). */
export async function updateSupplierCompanyProfile(
  userId: string,
  payload: Partial<{
    business_type: 'company' | 'individual' | null;
    /** Customer-facing brand / trading name (not legal registered name). */
    display_name: string | null;
    company_legal_name: string | null;
    company_registration_number: string | null;
    managing_directors: string | null;
    contact_phone: string | null;
    business_address: string | null;
    address_street: string | null;
    address_country: string | null;
    address_city: string | null;
    address_postal_code: string | null;
    tax_id: string | null;
    vat_id: string | null;
    verification_status: 'pending' | 'verified' | 'rejected' | null;
    verification_submitted_at: string | null;
    business_verification_feedback: string | null;
    insurance_policy_number: string | null;
    insurance_coverage: string | null;
    insurance_start: string | null;
    insurance_end: string | null;
    insurance_provider: string | null;
    privacy_policy_text: string | null;
    terms_conditions_text: string | null;
    business_logo_url: string | null;
    identity_document_path: string | null;
    company_registration_document_path: string | null;
  }>
): Promise<{ success: boolean; error?: string; supplierId?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  // Phase 1702: team JWT → owner profile id (parity with updateSupplierPayout / Phase 1219).
  const ownerSupplierId = await resolveSupplierId(userId);
  const { company_legal_name, display_name, contact_phone, ...rest } = payload;
  const normalizedContactPhone =
    contact_phone !== undefined
      ? contact_phone
        ? normalizePhoneNumber(contact_phone)
        : null
      : undefined;
  const { data, error } = await supabase
    .from('supplier_profiles')
    .update({
      ...rest,
      ...(company_legal_name !== undefined
        ? { company_legal_name: company_legal_name?.trim() || null }
        : {}),
      ...(display_name !== undefined ? { display_name: display_name?.trim() || null } : {}),
      ...(normalizedContactPhone !== undefined ? { contact_phone: normalizedContactPhone || null } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', ownerSupplierId)
    .select('id')
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  if (!data) return { success: false, error: 'Supplier profile not found' };
  invalidateSupplierProfileCache(userId);
  return { success: true, supplierId: ownerSupplierId };
}

/**
 * P9.40 — Persist canonical non-sensitive setup progress for cross-device resume.
 * Never include IBAN, bank tokens, identity bytes, or full DOB.
 * A concurrent save from another tab is merged and retried once, then reported as a conflict.
 */
export async function updateSupplierSetupProgress(
  userId: string,
  setupProgress: Record<string, unknown>
): Promise<{ success: boolean; error?: string; conflict?: boolean; updatedAt?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const ownerSupplierId = await resolveSupplierId(userId);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data: current, error: readError } = await supabase
      .from('supplier_profiles')
      .select('setup_progress, setup_progress_updated_at')
      .eq('id', ownerSupplierId)
      .maybeSingle();
    if (readError) return { success: false, error: readError.message };
    if (!current) return { success: false, error: 'Supplier profile not found' };
    const merged = mergeSupplierSetupProgress(
      current.setup_progress && typeof current.setup_progress === 'object' && !Array.isArray(current.setup_progress)
        ? (current.setup_progress as Record<string, unknown>)
        : null,
      setupProgress
    );
    const now = new Date().toISOString();
    merged.updated_at = now;
    const stamp = current.setup_progress_updated_at ? String(current.setup_progress_updated_at) : null;
    let write = supabase
      .from('supplier_profiles')
      .update({
        setup_progress: merged,
        setup_progress_updated_at: now,
        updated_at: now,
      })
      .eq('id', ownerSupplierId);
    write = stamp ? write.eq('setup_progress_updated_at', stamp) : write.is('setup_progress_updated_at', null);
    const { data, error } = await write.select('id, setup_progress_updated_at').maybeSingle();
    if (error) return { success: false, error: error.message };
    if (data) {
      invalidateSupplierProfileCache(userId);
      const updatedAt = String(data.setup_progress_updated_at ?? now);
      publishPartnerSetupSaved({
        userId,
        screen: typeof merged.screen === 'string' ? merged.screen : null,
        updatedAt,
      });
      return { success: true, updatedAt };
    }
  }
  return {
    success: false,
    conflict: true,
    error: 'Setup was saved on another device. Your latest step is still here.',
  };
}

/** Public operator name/legal text for listing pages. Does not expose payout or KYC fields. */
export async function fetchSupplierPublicLegal(
  supplierId: string
): Promise<{
  display_name: string | null;
  company_legal_name: string | null;
  business_address: string | null;
  business_logo_url: string | null;
  privacy_policy_text: string | null;
  terms_conditions_text: string | null;
  public_description: string | null;
} | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('supplier_public_legal', { p_id: supplierId });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) return null;
  return row as {
    display_name: string | null;
    company_legal_name: string | null;
    business_address: string | null;
    business_logo_url: string | null;
    privacy_policy_text: string | null;
    terms_conditions_text: string | null;
    public_description: string | null;
  };
}
