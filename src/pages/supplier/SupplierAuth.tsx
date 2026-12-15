import { useState, useEffect } from 'react';
import { Eye, EyeOff, Globe, MapPin, Users, CreditCard } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { ensureSupplierProfile, fetchSupplierProfile } from '../../data/supabase-supplier-profile';
import { isPhoneAvailableForSignup } from '../../data/supabase-phone-signup';
import { notifySupplierEvent } from '../../data/supabase-supplier-messaging';
import { partnerPortalAuthRedirectUrl, supplierPortalPublicBaseUrl } from '../../lib/partnerHost';
import {
  PARTNER_EMAIL_VERIFIED_PATH,
  PARTNER_LOGIN_PATH,
  PARTNER_RESET_PASSWORD_PATH,
} from '../../lib/partnerPortalPaths';
import { isSignUpEmailAlreadyRegistered } from '../../lib/supabaseAuthHelpers';
import { normalizePhoneNumber } from '../../lib/phoneNormalize';
import { subscribePasswordRecovery } from '../../lib/passwordRecoveryFlow';
import {
  DUPLICATE_TRAVERION_EMAIL_MESSAGE_PREFIX,
  EMAIL_ALREADY_IN_USE,
  partnerSignInTravelerOnlyEmailError,
  partnerSignUpDuplicateEmailMessage,
} from '../../lib/customerSupplierAuthMessages';
import { consumePartnerAuthFlash } from '../../lib/partnerAuthFlash';
import { publicSiteBaseUrl } from '../../lib/publicSiteUrl';
import { fetchConsumerProfile } from '../../data/supabase-consumer-profile';
import { isValidEmailFormat } from '../../lib/authFormValidation';
import ForgotPasswordInline, { type ForgotPasswordSendResult } from '../../components/auth/ForgotPasswordInline';
import { AUTH_CONFIRMATION_EMAIL_REQUESTED, AUTH_PASSWORD_RESET_REQUESTED } from '../../lib/booking-confirmation-copy';
import {
  beginAuthTransition,
  cancelAuthTransition,
  checkEmailAuthTransition,
  dismissAuthTransition,
  failAuthTransition,
  peekAuthTransition,
  succeedAuthTransition,
} from '../../lib/auth-transition';
import {
  PARTNER_CLOSED_ACCOUNT_STILL_OWNS_EMAIL,
  PARTNER_PROFILE_NOT_SAVED_REMOVED,
  PARTNER_PROFILE_NOT_SAVED_SIGN_IN,
  partnerAccountDidNotRespond,
  partnerSignupFailureField,
} from '../../lib/partnerSignupFailure';
import { partnerSignUpOnce } from '../../lib/partnerSignupRequest';
import { clearLoginHandoff, rememberLoginHandoff, takeLoginHandoff } from '../../lib/login-handoff';
import { confirmationResendRemainingMs, startConfirmationResendCooldown } from '../../lib/confirmation-resend';
import { softPushPathIfChanged } from '../../lib/authNavigation';
import UnverifiedLoginNotice from '../../components/auth/UnverifiedLoginNotice';
import NoticeCallout from '../../components/NoticeCallout';
import {
  isEmailConfirmationRequiredMessage,
  mapPartnerConfirmationResendError,
} from '../../lib/partnerLoginConfirmationUi';

/** Fire-and-forget welcome email (Edge Function dedupes via welcome_email_sent_at). */
function sendSupplierWelcomeEmail(userId: string): void {
  void notifySupplierEvent({
    supplierId: userId,
    eventType: 'supplier_welcome',
    portalBaseUrl: supplierPortalPublicBaseUrl(),
  });
}

interface SupplierAuthProps {
  onAuthenticated: () => void;
  isSupabase: boolean;
  initialMode?: Mode;
  compact?: boolean;
  onModeChange?: (mode: Mode) => void;
}

type Mode = 'signin' | 'signup';

type SupplierFieldKey =
  | 'email'
  | 'businessName'
  | 'phoneNumber'
  | 'password'
  | 'confirmPassword'
  | 'form';

type SupplierFieldErrors = Partial<Record<SupplierFieldKey, string>>;

const BENEFITS = [
  { icon: MapPin, text: 'List once — tours and stays appear on Traverion for travelers worldwide' },
  { icon: Users, text: 'No upfront cost — reach customers without listing fees' },
  {
    icon: CreditCard,
    text: 'Manage listings, bookings, and Income in one place — payouts stay manual until Traverion enables them',
  },
];

