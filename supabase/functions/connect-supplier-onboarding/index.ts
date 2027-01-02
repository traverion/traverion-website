/**
 * Stripe Connect onboarding for Traverion suppliers (TEST or LIVE).
 *
 * New suppliers, TEST and LIVE: Accounts v2 recipient, dashboard none,
 * platform-collected requirements. LIVE creation uses the same body and
 * requires the disabled gate plus an allowlist row before any Stripe call.
 * A rejected v2 create does not fall back to Express or legacy Custom.
 *
 * Legacy Express accounts: Account Session embedded components (or hosted
 * Account Link fallback). Never silently recreate Express → Custom.
 *
 * LIVE platform never reuses TEST connected-account IDs. Orphan TEST links are
 * archived to connect_legacy_account_id and a new LIVE account is created.
 *
 * Verification status always comes from Account sync / webhooks — never from
 * form submission alone. Do not show Verified unless LIVE capabilities confirm it.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import Stripe from 'https://esm.sh/stripe@16.12.0?target=deno';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import { partnerSiteOrigin } from '../_shared/site-origins.ts';
import { isStripeTestPublishableKey, isStripeLivePublishableKey } from '../_shared/stripe-payment-mode.ts';
import { mirrorConnectAccount, connectCanReceiveTransfers } from '../_shared/connect-account-mirror.ts';
import {
  liveCustomCreateAllowed,
  supplierOnboardingModeFromConfig,
} from '../_shared/live-custom-onboarding-gate.ts';
import {
  ACCOUNTS_V2_STRIPE_VERSION,
  V2_RETRIEVE_INCLUDE,
  assertV2RecipientConfig,
  buildV2RecipientCreateBody,
  finlandSupplierCountry,
  isAccountsV2Native,
  v2StripeTransfersStatus,
  type V2AccountSnapshot,
} from '../_shared/accounts-v2-config.ts';
import { applyAuthoritativeV2Status } from '../_shared/accounts-v2-webhook.ts';
import { readStripeBankLast4 } from '../_shared/stripe-bank-last4.ts';
import {
  ACCOUNTS_V2_WEBHOOK_EVENTS,
  CONNECT_WEBHOOK_EVENTS,
  PLATFORM_WEBHOOK_EVENTS,
  mergeWebhookEvents,
  missingWebhookEvents,
  webhookHost,
} from '../_shared/stripe-webhook-coverage.ts';
import { STRIPE_RECIPIENT_AGREEMENT } from '../_shared/stripe-recipient-agreement.ts';
import { onboardingRefusalStatus } from '../_shared/onboarding-refusal.ts';
import {
  classifyConnectAdminStatus,
  isConnectAccountInaccessibleError,
  maskConnectAccountId,
  redactStripeSecrets,
} from '../_shared/stripe-connect-status.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

/** Supplier-facing copy for LIVE create blocks (no internal gate jargon). */
function supplierFacingLiveCreateBlock(raw: string | null | undefined): string {
  const msg = (raw ?? '').trim();
  if (/turned off|not enabled/i.test(msg)) {
    return 'Payout connection is not open for your account yet. Your details stay saved.';
  }
  if (/not approved for LIVE/i.test(msg)) {
    return 'Payout connection is being prepared for your account. Your details stay saved.';
  }
  if (/business verification/i.test(msg)) {
    return 'Finish Traverion business verification first. You can keep saving your payout details meanwhile.';
  }
  if (/pilot approval/i.test(msg)) {
    return 'Payout connection is being prepared for your account. Your details stay saved.';
  }
  return msg || 'Payout connection is not open for your account yet. Your details stay saved.';
}

type Body = {
  action?:
    | 'start'
    | 'refresh'
    | 'status'
    | 'account_session'
    | 'account_link'
    | 'ensure_account'
    | 'start_native_custom'
    | 'submit_business'
    | 'submit_representative'
    | 'submit_beneficial_owners'
    | 'accept_tos'
    | 'attach_bank_token'
    | 'submit_identity_file'
    | 'upload_identity_document'
    | 'stage_identity_document'
    /** Persist non-sensitive wizard progress (no IBAN / tokens / full DOB). */
    | 'save_wizard_draft'
    /** Service-role only: archive TEST link + create LIVE Custom account + Account Link. */
    | 'admin_ensure_live_connect'
    /** Service-role only: start or resume payout setup after business approval. */
    | 'ensure_after_approval'
    /** Fill a recipient from stored onboarding. A supplier call can open the first recipient. */
    | 'submit_stored_application'
    /** Service role: create the recipient from a saved application without inventing agreement acceptance. */
    | 'provision_saved_application'
    /** Save the application and agreement, then leave Stripe to the background worker. */
    | 'queue_onboarding'
    /** Service-role read-only retrieve of Connect readiness. Does not write. */
    | 'inspect_readiness'
    /** Service-role authoritative retrieve and safe synchronization. Does not approve or move money. */
    | 'admin_refresh_connect'
    /** Service-role read-only list of webhook endpoint coverage. Does not write. */
    | 'inspect_webhook_coverage'
    /** Service-role: add missing required events on existing Traverion endpoints. Never rotates secrets. */
    | 'update_webhook_coverage';
  supplier_id?: string;
  /** Service-role inspect only. Retrieves this Connect account without writing. */
  account_id?: string;
  /** Non-sensitive payout wizard draft — stripped server-side before write. */
  wizard_draft?: Record<string, unknown>;
  /** Timestamp the draft was based on. A newer save from another tab is not overwritten. */
  wizard_draft_based_on?: string | null;
  /** Required confirmation for archiving an Express link before Custom create (TEST). */
  confirm_archive_express?: boolean;
  component?: 'account_onboarding' | 'account_management';
  returnOrigin?: string;
  business?: {
    legal_name?: string;
    business_type?: 'company' | 'individual';
    tax_id?: string;
    registration_number?: string;
    phone?: string;
    url?: string;
    address?: {
      line1?: string;
      line2?: string;
      city?: string;
      postal_code?: string;
      country?: string;
      state?: string;
    };
  };
  representative?: {
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
    title?: string;
    dob?: { day?: number; month?: number; year?: number };
    address?: {
      line1?: string;
      line2?: string;
      city?: string;
      postal_code?: string;
      country?: string;
      state?: string;
    };
    relationship?: {
      owner?: boolean;
      percent_ownership?: number | null;
      executive?: boolean;
      director?: boolean;
    };
  };
  owners?: Array<{
    first_name?: string;
    last_name?: string;
    email?: string;
    dob?: { day?: number; month?: number; year?: number };
    percent_ownership?: number | null;
    address?: {
      line1?: string;
      line2?: string;
      city?: string;
      postal_code?: string;
      country?: string;
      state?: string;
    };
  }>;
  bank_token?: string;
  identity?: {
    person_id?: string;
    file_id?: string;
    side?: 'front' | 'back';
  };
  /** Ephemeral identity upload — never persisted in Traverion storage. */
  identity_upload?: {
    person_id?: string;
    side?: 'front' | 'back';
    slot?: 'person_primary' | 'person_secondary';
    filename?: string;
    content_type?: string;
    content_base64?: string;
    document_type?: string;
  };
  /** Slots the supplier removed. Omitted slots keep the stored Stripe file id. */
  identity_files_clear?: Array<'person_primary' | 'person_secondary'>;
  tos_accepted?: boolean;
  agreement_version?: string;
  supplier_terms_accepted?: boolean;
  supplier_terms_version?: string;
  /** Service-role worker only. The supplier's original acceptance, never a new one. */
  stored_acceptance?: {
    accepted_at?: string;
    ip?: string;
    user_agent?: string | null;
    agreement_version?: string;
    supplier_terms_version?: string;
  };
};

type StoredAcceptance = {
  acceptedAt: string;
  ip: string;
  userAgent: string | null;
  agreementVersion: string;
  termsVersion: string;
};

function parseStoredAcceptance(value: Body['stored_acceptance']): StoredAcceptance | null {
  if (!value) return null;
  const acceptedAt = (value.accepted_at ?? '').trim();
  const ip = (value.ip ?? '').trim();
  const agreementVersion = (value.agreement_version ?? '').trim();
  const termsVersion = (value.supplier_terms_version ?? '').trim();
  if (!acceptedAt || Number.isNaN(Date.parse(acceptedAt))) return null;
  if (!ip || ip === '0.0.0.0' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip)) return null;
  if (!agreementVersion || !termsVersion) return null;
  const userAgent = (value.user_agent ?? '').trim().slice(0, 512);
  return { acceptedAt, ip, userAgent: userAgent || null, agreementVersion, termsVersion };
}

const SUPPLIER_TERMS_VERSION = '2026-04-06';

const PARTNER_PORTAL_ORIGIN = partnerSiteOrigin();

/** Connect Account Link returns must land on the partner portal, never the marketing site alone. */
function allowlistedOrigin(raw: string | undefined, publicSite: string, extras: string[]): string {
  const candidates = [PARTNER_PORTAL_ORIGIN, publicSite, ...extras]
    .map((s) => s.replace(/\/$/, ''))
    .filter(Boolean);
  const unique = [...new Set(candidates)];
  const origin = (raw ?? '').trim().replace(/\/$/, '');
  if (origin && unique.some((c) => c === origin)) return origin;
  if (unique.includes(PARTNER_PORTAL_ORIGIN)) return PARTNER_PORTAL_ORIGIN;
  return unique[0] || PARTNER_PORTAL_ORIGIN;
}

function unusableClientIp(ip: string): boolean {
  const value = ip.trim().toLowerCase();
  if (!value || value === '0.0.0.0' || value === '::' || value === '::1') return true;
  if (value.startsWith('10.') || value.startsWith('127.') || value.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(value)) return true;
  if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80')) return true;
  return false;
}

function clientIp(req: Request): string {
  const forwarded = (req.headers.get('x-forwarded-for') ?? '').split(',').map((part) => part.trim());
  const candidates = [req.headers.get('cf-connecting-ip') ?? '', req.headers.get('x-real-ip') ?? '', ...forwarded];
  for (const ip of candidates) {
    if (!unusableClientIp(ip)) return ip.trim();
  }
  return '';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    });
  }
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    // Prefer STRIPE_PUBLISHABLE_KEY; fall back to VITE_STRIPE_PUBLISHABLE_KEY (already set in LIVE secrets).
    const publishableKey = (
      Deno.env.get('STRIPE_PUBLISHABLE_KEY') ??
      Deno.env.get('VITE_STRIPE_PUBLISHABLE_KEY') ??
      ''
    ).trim();
    // Prefer explicit partner portal URL for Connect returns; PUBLIC_SITE_URL may be www.
    const publicSiteUrl = (
      Deno.env.get('PARTNER_SITE_URL') ??
      PARTNER_PORTAL_ORIGIN
    ).replace(/\/$/, '');
    const extraOrigins = [
      ...(Deno.env.get('CHECKOUT_RETURN_ORIGINS') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      Deno.env.get('PUBLIC_SITE_URL')?.replace(/\/$/, '') ?? '',
      PARTNER_PORTAL_ORIGIN,
    ].filter(Boolean);

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return json({ success: false, error: 'Supabase env missing' }, 500);
    }
    const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
    if (!stripeMoney.ok) return json({ success: false, error: stripeMoney.error }, stripeMoney.status);
    const stripeSecret = stripeMoney.secret;
    if (publishableKey) {
      const pkOk =
        (stripeMoney.mode === 'test' && isStripeTestPublishableKey(publishableKey)) ||
        (stripeMoney.mode === 'live' && isStripeLivePublishableKey(publishableKey));
      if (!pkOk) {
        return json(
          {
            success: false,
            error: `Publishable key must match payment mode (${stripeMoney.mode})`,
          },
          503
        );
      }
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader) return json({ success: false, error: 'Missing Authorization header' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
    const stripe = new Stripe(stripeSecret);
    const platformMode = stripeMoney.mode; // 'test' | 'live'

    async function stripeV2(method: string, path: string, body?: unknown, idempotencyKey?: string) {
      const response = await fetch(`https://api.stripe.com${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${stripeSecret}`,
          'Stripe-Version': ACCOUNTS_V2_STRIPE_VERSION,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = await response.json();
      if (!response.ok) {
        const raw = String(payload?.error?.message || 'Accounts v2 request failed');
        const message = /limit must be greater than 0/i.test(raw)
          ? 'We could not save this person. Your place in the form is unchanged — try again.'
          : /\d{6,}|acct_|req_|parameter/i.test(raw)
            ? 'We could not save that step. Your details are still here — try again.'
            : raw.slice(0, 180);
        throw new Error(message);
      }
      return payload as V2AccountSnapshot;
    }

    type V2PersonRecord = {
      id?: string;
      given_name?: string | null;
      surname?: string | null;
      relationship?: { representative?: boolean; owner?: boolean } | null;
    };

    async function listV2Persons(accountId: string): Promise<V2PersonRecord[]> {
      const people: V2PersonRecord[] = [];
      let page: string | null = null;
      const seen = new Set<string>();
      for (let i = 0; i < 10; i++) {
        const params = new URLSearchParams({ limit: '20' });
        if (page) params.set('page', page);
        const listed = (await stripeV2(
          'GET',
          `/v2/core/accounts/${accountId}/persons?${params.toString()}`
        )) as { data?: V2PersonRecord[]; next_page?: string | null; next_page_url?: string | null };
        if (Array.isArray(listed.data)) people.push(...listed.data);
        let next: string | null = null;
        if (typeof listed.next_page === 'string' && listed.next_page.trim()) next = listed.next_page.trim();
        else if (typeof listed.next_page_url === 'string' && listed.next_page_url.includes('page=')) {
          try {
            next = new URL(listed.next_page_url, 'https://api.stripe.com').searchParams.get('page');
          } catch {
            next = null;
          }
        }
        if (!next || seen.has(next)) break;
        seen.add(next);
        page = next;
      }
      return people;
    }

    function v2PersonBody(input: {
      first_name: string;
      last_name: string;
      email?: string;
      phone?: string;
      dob: { day: number; month: number; year: number };
      address: {
        line1?: string;
        line2?: string;
        city?: string;
        postal_code?: string;
        state?: string;
        country: string;
      };
      relationship: {
        representative: boolean;
        director: boolean;
        executive: boolean;
        owner: boolean;
        percent_ownership?: number;
        title: string;
      };
    }) {
      const ownership = input.relationship.percent_ownership;
      const owner = input.relationship.owner && ownership != null && ownership > 0;
      return {
        given_name: input.first_name,
        surname: input.last_name,
        email: input.email,
        phone: input.phone,
        date_of_birth: input.dob,
        address: {
          line1: input.address.line1,
          line2: input.address.line2,
          city: input.address.city,
          postal_code: input.address.postal_code,
          state: input.address.state,
          country: input.address.country.toLowerCase(),
        },
        relationship: {
          representative: input.relationship.representative,
          director: input.relationship.director,
          executive: input.relationship.executive,
          owner,
          ...(owner && ownership != null ? { percent_ownership: String(ownership) } : {}),
          title: input.relationship.title,
        },
      };
    }

    async function saveV2Person(
      accountId: string,
      body: ReturnType<typeof v2PersonBody>,
      match: (person: V2PersonRecord) => boolean,
      idempotencyKey?: string
    ): Promise<string> {
      const people = await listV2Persons(accountId);
      const existing = people.find(match);
      const saved = existing?.id
        ? await stripeV2('POST', `/v2/core/accounts/${accountId}/persons/${existing.id}`, body)
        : await stripeV2('POST', `/v2/core/accounts/${accountId}/persons`, body, idempotencyKey);
      const personId = (saved as { id?: string }).id;
      if (!personId) throw new Error('Stripe did not return a person id');
      return personId;
    }

    async function attachStoredIdentityDocuments(accountId: string, includeBusiness = true): Promise<string[]> {
      const attached: string[] = [];
      const draft = (profile.payout_wizard_draft ?? {}) as { identity_files?: unknown };
      const files = stripeFileIds(draft.identity_files);
      const people = await listV2Persons(accountId);
      const representative = people.find((person) => person.relationship?.representative) ?? people[0];
      const documents: Record<string, unknown> = {};
      if (files.person_primary) {
        documents.primary_verification = { type: 'front_back', front_back: { front: files.person_primary } };
      }
      if (files.person_secondary) {
        documents.secondary_verification = { type: 'front_back', front_back: { front: files.person_secondary } };
      }
      if (representative?.id && Object.keys(documents).length > 0) {
        await stripeV2('POST', `/v2/core/accounts/${accountId}/persons/${representative.id}`, { documents });
        attached.push('person_documents');
      }
      const registrationPath = includeBusiness ? (profile.company_registration_document_path ?? '').trim() : '';
      if (registrationPath) {
        const downloaded = await admin.storage.from('supplier-verification').download(registrationPath);
        if (!downloaded.error && downloaded.data) {
          const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
          const stripeFile = await stripe.files.create({
            purpose: 'account_requirement',
            file: {
              data: bytes,
              name: 'company-registration',
              type: downloaded.data.type || 'application/pdf',
            },
          });
          await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
            identity: {
              business_details: {
                documents: { primary_verification: { type: 'files', files: [stripeFile.id] } },
              },
            },
            include: [...V2_RETRIEVE_INCLUDE],
          });
          attached.push('business_registration');
        }
      }
      return attached;
    }

    function v2RetrievePath(accountId: string): string {
      const include = V2_RETRIEVE_INCLUDE.map((item) => `include=${encodeURIComponent(item)}`).join('&');
      return `/v2/core/accounts/${accountId}?${include}`;
    }

    /**
     * The only account-creation call. LIVE checks the gate again immediately
     * before the request. Failure releases nothing here; callers release the claim.
     */
    async function createAccountsV2Supplier(input: {
      supplierId: string;
      email?: string;
      displayName: string;
      entityType: 'individual' | 'company';
      countryRaw: string;
    }): Promise<{ id: string; mirror: ReturnType<typeof mirrorConnectAccount> }> {
      if (platformMode === 'live') {
        const createGate = await assertLiveCustomCreateAllowed(input.supplierId);
        if (!createGate.allowed) throw new Error(createGate.reason);
      }
      if (platformMode !== 'live' && platformMode !== 'test') {
        throw new Error('Accounts v2 creation is only available in TEST or LIVE.');
      }
      const country = finlandSupplierCountry(input.countryRaw);
      if (!country) throw new Error('Accounts v2 onboarding is available for Finnish suppliers.');
      const createBody = buildV2RecipientCreateBody({
        email: input.email,
        displayName: input.displayName,
        supplierId: input.supplierId,
        environment: platformMode,
      });
      (createBody.identity as { entity_type: string }).entity_type = input.entityType;
      const created = await stripeV2(
        'POST',
        '/v2/core/accounts',
        createBody,
        `traverion-v2:${input.supplierId}:${platformMode}`
      );
      const check = assertV2RecipientConfig(created);
      const modeMismatch =
        (platformMode === 'test' && created.livemode === true) ||
        (platformMode === 'live' && created.livemode === false);
      const owner = (created.metadata?.traverion_supplier_id ?? '').trim();
      if (!check.ok || modeMismatch || !created.id || (owner && owner !== input.supplierId)) {
        throw new Error(
          `Accounts v2 configuration was rejected (${check.ok ? 'livemode or ownership' : check.problems.join(', ')}). No legacy account was created.`
        );
      }
      const retrieved = await stripe.accounts.retrieve(created.id);
      const mirror = mirrorConnectAccount(retrieved as Parameters<typeof mirrorConnectAccount>[0]);
      return {
        id: created.id,
        mirror: {
          ...mirror,
          connect_account_type: 'custom',
          connect_account_livemode: platformMode === 'live',
        },
      };
    }
    const body = (await req.json().catch(() => ({}))) as Body;

    async function readLiveCreateEligibility(
      targetSupplierId: string,
      businessApproved = false
    ): Promise<{
      live_gate_enabled: boolean;
      supplier_allowlisted: boolean;
      live_create_allowed: boolean;
      live_create_blocked_reason: string | null;
      business_verified: boolean;
      pilot_approved: boolean;
      onboarding_mode?: 'pilot' | 'public';
    }> {
      if (platformMode !== 'live') {
        return {
          live_gate_enabled: false,
          supplier_allowlisted: false,
          live_create_allowed: true,
          live_create_blocked_reason: null,
          business_verified: true,
          pilot_approved: true,
        };
      }
      const { data: configRows, error: flagErr } = await admin
        .from('commercial_runtime_config')
        .select('key, value_int')
        .in('key', ['live_custom_onboarding_enabled', 'supplier_onboarding_mode']);
      const flagRow = (configRows ?? []).find((row) => row.key === 'live_custom_onboarding_enabled');
      const modeRow = (configRows ?? []).find((row) => row.key === 'supplier_onboarding_mode');
      const flagValue = flagErr ? 0 : (flagRow?.value_int as number | undefined);
      const liveGateEnabled = Number(flagValue) === 1;
      const onboardingMode = supplierOnboardingModeFromConfig(
        flagErr ? 0 : (modeRow?.value_int as number | undefined)
      );
      const { data: allowRow, error: allowErr } = await admin
        .from('live_custom_onboarding_allowlist')
        .select('supplier_id')
        .eq('supplier_id', targetSupplierId)
        .maybeSingle();
      const supplierAllowlisted = !allowErr && Boolean(allowRow?.supplier_id);
      const businessVerified =
        String(profile.verification_status ?? '')
          .trim()
          .toLowerCase() === 'verified';
      const { data: pilotRow } = await admin
        .from('live_accounts_v2_pilot_approvals')
        .select('supplier_id')
        .eq('supplier_id', targetSupplierId)
        .maybeSingle();
      const pilotRecorded = Boolean(pilotRow?.supplier_id);
      const { data: approvalRow } = await admin
        .from('supplier_profiles')
        .select('business_approved_at, verification_submitted_at')
        .eq('id', targetSupplierId)
        .maybeSingle();
      const staffApproved = businessApproved || Boolean(approvalRow?.business_approved_at);
      const applicationSubmitted = Boolean(String(approvalRow?.verification_submitted_at ?? '').trim());
      const decision = liveCustomCreateAllowed({
        platformMode,
        flagValue: flagErr ? 0 : flagValue,
        supplierApproved: supplierAllowlisted,
        onboardingMode,
        businessVerified,
        // A missing checklist is not an explicit denial. The allowlist is the creation grant.
        pilotApproved: pilotRecorded ? true : undefined,
        businessApproved: staffApproved,
        applicationSubmitted,
      });
      return {
        live_gate_enabled: liveGateEnabled,
        supplier_allowlisted: supplierAllowlisted,
        onboarding_mode: onboardingMode,
        live_create_allowed: decision.allowed,
        live_create_blocked_reason: decision.allowed
          ? null
          : supplierFacingLiveCreateBlock(
              decision.reason ?? 'LIVE payout account creation is turned off.'
            ),
        business_verified: businessVerified,
        pilot_approved: pilotRecorded,
      };
    }

    async function assertLiveCustomCreateAllowed(
      targetSupplierId: string,
      businessApproved = false
    ): Promise<
      { allowed: true } | { allowed: false; reason: string }
    > {
      const eligibility = await readLiveCreateEligibility(targetSupplierId, businessApproved);
      return eligibility.live_create_allowed
        ? { allowed: true }
        : {
            allowed: false,
            reason: supplierFacingLiveCreateBlock(
              eligibility.live_create_blocked_reason ?? 'LIVE payout account creation is turned off.'
            ),
          };
    }

    /** A saved share is greater than 0 and at most 100, with at most two decimal places. */
    function draftOwnershipPercent(value: unknown, active: boolean): string {
      if (!active || typeof value !== 'string') return '';
      const t = value.trim().replace(',', '.');
      if (!/^\d+(\.\d{1,2})?$/.test(t)) return '';
      const n = Number(t);
      if (!Number.isFinite(n) || n <= 0 || n > 100) return '';
      return String(n);
    }

    /** Strip secrets before persisting — never store IBAN, tokens, full DOB, or an invalid share. */
    function sanitizeWizardDraft(raw: unknown): Record<string, unknown> {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const src = raw as Record<string, unknown>;
      const step = typeof src.step === 'string' ? src.step : 'business';
      const markers =
        src.markers && typeof src.markers === 'object' && !Array.isArray(src.markers)
          ? (src.markers as Record<string, unknown>)
          : {};
      const repIn =
        src.rep && typeof src.rep === 'object' && !Array.isArray(src.rep)
          ? (src.rep as Record<string, unknown>)
          : {};
      const ownersIn = Array.isArray(src.owners) ? src.owners : [];
      const redactDobYear = (value: unknown): number | null => {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 1900 && value <= 2100) {
          return Math.trunc(value);
        }
        if (typeof value === 'string') {
          const m = /^(\d{4})/.exec(value.trim());
          if (m) {
            const y = Number(m[1]);
            if (y >= 1900 && y <= 2100) return y;
          }
        }
        return null;
      };
      return {
        version: 1,
        step,
        rep: {
          first_name: typeof repIn.first_name === 'string' ? repIn.first_name.slice(0, 80) : '',
          last_name: typeof repIn.last_name === 'string' ? repIn.last_name.slice(0, 80) : '',
          email: typeof repIn.email === 'string' ? repIn.email.slice(0, 120) : '',
          phone: typeof repIn.phone === 'string' ? repIn.phone.slice(0, 40) : '',
          title: typeof repIn.title === 'string' ? repIn.title.slice(0, 80) : '',
          is_owner: Boolean(repIn.is_owner),
          is_director: Boolean(repIn.is_director),
          verification_consent: Boolean(repIn.verification_consent),
          percent_ownership: draftOwnershipPercent(repIn.percent_ownership, Boolean(repIn.is_owner)),
          dob_year: redactDobYear(repIn.dob_year ?? repIn.dob),
        },
        owners: ownersIn.slice(0, 8).map((owner) => {
          const o =
            owner && typeof owner === 'object' && !Array.isArray(owner)
              ? (owner as Record<string, unknown>)
              : {};
          return {
            id: typeof o.id === 'string' ? o.id.slice(0, 64) : '',
            first_name: typeof o.first_name === 'string' ? o.first_name.slice(0, 80) : '',
            last_name: typeof o.last_name === 'string' ? o.last_name.slice(0, 80) : '',
            email: typeof o.email === 'string' ? o.email.slice(0, 120) : '',
            percent_ownership: draftOwnershipPercent(o.percent_ownership, true),
            dob_year: redactDobYear(o.dob_year ?? o.dob),
          };
        }),
        tos_accepted_intent: Boolean(src.tos_accepted_intent ?? src.tos_accepted),
        stripe_auth_acknowledged: Boolean(src.stripe_auth_acknowledged),
        payment_cycle:
          src.payment_cycle === 'monthly' || src.payment_cycle === 'biweekly'
            ? src.payment_cycle
            : '',
        payout_threshold_min:
          typeof src.payout_threshold_min === 'string' ? src.payout_threshold_min.slice(0, 16) : '',
        markers: {
          businessSavedAt:
            typeof markers.businessSavedAt === 'string' ? markers.businessSavedAt : null,
          representativeSavedAt:
            typeof markers.representativeSavedAt === 'string'
              ? markers.representativeSavedAt
              : null,
          identitySavedAt:
            typeof markers.identitySavedAt === 'string' ? markers.identitySavedAt : null,
          bankDeferredAt:
            typeof markers.bankDeferredAt === 'string' ? markers.bankDeferredAt : null,
          bankSavedAt: typeof markers.bankSavedAt === 'string' ? markers.bankSavedAt : null,
          bankLast4:
            typeof markers.bankLast4 === 'string'
              ? markers.bankLast4.replace(/\D/g, '').slice(-4) || null
              : null,
          preferencesSavedAt:
            typeof markers.preferencesSavedAt === 'string' ? markers.preferencesSavedAt : null,
          wizardCompletedAt:
            typeof markers.wizardCompletedAt === 'string' ? markers.wizardCompletedAt : null,
          supplierTermsVersion:
            typeof markers.supplierTermsVersion === 'string' ? markers.supplierTermsVersion.slice(0, 40) : null,
          supplierTermsAcceptedAt:
            typeof markers.supplierTermsAcceptedAt === 'string' ? markers.supplierTermsAcceptedAt : null,
        },
        identity_files: readIdentityFiles(src.identity_files),
      };
    }

    function readIdentityFiles(raw: unknown): {
      person_primary: string | null;
      person_secondary: string | null;
      person_primary_name: string | null;
      person_secondary_name: string | null;
      document_type: 'passport' | 'identity_card' | 'driving_license' | 'residence_permit' | null;
    } {
      const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      const fileId = (value: unknown) => typeof value === 'string' && /^file_[A-Za-z0-9]+$/.test(value) ? value : null;
      const fileName = (id: string | null, value: unknown) => {
        if (!id || typeof value !== 'string') return null;
        const name = value.trim().slice(0, 120);
        return name || null;
      };
      const documentType = src.document_type === 'passport' || src.document_type === 'identity_card' || src.document_type === 'driving_license' || src.document_type === 'residence_permit'
        ? src.document_type
        : null;
      const person_primary = fileId(src.person_primary);
      const person_secondary = fileId(src.person_secondary);
      return {
        person_primary,
        person_secondary,
        person_primary_name: fileName(person_primary, src.person_primary_name),
        person_secondary_name: fileName(person_secondary, src.person_secondary_name),
        document_type: documentType,
      };
    }

    function mergeIdentityFiles(
      previous: ReturnType<typeof readIdentityFiles>,
      incoming: ReturnType<typeof readIdentityFiles>,
      clears: Set<'person_primary' | 'person_secondary'>
    ) {
      const next = { ...previous, document_type: incoming.document_type ?? previous.document_type };
      for (const slot of ['person_primary', 'person_secondary'] as const) {
        const nameKey = slot === 'person_primary' ? 'person_primary_name' : 'person_secondary_name';
        if (clears.has(slot)) {
          next[slot] = null;
          next[nameKey] = null;
        } else if (incoming[slot]) {
          next[slot] = incoming[slot];
          next[nameKey] = incoming[nameKey] ?? previous[nameKey];
        }
      }
      return next;
    }

    function stripeFileIds(raw: unknown): { person_primary: string | null; person_secondary: string | null } {
      const files = readIdentityFiles(raw);
      return { person_primary: files.person_primary, person_secondary: files.person_secondary };
    }

    async function claimConnectCreate(targetSupplierId: string): Promise<{
      action: 'create' | 'reuse' | 'reauthorize' | 'in_progress' | 'refuse';
      account_id?: string;
      reason?: string;
    }> {
      const { data, error } = await admin.rpc('claim_connect_account_create', {
        p_supplier_id: targetSupplierId,
      });
      if (error || !data || typeof data !== 'object') {
        return { action: 'refuse' };
      }
      const row = data as { action?: string; account_id?: string; reason?: string };
      if (
        row.action === 'create' ||
        row.action === 'reuse' ||
        row.action === 'reauthorize' ||
        row.action === 'in_progress'
      ) {
        return { action: row.action, account_id: row.account_id, reason: row.reason };
      }
      return { action: 'refuse', reason: row.reason };
    }

    async function reauthorizeRetainedAccount(targetSupplierId: string): Promise<string> {
      const { data, error } = await admin.rpc('reauthorize_retained_connect_account', {
        p_supplier_id: targetSupplierId,
      });
      if (error) throw new Error(error.message);
      const row = data as { ok?: boolean; reason?: string; account_id?: string } | null;
      if (!row?.ok || !row.account_id) {
        if (row?.reason === 'application_not_submitted') {
          throw new Error('Submit the supplier application before reauthorizing the existing payout account.');
        }
        throw new Error('The existing legal-entity payout account could not be reauthorized. A second live account was not created.');
      }
      return row.account_id;
    }

    async function releaseConnectCreateClaim(targetSupplierId: string) {
      await admin
        .from('supplier_profiles')
        .update({ connect_create_claimed_at: null })
        .eq('id', targetSupplierId)
        .is('stripe_connected_account_id', null);
    }
    const action = (body.action ?? 'status') as NonNullable<Body['action']>;

    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const bootstrapSecret = (Deno.env.get('P81_LIVE_CONNECT_BOOTSTRAP_SECRET') ?? '').trim();
    const serviceRoleAuthorized = Boolean(
      bearer &&
        (bearer === serviceRoleKey ||
          (bootstrapSecret.length > 0 && bearer === bootstrapSecret))
    );

    // Read-only Connect retrieve. Never writes the mirror or changes Stripe.
    if (action === 'inspect_readiness') {
      if (!serviceRoleAuthorized) {
        return json({ success: false, error: 'Unauthorized' }, 401);
      }
      const targetSupplierId = (body.supplier_id ?? '').trim();
      if (!targetSupplierId) return json({ success: false, error: 'supplier_id required' }, 400);
      const { data: inspectProfile, error: inspectErr } = await admin
        .from('supplier_profiles')
        .select('id, display_name, company_legal_name, verification_status, stripe_connected_account_id, connect_legacy_account_id, stripe_transfers_status, connect_onboarding_status, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_account_livemode, connect_account_type, connect_last_synced_at, connect_requirements_currently_due, connect_requirements_past_due, payout_iban_last4, archived_at, suspended_at')
        .eq('id', targetSupplierId)
        .maybeSingle();
      if (inspectErr) return json({ success: false, error: inspectErr.message }, 500);
      if (!inspectProfile) return json({ success: false, error: 'Supplier profile not found' }, 404);
      const currentAccountId = String(inspectProfile.stripe_connected_account_id ?? '').trim();
      const legacyAccountId = String(inspectProfile.connect_legacy_account_id ?? '').trim();
      const requestedAccountId = String((body as { account_id?: string }).account_id ?? '').trim();
      const accountId = requestedAccountId || currentAccountId || legacyAccountId;
      const accountSource = requestedAccountId
        ? 'requested'
        : currentAccountId
          ? 'current'
          : legacyAccountId
            ? 'legacy'
            : 'missing';
      if (!accountId) {
        return json({
          success: true,
          action: 'inspect_readiness',
          wrote: false,
          payable: false,
          reasons: ['connect_account_missing'],
        });
      }
      let account: Stripe.Account;
      try {
        account = await stripe.accounts.retrieve(accountId);
      } catch (retrieveErr) {
        const message = retrieveErr instanceof Error ? retrieveErr.message : 'Stripe retrieve failed';
        return json({
          success: true,
          action: 'inspect_readiness',
          wrote: false,
          payable: false,
          account_source: accountSource,
          reasons: ['stripe_retrieve_failed'],
          retrieve_error: redactStripeSecrets(message).slice(0, 240),
          stored_mirror: {
            stripe_transfers_status: inspectProfile.stripe_transfers_status,
            connect_onboarding_status: inspectProfile.connect_onboarding_status,
            connect_payouts_enabled: inspectProfile.connect_payouts_enabled,
            connect_disabled_reason: inspectProfile.connect_disabled_reason,
            connect_last_synced_at: inspectProfile.connect_last_synced_at,
            has_current_account: Boolean(currentAccountId),
            has_legacy_account: Boolean(legacyAccountId),
            has_iban_last4: Boolean(inspectProfile.payout_iban_last4),
          },
        });
      }
      const v2 = await stripeV2('GET', v2RetrievePath(accountId)).catch(() => null);
      const external = await stripe.accounts.listExternalAccounts(accountId, { object: 'bank_account', limit: 3 }).catch(() => null);
      const balance = await stripe.balance.retrieve();
      const eurAvailable = balance.available.find((row) => row.currency === 'eur')?.amount ?? 0;
      const eurPending = balance.pending.find((row) => row.currency === 'eur')?.amount ?? 0;
      const transfers = v2
        ? v2StripeTransfersStatus(v2)
        : (typeof account.capabilities?.transfers === 'string' ? account.capabilities.transfers : null);
      const bankCount = external?.data?.length ?? 0;
      return json({
        success: true,
        action: 'inspect_readiness',
        wrote: false,
        environment: platformMode,
        supplier: {
          display_name: inspectProfile.display_name,
          company_legal_name: inspectProfile.company_legal_name,
          verification_status: inspectProfile.verification_status,
          archived: Boolean(inspectProfile.archived_at),
          suspended: Boolean(inspectProfile.suspended_at),
        },
        account_source: accountSource,
        account: {
          id_prefix: accountId.slice(0, 8),
          id_suffix: accountId.slice(-4),
          type: account.type ?? inspectProfile.connect_account_type,
          livemode: account.livemode === true,
          details_submitted: account.details_submitted === true,
          payouts_enabled: account.payouts_enabled === true,
          charges_enabled: account.charges_enabled === true,
          country: account.country ?? null,
          default_currency: account.default_currency ?? null,
          disabled_reason: account.requirements?.disabled_reason ?? null,
          currently_due: account.requirements?.currently_due ?? [],
          past_due: account.requirements?.past_due ?? [],
          pending_verification: account.requirements?.pending_verification ?? [],
          requirement_errors: (account.requirements?.errors ?? []).map((item) => ({
            requirement: item.requirement ?? null,
            code: item.code ?? null,
            reason: item.reason ?? null,
          })),
          currently_due_count: account.requirements?.currently_due?.length ?? 0,
          past_due_count: account.requirements?.past_due?.length ?? 0,
          pending_verification_count: account.requirements?.pending_verification?.length ?? 0,
          v1_transfers: account.capabilities?.transfers ?? null,
          capabilities: account.capabilities ?? null,
          stripe_transfers_status: transfers,
          bank_account_count: bankCount,
          bank_account_configured: bankCount > 0,
          debit_negative_balances: account.settings?.payouts?.debit_negative_balances === true,
          metadata_supplier_prefix: String(account.metadata?.traverion_supplier_id ?? '').slice(0, 8) || null,
          metadata_account_api: account.metadata?.traverion_account_api ?? null,
          company_name: account.company?.name ?? account.business_profile?.name ?? null,
        },
        v2: v2
          ? {
              livemode: v2.livemode === true,
              dashboard: v2.dashboard ?? null,
              losses_collector: v2.defaults?.responsibilities?.losses_collector ?? null,
              fees_collector: v2.defaults?.responsibilities?.fees_collector ?? null,
              requirements_collector: v2.defaults?.responsibilities?.requirements_collector ?? null,
              stripe_transfers_status: v2StripeTransfersStatus(v2),
              payouts_status: v2.configuration?.recipient?.capabilities?.stripe_balance?.payouts?.status ?? null,
              requirement_entry_count: Array.isArray(v2.requirements?.entries) ? v2.requirements.entries.length : 0,
              requirements: Array.isArray(v2.requirements?.entries)
                ? v2.requirements.entries.map((entry) => ({
                    description: entry.description ?? null,
                    status: entry.minimum_deadline?.status ?? null,
                  }))
                : [],
              metadata_supplier_prefix: String(v2.metadata?.traverion_supplier_id ?? '').slice(0, 8) || null,
              metadata_account_api: v2.metadata?.traverion_account_api ?? null,
            }
          : null,
        platform_balance: {
          eur_available_minor: eurAvailable,
          eur_pending_minor: eurPending,
        },
        stored_mirror: {
          stripe_transfers_status: inspectProfile.stripe_transfers_status,
          connect_onboarding_status: inspectProfile.connect_onboarding_status,
          connect_payouts_enabled: inspectProfile.connect_payouts_enabled,
          connect_disabled_reason: inspectProfile.connect_disabled_reason,
          connect_last_synced_at: inspectProfile.connect_last_synced_at,
          has_current_account: Boolean(currentAccountId),
          has_legacy_account: Boolean(legacyAccountId),
          has_iban_last4: Boolean(inspectProfile.payout_iban_last4),
        },
      });
    }

    const expectedWebhookHost = (() => {
      try { return new URL(supabaseUrl).host; } catch { return ''; }
    })();

    async function listV2EventDestinations() {
      try {
        const listed = await stripeV2('GET', '/v2/core/event_destinations?limit=20') as {
          data?: Array<{
            id?: string;
            status?: string;
            enabled_events?: string[];
            event_payload?: string;
            events_from?: string[] | string;
            webhook_endpoint?: { url?: string | null } | null;
          }>;
        };
        return (listed.data ?? []).filter((row) => {
          const id = String(row.id ?? '');
          return row.event_payload === 'thin' || id.startsWith('ed_');
        });
      } catch {
        return [];
      }
    }

    async function summarizeWebhookCoverage() {
      const endpoints = await stripe.webhookEndpoints.list({ limit: 30 });
      const summarized = endpoints.data.map((endpoint) => {
        const events = endpoint.enabled_events ?? [];
        const connect = Boolean((endpoint as { application?: string | null }).application);
        const required = connect ? CONNECT_WEBHOOK_EVENTS : PLATFORM_WEBHOOK_EVENTS;
        return {
          id: endpoint.id,
          id_prefix: endpoint.id.slice(0, 8),
          url_host: webhookHost(endpoint.url),
          status: endpoint.status,
          livemode: endpoint.livemode === true,
          connect,
          enabled_events: events,
          enabled_event_count: events.length,
          missing_required_events: missingWebhookEvents(events, required),
        };
      });
      const destinations = await listV2EventDestinations();
      const v2 = destinations.map((destination) => {
        const events = destination.enabled_events ?? [];
        return {
          id_prefix: String(destination.id ?? '').slice(0, 8),
          status: destination.status ?? null,
          payload: destination.event_payload ?? null,
          url_host: webhookHost(destination.webhook_endpoint?.url ?? null),
          enabled_events: events,
          enabled_event_count: events.length,
          missing_required_events: missingWebhookEvents(events, ACCOUNTS_V2_WEBHOOK_EVENTS),
        };
      });
      const envLive = platformMode === 'live';
      const active = summarized.filter((row) => row.status === 'enabled' && row.url_host === expectedWebhookHost && row.livemode === envLive);
      const connectActive = active.filter((row) => row.connect);
      const platformActive = active.filter((row) => !row.connect);
      const v2Active = v2.filter((row) => row.status === 'enabled' && (!row.url_host || row.url_host === expectedWebhookHost));
      return {
        endpoints: summarized.map((endpoint) => ({
          id_prefix: endpoint.id_prefix,
          url_host: endpoint.url_host,
          status: endpoint.status,
          livemode: endpoint.livemode,
          connect: endpoint.connect,
          enabled_events: endpoint.enabled_events,
          enabled_event_count: endpoint.enabled_event_count,
          missing_required_events: endpoint.missing_required_events,
        })),
        raw_endpoints: summarized,
        v2_destinations: v2,
        connect_missing: connectActive.flatMap((row) => row.missing_required_events),
        platform_missing: platformActive.flatMap((row) => row.missing_required_events),
        v2_missing: v2Active.flatMap((row) => row.missing_required_events),
        connect_enabled: connectActive.length,
        platform_enabled: platformActive.length,
        v2_enabled: v2Active.length,
      };
    }

    // Read-only webhook coverage. Never creates, updates, or disables endpoints.
    if (action === 'inspect_webhook_coverage') {
      if (!serviceRoleAuthorized) {
        return json({ success: false, error: 'Unauthorized' }, 401);
      }
      const coverage = await summarizeWebhookCoverage();
      return json({
        success: true,
        action: 'inspect_webhook_coverage',
        wrote: false,
        environment: platformMode,
        platform_required_events: PLATFORM_WEBHOOK_EVENTS,
        connect_required_events: CONNECT_WEBHOOK_EVENTS,
        v2_required_events: ACCOUNTS_V2_WEBHOOK_EVENTS,
        endpoints: coverage.endpoints,
        v2_destinations: coverage.v2_destinations,
        connect_enabled: coverage.connect_enabled,
        platform_enabled: coverage.platform_enabled,
        v2_enabled: coverage.v2_enabled,
        connect_missing: coverage.connect_missing,
        platform_missing: coverage.platform_missing,
        v2_missing: coverage.v2_missing,
        live_connect_enabled: platformMode === 'live' ? coverage.connect_enabled : 0,
        live_platform_enabled: platformMode === 'live' ? coverage.platform_enabled : 0,
        live_connect_missing: platformMode === 'live' ? coverage.connect_missing : [],
        live_platform_missing: platformMode === 'live' ? coverage.platform_missing : [],
      });
    }

    // Add missing required events on existing Traverion endpoints. Never creates
    // endpoints, never changes URLs, and never rotates signing secrets.
    if (action === 'update_webhook_coverage') {
      if (!serviceRoleAuthorized) {
        return json({ success: false, error: 'Unauthorized' }, 401);
      }
      const before = await summarizeWebhookCoverage();
      const updates: Array<Record<string, unknown>> = [];
      for (const endpoint of before.raw_endpoints) {
        if (endpoint.status !== 'enabled') continue;
        if (endpoint.url_host !== expectedWebhookHost) continue;
        if (endpoint.livemode !== (platformMode === 'live')) continue;
        const required = endpoint.connect ? CONNECT_WEBHOOK_EVENTS : PLATFORM_WEBHOOK_EVENTS;
        const merged = mergeWebhookEvents(endpoint.enabled_events, required);
        if (merged.length === endpoint.enabled_events.length && endpoint.missing_required_events.length === 0) {
          updates.push({ id_prefix: endpoint.id_prefix, connect: endpoint.connect, changed: false });
          continue;
        }
        const updated = await stripe.webhookEndpoints.update(endpoint.id, {
          enabled_events: merged as Stripe.WebhookEndpointUpdateParams.EnabledEvent[],
        });
        updates.push({
          id_prefix: endpoint.id_prefix,
          connect: endpoint.connect,
          changed: true,
          enabled_event_count: updated.enabled_events?.length ?? merged.length,
        });
      }
      const destinations = await listV2EventDestinations();
      for (const destination of destinations) {
        const id = String(destination.id ?? '').trim();
        if (!id || destination.status !== 'enabled') continue;
        const host = webhookHost(destination.webhook_endpoint?.url ?? null);
        if (host && host !== expectedWebhookHost) continue;
        const enabled = destination.enabled_events ?? [];
        const missing = missingWebhookEvents(enabled, ACCOUNTS_V2_WEBHOOK_EVENTS);
        if (missing.length === 0) {
          updates.push({ id_prefix: id.slice(0, 8), v2: true, changed: false });
          continue;
        }
        await stripeV2('POST', `/v2/core/event_destinations/${id}`, {
          enabled_events: mergeWebhookEvents(enabled, ACCOUNTS_V2_WEBHOOK_EVENTS),
        });
        updates.push({ id_prefix: id.slice(0, 8), v2: true, changed: true });
      }
      const after = await summarizeWebhookCoverage();
      return json({
        success: true,
        action: 'update_webhook_coverage',
        wrote: updates.some((row) => row.changed === true),
        environment: platformMode,
        updates,
        before: {
          connect_missing: before.connect_missing,
          platform_missing: before.platform_missing,
          v2_missing: before.v2_missing,
        },
        after: {
          connect_missing: after.connect_missing,
          platform_missing: after.platform_missing,
          v2_missing: after.v2_missing,
          endpoints: after.endpoints,
          v2_destinations: after.v2_destinations,
        },
      });
    }

    // --- Service-role / bootstrap LIVE Connect ensure (P8.1) ---
    if (action === 'admin_ensure_live_connect') {
      if (!serviceRoleAuthorized) {
        return json({ success: false, error: 'Unauthorized' }, 401);
      }
      if (platformMode !== 'live') {
        return json({
          success: false,
          error: 'admin_ensure_live_connect requires LIVE Stripe platform secret',
          platform_mode: platformMode,
        }, 503);
      }
      const targetSupplierId = (body.supplier_id ?? '').trim();
      if (!targetSupplierId) {
        return json({ success: false, error: 'supplier_id required' }, 400);
      }

      const { data: targetProfile, error: targetErr } = await admin
        .from('supplier_profiles')
        .select(
          'id, display_name, company_legal_name, business_type, address_street, address_city, address_postal_code, address_country, contact_phone, company_registration_number, tax_id, stripe_connected_account_id, connect_account_type, connect_legacy_account_id, connect_account_livemode, connect_onboarding_status, connect_country, payout_rail'
        )
        .eq('id', targetSupplierId)
        .maybeSingle();
      if (targetErr || !targetProfile) {
        return json({ success: false, error: targetErr?.message ?? 'Supplier not found' }, 404);
      }

      let existingId = (targetProfile.stripe_connected_account_id as string | null) ?? null;
      let archivedTestId: string | null =
        (targetProfile.connect_legacy_account_id as string | null) ?? null;

      if (existingId) {
        try {
          const existing = await stripe.accounts.retrieve(existingId);
          if ((existing as { livemode?: boolean }).livemode === true) {
            const mirror = mirrorConnectAccount(existing as Parameters<typeof mirrorConnectAccount>[0]);
            await admin
              .from('supplier_profiles')
              .update({ ...mirror, updated_at: new Date().toISOString() })
              .eq('id', targetSupplierId);
            const link = await stripe.accountLinks.create({
              account: existingId,
              refresh_url: `${publicSiteUrl}/partner/onboarding?phase=status&connect=refresh`,
              return_url: `${publicSiteUrl}/partner/onboarding?phase=status&connect=return`,
              type: 'account_onboarding',
            });
            return json({
              success: true,
              action: 'admin_ensure_live_connect',
              created: false,
              environment: 'live',
              account_id: existingId,
              onboarding: mirror,
              account_link_url: link.url,
              account_link_expires_at: link.expires_at,
              note: 'Existing LIVE connected account reused — supplier must finish Stripe onboarding if incomplete.',
            });
          }
          // Retrievable but not LIVE → archive (should be rare with LIVE key)
          archivedTestId = existingId;
        } catch {
          // Not retrievable on LIVE platform → treat as TEST orphan
          archivedTestId = existingId;
        }

        await admin
          .from('supplier_profiles')
          .update({
            connect_legacy_account_id: archivedTestId,
            stripe_connected_account_id: null,
            connect_account_type: null,
            connect_account_livemode: false,
            connect_onboarding_status: 'not_started',
            connect_charges_enabled: false,
            connect_payouts_enabled: false,
            connect_details_submitted: false,
            connect_disabled_reason: 'archived_test_account_pending_live_onboarding',
            connect_requirements_currently_due: [],
            connect_requirements_past_due: [],
            payout_rail: 'manual_iban',
            updated_at: new Date().toISOString(),
          })
          .eq('id', targetSupplierId);
        existingId = null;
      }

      const { data: userRow } = await admin.auth.admin.getUserById(targetSupplierId);
      const email = userRow?.user?.email ?? undefined;
      const isIndividual = targetProfile.business_type === 'individual';

      const retained = await admin.rpc('retained_connect_account_for_reapplication', {
        p_supplier_id: targetSupplierId,
      });
      const retainedRow = retained.data as { found?: boolean; reason?: string } | null;
      if (retainedRow?.found || retainedRow?.reason === 'ambiguous_retained_account') {
        return json({
          success: false,
          error: 'This legal entity already has a retained live payout account. Reauthorize that account instead of creating a second one.',
          created: false,
          environment: 'live',
        }, 409);
      }

      const createGate = await assertLiveCustomCreateAllowed(targetSupplierId);
      if (!createGate.allowed) {
        return json({
          success: false,
          error: createGate.reason,
          created: false,
          environment: 'live',
        }, 403);
      }

      // Same v2 body as supplier onboarding. A failed create must not mint Express or Custom.
      let created: { id: string; mirror: ReturnType<typeof mirrorConnectAccount> };
      try {
        created = await createAccountsV2Supplier({
          supplierId: targetSupplierId,
          email,
          displayName:
            targetProfile.display_name ||
            targetProfile.company_legal_name ||
            email ||
            'Traverion supplier',
          entityType: isIndividual ? 'individual' : 'company',
          countryRaw: (targetProfile.address_country as string | null) || '',
        });
      } catch (v2Err) {
        const detail = v2Err instanceof Error ? v2Err.message : String(v2Err);
        return json({
          success: false,
          error: 'LIVE Accounts v2 account could not be created. No legacy account was created.',
          created: false,
          detail: detail.slice(0, 160),
        }, 502);
      }

      const mirrorLive = created.mirror;
      const { error: updErr } = await admin
        .from('supplier_profiles')
        .update({
          ...mirrorLive,
          connect_legacy_account_id: archivedTestId,
          payout_rail: 'manual_iban',
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetSupplierId);
      if (updErr) return json({ success: false, error: updErr.message }, 500);

      await admin.from('financial_audit_log').insert({
        action: 'p81_create_live_connect_account',
        supplier_id: targetSupplierId,
        amount_minor: 0,
        currency: 'EUR',
        reason: 'Created LIVE Accounts v2 recipient; onboarding incomplete until Stripe confirms',
        provider_ref: created.id,
        after_state: {
          account_id: created.id,
          account_type: 'v2',
          archived_test_account_id: archivedTestId,
          connect_onboarding_status: mirrorLive.connect_onboarding_status,
          connect_account_livemode: true,
        },
      });

      return json({
        success: true,
        action: 'admin_ensure_live_connect',
        created: true,
        environment: 'live',
        account_id: created.id,
        account_type: 'custom',
        archived_test_account_id: archivedTestId,
        onboarding: mirrorLive,
        charges_enabled: mirrorLive.connect_charges_enabled,
        payouts_enabled: mirrorLive.connect_payouts_enabled,
        details_submitted: mirrorLive.connect_details_submitted,
        connect_onboarding_status: mirrorLive.connect_onboarding_status,
        note: 'LIVE Accounts v2 account created. Not Verified until stripe_transfers is active.',
      });
    }

    const serviceMirrorRead = new Set(['refresh', 'status']);
    const serviceEnsure =
      action === 'ensure_after_approval' ||
      (serviceRoleAuthorized &&
        (action === 'submit_stored_application' ||
          action === 'provision_saved_application' ||
          action === 'admin_refresh_connect' ||
          serviceMirrorRead.has(action)));
    let userId = '';
    let authData: { user: { id: string; email?: string | null } };
    if (serviceEnsure) {
      if (!serviceRoleAuthorized) return json({ success: false, error: 'Approval start is not authorized' }, 401);
      userId = (body.supplier_id ?? '').trim();
      if (!userId) return json({ success: false, error: 'supplier_id required' }, 400);
      const { data: supplierUser, error: supplierUserErr } = await admin.auth.admin.getUserById(userId);
      if (supplierUserErr || !supplierUser.user) {
        return json({ success: false, error: 'Supplier login not found' }, 404);
      }
      authData = { user: { id: userId, email: supplierUser.user.email } };
    } else {
      const authed = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const authedUser = await authed.auth.getUser();
      if (authedUser.error || !authedUser.data?.user) {
        return json({ success: false, error: 'Unauthorized' }, 401);
      }
      authData = { user: authedUser.data.user };
      userId = authedUser.data.user.id;
    }

    const { data: membershipRowsRaw, error: membershipErr } = await admin
      .from('supplier_team_members')
      .select('supplier_id, role')
      .eq('user_id', userId);
    if (membershipErr) {
      return json({ success: false, error: 'Could not resolve supplier organization' }, 500);
    }

    const membershipRows = membershipRowsRaw ?? [];
    let supplierId: string | undefined;
    if (membershipRows.length === 1) {
      supplierId = membershipRows[0]?.supplier_id as string | undefined;
    } else if (membershipRows.length > 1) {
      const ownMembership = membershipRows.find((row) => row.supplier_id === userId);
      const owners = membershipRows.filter((row) => row.role === 'owner');
      if (ownMembership) supplierId = ownMembership.supplier_id as string;
      else if (owners.length === 1) supplierId = owners[0]?.supplier_id as string;
      else {
        return json({ success: false, error: 'Multiple supplier organizations are linked to this login.' }, 409);
      }
    }
    if (!supplierId) {
      const { data: own } = await admin
        .from('supplier_profiles')
        .select('id')
        .eq('id', userId)
        .maybeSingle();
      supplierId = own?.id;
    }
    if (!supplierId) return json({ success: false, error: 'Supplier profile not found' }, 404);

    const role = (membershipRows.find((row) => row.supplier_id === supplierId)?.role ?? 'owner') as string;
    if (role === 'viewer') {
      return json({ success: false, error: 'Viewers cannot manage payout verification' }, 403);
    }

    const { data: profile, error: profileErr } = await admin
      .from('supplier_profiles')
      .select(
        'id, display_name, company_legal_name, business_type, address_street, address_city, address_postal_code, address_country, contact_phone, company_registration_number, tax_id, verification_status, company_registration_document_path, verification_submitted_at, stripe_connected_account_id, connect_account_type, connect_legacy_account_id, connect_account_livemode, connect_onboarding_status, connect_charges_enabled, connect_payouts_enabled, connect_details_submitted, connect_disabled_reason, connect_requirements_currently_due, connect_requirements_past_due, connect_default_currency, connect_country, connect_debit_negative_balances, connect_last_synced_at, connect_last_sync_error, payout_rail, payment_cycle, payout_wizard_draft, payout_wizard_draft_updated_at, archived_at'
      )
      .eq('id', supplierId)
      .maybeSingle();
    if (profileErr || !profile) {
      return json({ success: false, error: profileErr?.message ?? 'Supplier profile not found' }, 404);
    }
    if ((profile as { archived_at?: string | null }).archived_at) {
      return json({ success: false, error: 'This supplier account is archived.' }, 403);
    }

    const origin = allowlistedOrigin(body.returnOrigin, publicSiteUrl, extraOrigins);
    // P9.44: return suppliers to the unified onboarding shell (not a separate money settings hop).
    const returnUrl = `${origin}/partner/onboarding?phase=status&connect=return`;
    const refreshUrl = `${origin}/partner/onboarding?phase=status&connect=refresh`;
    const ip = clientIp(req);
    const storedAcceptance = serviceRoleAuthorized ? parseStoredAcceptance(body.stored_acceptance) : null;

    let latestStripeTransfersStatus: string | undefined;

    async function nativeV2Account(accountId: string): Promise<V2AccountSnapshot | null> {
      const v2 = await stripeV2('GET', v2RetrievePath(accountId)).catch(() => null);
      if (!isAccountsV2Native(v2)) return null;
      if (platformMode === 'test' && v2.livemode === true) {
        throw new Error('LIVE connected accounts cannot be used on TEST Traverion.');
      }
      if (platformMode === 'live' && v2.livemode === false) {
        throw new Error('TEST connected accounts cannot be used on LIVE Traverion.');
      }
      return v2;
    }

    async function persistMirror(mirror: ReturnType<typeof mirrorConnectAccount>) {
      const { error: updErr } = await admin
        .from('supplier_profiles')
        .update({ ...mirror, updated_at: new Date().toISOString() })
        .eq('id', supplierId);
      if (updErr) throw new Error(updErr.message);
    }

    async function recordSyncFailure(message: string, disabledReason = 'sync_failed') {
      const safe = redactStripeSecrets(message).slice(0, 240);
      await admin
        .from('supplier_profiles')
        .update({
          connect_last_sync_error: safe,
          connect_disabled_reason:
            profile.connect_disabled_reason === 'account_closed' ? 'account_closed' : disabledReason,
          updated_at: new Date().toISOString(),
        })
        .eq('id', supplierId);
      profile.connect_disabled_reason = disabledReason;
      (profile as { connect_last_sync_error?: string | null }).connect_last_sync_error = safe;
    }

    async function retrieveConnectAccount(accountId: string): Promise<
      | { ok: true; account: Stripe.Account }
      | { ok: false; inaccessible: boolean; message: string }
    > {
      try {
        const account = await stripe.accounts.retrieve(accountId);
        return { ok: true, account };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, inaccessible: isConnectAccountInaccessibleError(message), message };
      }
    }

    async function markRetainedAccountUnavailable(accountId: string, message: string) {
      const safe = redactStripeSecrets(message).slice(0, 240);
      await admin
        .from('supplier_profiles')
        .update({
          connect_legacy_account_id: accountId,
          stripe_connected_account_id: null,
          connect_disabled_reason: 'retained_account_unavailable',
          connect_last_sync_error: safe,
          connect_account_livemode: false,
          connect_onboarding_status: 'not_started',
          connect_payouts_enabled: false,
          connect_details_submitted: false,
          updated_at: new Date().toISOString(),
        })
        .eq('id', supplierId);
      profile.stripe_connected_account_id = null;
      profile.connect_legacy_account_id = accountId;
      profile.connect_disabled_reason = 'retained_account_unavailable';
      profile.connect_account_livemode = false;
    }

    async function syncAccount(accountId: string) {
      latestStripeTransfersStatus = undefined;
      let account: Stripe.Account;
      try {
        account = await stripe.accounts.retrieve(accountId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          profile.connect_disabled_reason === 'account_closed' ||
          (profile as { archived_at?: string | null }).archived_at
        ) {
          throw new Error('This payout account is closed and remains on the supplier record.');
        }
        if (isConnectAccountInaccessibleError(msg)) {
          await markRetainedAccountUnavailable(accountId, msg);
          throw new Error(
            'The retained Stripe account is not available on this platform. A second account was not created until recovery confirms that.'
          );
        }
        await recordSyncFailure(msg);
        throw new Error('Stripe status could not be synchronized. The connected account was left unchanged.');
      }
      // Ownership: only allow accounts tagged to this supplier (or legacy untagged during TEST).
      const metaSupplier = (account.metadata?.traverion_supplier_id ?? '').trim();
      if (metaSupplier && metaSupplier !== supplierId) {
        throw new Error('Connected account does not belong to this supplier organization');
      }
      if (!metaSupplier && platformMode === 'live') {
        const linkedHere = profile.stripe_connected_account_id === accountId;
        const expressLegacy =
          linkedHere &&
          ((account.type as string) === 'express' || profile.connect_account_type === 'express');
        if (!expressLegacy) {
          throw new Error('Connected account is missing supplier ownership metadata');
        }
      }
      let v2: V2AccountSnapshot | null = null;
      if (account.metadata?.traverion_account_api === 'v2' || platformMode === 'live' || platformMode === 'test') {
        v2 = await stripeV2('GET', v2RetrievePath(accountId)).catch(() => null);
      }
      const v2Live = v2?.livemode === true;
      const v2Test = v2?.livemode === false;
      const v1Live = (account as { livemode?: boolean }).livemode === true;
      const v1Test = (account as { livemode?: boolean }).livemode === false && !v2Live;
      if (platformMode === 'live' && (v2Test || (v1Test && !v2))) {
        await archiveLinkedAccount(accountId);
        throw new Error('TEST connected accounts cannot be used on LIVE Traverion. Start LIVE onboarding again.');
      }
      if (platformMode === 'test' && (v2Live || v1Live)) {
        throw new Error('LIVE connected accounts cannot be used on TEST Traverion.');
      }
      if (account.metadata?.traverion_account_api === 'v2' || v2) {
        if (platformMode === 'test' && v2?.livemode === true) {
          throw new Error('LIVE connected accounts cannot be used on TEST Traverion.');
        }
        if (platformMode === 'live' && v2?.livemode === false) {
          await archiveLinkedAccount(accountId);
          throw new Error('TEST connected accounts cannot be used on LIVE Traverion. Start LIVE onboarding again.');
        }
        latestStripeTransfersStatus = v2StripeTransfersStatus(v2);
      }
      let mirror = mirrorConnectAccount(account as Parameters<typeof mirrorConnectAccount>[0]);
      mirror = {
        ...mirror,
        connect_account_livemode:
          typeof (account as { livemode?: boolean }).livemode === 'boolean'
            ? Boolean((account as { livemode?: boolean }).livemode)
            : platformMode === 'live',
      };
      // Accounts v2 is authoritative for recipient transfers. Persist the
      // Stripe-reported status even when the requirements list is absent.
      if (v2) {
        latestStripeTransfersStatus = v2StripeTransfersStatus(v2);
        mirror = applyAuthoritativeV2Status(mirror, v2);
      } else if (typeof account.capabilities?.transfers === 'string') {
        latestStripeTransfersStatus = account.capabilities.transfers;
        mirror = { ...mirror, stripe_transfers_status: account.capabilities.transfers };
      }
      if (v2?.livemode === true) {
        mirror = { ...mirror, connect_account_livemode: true };
      } else if (v2?.livemode === false) {
        mirror = { ...mirror, connect_account_livemode: false };
      }
      await persistMirror(mirror);
      const bankLast4 = await readStripeBankLast4(stripe, accountId);
      await admin
        .from('supplier_profiles')
        .update({
          ...(bankLast4 ? { payout_iban_last4: bankLast4 } : {}),
          connect_last_sync_error: null,
          connect_last_synced_at: new Date().toISOString(),
        })
        .eq('id', supplierId);
      return { account, mirror };
    }

    async function moneyMovementCounts(): Promise<{ transfers: number; bankPayouts: number }> {
      const [{ count: transfers }, { count: bankPayouts }] = await Promise.all([
        admin
          .from('supplier_transfer_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('supplier_id', supplierId),
        admin
          .from('supplier_bank_payout_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('supplier_id', supplierId),
      ]);
      return { transfers: transfers ?? 0, bankPayouts: bankPayouts ?? 0 };
    }

    async function archiveLinkedAccount(existingId: string): Promise<void> {
      const { data: current } = await admin
        .from('supplier_profiles')
        .select('connect_disabled_reason, archived_at, stripe_connected_account_id')
        .eq('id', supplierId)
        .maybeSingle();
      if (
        current?.connect_disabled_reason === 'account_closed' ||
        current?.archived_at ||
        (current?.stripe_connected_account_id && current.stripe_connected_account_id !== existingId)
      ) {
        throw new Error('This payout account is closed and remains on the supplier record.');
      }
      const { error: archiveErr } = await admin
        .from('supplier_profiles')
        .update({
          connect_legacy_account_id: existingId,
          stripe_connected_account_id: null,
          connect_account_type: null,
          connect_account_livemode: false,
          connect_onboarding_status: 'not_started',
          connect_charges_enabled: false,
          connect_payouts_enabled: false,
          connect_details_submitted: false,
          connect_disabled_reason: 'archived_non_live_connect_account',
          connect_requirements_currently_due: [],
          connect_requirements_past_due: [],
          payout_rail: 'manual_iban',
          updated_at: new Date().toISOString(),
        })
        .eq('id', supplierId);
      if (archiveErr) throw new Error(archiveErr.message);
      profile.stripe_connected_account_id = null;
      profile.connect_account_type = null;
      profile.connect_account_livemode = false;
      profile.connect_legacy_account_id = existingId;
      profile.connect_onboarding_status = 'not_started';
      profile.connect_charges_enabled = false;
      profile.connect_payouts_enabled = false;
    }

    /**
     * Idempotent: reuse Custom account; auto-archive TEST Express with no money movement
     * so Traverion-native forms are the default. Never touch LIVE or funded Express accounts.
     */
    async function ensureConnectedAccount(options?: { businessApproved?: boolean }): Promise<{
      accountId: string;
      accountType: string;
      native_blocked_reason?: string | null;
      archived_legacy_account_id?: string | null;
    }> {
      let accountId = profile.stripe_connected_account_id as string | null;
      let archivedFrom: string | null = null;
      if (accountId) {
        const { account, mirror } = await syncAccount(accountId);
        if (mirror.connect_disabled_reason === 'account_closed') {
          throw new Error('This payout account is closed and remains on the supplier record.');
        } else {
        const accountType = mirror.connect_account_type || (account.type as string) || 'unknown';
        if (accountType === 'custom') {
          return { accountId, accountType: 'custom' };
        }
        if (accountType === 'express') {
          // P8.5: Express uses Traverion-branded embedded Account Sessions.
          // Account.retrieve often omits `livemode`; on a LIVE platform treat Express as LIVE
          // unless Stripe explicitly marks livemode=false (TEST). Never archive LIVE Express.
          const accountLivemode = (account as { livemode?: boolean }).livemode;
          const treatAsLive =
            platformMode === 'live'
              ? accountLivemode !== false
              : accountLivemode === true;
          if (treatAsLive || platformMode === 'live') {
            return { accountId, accountType: 'express' };
          }
          const movement = await moneyMovementCounts();
          if (movement.transfers > 0 || movement.bankPayouts > 0) {
            return {
              accountId,
              accountType: 'express',
              native_blocked_reason:
                'This organization already has payout activity on the previous verification path. Contact Traverion support to continue.',
            };
          }
          // Safe TEST Express → archive, then create Accounts v2 below.
          archivedFrom = accountId;
          await archiveLinkedAccount(accountId);
          accountId = null;
        } else {
          return { accountId, accountType };
        }
        }
      }

      if (accountId) {
        return { accountId, accountType: (profile.connect_account_type as string) || 'unknown' };
      }

      if (
        (profile as { archived_at?: string | null }).archived_at ||
        profile.connect_disabled_reason === 'account_closed'
      ) {
        throw new Error('This payout account is closed and remains on the supplier record.');
      }

      // A detached legacy account is restored only when it is not a closed payout account.
      const legacyId = (profile.connect_legacy_account_id as string | null) ?? null;
      if (platformMode === 'live' && legacyId && profile.connect_disabled_reason !== 'account_closed') {
        const retrieved = await retrieveConnectAccount(legacyId);
        if (retrieved.ok) {
          const v2Legacy = await stripeV2('GET', v2RetrievePath(legacyId)).catch(() => null);
          const legacyLive = v2Legacy?.livemode === true || (retrieved.account as { livemode?: boolean }).livemode !== false;
          if (legacyLive) {
            const owner = (retrieved.account.metadata?.traverion_supplier_id ?? '').trim();
            if (owner && owner !== supplierId) {
              await stripe.accounts.update(legacyId, {
                metadata: {
                  ...(retrieved.account.metadata ?? {}),
                  traverion_supplier_id: supplierId!,
                },
              });
            }
            const mirror = mirrorConnectAccount(retrieved.account as Parameters<typeof mirrorConnectAccount>[0]);
            await admin
              .from('supplier_profiles')
              .update({
                ...mirror,
                connect_account_livemode: true,
                stripe_connected_account_id: legacyId,
                connect_legacy_account_id: null,
                connect_last_sync_error: null,
                connect_disabled_reason: mirror.connect_disabled_reason,
                updated_at: new Date().toISOString(),
              })
              .eq('id', supplierId);
            profile.stripe_connected_account_id = legacyId;
            profile.connect_account_type = mirror.connect_account_type || 'express';
            profile.connect_account_livemode = true;
            profile.connect_legacy_account_id = null;
            profile.connect_disabled_reason = mirror.connect_disabled_reason;
            return {
              accountId: legacyId,
              accountType: mirror.connect_account_type || (retrieved.account.type as string) || 'express',
            };
          }
        } else if (!retrieved.inaccessible) {
          await recordSyncFailure(retrieved.message);
          throw new Error('Stripe status could not be synchronized. The connected account was left unchanged.');
        } else {
          await markRetainedAccountUnavailable(legacyId, retrieved.message);
          await admin
            .from('supplier_profiles')
            .update({
              connect_disabled_reason: 'retained_account_unavailable',
              connect_last_sync_error: retrieved.message.slice(0, 240),
              updated_at: new Date().toISOString(),
            })
            .eq('connect_legacy_account_id', legacyId);
          await admin
            .from('supplier_profiles')
            .update({
              connect_disabled_reason: 'retained_account_unavailable',
              connect_last_sync_error: retrieved.message.slice(0, 240),
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_connected_account_id', legacyId);
        }
      }

      let claim = await claimConnectCreate(supplierId!);
      if (claim.action === 'refuse' && (claim.reason === 'archived' || claim.reason === 'account_closed')) {
        throw new Error('This payout account is closed and remains on the supplier record.');
      }
      if (claim.action === 'refuse' && claim.reason === 'ambiguous_retained_account') {
        throw new Error('More than one archived payout account matches this legal entity. Traverion support must reauthorize the correct account.');
      }
      if (claim.action === 'reuse' && claim.account_id) {
        profile.stripe_connected_account_id = claim.account_id;
        const reused = await syncAccount(claim.account_id);
        return {
          accountId: claim.account_id,
          accountType: reused.mirror.connect_account_type || (reused.account.type as string) || 'custom',
        };
      }
      if (claim.action === 'reauthorize') {
        const candidateId = (claim.account_id ?? '').trim();
        if (candidateId) {
          const retrieved = await retrieveConnectAccount(candidateId);
          if (!retrieved.ok && retrieved.inaccessible) {
            await admin
              .from('supplier_profiles')
              .update({
                connect_disabled_reason: 'retained_account_unavailable',
                connect_last_sync_error: retrieved.message.slice(0, 240),
                updated_at: new Date().toISOString(),
              })
              .eq('stripe_connected_account_id', candidateId);
            await admin
              .from('supplier_profiles')
              .update({
                connect_disabled_reason: 'retained_account_unavailable',
                connect_last_sync_error: retrieved.message.slice(0, 240),
                updated_at: new Date().toISOString(),
              })
              .eq('connect_legacy_account_id', candidateId)
              .is('stripe_connected_account_id', null);
            claim = await claimConnectCreate(supplierId!);
          } else if (!retrieved.ok) {
            await recordSyncFailure(retrieved.message);
            throw new Error('Stripe status could not be synchronized. The connected account was left unchanged.');
          } else {
            const v2Candidate = await stripeV2('GET', v2RetrievePath(candidateId)).catch(() => null);
            const retrievedLive =
              v2Candidate?.livemode === true || (retrieved.account as { livemode?: boolean }).livemode === true;
            if (platformMode === 'live' && !retrievedLive) {
              await admin
                .from('supplier_profiles')
                .update({
                  connect_disabled_reason: 'retained_account_unavailable',
                  connect_last_sync_error: 'A TEST retained account cannot be reused on LIVE Traverion.',
                  updated_at: new Date().toISOString(),
                })
                .eq('stripe_connected_account_id', candidateId);
              claim = await claimConnectCreate(supplierId!);
            } else {
              const retainedId = await reauthorizeRetainedAccount(supplierId!);
              profile.stripe_connected_account_id = retainedId;
              const owner = (retrieved.account.metadata?.traverion_supplier_id ?? '').trim();
              if (owner && owner !== supplierId) {
                await stripe.accounts.update(retainedId, {
                  metadata: {
                    ...(retrieved.account.metadata ?? {}),
                    traverion_supplier_id: supplierId!,
                  },
                });
              }
              const reused = await syncAccount(retainedId);
              return {
                accountId: retainedId,
                accountType: reused.mirror.connect_account_type || (reused.account.type as string) || 'custom',
              };
            }
          }
        }
      }

      if (platformMode === 'live') {
        const createGate = await assertLiveCustomCreateAllowed(
          supplierId!,
          options?.businessApproved === true
        );
        if (!createGate.allowed) {
          throw new Error(createGate.reason);
        }
      }
      if (claim.action === 'in_progress') {
        throw new Error('Payout account creation is already in progress. Wait a moment and continue.');
      }
      if (claim.action === 'refuse' && platformMode === 'live') {
        throw new Error('LIVE payout account creation is turned off.');
      }

      let created: { id: string; mirror: ReturnType<typeof mirrorConnectAccount> };
      try {
        created = await createAccountsV2Supplier({
          supplierId: supplierId!,
          email: authData.user.email ?? undefined,
          displayName: (profile.display_name || profile.company_legal_name || 'Traverion supplier') as string,
          entityType: profile.business_type === 'individual' ? 'individual' : 'company',
          countryRaw: ((profile.address_country || profile.connect_country || '') as string),
        });
      } catch (err) {
        await releaseConnectCreateClaim(supplierId!);
        throw err;
      }
      const { error: insertErr } = await admin
        .from('supplier_profiles')
        .update({
          ...created.mirror,
          payout_rail: 'manual_iban',
          updated_at: new Date().toISOString(),
        })
        .eq('id', supplierId);
      if (insertErr) throw new Error(insertErr.message);
      profile.stripe_connected_account_id = created.id;
      profile.connect_account_type = 'custom';
      profile.connect_account_livemode = platformMode === 'live';
      return {
        accountId: created.id,
        accountType: 'custom' as const,
        archived_legacy_account_id:
          archivedFrom || ((profile.connect_legacy_account_id as string | null) ?? null),
      };
    }

    function statusPayload(
      mirror: ReturnType<typeof mirrorConnectAccount> | Record<string, unknown>,
      accountId: string | null,
      extras: Record<string, unknown> = {}
    ) {
      const accountType =
        (mirror as { connect_account_type?: string | null }).connect_account_type ??
        profile.connect_account_type ??
        null;
      const livemode =
        (mirror as { connect_account_livemode?: boolean | null }).connect_account_livemode ??
        (platformMode === 'live' ? true : platformMode === 'test' ? false : null);
      return {
        success: true as const,
        environment: platformMode,
        connect_account_livemode: livemode,
        can_receive_transfers: connectCanReceiveTransfers({
          ...(mirror as Parameters<typeof connectCanReceiveTransfers>[0]),
          require_live: platformMode === 'live',
          stripe_transfers_status: latestStripeTransfersStatus,
        }),
        verified: connectCanReceiveTransfers({
          ...(mirror as Parameters<typeof connectCanReceiveTransfers>[0]),
          require_live: platformMode === 'live',
          stripe_transfers_status: latestStripeTransfersStatus,
        }) === true,
        account_id: accountId,
        account_type: accountType,
        onboarding_mode: accountType === 'custom' ? 'api_native' : accountType === 'express' ? 'embedded' : 'unknown',
        onboarding: mirror,
        payout_schedule:
          profile.payment_cycle === 'biweekly'
            ? 'Twice monthly (Traverion cadence)'
            : 'Monthly (Traverion cadence)',
        note: 'Verification status comes from Account capabilities, not form submission alone. Verified requires LIVE capabilities when the platform is LIVE.',
        ...extras,
      };
    }

    async function statusExtras(): Promise<Record<string, unknown>> {
      const eligibility = await readLiveCreateEligibility(supplierId);
      const { data: gateRows } = await admin
        .from('commercial_runtime_config')
        .select('key, value_int')
        .in('key', ['payout_execution_enabled', 'stripe_connect_transfers_enabled']);
      const gateOn = (key: string) =>
        (gateRows ?? []).some((row) => row.key === key && row.value_int === 1);
      return {
        ...eligibility,
        payout_execution_enabled: gateOn('payout_execution_enabled'),
        connect_transfers_enabled: gateOn('stripe_connect_transfers_enabled'),
        payout_gates_open:
          gateOn('payout_execution_enabled') && gateOn('stripe_connect_transfers_enabled'),
        wizard_draft: sanitizeWizardDraft(
          (profile as { payout_wizard_draft?: unknown }).payout_wizard_draft
        ),
        wizard_draft_updated_at:
          (profile as { payout_wizard_draft_updated_at?: string | null })
            .payout_wizard_draft_updated_at ?? null,
      };
    }

    if (action === 'save_wizard_draft') {
      const cleaned = sanitizeWizardDraft(body.wizard_draft);
      const previousFiles = readIdentityFiles(
        (profile.payout_wizard_draft as { identity_files?: unknown } | null)?.identity_files
      );
      const explicitFiles = Boolean(
        body.wizard_draft && Object.prototype.hasOwnProperty.call(body.wizard_draft, 'identity_files')
      );
      const clears = new Set(
        (body.identity_files_clear ?? []).filter(
          (slot): slot is 'person_primary' | 'person_secondary' =>
            slot === 'person_primary' || slot === 'person_secondary'
        )
      );
      cleaned.identity_files = explicitFiles
        ? mergeIdentityFiles(previousFiles, readIdentityFiles(body.wizard_draft?.identity_files), clears)
        : previousFiles;
      const now = new Date().toISOString();
      const basedOn = typeof body.wizard_draft_based_on === 'string' ? body.wizard_draft_based_on : '';
      let draftWrite = admin
        .from('supplier_profiles')
        .update({
          payout_wizard_draft: cleaned,
          payout_wizard_draft_updated_at: now,
          updated_at: now,
        })
        .eq('id', supplierId);
      if (basedOn) draftWrite = draftWrite.eq('payout_wizard_draft_updated_at', basedOn);
      const { data: draftRow, error: draftErr } = await draftWrite.select('id').maybeSingle();
      if (draftErr) {
        return json({ success: false, error: draftErr.message }, 500);
      }
      if (!draftRow) {
        return json({
          success: false,
          conflict: true,
          error: 'This step was saved in another tab. Your latest entries are still on this page.',
        }, 409);
      }
      (profile as { payout_wizard_draft?: unknown }).payout_wizard_draft = cleaned;
      (profile as { payout_wizard_draft_updated_at?: string | null }).payout_wizard_draft_updated_at =
        now;
      // The draft row is the saved copy. Do not retrieve the payout account on every step.
      return json({ success: true, action: 'save_wizard_draft', wizard_draft_updated_at: now });
    }

    if (action === 'admin_refresh_connect') {
      if (!serviceRoleAuthorized) {
        return json({ success: false, error: 'Unauthorized' }, 401);
      }
      if (profile.stripe_connected_account_id) {
        const { mirror } = await syncAccount(profile.stripe_connected_account_id);
        const classified = classifyConnectAdminStatus({
          ...profile,
          ...mirror,
          verification_submitted_at: profile.verification_submitted_at as string | null,
        });
        return json({
          success: true,
          action,
          wrote: true,
          account_id_masked: maskConnectAccountId(profile.stripe_connected_account_id as string),
          status: classified,
          connect_last_synced_at: new Date().toISOString(),
          requirements: [
            ...(mirror.connect_requirements_currently_due ?? []),
            ...(mirror.connect_requirements_past_due ?? []),
          ],
        });
      }
    }

    if (action === 'status' || action === 'refresh') {
      const extras = await statusExtras();
      if (profile.stripe_connected_account_id) {
        const { mirror } = await syncAccount(profile.stripe_connected_account_id);
        return json({
          action,
          ...statusPayload(mirror, mirror.stripe_connected_account_id, extras),
        });
      }
      return json({
        action,
        ...statusPayload(
          {
            connect_onboarding_status: 'not_started',
            connect_payouts_enabled: false,
            connect_charges_enabled: false,
            connect_details_submitted: false,
            connect_requirements_currently_due: [],
            connect_requirements_past_due: [],
            connect_account_type: null,
            payout_rail: profile.payout_rail ?? 'manual_iban',
          },
          null,
          extras
        ),
      });
    }

    if (action === 'ensure_account' || action === 'start' || action === 'ensure_after_approval') {
      const ensured = await ensureConnectedAccount();
      const { mirror } = await syncAccount(ensured.accountId);
      return json({
        action: 'ensure_account',
        ...statusPayload(mirror, ensured.accountId, {
          created_or_reused: true,
          account_type: ensured.accountType,
          native_blocked_reason: ensured.native_blocked_reason ?? null,
          archived_legacy_account_id: ensured.archived_legacy_account_id ?? null,
          onboarding_mode:
            ensured.accountType === 'custom'
              ? 'api_native'
              : ensured.accountType === 'express'
                ? 'embedded'
                : 'unknown',
        }),
      });
    }

    /**
     * TEST-only: archive an Express (Stripe-collected) link and create a Custom account
     * so Traverion-native forms can run. Never deletes the Stripe Express object.
     * Blocked when transfer attempts exist for this supplier.
     */
    if (action === 'start_native_custom') {
      if (!body.confirm_archive_express) {
        return json({
          success: false,
          error: 'Confirm switching to Traverion verification forms before continuing.',
        }, 400);
      }

      const existingId = (profile.stripe_connected_account_id as string | null) ?? null;
      let archivedLegacyId: string | null =
        (profile.connect_legacy_account_id as string | null) ?? null;
      if (existingId) {
        const existing = await stripe.accounts.retrieve(existingId);
        if ((existing as { livemode?: boolean }).livemode) {
          return json({ success: false, error: 'Live connected accounts cannot be switched here.' }, 503);
        }
        const existingType = (existing.type || profile.connect_account_type || '').toLowerCase();
        if (existingType === 'custom') {
          const { mirror } = await syncAccount(existingId);
          return json({
            action: 'start_native_custom',
            ...statusPayload(mirror, existingId, {
              already_native: true,
              note: 'Custom account already linked — continue Traverion forms.',
            }),
          });
        }

        const { count: transferCount, error: transferErr } = await admin
          .from('supplier_transfer_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('supplier_id', supplierId);
        if (transferErr) throw new Error(transferErr.message);
        if ((transferCount ?? 0) > 0) {
          return json({
            success: false,
            error:
              'This organization already has transfer history. Keep the existing payout account or contact Traverion support.',
            transfer_attempts: transferCount,
          }, 409);
        }

        const { count: bankCount, error: bankErr } = await admin
          .from('supplier_bank_payout_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('supplier_id', supplierId);
        if (bankErr) throw new Error(bankErr.message);
        if ((bankCount ?? 0) > 0) {
          return json({
            success: false,
            error: 'This organization already has bank payout history. Contact Traverion support before switching.',
            bank_payout_attempts: bankCount,
          }, 409);
        }

        // Archive Express id; clear active link so ensureConnectedAccount creates Custom.
        const { error: archiveErr } = await admin
          .from('supplier_profiles')
          .update({
            connect_legacy_account_id: existingId,
            stripe_connected_account_id: null,
            connect_account_type: null,
            connect_onboarding_status: 'not_started',
            connect_charges_enabled: false,
            connect_payouts_enabled: false,
            connect_details_submitted: false,
            connect_disabled_reason: null,
            connect_requirements_currently_due: [],
            connect_requirements_past_due: [],
            payout_rail: 'manual_iban',
            updated_at: new Date().toISOString(),
          })
          .eq('id', supplierId);
        if (archiveErr) throw new Error(archiveErr.message);
        profile.stripe_connected_account_id = null;
        profile.connect_account_type = null;
        profile.connect_legacy_account_id = existingId;
        archivedLegacyId = existingId;
      }

      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType !== 'custom') {
        return json({
          success: false,
          error: 'Expected a Custom payout account for Traverion forms.',
          account_type: accountType,
        }, 500);
      }
      const { mirror } = await syncAccount(accountId);
      return json({
        action: 'start_native_custom',
        ...statusPayload(mirror, accountId, {
          archived_legacy_account_id: archivedLegacyId,
          note: archivedLegacyId
            ? 'Previous Express account archived. Continue with Traverion verification forms.'
            : 'Custom payout account ready. Continue with Traverion verification forms.',
        }),
      });
    }

    if (action === 'submit_business') {
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error:
            'This payout account uses the previous verification method. Continue with the secure in-app verification step, or contact Traverion to re-onboard in test.',
          account_type: 'express',
          onboarding_mode: 'embedded',
        }, 409);
      }
      const b = body.business ?? {};
      const country = (b.address?.country || profile.address_country || '').toString().trim().toUpperCase();
      const businessType = b.business_type || (profile.business_type === 'individual' ? 'individual' : 'company');
      if (accountType === 'custom') {
        const v2 = await nativeV2Account(accountId);
        if (v2) {
          if (finlandSupplierCountry(country) !== 'FI') {
            return json({
              success: false,
              error: country
                ? 'Accounts v2 onboarding is available for Finnish suppliers.'
                : 'Enter the country code FI before continuing payout setup.',
            }, 400);
          }
          const registeredName = b.legal_name || profile.company_legal_name || profile.display_name || undefined;
          const registration = (b.registration_number || b.tax_id || profile.company_registration_number || profile.tax_id || '').trim();
          if (businessType !== 'individual') {
            const digits = registration.replace(/\D/g, '');
            const normalized = digits.length === 8 ? `${digits.slice(0, 7)}-${digits.slice(7)}` : registration;
            const match = /^(\d{7})-(\d)$/.exec(normalized);
            const weights = [7, 9, 10, 5, 8, 4, 2];
            let validBusinessId = false;
            if (match) {
              let sum = 0;
              for (let i = 0; i < 7; i++) sum += Number(match[1][i]) * weights[i];
              const rem = sum % 11;
              const expected = rem === 0 ? 0 : rem === 1 ? -1 : 11 - rem;
              validBusinessId = expected >= 0 && Number(match[2]) === expected;
            }
            if (!validBusinessId) {
              return json({
                success: false,
                error: 'The Finnish Business ID on the company record needs to be corrected before it can be sent.',
              }, 400);
            }
          }
          await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
            display_name: registeredName,
            contact_phone: b.phone || profile.contact_phone || undefined,
            defaults: {
              profile: {
                business_url: b.url || 'https://traverion.com',
                product_description: 'Travel experiences and stays sold on Traverion',
              },
            },
            identity: {
              country: 'fi',
              entity_type: businessType === 'individual' ? 'individual' : 'company',
              business_details: {
                registered_name: registeredName,
                phone: b.phone || profile.contact_phone || undefined,
                address: {
                  line1: b.address?.line1 || profile.address_street || undefined,
                  city: b.address?.city || profile.address_city || undefined,
                  postal_code: b.address?.postal_code || profile.address_postal_code || undefined,
                  country: 'fi',
                },
                ...(businessType !== 'individual' && registration
                  ? { id_numbers: [{ type: 'fi_yt', value: registration }] }
                  : {}),
              },
            },
            include: [...V2_RETRIEVE_INCLUDE],
          });
          await admin
            .from('supplier_profiles')
            .update({
              company_legal_name: b.legal_name?.trim() || profile.company_legal_name,
              business_type: businessType,
              contact_phone: b.phone?.trim() || profile.contact_phone,
              address_street: b.address?.line1?.trim() || profile.address_street,
              address_city: b.address?.city?.trim() || profile.address_city,
              address_postal_code: b.address?.postal_code?.trim() || profile.address_postal_code,
              address_country: country,
              company_registration_number: b.registration_number?.trim() || profile.company_registration_number,
              tax_id: b.tax_id?.trim() || profile.tax_id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', supplierId);
          const { mirror } = await syncAccount(accountId);
          return json({ action, ...statusPayload(mirror, accountId) });
        }
      }
      const update: Stripe.AccountUpdateParams = {
        business_type: businessType,
        business_profile: {
          name: b.legal_name || profile.display_name || undefined,
          support_phone: b.phone || profile.contact_phone || undefined,
          url: b.url || undefined,
          mcc: '4722',
          product_description: 'Travel experiences and stays sold on Traverion',
        },
      };
      if (businessType === 'company') {
        update.company = {
          name: b.legal_name || profile.company_legal_name || undefined,
          phone: b.phone || profile.contact_phone || undefined,
          tax_id: b.tax_id || b.registration_number || profile.tax_id || profile.company_registration_number || undefined,
          address: {
            line1: b.address?.line1 || profile.address_street || undefined,
            line2: b.address?.line2 || undefined,
            city: b.address?.city || profile.address_city || undefined,
            postal_code: b.address?.postal_code || profile.address_postal_code || undefined,
            state: b.address?.state || undefined,
            country,
          },
        };
      } else {
        update.individual = {
          phone: b.phone || profile.contact_phone || undefined,
          address: {
            line1: b.address?.line1 || profile.address_street || undefined,
            line2: b.address?.line2 || undefined,
            city: b.address?.city || profile.address_city || undefined,
            postal_code: b.address?.postal_code || profile.address_postal_code || undefined,
            state: b.address?.state || undefined,
            country,
          },
        };
      }
      await stripe.accounts.update(accountId, update);
      // Keep Traverion company SoT in sync for non-sensitive fields.
      await admin
        .from('supplier_profiles')
        .update({
          company_legal_name: b.legal_name?.trim() || profile.company_legal_name,
          business_type: businessType,
          contact_phone: b.phone?.trim() || profile.contact_phone,
          address_street: b.address?.line1?.trim() || profile.address_street,
          address_city: b.address?.city?.trim() || profile.address_city,
          address_postal_code: b.address?.postal_code?.trim() || profile.address_postal_code,
          address_country: country,
          company_registration_number:
            b.registration_number?.trim() || profile.company_registration_number,
          tax_id: b.tax_id?.trim() || profile.tax_id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', supplierId);
      const { mirror } = await syncAccount(accountId);
      return json({ action, ...statusPayload(mirror, accountId) });
    }

    if (action === 'submit_representative') {
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error: 'Representative updates for this account use the secure in-app verification step.',
          account_type: 'express',
        }, 409);
      }
      const r = body.representative ?? {};
      if (!r.first_name?.trim() || !r.last_name?.trim()) {
        return json({ success: false, error: 'First and last name are required' }, 400);
      }
      if (!r.dob?.day || !r.dob?.month || !r.dob?.year) {
        return json({ success: false, error: 'Date of birth is required' }, 400);
      }
      const year = Number(r.dob.year);
      const month = Number(r.dob.month);
      const day = Number(r.dob.day);
      const dobUtc = new Date(Date.UTC(year, month - 1, day));
      const dobValid =
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= 31 &&
        year >= 1900 &&
        dobUtc.getUTCFullYear() === year &&
        dobUtc.getUTCMonth() === month - 1 &&
        dobUtc.getUTCDate() === day;
      if (!dobValid) {
        return json({ success: false, error: 'Enter a valid date of birth' }, 400);
      }
      const adultCutoff = new Date();
      adultCutoff.setUTCFullYear(adultCutoff.getUTCFullYear() - 18);
      if (dobUtc > adultCutoff) {
        return json({ success: false, error: 'The representative must be at least 18' }, 400);
      }
      if (r.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) {
        return json({ success: false, error: 'Enter a valid email address' }, 400);
      }
      const ownership = r.relationship?.percent_ownership;
      const ownershipNumber = ownership == null || ownership === '' ? null : Number(ownership);
      const ownerClaim = Boolean(r.relationship?.owner);
      if (
        ownerClaim &&
        (ownershipNumber == null ||
          !Number.isFinite(ownershipNumber) ||
          ownershipNumber <= 0 ||
          ownershipNumber > 100)
      ) {
        return json(
          { success: false, error: 'Enter an ownership percentage greater than 0 and up to 100.' },
          400
        );
      }
      if (
        !ownerClaim &&
        ownershipNumber != null &&
        (!Number.isFinite(ownershipNumber) || ownershipNumber < 0 || ownershipNumber > 100)
      ) {
        return json({ success: false, error: 'Ownership percent must be between 0 and 100' }, 400);
      }
      const country = (r.address?.country || profile.address_country || 'FI').toString().slice(0, 2).toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) {
        return json({ success: false, error: 'Enter a two-letter country code' }, 400);
      }
      const representativeV2 = await nativeV2Account(accountId);
      if (representativeV2) {
        const ownerDeclared = Boolean(r.relationship?.owner) && ownership != null && Number(ownership) > 0;
        const personId = await saveV2Person(
          accountId,
          v2PersonBody({
            first_name: r.first_name.trim(),
            last_name: r.last_name.trim(),
            email: r.email?.trim() || authData.user.email || undefined,
            phone: r.phone?.trim() || undefined,
            dob: { day, month, year },
            address: {
              line1: r.address?.line1 || profile.address_street || undefined,
              line2: r.address?.line2 || undefined,
              city: r.address?.city || profile.address_city || undefined,
              postal_code: r.address?.postal_code || profile.address_postal_code || undefined,
              state: r.address?.state || undefined,
              country,
            },
            relationship: {
              representative: true,
              executive: r.relationship?.executive !== false,
              director: Boolean(r.relationship?.director),
              owner: ownerDeclared,
              percent_ownership: ownerClaim ? ownershipNumber ?? undefined : undefined,
              title: r.title?.trim() || 'Representative',
            },
          }),
          (person) => person.relationship?.representative === true,
          `rep:${supplierId}`
        );
        await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
          identity: {
            attestations: {
              persons_provided: {
                directors: Boolean(r.relationship?.director),
                executives: r.relationship?.executive !== false,
                owners: ownerDeclared,
              },
            },
          },
          include: [...V2_RETRIEVE_INCLUDE],
        });
        const { mirror } = await syncAccount(accountId);
        return json({ action, person_id: personId, ...statusPayload(mirror, accountId) });
      }
      const persons = await stripe.accounts.listPersons(accountId, { limit: 20 });
      const existingRep = persons.data.find((p) => p.relationship?.representative);
      const personParams: Stripe.PersonCreateParams | Stripe.PersonUpdateParams = {
        first_name: r.first_name.trim(),
        last_name: r.last_name.trim(),
        email: r.email?.trim() || authData.user.email || undefined,
        phone: r.phone?.trim() || undefined,
        dob: {
          day: r.dob.day,
          month: r.dob.month,
          year: r.dob.year,
        },
        address: {
          line1: r.address?.line1 || profile.address_street || undefined,
          line2: r.address?.line2 || undefined,
          city: r.address?.city || profile.address_city || undefined,
          postal_code: r.address?.postal_code || profile.address_postal_code || undefined,
          state: r.address?.state || undefined,
          country,
        },
        relationship: {
          representative: true,
          executive: r.relationship?.executive !== false,
          director: Boolean(r.relationship?.director),
          owner: ownerClaim,
          percent_ownership: ownerClaim ? ownershipNumber ?? undefined : undefined,
          title: r.title?.trim() || 'Representative',
        },
      };
      let personId: string;
      if (existingRep) {
        const updated = await stripe.accounts.updatePerson(accountId, existingRep.id, personParams);
        personId = updated.id;
      } else {
        const created = await stripe.accounts.createPerson(accountId, personParams as Stripe.PersonCreateParams);
        personId = created.id;
      }
      // Mark ownership/structure declarations when the representative covers those roles.
      const ownerDeclared = Boolean(r.relationship?.owner) && ownership != null;
      if (profile.business_type !== 'individual') {
        const companyDeclarations: Stripe.AccountUpdateParams.Company = {
          executives_provided: r.relationship?.executive !== false,
        };
        if (r.relationship?.director) companyDeclarations.directors_provided = true;
        if (ownerDeclared) companyDeclarations.owners_provided = true;
        await stripe.accounts.update(accountId, { company: companyDeclarations });
      }
      const { mirror } = await syncAccount(accountId);
      return json({ action, person_id: personId, ...statusPayload(mirror, accountId) });
    }

    if (action === 'submit_beneficial_owners') {
      const owners = Array.isArray(body.owners) ? body.owners : [];
      if (owners.length === 0) {
        return json({ success: false, error: 'Add at least one beneficial owner, or skip this step.' }, 400);
      }
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error: 'Beneficial owners for this account are collected in the secure verification step.',
          account_type: 'express',
        }, 409);
      }
      const country =
        (profile.address_country || profile.connect_country || 'FI').toString().slice(0, 2).toUpperCase();
      const ownersAreV2 = Boolean(await nativeV2Account(accountId));
      const existing = ownersAreV2
        ? { data: [] as Stripe.Person[] }
        : await stripe.accounts.listPersons(accountId, { limit: 100 });
      const personIds: string[] = [];
      for (const o of owners) {
        const first = (o.first_name ?? '').trim();
        const last = (o.last_name ?? '').trim();
        if (!first || !last) {
          return json({ success: false, error: 'Each beneficial owner needs a first and last name.' }, 400);
        }
        const ownership =
          o.percent_ownership != null && Number.isFinite(Number(o.percent_ownership))
            ? Number(o.percent_ownership)
            : null;
        if (ownership == null || ownership <= 0 || ownership > 100) {
          return json({
            success: false,
            error: 'Each beneficial owner needs an ownership percentage greater than 0 and up to 100.',
          }, 400);
        }
        const dob = o.dob;
        if (!dob?.day || !dob?.month || !dob?.year) {
          return json({ success: false, error: 'Each beneficial owner needs a date of birth.' }, 400);
        }
        if (ownersAreV2) {
          if (ownership <= 0) {
            return json({
              success: false,
              error: 'Each beneficial owner needs an ownership percentage above 0.',
            }, 400);
          }
          const personId = await saveV2Person(
            accountId,
            v2PersonBody({
              first_name: first,
              last_name: last,
              email: o.email?.trim() || undefined,
              dob: { day: dob.day, month: dob.month, year: dob.year },
              address: {
                line1: o.address?.line1 || profile.address_street || undefined,
                line2: o.address?.line2 || undefined,
                city: o.address?.city || profile.address_city || undefined,
                postal_code: o.address?.postal_code || profile.address_postal_code || undefined,
                state: o.address?.state || undefined,
                country: (o.address?.country || country).toString(),
              },
              relationship: {
                representative: false,
                director: false,
                executive: false,
                owner: true,
                percent_ownership: ownership,
                title: 'Owner',
              },
            }),
            (person) =>
              (person.given_name || '').trim().toLowerCase() === first.toLowerCase() &&
              (person.surname || '').trim().toLowerCase() === last.toLowerCase() &&
              person.relationship?.owner === true &&
              person.relationship?.representative !== true,
            `owner:${supplierId}:${first.toLowerCase()}:${last.toLowerCase()}`.slice(0, 200)
          );
          personIds.push(personId);
          continue;
        }
        const personParams: Stripe.PersonUpdateParams = {
          first_name: first,
          last_name: last,
          email: o.email?.trim() || undefined,
          dob: { day: dob.day, month: dob.month, year: dob.year },
          address: {
            line1: o.address?.line1 || profile.address_street || undefined,
            line2: o.address?.line2 || undefined,
            city: o.address?.city || profile.address_city || undefined,
            postal_code: o.address?.postal_code || profile.address_postal_code || undefined,
            state: o.address?.state || undefined,
            country: o.address?.country || country,
          },
          relationship: {
            owner: true,
            percent_ownership: ownership,
            representative: false,
            executive: false,
            director: false,
          },
        };
        const match = existing.data.find(
          (p) =>
            (p.first_name || '').trim().toLowerCase() === first.toLowerCase() &&
            (p.last_name || '').trim().toLowerCase() === last.toLowerCase() &&
            p.relationship?.owner === true &&
            p.relationship?.representative !== true
        );
        if (match) {
          const updated = await stripe.accounts.updatePerson(accountId, match.id, personParams);
          personIds.push(updated.id);
        } else {
          const created = await stripe.accounts.createPerson(
            accountId,
            personParams as Stripe.PersonCreateParams
          );
          personIds.push(created.id);
        }
      }
      if (ownersAreV2) {
        await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
          identity: {
            attestations: {
              persons_provided: {
                owners: true,
              },
            },
          },
          include: [...V2_RETRIEVE_INCLUDE],
        });
      } else if (profile.business_type !== 'individual') {
        await stripe.accounts.update(accountId, { company: { owners_provided: true } });
      }
      const { mirror } = await syncAccount(accountId);
      return json({ action, person_ids: personIds, ...statusPayload(mirror, accountId) });
    }

    /**
     * Records the supplier's own acceptance, then sends that same timestamp,
     * IP address, and agreement version to the existing recipient.
     * Returns an error string and writes nothing when consent is missing.
     */
    async function recordRecipientAgreement(accountId: string): Promise<string | null> {
      const acceptedAt = storedAcceptance?.acceptedAt ?? new Date().toISOString();
      const acceptanceIp = storedAcceptance?.ip ?? ip;
      const userAgent = storedAcceptance?.userAgent ?? (req.headers.get('user-agent') ?? '').trim().slice(0, 512);
      if (!storedAcceptance) {
        if (body.tos_accepted !== true) {
          return 'Accept the recipient agreement to submit this application.';
        }
        if (body.agreement_version !== STRIPE_RECIPIENT_AGREEMENT.version) {
          return 'Accept the current recipient agreement to submit this application.';
        }
        if (!acceptanceIp || acceptanceIp === '0.0.0.0') {
          return 'A network address is required to record agreement acceptance.';
        }
      }
      const { data: existingAcceptance } = await admin
        .from('financial_audit_log')
        .select('id')
        .eq('supplier_id', supplierId)
        .eq('action', 'supplier_recipient_agreement_accepted')
        .limit(1);
      if (!existingAcceptance?.length) {
      const { error: auditErr } = await admin.from('financial_audit_log').insert({
        actor_id: supplierId,
        action: 'supplier_recipient_agreement_accepted',
        supplier_id: supplierId,
        amount_minor: 0,
        currency: 'EUR',
        reason: 'Supplier accepted the Stripe Recipient Agreement before Stripe was updated.',
        provider_ref: accountId,
        after_state: {
          agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
          agreement_url: STRIPE_RECIPIENT_AGREEMENT.url,
          privacy_url: STRIPE_RECIPIENT_AGREEMENT.privacyUrl,
          supplier_terms_version: storedAcceptance?.termsVersion ?? body.supplier_terms_version ?? null,
          supplier_terms_accepted: true,
          accepted_at: acceptedAt,
          ip: acceptanceIp,
          user_agent: userAgent || null,
        },
      });
      if (auditErr) return auditErr.message;
      }
      const acceptance = {
        date: acceptedAt,
        ip: acceptanceIp,
        ...(userAgent ? { user_agent: userAgent } : {}),
      };
      const tosV2 = await nativeV2Account(accountId);
      try {
        if (tosV2) {
          await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
            identity: {
              attestations: {
                terms_of_service: { account: acceptance },
              },
            },
            include: [...V2_RETRIEVE_INCLUDE],
          });
        } else {
          await stripe.accounts.update(accountId, {
            tos_acceptance: {
              date: Math.floor(Date.parse(acceptedAt) / 1000),
              ip: acceptanceIp,
              ...(userAgent ? { user_agent: userAgent } : {}),
            },
          });
        }
      } catch (stripeErr) {
        const message = stripeErr instanceof Error ? stripeErr.message : 'Stripe agreement update failed';
        await admin.from('financial_audit_log').insert({
          actor_id: supplierId,
          action: 'supplier_recipient_agreement_stripe_failed',
          supplier_id: supplierId,
          amount_minor: 0,
          currency: 'EUR',
          reason: 'Stripe did not record the recipient agreement. The supplier can submit the same acceptance again.',
          provider_ref: accountId,
          after_state: {
            agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
            accepted_at: acceptedAt,
            stripe_recorded: false,
            error: message.slice(0, 180),
          },
        });
        throw stripeErr;
      }
      const { error: recordedErr } = await admin.from('financial_audit_log').insert({
        actor_id: supplierId,
        action: 'supplier_recipient_agreement_stripe_recorded',
        supplier_id: supplierId,
        amount_minor: 0,
        currency: 'EUR',
        reason: 'Stripe accepted the recipient agreement update after the supplier consent was stored.',
        provider_ref: accountId,
        after_state: {
          agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
          accepted_at: acceptedAt,
          stripe_recorded: true,
        },
      });
      if (recordedErr) return recordedErr.message;
      return null;
    }

    if (action === 'accept_tos') {
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error: 'Agreement acceptance for this account is collected in the secure verification step.',
          account_type: 'express',
        }, 409);
      }
      const agreementError = await recordRecipientAgreement(accountId);
      if (agreementError) return json({ success: false, error: agreementError }, 400);
      const { mirror } = await syncAccount(accountId);
      return json({ action, ...statusPayload(mirror, accountId) });
    }

    if (action === 'attach_bank_token') {
      const token = (body.bank_token ?? '').trim();
      if (!token.startsWith('btok_') && !token.startsWith('tok_')) {
        return json({ success: false, error: 'Invalid bank token' }, 400);
      }
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error: 'Bank details for this account are managed in the secure verification step.',
          account_type: 'express',
        }, 409);
      }
      await stripe.accounts.createExternalAccount(accountId, {
        external_account: token,
        default_for_currency: true,
      });
      const { mirror } = await syncAccount(accountId);
      return json({
        action,
        ...statusPayload(mirror, accountId, {
          bank_attached: true,
          note: 'Bank token attached. Payout readiness still depends on Account capabilities.',
        }),
      });
    }

    if (action === 'submit_identity_file') {
      const fileId = (body.identity?.file_id ?? '').trim();
      const personId = (body.identity?.person_id ?? '').trim();
      const side = body.identity?.side === 'back' ? 'back' : 'front';
      if (!fileId.startsWith('file_') || !personId) {
        return json({ success: false, error: 'Identity file and person are required' }, 400);
      }
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error: 'Identity documents for this account are collected in the secure verification step.',
          account_type: 'express',
        }, 409);
      }
      const identityV2 = await nativeV2Account(accountId);
      if (identityV2) {
        const sideKey = side === 'back' ? 'back' : 'front';
        await stripeV2('POST', `/v2/core/accounts/${accountId}/persons/${personId}`, {
          documents: {
            primary_verification: {
              type: 'front_back',
              front_back: { [sideKey]: fileId },
            },
          },
        });
      } else {
        await stripe.accounts.updatePerson(accountId, personId, {
          verification: {
            document: side === 'back' ? { back: fileId } : { front: fileId },
          },
        });
      }
      const { mirror } = await syncAccount(accountId);
      return json({ action, ...statusPayload(mirror, accountId) });
    }

    if (action === 'upload_identity_document') {
      const upload = body.identity_upload ?? {};
      const personId = (upload.person_id ?? '').trim();
      const side = upload.side === 'back' ? 'back' : 'front';
      const filename = (upload.filename ?? 'identity.jpg').trim().slice(0, 120) || 'identity.jpg';
      const contentType = (upload.content_type ?? '').trim().toLowerCase();
      const contentBase64 = (upload.content_base64 ?? '').replace(/\s+/g, '');
      if (!personId || !contentBase64) {
        return json({ success: false, error: 'Identity document and person are required' }, 400);
      }
      if (!['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'].includes(contentType)) {
        return json({
          success: false,
          error: 'Upload a JPEG, PNG, or PDF identity document.',
        }, 400);
      }
      // ~8MB decoded ceiling — refuse oversized payloads without writing to Traverion storage.
      if (contentBase64.length > 11_000_000) {
        return json({ success: false, error: 'Identity document is too large (max about 8 MB).' }, 400);
      }
      let bytes: Uint8Array;
      try {
        const bin = atob(contentBase64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } catch {
        return json({ success: false, error: 'Identity document could not be read.' }, 400);
      }
      const { accountId, accountType } = await ensureConnectedAccount();
      if (accountType === 'express') {
        return json({
          success: false,
          error: 'Identity documents for this account are collected in the secure verification step.',
          account_type: 'express',
        }, 409);
      }
      const stripeFile = await stripe.files.create({
        purpose: 'identity_document',
        file: {
          data: bytes,
          name: filename,
          type: contentType === 'image/jpg' ? 'image/jpeg' : contentType,
        },
      });
      const uploadV2 = await nativeV2Account(accountId);
      if (uploadV2) {
        const sideKey = side === 'back' ? 'back' : 'front';
        await stripeV2('POST', `/v2/core/accounts/${accountId}/persons/${personId}`, {
          documents: {
            primary_verification: {
              type: 'front_back',
              front_back: { [sideKey]: stripeFile.id },
            },
          },
        });
      } else {
        await stripe.accounts.updatePerson(accountId, personId, {
          verification: {
            document: side === 'back' ? { back: stripeFile.id } : { front: stripeFile.id },
          },
        });
      }
      const { mirror } = await syncAccount(accountId);
      return json({
        action,
        file_id: stripeFile.id,
        person_id: personId,
        ...statusPayload(mirror, accountId),
      });
    }

    if (action === 'stage_identity_document') {
      const upload = body.identity_upload ?? {};
      const slot = upload.slot === 'person_secondary' ? 'person_secondary' : upload.slot === 'person_primary' ? 'person_primary' : '';
      const filename = (upload.filename ?? 'identity.jpg').trim().slice(0, 120) || 'identity.jpg';
      const contentType = (upload.content_type ?? '').trim().toLowerCase();
      const contentBase64 = (upload.content_base64 ?? '').replace(/\s+/g, '');
      if (!slot || !contentBase64) return json({ success: false, error: 'Identity document is required' }, 400);
      if (!['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'].includes(contentType)) {
        return json({ success: false, error: 'Upload a JPEG, PNG, or PDF identity document.' }, 400);
      }
      if (contentBase64.length > 11_000_000) {
        return json({ success: false, error: 'Identity document is too large (max about 8 MB).' }, 400);
      }
      let bytes: Uint8Array;
      try {
        const bin = atob(contentBase64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } catch {
        return json({ success: false, error: 'Identity document could not be read.' }, 400);
      }
      const stripeFile = await stripe.files.create({
        purpose: 'identity_document',
        file: {
          data: bytes,
          name: filename,
          type: contentType === 'image/jpg' ? 'image/jpeg' : contentType,
        },
      });
      const existing = (profile.payout_wizard_draft ?? {}) as Record<string, unknown>;
      const identityFiles = readIdentityFiles(existing.identity_files);
      identityFiles[slot] = stripeFile.id;
      identityFiles[slot === 'person_primary' ? 'person_primary_name' : 'person_secondary_name'] = filename;
      const requestedType = upload.document_type;
      if (requestedType === 'passport' || requestedType === 'identity_card' || requestedType === 'driving_license' || requestedType === 'residence_permit') {
        identityFiles.document_type = requestedType;
      }
      const cleaned = sanitizeWizardDraft({ ...existing, identity_files: identityFiles });
      const now = new Date().toISOString();
      const { error: saveErr } = await admin.from('supplier_profiles').update({
        payout_wizard_draft: cleaned,
        payout_wizard_draft_updated_at: now,
        updated_at: now,
      }).eq('id', supplierId);
      if (saveErr) return json({ success: false, error: 'The document reference could not be saved.' }, 500);
      (profile as { payout_wizard_draft?: unknown }).payout_wizard_draft = cleaned;
      (profile as { payout_wizard_draft_updated_at?: string | null }).payout_wizard_draft_updated_at = now;
      const storedFile = {
        success: true as const,
        action,
        file_id: stripeFile.id,
        slot,
        stored: true,
        wizard_draft_updated_at: now,
      };
      const accountId = (profile.stripe_connected_account_id ?? '').trim();
      if (accountId) {
        try {
          await attachStoredIdentityDocuments(accountId, false);
          const { mirror } = await syncAccount(accountId);
          return json({ ...storedFile, ...statusPayload(mirror, accountId) });
        } catch {
          // The file id is already stored. A later submit can attach it again.
        }
      }
      return json(storedFile);
    }

    // Embedded Account Session — Express LIVE primary path (P8.5) + Custom remediation.
    if (action === 'account_session') {
      const ensured = await ensureConnectedAccount();
      const accountId = ensured.accountId;
      const component =
        body.component === 'account_management' ? 'account_management' : 'account_onboarding';

      // Prefill non-sensitive Traverion profile / wizard fields into Stripe where still writable (P9.49).
      // Never send ID documents or full bank numbers through this path — those stay in Stripe components.
      try {
        const country = (profile.address_country || profile.connect_country || 'FI')
          .toString()
          .slice(0, 2)
          .toUpperCase();
        const draftRaw = (profile as { payout_wizard_draft?: Record<string, unknown> | null })
          .payout_wizard_draft;
        const draft =
          draftRaw && typeof draftRaw === 'object' && !Array.isArray(draftRaw) ? draftRaw : {};
        const draftStr = (key: string) => {
          const v = draft[key];
          return typeof v === 'string' && v.trim() ? v.trim() : undefined;
        };
        const prefill: Stripe.AccountUpdateParams = {
          business_profile: {
            name: (profile.display_name || profile.company_legal_name || undefined) ?? undefined,
            support_email: authData.user.email ?? undefined,
            support_phone: profile.contact_phone || undefined,
            mcc: '4722',
            product_description: 'Travel experiences and stays sold on Traverion',
          },
          metadata: {
            traverion_supplier_id: supplierId!,
            traverion_environment: platformMode,
            traverion_onboarding: 'p949_embedded',
          },
        };
        if (profile.business_type === 'company' && profile.company_legal_name) {
          prefill.company = {
            name: profile.company_legal_name,
            phone: profile.contact_phone || undefined,
            tax_id: profile.tax_id || undefined,
            registration_number: profile.company_registration_number || undefined,
            address: {
              line1: profile.address_street || undefined,
              city: profile.address_city || undefined,
              postal_code: profile.address_postal_code || undefined,
              country,
            },
          };
        }
        if (profile.business_type === 'individual') {
          const first = draftStr('rep_first_name');
          const last = draftStr('rep_last_name');
          if (first || last) {
            prefill.individual = {
              first_name: first,
              last_name: last,
              email: draftStr('rep_email') || authData.user.email || undefined,
              phone: draftStr('rep_phone') || profile.contact_phone || undefined,
              address: {
                line1: profile.address_street || undefined,
                city: profile.address_city || undefined,
                postal_code: profile.address_postal_code || undefined,
                country,
              },
            };
          }
        }
        await stripe.accounts.update(accountId, prefill);
      } catch {
        // Express may reject KYC updates after Account Links exist — continue to session.
      }

      try {
        // P8.7: Express accounts with Stripe-collected requirements always require Stripe user
        // authentication for sensitive embedded steps. `disable_stripe_user_authentication` is only
        // valid when the platform collects requirements (Custom). Do not set it for Express —
        // Stripe rejects or ignores it and the secure login window remains required.
        const isCustom = ensured.accountType === 'custom';
        const sessionParams: Stripe.AccountSessionCreateParams = {
          account: accountId,
          components:
            component === 'account_management'
              ? {
                  account_management: {
                    enabled: true,
                    features: {
                      external_account_collection: true,
                      ...(isCustom ? { disable_stripe_user_authentication: true } : {}),
                    },
                  },
                }
              : {
                  account_onboarding: {
                    enabled: true,
                    features: {
                      external_account_collection: true,
                      ...(isCustom ? { disable_stripe_user_authentication: true } : {}),
                    },
                  },
                },
        };
        const session = await stripe.accountSessions.create(sessionParams);
        await syncAccount(accountId);
        return json({
          success: true,
          action: 'account_session',
          mode: 'embedded',
          environment: platformMode,
          account_id: accountId,
          account_type: ensured.accountType,
          client_secret: session.client_secret,
          publishable_key: publishableKey || null,
          component,
          expires_at: session.expires_at,
          note: 'Traverion-branded embedded Connect component. Secrets never leave the server session.',
        });
      } catch (sessionErr) {
        // Unavoidable fallback: Stripe-hosted Account Link for this step only.
        const link = await stripe.accountLinks.create({
          account: accountId,
          refresh_url: refreshUrl,
          return_url: returnUrl,
          type: 'account_onboarding',
        });
        return json({
          success: true,
          action: 'account_session',
          mode: 'hosted_fallback',
          environment: platformMode,
          account_id: accountId,
          account_type: ensured.accountType,
          url: link.url,
          expires_at: link.expires_at,
          fallback_reason: sessionErr instanceof Error ? sessionErr.message : 'account_session_unavailable',
          note: 'Embedded Account Session unavailable for this account; secure Stripe-hosted fallback for this step only.',
        });
      }
    }

    if (action === 'account_link') {
      const { accountId } = await ensureConnectedAccount();
      const link = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: 'account_onboarding',
      });
      return json({
        success: true,
        action: 'account_link',
        mode: 'hosted',
        environment: platformMode,
        account_id: accountId,
        url: link.url,
        expires_at: link.expires_at,
      });
    }

    if (action === 'queue_onboarding') {
      if (body.supplier_terms_accepted !== true || body.supplier_terms_version !== SUPPLIER_TERMS_VERSION) {
        return json({ success: false, error: 'Agree to the Traverion Supplier Terms.', queued: false }, 400);
      }
      if (body.tos_accepted !== true || body.agreement_version !== STRIPE_RECIPIENT_AGREEMENT.version) {
        return json({ success: false, error: 'Accept the recipient agreement to submit this application.', queued: false }, 400);
      }
      if (!ip || ip === '0.0.0.0') {
        return json({ success: false, error: 'A network address is required to record agreement acceptance.', queued: false }, 400);
      }
      const acceptedAt = new Date().toISOString();
      const userAgent = (req.headers.get('user-agent') ?? '').trim().slice(0, 512);
      const { data: existingAcceptance } = await admin
        .from('financial_audit_log')
        .select('id')
        .eq('supplier_id', supplierId)
        .eq('action', 'supplier_recipient_agreement_accepted')
        .limit(1);
      if (!existingAcceptance?.length) {
        const { error: auditErr } = await admin.from('financial_audit_log').insert({
          actor_id: supplierId,
          action: 'supplier_recipient_agreement_accepted',
          supplier_id: supplierId,
          amount_minor: 0,
          currency: 'EUR',
          reason: 'Supplier accepted the Stripe Recipient Agreement. Stripe provisioning is queued.',
          after_state: {
            agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
            agreement_url: STRIPE_RECIPIENT_AGREEMENT.url,
            privacy_url: STRIPE_RECIPIENT_AGREEMENT.privacyUrl,
            supplier_terms_version: SUPPLIER_TERMS_VERSION,
            supplier_terms_accepted: true,
            accepted_at: acceptedAt,
            ip,
            user_agent: userAgent || null,
          },
        });
        if (auditErr) return json({ success: false, error: 'The application could not be saved.', queued: false }, 500);
      }
      const { data: existingJob } = await admin
        .from('supplier_onboarding_jobs')
        .select('supplier_id, agreement_accepted_at')
        .eq('supplier_id', supplierId)
        .maybeSingle();
      const jobWrite = existingJob
        ? await admin.from('supplier_onboarding_jobs').update({
            status: 'queued',
            next_attempt_at: acceptedAt,
            locked_at: null,
            last_error: null,
            updated_at: acceptedAt,
          }).eq('supplier_id', supplierId)
        : await admin.from('supplier_onboarding_jobs').insert({
            supplier_id: supplierId,
            status: 'queued',
            next_attempt_at: acceptedAt,
            agreement_accepted_at: acceptedAt,
            agreement_ip: ip,
            agreement_user_agent: userAgent || null,
            agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
            supplier_terms_version: SUPPLIER_TERMS_VERSION,
            supplier_terms_accepted_at: acceptedAt,
          });
      if (jobWrite.error) return json({ success: false, error: 'The application could not be saved.', queued: false }, 500);
      const cronSecret = (Deno.env.get('EMAIL_DELIVERY_CRON_SECRET') ?? '').trim();
      if (cronSecret && supabaseUrl) {
        const kick = fetch(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/process-supplier-onboarding`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cronSecret}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ limit: 5 }),
        }).catch(() => undefined);
        const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } }).EdgeRuntime;
        if (runtime?.waitUntil) runtime.waitUntil(kick);
      }
      return json({ success: true, queued: true, created_account: false });
    }

    if (action === 'submit_stored_application' || action === 'provision_saved_application' || action === 'admin_refresh_connect') {
      let accountId = (profile.stripe_connected_account_id ?? '').trim();
      let createdAccount = false;
      let replaySaved = action === 'provision_saved_application' && serviceRoleAuthorized;
      if (action === 'admin_refresh_connect' && serviceRoleAuthorized) {
        const { data: priorAcceptance } = await admin
          .from('financial_audit_log')
          .select('id')
          .eq('supplier_id', supplierId)
          .eq('action', 'supplier_recipient_agreement_accepted')
          .limit(1);
        if (!priorAcceptance?.length) {
          return json({
            success: false,
            error: 'The recipient agreement has not been accepted. Refresh will not invent that acceptance.',
            created_account: false,
          }, 409);
        }
        replaySaved = true;
      }
      const supplierConsent = (!serviceRoleAuthorized || Boolean(storedAcceptance)) && !replaySaved;
      if (storedAcceptance) {
        if (storedAcceptance.termsVersion !== SUPPLIER_TERMS_VERSION || storedAcceptance.agreementVersion !== STRIPE_RECIPIENT_AGREEMENT.version) {
          return json({ success: false, error: 'The stored agreement is not the current version.', created_account: false }, 400);
        }
      } else if (supplierConsent) {
        if (body.supplier_terms_accepted !== true || body.supplier_terms_version !== SUPPLIER_TERMS_VERSION) {
          return json({
            success: false,
            error: 'Agree to the Traverion Supplier Terms.',
            created_account: false,
          }, 400);
        }
        if (body.tos_accepted !== true || body.agreement_version !== STRIPE_RECIPIENT_AGREEMENT.version) {
          return json({
            success: false,
            error: 'Accept the recipient agreement to submit this application.',
            created_account: false,
          }, 400);
        }
        if (!ip || ip === '0.0.0.0') {
          return json({
            success: false,
            error: 'A network address is required to record agreement acceptance.',
            created_account: false,
          }, 400);
        }
      }
      if (!accountId && !supplierConsent && !replaySaved) {
        return json({
          success: false,
          error: 'No recipient account exists. Nothing was created.',
          created_account: false,
        }, 409);
      }
      if (supplierConsent && !storedAcceptance) {
        const acceptedAt = new Date().toISOString();
        const userAgent = (req.headers.get('user-agent') ?? '').trim().slice(0, 512);
        const { data: priorAcceptance } = await admin
          .from('financial_audit_log')
          .select('id')
          .eq('supplier_id', supplierId)
          .eq('action', 'supplier_recipient_agreement_accepted')
          .limit(1);
        if (!priorAcceptance?.length) {
          const { error: auditErr } = await admin.from('financial_audit_log').insert({
            actor_id: supplierId,
            action: 'supplier_recipient_agreement_accepted',
            supplier_id: supplierId,
            amount_minor: 0,
            currency: 'EUR',
            reason: 'Supplier accepted the Stripe Recipient Agreement. Stripe provisioning is queued.',
            after_state: {
              agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
              agreement_url: STRIPE_RECIPIENT_AGREEMENT.url,
              privacy_url: STRIPE_RECIPIENT_AGREEMENT.privacyUrl,
              supplier_terms_version: SUPPLIER_TERMS_VERSION,
              supplier_terms_accepted: true,
              accepted_at: acceptedAt,
              ip,
              user_agent: userAgent || null,
            },
          });
          if (auditErr) return json({ success: false, error: 'The application could not be saved.', created_account: false }, 500);
        }
        const { data: existingJob } = await admin
          .from('supplier_onboarding_jobs')
          .select('supplier_id')
          .eq('supplier_id', supplierId)
          .maybeSingle();
        const jobWrite = existingJob
          ? await admin.from('supplier_onboarding_jobs').update({
              status: 'queued',
              next_attempt_at: acceptedAt,
              locked_at: null,
              last_error: null,
              updated_at: acceptedAt,
            }).eq('supplier_id', supplierId)
          : await admin.from('supplier_onboarding_jobs').insert({
              supplier_id: supplierId,
              status: 'queued',
              next_attempt_at: acceptedAt,
              agreement_accepted_at: acceptedAt,
              agreement_ip: ip,
              agreement_user_agent: userAgent || null,
              agreement_version: STRIPE_RECIPIENT_AGREEMENT.version,
              supplier_terms_version: SUPPLIER_TERMS_VERSION,
              supplier_terms_accepted_at: acceptedAt,
            });
        if (jobWrite.error) return json({ success: false, error: 'The application could not be saved.', created_account: false }, 500);
      }
      if (!accountId) {
        // A supplier's first submission opens one recipient. The claim reuses an account that already exists.
        const { data: approvalRow } = await admin
          .from('supplier_profiles')
          .select('business_approved_at')
          .eq('id', supplierId)
          .maybeSingle();
        const businessApproved = Boolean(approvalRow?.business_approved_at);
        try {
          const ensured = await ensureConnectedAccount({ businessApproved });
          accountId = ensured.accountId;
          createdAccount = true;
        } catch (createErr) {
          const message = createErr instanceof Error ? createErr.message : '';
          if (/not approved for LIVE|turned off|pilot approval|Payout connection is being prepared|Payout connection is not open/i.test(message)) {
            return json({
              success: false,
              error: message,
              created_account: false,
              gate_blocked: true,
              queued: true,
            }, 409);
          }
          throw createErr;
        }
      }
      const { data: secretRow, error: secretErr } = await admin.rpc('read_supplier_submission_secrets', {
        p_supplier_id: supplierId,
      });
      if (secretErr) {
        return json({ success: false, error: 'Saved identity details could not be read.', created_account: false }, 500);
      }
      const secrets = (secretRow ?? {}) as {
        representative_date_of_birth?: string | null;
        iban?: string | null;
        owners?: unknown;
      };
      const draftRoot = (profile.payout_wizard_draft ?? {}) as {
        rep?: {
          first_name?: string;
          last_name?: string;
          email?: string;
          title?: string;
          is_director?: boolean;
          is_owner?: boolean;
          percent_ownership?: string;
        };
        owners?: Array<{ first_name?: string; last_name?: string; percent_ownership?: string; id?: string }>;
      };
      const rep = draftRoot.rep ?? {};
      const submitted: string[] = [];
      const missing: string[] = [];
      const withheld = supplierConsent ? [] : ['recipient_agreement'];
      const country = finlandSupplierCountry(profile.address_country) ?? '';
      const legalName = (profile.company_legal_name ?? '').trim();
      const street = (profile.address_street ?? '').trim();
      const city = (profile.address_city ?? '').trim();
      const postal = (profile.address_postal_code ?? '').trim();
      const registration = (profile.company_registration_number ?? profile.tax_id ?? '').trim();
      if (!legalName) missing.push('registered_name');
      if (!street || !city || !postal || country !== 'FI') missing.push('business_address');
      if (!registration) missing.push('business_id');
      const v2Account = await nativeV2Account(accountId);
      if (!v2Account) {
        return json({ success: false, error: 'The existing recipient is not an Accounts v2 account. Nothing was created.', created_account: false }, 409);
      }
      if (supplierConsent) {
        const agreementError = await recordRecipientAgreement(accountId);
        if (agreementError) {
          return json({ success: false, error: agreementError, created_account: false }, 400);
        }
        submitted.push('recipient_agreement');
      }
      try {
      if (legalName && street && city && postal && country === 'FI') {
        const digits = registration.replace(/\D/g, '');
        const normalized = digits.length === 8 ? `${digits.slice(0, 7)}-${digits.slice(7)}` : registration;
        await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
          display_name: legalName,
          contact_phone: (profile.contact_phone ?? '').trim() || undefined,
          identity: {
            country: 'fi',
            entity_type: profile.business_type === 'individual' ? 'individual' : 'company',
            business_details: {
              registered_name: legalName,
              phone: (profile.contact_phone ?? '').trim() || undefined,
              address: { line1: street, city, postal_code: postal, country: 'fi' },
              ...(profile.business_type !== 'individual' && normalized
                ? { id_numbers: [{ type: 'fi_yt', value: normalized }] }
                : {}),
            },
          },
          include: [...V2_RETRIEVE_INCLUDE],
        });
        submitted.push('company');
      }
      const first = (rep.first_name ?? '').trim();
      const last = (rep.last_name ?? '').trim();
      const dobMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((secrets.representative_date_of_birth ?? '').trim());
      if (!first || !last) missing.push('representative_name');
      if (!dobMatch) missing.push('representative_date_of_birth');
      if (first && last && dobMatch && street && city && postal) {
        const percent = Number(String(rep.percent_ownership ?? '').replace(',', '.'));
        const owner = rep.is_owner === true && Number.isFinite(percent) && percent > 0 && percent <= 100;
        const director = rep.is_director !== false && profile.business_type !== 'individual';
        await saveV2Person(
          accountId,
          v2PersonBody({
            first_name: first,
            last_name: last,
            email: (rep.email ?? '').trim() || authData.user.email || undefined,
            phone: (profile.contact_phone ?? '').trim() || undefined,
            dob: { year: Number(dobMatch[1]), month: Number(dobMatch[2]), day: Number(dobMatch[3]) },
            address: { line1: street, city, postal_code: postal, country: 'FI' },
            relationship: {
              representative: true,
              director,
              executive: true,
              owner,
              percent_ownership: owner ? percent : undefined,
              title: (rep.title ?? '').trim() || 'Representative',
            },
          }),
          (person) =>
            (person.given_name || '').trim().toLowerCase() === first.toLowerCase() &&
            (person.surname || '').trim().toLowerCase() === last.toLowerCase(),
          `representative:${supplierId}`
        );
        await stripeV2('POST', `/v2/core/accounts/${accountId}`, {
          identity: {
            attestations: {
              persons_provided: {
                directors: director,
                executives: true,
                owners: owner,
              },
            },
          },
          include: [...V2_RETRIEVE_INCLUDE],
        });
        submitted.push('representative', 'directors', 'owners');
      }
      const iban = (secrets.iban ?? '').replace(/\s+/g, '').toUpperCase();
      if (!iban) missing.push('bank_account');
      if (iban && legalName) {
        const existingBanks = await fetch(
          `https://api.stripe.com/v1/accounts/${accountId}/external_accounts?object=bank_account&limit=1`,
          { headers: { Authorization: `Bearer ${stripeSecret}`, 'Stripe-Version': ACCOUNTS_V2_STRIPE_VERSION } }
        );
        const bankList = await existingBanks.json().catch(() => ({})) as { data?: unknown[] };
        if (!Array.isArray(bankList.data) || bankList.data.length === 0) {
          const bankResponse = await fetch('https://api.stripe.com/v1/external_accounts', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${stripeSecret}`,
              'Stripe-Version': ACCOUNTS_V2_STRIPE_VERSION,
              'Stripe-Account': accountId,
              'Content-Type': 'application/x-www-form-urlencoded',
              'Idempotency-Key': `stored-iban:${supplierId}:${iban.slice(-4)}`,
            },
            body: new URLSearchParams({
              'external_account[object]': 'bank_account',
              'external_account[country]': country || 'FI',
              'external_account[currency]': 'eur',
              'external_account[account_holder_name]': legalName,
              'external_account[account_holder_type]': profile.business_type === 'individual' ? 'individual' : 'company',
              'external_account[account_number]': iban,
            }),
          });
          if (!bankResponse.ok) {
            const bankPayload = await bankResponse.json().catch(() => ({})) as { error?: { message?: string } };
            const bankMessage = String(bankPayload.error?.message || 'bank account was not accepted')
              .replace(/[A-Z]{2}\d{2}[A-Z0-9]{10,}/gi, 'IBAN')
              .slice(0, 180);
            missing.push(`bank_account:${bankMessage}`);
          } else {
            submitted.push('bank_account');
          }
        } else {
          submitted.push('bank_account');
        }
      }
      } catch (replayErr) {
        if (!submitted.includes('recipient_agreement')) throw replayErr;
        const replayMessage = replayErr instanceof Error ? replayErr.message : 'Saved details could not be sent again.';
        missing.push(`replay:${replayMessage.replace(/[A-Z]{2}\d{2}[A-Z0-9]{10,}/gi, 'IBAN').slice(0, 180)}`);
      }
      if (accountId) {
        try {
          const identityAttached = await attachStoredIdentityDocuments(accountId);
          submitted.push(...identityAttached);
        } catch (identityErr) {
          const identityMessage = identityErr instanceof Error ? identityErr.message : 'identity document was not accepted';
          missing.push(`identity_document:${identityMessage.slice(0, 160)}`);
        }
      }
      const { mirror } = await syncAccount(accountId);
      const remaining = [
        ...(mirror.connect_requirements_currently_due ?? []),
        ...(mirror.connect_requirements_past_due ?? []),
      ];
      return json({
        success: true,
        created_account: createdAccount,
        submitted,
        missing,
        withheld,
        remaining,
        connect_onboarding_status: mirror.connect_onboarding_status,
        connect_disabled_reason: mirror.connect_disabled_reason,
        transfers_status: latestStripeTransfersStatus ?? 'missing',
      });
    }

    return json({ success: false, error: 'Unknown action' }, 400);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error';
    const refusal = onboardingRefusalStatus(message);
    return json({ success: false, error: message }, refusal ?? 500);
  }
});