export default function SupplierAuth({
  onAuthenticated,
  isSupabase,
  initialMode = 'signup',
  compact = false,
  onModeChange,
}: SupplierAuthProps) {
  const [handoff] = useState(takeLoginHandoff);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState(handoff?.email ?? '');
  const [businessName, setBusinessName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState(handoff?.password ?? '');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<SupplierFieldErrors>({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [passwordResetPanel, setPasswordResetPanel] = useState(false);
  const [resetPasswordEmail, setResetPasswordEmail] = useState('');
  const [resetPasswordFieldError, setResetPasswordFieldError] = useState<string | null>(null);
  const [resetPasswordSuccess, setResetPasswordSuccess] = useState<string | null>(null);
  const [resendSending, setResendSending] = useState(false);
  const [needsEmailConfirmation, setNeedsEmailConfirmation] = useState(false);
  const [unverifiedLogin, setUnverifiedLogin] = useState(false);
  const [cooldownNow, setCooldownNow] = useState(() => Date.now());

  useEffect(() => {
    if (!unverifiedLogin) return;
    const timer = window.setInterval(() => setCooldownNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [unverifiedLogin]);

  useEffect(() => {
    if (!isSupabase || !supabase) return;
    return subscribePasswordRecovery(supabase, () => {
      const { search, hash } = window.location;
      window.location.replace(`${PARTNER_RESET_PASSWORD_PATH}${search}${hash}`);
    });
  }, [isSupabase]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const flash = consumePartnerAuthFlash();
    if (!flash) return;
    setFieldErrors({ email: flash.message });
    setMode(flash.tab === 'signup' ? 'signup' : 'signin');
    if (flash.email) setEmail(flash.email);
    setSuccessMessage(null);
    setNeedsEmailConfirmation(
      (Boolean(flash.needsEmailConfirmation) || isEmailConfirmationRequiredMessage(flash.message)) &&
        !flash.message.toLowerCase().includes('expired')
    );
    setPasswordResetPanel(false);
  }, []);

  const clearConfirmationUi = () => {
    setNeedsEmailConfirmation(false);
    setSuccessMessage(null);
  };

  const continuePartnerToLogin = (normalizedEmail: string) => {
    setUnverifiedLogin(false);
    setFieldErrors({});
    setSuccessMessage(null);
    if (compact) {
      rememberLoginHandoff(normalizedEmail, password);
      softPushPathIfChanged(PARTNER_LOGIN_PATH);
      return;
    }
    clearLoginHandoff();
    setMode('signin');
    onModeChange?.('signin');
  };

  const showFormError = (transitionId: number, fields: SupplierFieldErrors) => {
    const current = peekAuthTransition();
    if (current?.id === transitionId) {
      if (current.phase === 'pending') cancelAuthTransition(transitionId);
      else dismissAuthTransition();
    }
    setFieldErrors(fields);
  };

  const mapAuthError = (message: string): string => {
    if (message.startsWith(DUPLICATE_TRAVERION_EMAIL_MESSAGE_PREFIX)) return message;
    const m = message.toLowerCase();
    if (m.includes('not configured') || m.includes('unavailable') || m.includes('did not respond')) {
      return partnerSignupFailureField(message).message;
    }
    if (m.includes('already registered') || m.includes('already been registered') || m.includes('user already exists')) {
      return partnerSignUpDuplicateEmailMessage(`${publicSiteBaseUrl()}/log-in`);
    }
    if (m.includes('invalid login credentials')) {
      return 'Incorrect email or password.';
    }
    if (
      m.includes('rate limit') ||
      m.includes('too many') ||
      m.includes('over_email') ||
      m.includes('email send rate')
    ) {
      return 'Too many emails requested. Wait a few minutes, then try again.';
    }
    if (
      (m.includes('duplicate key') && m.includes('contact_phone')) ||
      m.includes('supplier_profiles_contact_phone_unique') ||
      m.includes('supplier_profiles_contact_phone_norm_unique')
    ) {
      return 'An account with this phone number already exists. Please use another phone number or sign in.';
    }
    if (m.includes('email not confirmed')) {
      return 'Please confirm your email before signing in.';
    }
    return partnerSignupFailureField(message).message;
  };

  /** Map Supabase / server messages to the most relevant field (avoid generic banner-only errors). */
  const serverMessageToFields = (rawMessage: string): SupplierFieldErrors => {
    const text = mapAuthError(rawMessage);
    const low = rawMessage.toLowerCase();
    if (low.includes('invalid login credentials')) return { password: text };
    if (low.includes('email not confirmed') || text.toLowerCase().includes('confirm your email')) return { email: text };
    if (
      low.includes('already registered') ||
      low.includes('already been registered') ||
      low.includes('user already exists') ||
      text === EMAIL_ALREADY_IN_USE ||
      text.startsWith(DUPLICATE_TRAVERION_EMAIL_MESSAGE_PREFIX)
    ) {
      return { email: text };
    }
    if (
      low.includes('password') &&
      !low.includes('invalid login credentials') &&
      !low.includes('email not confirmed')
    ) {
      return { password: text };
    }
    if (
      (low.includes('duplicate key') && low.includes('contact_phone')) ||
      low.includes('supplier_profiles_contact_phone')
    ) {
      return { phoneNumber: text };
    }
    return { form: text };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setSuccessMessage(null);
    setUnverifiedLogin(false);

    const next: SupplierFieldErrors = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) next.email = 'Enter your email address.';
    else if (!isValidEmailFormat(trimmedEmail)) next.email = 'Enter a valid email address.';

    if (mode === 'signup') {
      if (!businessName.trim()) {
        next.businessName = 'Enter your business or brand name.';
      }
      if (!compact) {
        if (!phoneNumber.trim()) next.phoneNumber = 'Enter your phone number.';
        else if (normalizePhoneNumber(phoneNumber).replace(/\D/g, '').length < 9) {
          next.phoneNumber = 'Enter a valid phone number.';
        }
      }
      if (!password) next.password = 'Enter a password.';
      else if (password.length < 8) next.password = 'Use at least 8 characters.';
      if (!confirmPassword) next.confirmPassword = 'Confirm your password.';
      else if (password && confirmPassword && password !== confirmPassword) {
        next.confirmPassword = 'Passwords do not match.';
      }
    } else {
      if (!password) next.password = 'Enter your password.';
    }

    if (Object.keys(next).length > 0) {
      setFieldErrors(next);
      return;
    }

    setSubmitting(true);
    const normalizedEmail = trimmedEmail.toLowerCase();
    try {
      if (isSupabase && supabase) {
        if (mode === 'signup') {
          const cleanBrandName = businessName.trim();
          const cleanPhoneNumber = compact ? '' : normalizePhoneNumber(phoneNumber);
          if (!compact) {
          const phoneAvail = await isPhoneAvailableForSignup(phoneNumber);
          if (phoneAvail.error) {
            setFieldErrors(serverMessageToFields(phoneAvail.error));
            return;
          }
          if (!phoneAvail.available) {
            setFieldErrors({
              phoneNumber: 'An account with this phone number already exists. Please sign in instead.',
            });
            return;
          }
          }
          const transitionId = beginAuthTransition({
            intent: 'signup',
            title: 'Creating your account...',
            message: 'Setting up your partner account.',
          });
          let data: Awaited<ReturnType<NonNullable<typeof supabase>['auth']['signUp']>>['data'];
          let err: Awaited<ReturnType<NonNullable<typeof supabase>['auth']['signUp']>>['error'];
          try {
            const raced = await partnerSignUpOnce({
              email: normalizedEmail,
              password,
              emailRedirectTo: partnerPortalAuthRedirectUrl(PARTNER_EMAIL_VERIFIED_PATH),
              data: {
                traverion_product: 'partner',
                supplier_business_name: cleanBrandName,
                ...(cleanPhoneNumber ? { supplier_phone: cleanPhoneNumber } : {}),
              },
            });
            data = raced.data;
            err = raced.error;
          } catch (timeoutErr) {
            const mapped = partnerSignupFailureField(
              timeoutErr instanceof Error ? timeoutErr.message : 'ACCOUNT_SERVICE_TIMEOUT'
            );
            showFormError(transitionId, { [mapped.field]: mapped.message });
            return;
          }
          if (err) {
            const mapped = partnerSignupFailureField(err.message);
            showFormError(transitionId, { [mapped.field]: mapped.message });
            return;
          }
          const openPartnerProfile = async (userId: string, existingTraveler: boolean) => {
            if (!supabase) return;
            const ensured = await ensureSupplierProfile(userId, {
              display_name: cleanBrandName,
              contact_phone: cleanPhoneNumber || null,
            });
            if (ensured.success) {
              clearConfirmationUi();
              sendSupplierWelcomeEmail(userId);
              succeedAuthTransition(transitionId, {
                title: 'Welcome to Traverion Partner!',
                message: existingTraveler
                  ? 'A partner profile was added to this email. Traveler access is unchanged.'
                  : 'Your partner account is ready.',
                page: 'partner',
                navigate: onAuthenticated,
              });
              return;
            }
            let removed = false;
            // A timeout is not proof the login is absent. Deleting it would throw away
            // the only account for this email, and the retry would have nothing to continue.
            if (!existingTraveler && !partnerAccountDidNotRespond(ensured.error ?? '')) {
              const { data: abandoned } = await supabase.rpc('abandon_incomplete_partner_signup');
              removed = abandoned === true;
            }
            await supabase.auth.signOut();
            const mapped = partnerSignupFailureField(ensured.error ?? 'Could not create your supplier profile.');
            const message = partnerAccountDidNotRespond(ensured.error ?? '')
              ? mapped.message
              : mapped.field === 'phoneNumber'
                ? mapped.message
                : removed
                  ? PARTNER_PROFILE_NOT_SAVED_REMOVED
                  : `${mapped.message} ${PARTNER_PROFILE_NOT_SAVED_SIGN_IN}`;
            showFormError(transitionId, { [mapped.field]: message });
          };
          if (isSignUpEmailAlreadyRegistered(data.user) || (data.user && !data.session && data.user.identities?.length === 0)) {
            const { data: signed, error: signErr } = await supabase.auth.signInWithPassword({
              email: normalizedEmail,
              password,
            });
            if (signErr || !signed.user) {
              if (signErr && isEmailConfirmationRequiredMessage(signErr.message)) {
                setNeedsEmailConfirmation(true);
                checkEmailAuthTransition(transitionId, {
                  title: 'Check your email',
                  email: normalizedEmail,
                  actionLabel: 'Continue to login',
                  message: 'This email is already waiting for confirmation. Open the link, or resend it from the login page. A second account was not created.',
                  onContinue: () => continuePartnerToLogin(normalizedEmail),
                });
                return;
              }
              showFormError(transitionId, {
                email: partnerSignUpDuplicateEmailMessage(`${publicSiteBaseUrl()}/log-in`),
              });
              setMode('signin');
              return;
            }
            if (!signed.user.email_confirmed_at) {
              await supabase.auth.signOut();
              setNeedsEmailConfirmation(true);
              checkEmailAuthTransition(transitionId, {
                title: 'Check your email',
                email: normalizedEmail,
                actionLabel: 'Continue to login',
                message: 'Confirm this email before the partner profile can be added. A second account was not created.',
                onContinue: () => continuePartnerToLogin(normalizedEmail),
              });
              return;
            }
            const [existingProfile, consumerRow] = await Promise.all([
              fetchSupplierProfile(signed.user.id),
              fetchConsumerProfile(signed.user.id),
            ]);
            if (existingProfile?.archived_at) {
              await supabase.auth.signOut();
              showFormError(transitionId, { email: PARTNER_CLOSED_ACCOUNT_STILL_OWNS_EMAIL });
              return;
            }
            if (existingProfile) {
              clearConfirmationUi();
              succeedAuthTransition(transitionId, {
                title: 'Welcome back!',
                message: 'This email already has a partner account. You’re signed in.',
                page: 'partner',
                navigate: onAuthenticated,
              });
              return;
            }
            await openPartnerProfile(signed.user.id, Boolean(consumerRow));
            return;
          }
          if (data.session) {
            if (!data.user?.email_confirmed_at) {
              await supabase.auth.signOut();
              setNeedsEmailConfirmation(true);
              checkEmailAuthTransition(transitionId, {
                title: 'Check your email',
                email: normalizedEmail,
                actionLabel: 'Continue to login',
                message: 'Open the confirmation link for this address. The account is not active until you do.',
                onContinue: () => continuePartnerToLogin(normalizedEmail),
              });
              return;
            }
            const consumerRow = await fetchConsumerProfile(data.session.user.id);
            await openPartnerProfile(data.session.user.id, Boolean(consumerRow));
            return;
          }
          setNeedsEmailConfirmation(true);
          checkEmailAuthTransition(transitionId, {
            title: 'Check your email',
            email: normalizedEmail,
            actionLabel: 'Continue to login',
            message: 'Open the confirmation link for this address. The account is not active until you do.',
            onContinue: () => continuePartnerToLogin(normalizedEmail),
          });
        } else {
          const transitionId = beginAuthTransition({
            intent: 'login',
            title: 'Signing you in...',
            message: 'Checking your partner account.',
          });
          const { data, error: err } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
          if (err) {
            if (isEmailConfirmationRequiredMessage(err.message)) {
              cancelAuthTransition(transitionId);
              setUnverifiedLogin(true);
              setNeedsEmailConfirmation(true);
              setFieldErrors({});
              return;
            }
            showFormError(transitionId, serverMessageToFields(err.message));
            return;
          }
          if (data.user && !data.user.email_confirmed_at) {
            await supabase.auth.signOut();
            cancelAuthTransition(transitionId);
            setUnverifiedLogin(true);
            setNeedsEmailConfirmation(true);
            setFieldErrors({});
            return;
          }
          if (data.user) {
            const userMeta = data.user.user_metadata as
              | { supplier_business_name?: string; supplier_phone?: string; traverion_product?: string }
              | undefined;
            const travelerSignInUrl = `${publicSiteBaseUrl()}/log-in`;
            const [existingProfile, consumerRow] = await Promise.all([
              fetchSupplierProfile(data.user.id),
              fetchConsumerProfile(data.user.id),
            ]);
            if (existingProfile) {
              clearConfirmationUi();
              succeedAuthTransition(transitionId, {
                title: 'Welcome back!',
                message: "You're signed in.",
                page: 'partner',
                navigate: onAuthenticated,
              });
              return;
            }
            if (consumerRow) {
              await supabase.auth.signOut();
              showFormError(transitionId, { email: partnerSignInTravelerOnlyEmailError(travelerSignInUrl) });
              setMode('signin');
              return;
            }
            const signedUpAsPartner =
              userMeta?.traverion_product === 'partner' ||
              Boolean(userMeta?.supplier_business_name?.trim()) ||
              Boolean(userMeta?.supplier_phone?.trim());
            if (!signedUpAsPartner) {
              await supabase.auth.signOut();
              showFormError(transitionId, { email: partnerSignInTravelerOnlyEmailError(travelerSignInUrl) });
              setMode('signin');
              return;
            }
            const ensured = await ensureSupplierProfile(data.user.id, {
              display_name: userMeta?.supplier_business_name?.trim() || null,
              contact_phone: normalizePhoneNumber(userMeta?.supplier_phone ?? ''),
            });
            if (!ensured.success) {
              await supabase.auth.signOut();
              const mapped = partnerSignupFailureField(ensured.error ?? 'Could not load your supplier profile.');
              showFormError(transitionId, { [mapped.field]: mapped.message });
              return;
            }
            clearConfirmationUi();
            sendSupplierWelcomeEmail(data.user.id);
            succeedAuthTransition(transitionId, {
              title: 'Welcome to Traverion Partner!',
              message: 'Your partner account is ready.',
              page: 'partner',
              navigate: onAuthenticated,
            });
            return;
          }
          clearConfirmationUi();
          succeedAuthTransition(transitionId, {
            title: 'Welcome back!',
            message: "You're signed in.",
            page: 'partner',
            navigate: onAuthenticated,
          });
        }
      } else {
        setFieldErrors({
          form:
            'Sign-in can’t run here because the site isn’t connected to the account service (Supabase). ' +
            'If you’re on production, the deploy needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. ' +
            'If you’re testing locally, add them to .env and restart the dev server.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const sendPasswordResetEmail = async (normalizedEmail: string): Promise<ForgotPasswordSendResult> => {
    if (!supabase) return { ok: false, error: 'Password reset is not configured.' };
    const transitionId = beginAuthTransition({
      intent: 'password',
      title: 'Sending a reset link...',
      message: 'One moment.',
    });
    setResetSending(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: partnerPortalAuthRedirectUrl(PARTNER_RESET_PASSWORD_PATH),
    });
    setResetSending(false);
    if (err) {
      const message = mapAuthError(err.message);
      failAuthTransition(transitionId, message);
      return { ok: false, error: message };
    }
    checkEmailAuthTransition(transitionId, {
      title: 'Check your email',
      message: AUTH_PASSWORD_RESET_REQUESTED(normalizedEmail),
    });
    return { ok: true };
  };

  const exitPartnerPasswordReset = () => {
    setPasswordResetPanel(false);
    setResetPasswordEmail('');
    setResetPasswordFieldError(null);
    setResetPasswordSuccess(null);
  };

  const handlePartnerPasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetPasswordFieldError(null);
    setResetPasswordSuccess(null);
    const trimmed = resetPasswordEmail.trim();
    if (!trimmed) {
      setResetPasswordFieldError('Enter the email address you want the reset link sent to.');
      return;
    }
    if (!isValidEmailFormat(trimmed)) {
      setResetPasswordFieldError('Enter a valid email address.');
      return;
    }
    const normalized = trimmed.toLowerCase();
    const result = await sendPasswordResetEmail(normalized);
    if (!result.ok) {
      setResetPasswordFieldError(result.error);
      return;
    }
    setResetPasswordSuccess(
      AUTH_PASSWORD_RESET_REQUESTED(normalized)
    );
  };

  const handleResendConfirmation = async () => {
    if (confirmationResendRemainingMs() > 0) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.form;
      return next;
    });
    if (!email.trim()) {
      setFieldErrors({ email: 'Enter your email address, then resend confirmation.' });
      return;
    }
    if (!isValidEmailFormat(email)) {
      setFieldErrors({ email: 'Enter a valid email address.' });
      return;
    }
    if (!supabase) {
      setFieldErrors({ form: 'Email confirmation is not configured.' });
      return;
    }
    const transitionId = beginAuthTransition({
      intent: 'verify',
      title: 'Requesting a confirmation email...',
      message: 'One moment.',
    });
    setResendSending(true);
    const normalizedEmail = email.trim().toLowerCase();
    const { error: err } = await supabase.auth.resend({
      type: 'signup',
      email: normalizedEmail,
      options: { emailRedirectTo: partnerPortalAuthRedirectUrl(PARTNER_EMAIL_VERIFIED_PATH) },
    });
    setResendSending(false);
    if (err) {
      const mapped = mapPartnerConfirmationResendError(err.message);
      if (mapped.kind !== 'treat_as_requested') {
        failAuthTransition(transitionId, mapped.message);
        return;
      }
    }
    startConfirmationResendCooldown();
    setCooldownNow(Date.now());
    setNeedsEmailConfirmation(true);
    checkEmailAuthTransition(transitionId, {
      title: 'Check your email',
      email: normalizedEmail,
      actionLabel: 'Back to login',
      message: AUTH_CONFIRMATION_EMAIL_REQUESTED,
      onContinue: () => {
        setMode('signin');
        onModeChange?.('signin');
      },
    });
  };

  return (
    <div className={`w-full ${compact ? '' : 'flex flex-col lg:flex-row lg:items-stretch xl:items-center lg:justify-between xl:justify-center gap-10 lg:gap-12 xl:gap-16 2xl:gap-20 px-0 sm:px-2 py-6 sm:py-8'}`}>
      {!compact && (
      <div className="w-full lg:flex-1 lg:max-w-lg xl:max-w-xl 2xl:max-w-2xl min-w-0">
        <div className="flex items-center gap-3 text-finland mb-4">
          <div className="w-12 h-12 rounded-xl bg-finland/10 flex items-center justify-center">
            <Globe className="w-6 h-6" />
          </div>
          <span className="font-semibold tracking-tight text-ink">Traverion for suppliers</span>
        </div>
        <h1 className="tv-display-title !text-3xl sm:!text-4xl xl:!text-[2.5rem] mb-4">
          List once. Reach travelers everywhere.
        </h1>
        <p className="tv-lede !text-base sm:!text-lg mb-8 !max-w-prose">
          Add your tours and stays to Traverion. Travelers find them, book them, and you run the day.
        </p>
        <ul className="space-y-3">
          {BENEFITS.map(({ icon: Icon, text }) => (
            <li
              key={text}
              className="flex items-start gap-2.5 rounded-lg border border-black/[0.06] bg-paper px-3 py-2.5"
            >
              <div className="w-8 h-8 rounded-md bg-finland/10 flex items-center justify-center flex-shrink-0">
                <Icon className="w-3.5 h-3.5 text-finland" />
              </div>
              <span className="text-sm text-ink leading-snug pt-1">{text}</span>
            </li>
          ))}
        </ul>
      </div>
      )}

      <div className={`w-full ${compact ? '' : 'max-w-md sm:max-w-lg xl:max-w-xl 2xl:max-w-[28rem] mx-auto lg:mx-0 flex-shrink-0'}`}>
        <div
          className={
            compact
              ? ''
              : 'rounded-lg border border-black/[0.06] bg-paper p-4 sm:p-5'
          }
        >
          <>
          {!compact ? (
            <div className="mb-5">
              <div className="inline-flex items-center gap-2 rounded-full bg-finland/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-finland ring-1 ring-finland/15 mb-3">
                Traverion Partner
              </div>
              <p className="text-sm text-ink-muted leading-relaxed">
                {mode === 'signin' && passwordResetPanel
                  ? 'Reset access to your supplier workspace.'
                  : mode === 'signin'
                    ? 'Sign in to run listings, bookings, and the day.'
                    : 'Create a partner account to list experiences.'}
              </p>
            </div>
          ) : null}
          {!(mode === 'signin' && passwordResetPanel) && !compact && (
          <div className="tv-auth-tabs" role="tablist" aria-label="Partner account">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              onClick={() => {
                setMode('signin');
                setFieldErrors({});
                clearConfirmationUi();
                exitPartnerPasswordReset();
                onModeChange?.('signin');
              }}
            >
              Log in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              onClick={() => {
                setMode('signup');
                setFieldErrors({});
                clearConfirmationUi();
                exitPartnerPasswordReset();
                onModeChange?.('signup');
              }}
            >
              Sign up
            </button>
          </div>
          )}

          {mode === 'signin' && passwordResetPanel ? (
            <ForgotPasswordInline
              title="Reset partner password"
              email={resetPasswordEmail}
              onEmailChange={(v) => {
                setResetPasswordEmail(v);
                setResetPasswordFieldError(null);
              }}
              fieldError={resetPasswordFieldError}
              successMessage={resetPasswordSuccess}
              sending={resetSending}
              onSubmit={(e) => void handlePartnerPasswordResetSubmit(e)}
              onBack={exitPartnerPasswordReset}
              emailInputId="supplier-forgot-reset-email"
            />
          ) : (
          <form noValidate onSubmit={handleSubmit} className={`tv-auth-fields ${compact ? 'space-y-3.5' : 'p-6 sm:p-8 space-y-4'} motion-safe:animate-fade-in`} key={mode}>
            {fieldErrors.form ? (
              <NoticeCallout title="Could not continue" tone="danger">
                {fieldErrors.form}
              </NoticeCallout>
            ) : null}
            {mode === 'signin' && (unverifiedLogin || needsEmailConfirmation) ? (
              <UnverifiedLoginNotice
                sending={resendSending}
                remainingMs={confirmationResendRemainingMs(cooldownNow)}
                onResend={() => void handleResendConfirmation()}
              />
            ) : null}
            <div>
              <label className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted mb-1.5" htmlFor="supplier-auth-email">
                Email
              </label>
              {mode === 'signup' && (
                <p className="text-xs text-ink-faint mb-2">
                  Use the same email as a traveler account if you already have one. Sign-up adds a partner profile
                  with its own permissions. A second email is not required.
                </p>
              )}
              <input
                id="supplier-auth-email"
                type="email"
                name="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.email;
                    delete next.form;
                    return next;
                  });
                }}
                placeholder="you@company.com"
                className="tv-auth-input"
                autoComplete="email"
                aria-invalid={fieldErrors.email ? true : undefined}
                aria-describedby={fieldErrors.email ? 'supplier-auth-email-error' : undefined}
              />
              {fieldErrors.email && (
                <p id="supplier-auth-email-error" className="mt-1.5 text-sm text-red-600" role="alert">
                  {fieldErrors.email}
                </p>
              )}
            </div>
            {mode === 'signup' && (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted mb-1.5" htmlFor="supplier-auth-business">
                  Business or brand name
                </label>
                <p className="text-xs text-ink-faint mb-2">
                  The name travelers see on your listings and booking pages. Legal registered name comes later in
                  setup.
                </p>
                <input
                  id="supplier-auth-business"
                  type="text"
                  name="organization"
                  value={businessName}
                  onChange={(e) => {
                    setBusinessName(e.target.value);
                    setFieldErrors((prev) => {
                      const next = { ...prev };
                      delete next.businessName;
                      delete next.form;
                      return next;
                    });
                  }}
                  placeholder="e.g. Royal Nordic"
                  className="tv-auth-input"
                  autoComplete="organization"
                  aria-invalid={fieldErrors.businessName ? true : undefined}
                  aria-describedby={fieldErrors.businessName ? 'supplier-auth-business-error' : undefined}
                />
                {fieldErrors.businessName && (
                  <p id="supplier-auth-business-error" className="mt-1.5 text-sm text-red-600" role="alert">
                    {fieldErrors.businessName}
                  </p>
                )}
              </div>
            )}
            {mode === 'signup' && !compact && (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted mb-1.5" htmlFor="supplier-auth-phone">
                  Phone number
                </label>
                <input
                  id="supplier-auth-phone"
                  type="tel"
                  name="tel"
                  value={phoneNumber}
                  onChange={(e) => {
                    setPhoneNumber(e.target.value);
                    setFieldErrors((prev) => {
                      const next = { ...prev };
                      delete next.phoneNumber;
                      delete next.form;
                      return next;
                    });
                  }}
                  placeholder="+358 40 123 4567"
                  className="tv-auth-input"
                  autoComplete="tel"
                  aria-invalid={fieldErrors.phoneNumber ? true : undefined}
                  aria-describedby={fieldErrors.phoneNumber ? 'supplier-auth-phone-error' : undefined}
                />
                {fieldErrors.phoneNumber && (
                  <p id="supplier-auth-phone-error" className="mt-1.5 text-sm text-red-600" role="alert">
                    {fieldErrors.phoneNumber}
                  </p>
                )}
              </div>
            )}
            <div>
              <label className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted mb-1.5" htmlFor="supplier-auth-password">
                Password
              </label>
              <div className="relative">
                <input
                  id="supplier-auth-password"
                  type={showPassword ? 'text' : 'password'}
                  name={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFieldErrors((prev) => {
                      const next = { ...prev };
                      delete next.password;
                      delete next.form;
                      return next;
                    });
                  }}
                  placeholder="••••••••"
                  className="tv-auth-input pr-12"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={fieldErrors.password ? 'supplier-auth-password-error' : undefined}
                />
                <button
                  type="button"
                  className="lux-flat absolute inset-y-0 right-0 flex items-center px-3 text-ink-muted hover:text-ink"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {mode === 'signup' && (
                <p className="text-xs text-ink-faint mt-1">At least 8 characters</p>
              )}
              {fieldErrors.password && (
                <p id="supplier-auth-password-error" className="mt-1.5 text-sm text-red-600" role="alert">
                  {fieldErrors.password}
                </p>
              )}
              {mode === 'signin' ? (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setResetPasswordEmail(email.trim());
                      setResetPasswordFieldError(null);
                      setResetPasswordSuccess(null);
                      setPasswordResetPanel(true);
                    }}
                    className="text-xs font-medium text-finland hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              ) : null}
            </div>
            {mode === 'signup' && (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted mb-1.5" htmlFor="supplier-auth-confirm">
                  Confirm password
                </label>
                <div className="relative">
                  <input
                    id="supplier-auth-confirm"
                    type={showConfirmPassword ? 'text' : 'password'}
                    name="confirm-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.confirmPassword;
                        delete next.form;
                        return next;
                      });
                    }}
                    placeholder="••••••••"
                    className="tv-auth-input pr-12"
                    autoComplete="new-password"
                    aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                    aria-describedby={fieldErrors.confirmPassword ? 'supplier-auth-confirm-error' : undefined}
                  />
                  <button
                    type="button"
                    className="lux-flat absolute inset-y-0 right-0 flex items-center px-3 text-ink-muted hover:text-ink"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {fieldErrors.confirmPassword && (
                  <p id="supplier-auth-confirm-error" className="mt-1.5 text-sm text-red-600" role="alert">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="tv-btn-primary w-full disabled:opacity-50"
            >
              {mode === 'signup' ? 'Create account' : 'Log in'}
            </button>
          </form>
          )}
          </>
        </div>
        <p className="text-center text-sm text-ink-muted mt-4">
          By continuing, you agree to list your offerings on Traverion and to our{' '}
          <a href="/termsofservice" className="font-medium text-ink hover:underline">
            partner terms of service
          </a>
          .
        </p>
      </div>
    </div>
  );
}
