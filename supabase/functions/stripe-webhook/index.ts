// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import Stripe from 'https://esm.sh/stripe@16.12.0?target=deno';
import { stripeWebhookReplayDecision } from '../_shared/stripe-webhook-replay.ts';
import {
  alreadyRefundedWebhookShouldReconcileLedger,
  isStripeChargeFullyRefunded,
  refundBeforePaidRecordedStatus,
  remainingPaidMajorFromCharge,
  chargeRefundMetaBookingMatchesPaymentIntent,
} from '../_shared/stripe-charge-refund.ts';
import {
  checkoutSessionPaymentIntentId,
  eventCheckoutSessionIdForPaymentIntentFailure,
  staleCheckoutFailureShouldApply,
} from '../_shared/checkout-resume.ts';
import { paymentIntentSucceededShouldPromote } from '../_shared/checkout-pi-succeeded.ts';
import { promotePaidFromCheckoutSession, notifyTravelerCheckoutCaptureReversed } from '../_shared/promote-paid-from-checkout.ts';
import { captureStripeProcessingFee } from '../_shared/capture-stripe-processing-fee.ts';
import { resolveStripeMoneySecretFromEnv } from '../_shared/resolve-stripe-money-secret.ts';
import {
  stripeEventAccountDecision,
  stripeEventLivemodeDecision,
  webhookSigningSecrets,
} from '../_shared/stripe-payment-mode.ts';
import { mirrorConnectAccount } from '../_shared/connect-account-mirror.ts';
import { readStripeBankLast4 } from '../_shared/stripe-bank-last4.ts';
import {
  ACCOUNTS_V2_STRIPE_VERSION,
  V2_RETRIEVE_INCLUDE,
  payoutReadyNoticeAllowed,
  type V2AccountSnapshot,
} from '../_shared/accounts-v2-config.ts';
import {
  applyAuthoritativeV2Status,
  closedConnectPatch,
  connectAccountLinkDecision,
  isAccountsV2LifecycleEvent,
  mirrorRetainsClosedAccount,
  v2AccountIdFromThinEvent,
  v2ClosureDecision,
} from '../_shared/accounts-v2-webhook.ts';
import {
  metadataProjectRef,
  resolveExpectedTraverionProjectRef,
  stripeEventOwnershipDecision,
} from '../_shared/stripe-environment-guard.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function amountToMajor(amountMinor: number | null | undefined): number | null {
  if (typeof amountMinor !== 'number' || !Number.isFinite(amountMinor)) return null;
  return Math.round((amountMinor / 100) * 100) / 100;
}

async function captureFeeWithoutBlockingPayment(
  admin: Parameters<typeof captureStripeProcessingFee>[0],
  bookingId: string,
  stripeKey: string
) {
  try {
    await captureStripeProcessingFee(admin, bookingId, stripeKey);
  } catch (error) {
    console.error(
      JSON.stringify({
        source: 'stripe-webhook',
        bookingId,
        feeCaptureError: error instanceof Error ? error.message : 'fee_capture_failed',
      })
    );
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
      },
    });
  }
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) return json({ success: false, error: 'Supabase env missing' }, 500);

    const stripeMoney = resolveStripeMoneySecretFromEnv(Deno.env);
    if (!stripeMoney.ok) return json({ success: false, error: stripeMoney.error }, stripeMoney.status);
    const stripeSecret = stripeMoney.secret;
    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: v2SecretRows, error: v2SecretErr } = await admin
      .from('stripe_webhook_signing_secrets')
      .select('name, secret');
    const extraLiveSecrets: string[] = [];
    const extraTestSecrets: string[] = [];
    if (!v2SecretErr) {
      for (const row of v2SecretRows ?? []) {
        const secret = typeof row.secret === 'string' ? row.secret.trim() : '';
        if (!secret) continue;
        if (row.name === 'accounts_v2_live') extraLiveSecrets.push(secret);
        if (row.name === 'accounts_v2_test') extraTestSecrets.push(secret);
      }
    }

    const signing = webhookSigningSecrets({
      livePaymentsEnabled: stripeMoney.livePaymentsEnabled,
      webhookSecret: Deno.env.get('STRIPE_WEBHOOK_SECRET'),
      webhookSecretLive: Deno.env.get('STRIPE_WEBHOOK_SECRET_LIVE'),
      webhookSecretTest: Deno.env.get('STRIPE_WEBHOOK_SECRET_TEST'),
      webhookSecretConnectTest: Deno.env.get('STRIPE_WEBHOOK_SECRET_CONNECT_TEST'),
      webhookSecretConnectLive: Deno.env.get('STRIPE_WEBHOOK_SECRET_CONNECT_LIVE'),
      extraLiveSecrets,
      extraTestSecrets,
    });
    if (!signing.ok) return json({ success: false, error: signing.error }, 500);

    const signature = req.headers.get('stripe-signature');
    if (!signature) return json({ success: false, error: 'Missing stripe-signature header' }, 400);

    const rawBody = await req.text();
    const stripe = new Stripe(stripeSecret);

    let event: Stripe.Event | null = null;
    let verifiedWithMode: 'test' | 'live' | null = null;
    let lastSigError: unknown = null;
    for (const candidate of signing.candidates) {
      try {
        event = await stripe.webhooks.constructEventAsync(rawBody, signature, candidate.secret);
        verifiedWithMode = candidate.mode;
        break;
      } catch (err) {
        lastSigError = err;
      }
    }
    if (!event || !verifiedWithMode) {
      return json(
        {
          success: false,
          error: `Invalid signature: ${lastSigError instanceof Error ? lastSigError.message : 'unknown'}`,
        },
        400
      );
    }

    // Signature may verify against a secondary secret during cutover, but we only
    // process events whose livemode matches the active platform payment mode.
    const livemodeGate = stripeEventLivemodeDecision({
      eventLivemode: event.livemode === true,
      platformMode: stripeMoney.mode,
    });
    if (livemodeGate.action === 'ignore') {
      return json({
        success: true,
        ignored: true,
        reason: livemodeGate.reason,
        eventId: event.id,
        eventLivemode: event.livemode === true,
        platformMode: stripeMoney.mode,
        verifiedWithMode,
      });
    }

    // Optional platform account pin. Connect events set event.account to the
    // connected account id — those must not be compared to the platform acct id.
    const expectedAccountId = (Deno.env.get('STRIPE_ACCOUNT_ID') ?? '').trim();
    const connectAccountOnEvent =
      typeof (event as { account?: string | null }).account === 'string'
        ? String((event as { account?: string }).account).trim()
        : '';
    if (expectedAccountId && !connectAccountOnEvent) {
      const objAccount = String(
        (event.data?.object as { account?: string | null } | null | undefined)?.account ?? ''
      ).trim();
      if (objAccount) {
        const accountGate = stripeEventAccountDecision({
          expectedAccountId,
          eventAccountId: objAccount,
        });
        if (accountGate.action === 'ignore') {
          return json({
            success: true,
            ignored: true,
            reason: accountGate.reason,
            eventId: event.id,
          });
        }
      }
    }

    // Idempotency: first delivery inserts; retries must not 200-ack failed/stale rows
    // or Stripe stops retrying and paid/refund side-effects never finish.
    const { error: lockErr } = await admin.from('stripe_webhook_events').insert({
      id: event.id,
      event_type: event.type,
      status: 'received',
    });
    if (lockErr) {
      const lockCode = lockErr && typeof lockErr === 'object' && 'code' in lockErr
        ? String((lockErr as { code?: unknown }).code ?? '')
        : '';
      if (lockCode !== '23505') {
        return json({ success: false, error: lockErr.message }, 500);
      }

      const { data: existing, error: existingErr } = await admin
        .from('stripe_webhook_events')
        .select('id, status, received_at')
        .eq('id', event.id)
        .maybeSingle();
      if (existingErr) {
        return json({ success: false, error: existingErr.message }, 500);
      }

      const decision = stripeWebhookReplayDecision({
        status: existing?.status,
        receivedAt: existing?.received_at ?? null,
      });

      if (decision === 'terminal') {
        return json({
          success: true,
          duplicate: true,
          eventId: event.id,
          status: existing?.status ?? null,
        });
      }

      if (decision === 'in_flight') {
        // Still being processed by the first delivery — ask Stripe to retry later.
        return json(
          {
            success: false,
            error: 'Webhook event still processing',
            eventId: event.id,
            status: existing?.status ?? null,
          },
          503
        );
      }

      if (decision !== 'claim') {
        return json(
          {
            success: false,
            error: `Unexpected webhook event status: ${existing?.status ?? 'missing'}`,
            eventId: event.id,
          },
          500
        );
      }

      const claimFilter =
        String(existing?.status ?? '').toLowerCase() === 'failed'
          ? { column: 'status' as const, value: 'failed' }
          : { column: 'status' as const, value: 'received' };

      const { data: claimed, error: claimErr } = await admin
        .from('stripe_webhook_events')
        .update({
          status: 'received',
          error_message: null,
          processed_at: null,
          received_at: new Date().toISOString(),
          event_type: event.type,
        })
        .eq('id', event.id)
        .eq(claimFilter.column, claimFilter.value)
        .select('id');
      if (claimErr) {
        return json({ success: false, error: claimErr.message }, 500);
      }
      if ((claimed ?? []).length === 0) {
        const { data: again } = await admin
          .from('stripe_webhook_events')
          .select('status')
          .eq('id', event.id)
          .maybeSingle();
        if (stripeWebhookReplayDecision({ status: again?.status, receivedAt: null }) === 'terminal') {
          return json({
            success: true,
            duplicate: true,
            eventId: event.id,
            status: again?.status ?? null,
          });
        }
        return json(
          {
            success: false,
            error: 'Could not claim webhook event for replay',
            eventId: event.id,
            status: again?.status ?? null,
          },
          503
        );
      }
      // Claimed failed/stale row — fall through and re-run handlers (booking updates stay idempotent).
    }

    const markProcessed = async (status: 'processed' | 'ignored' | 'failed', errorMessage?: string) => {
      await admin
        .from('stripe_webhook_events')
        .update({
          processed_at: new Date().toISOString(),
          status,
          error_message: errorMessage ?? null,
        })
        .eq('id', event.id);
    };

    try {
      if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        const promoted = await promotePaidFromCheckoutSession({ admin, stripe, session, event, markProcessed, supabaseUrl, serviceRoleKey });
        const paidBookingId = String(session.metadata?.booking_id ?? '').trim();
        if (paidBookingId) await captureFeeWithoutBlockingPayment(admin, paidBookingId, stripeSecret);
        return promoted;
      }

      if (event.type === 'payment_intent.succeeded') {
        const pi = event.data.object as Stripe.PaymentIntent;
        const bookingId = pi.metadata?.booking_id ?? null;
        if (
          !paymentIntentSucceededShouldPromote({
            status: pi.status,
            bookingId,
          })
        ) {
          await markProcessed(
            'ignored',
            pi.status !== 'succeeded' ? 'PaymentIntent not succeeded' : 'Missing booking_id metadata'
          );
          return json({
            success: true,
            ignored: true,
            reason:
              pi.status !== 'succeeded' ? 'payment_intent not succeeded' : 'missing booking metadata',
          });
        }
        const listed = await stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1 });
        const session = listed.data[0] ?? null;
        if (!session) {
          await markProcessed('ignored', 'No Checkout session for PaymentIntent');
          return json({
            success: true,
            ignored: true,
            reason: 'no checkout session for payment_intent',
            bookingId,
          });
        }
        const promoted = await promotePaidFromCheckoutSession({
          admin,
          stripe,
          session,
          event,
          markProcessed,
          supabaseUrl,
          serviceRoleKey,
        });
        if (bookingId) await captureFeeWithoutBlockingPayment(admin, bookingId, stripeSecret);
        return promoted;
      }

      if (event.type === 'payment_intent.payment_failed') {
        const pi = event.data.object as Stripe.PaymentIntent;
        const bookingId = pi.metadata?.booking_id ?? null;
        if (!bookingId) {
          await markProcessed('ignored', 'Missing booking_id metadata');
          return json({ success: true, ignored: true, reason: 'missing booking metadata' });
        }

        const amount = amountToMajor(pi.amount ?? null);
        const currency = (pi.currency ?? 'usd').toUpperCase();
        const paymentIntentId = pi.id;

        const { data: failedBooking } = await admin
          .from('bookings')
          .select('id, payment_status, checkout_session_id, payment_intent_id')
          .eq('id', bookingId)
          .maybeSingle();
        const failOwnership = stripeEventOwnershipDecision({
          expectedProjectRef: resolveExpectedTraverionProjectRef({
            traverionSupabaseProjectRef: Deno.env.get('TRAVERION_SUPABASE_PROJECT_REF'),
            supabaseUrl,
          }),
          metadataProjectRef: metadataProjectRef(pi.metadata ?? null),
          bookingFound: Boolean(failedBooking?.id),
        });
        if (failOwnership.action === 'ignore') {
          await markProcessed('ignored', failOwnership.reason);
          return json({
            success: true,
            ignored: true,
            reason: failOwnership.reason,
            eventId: event.id,
            bookingId,
          });
        }
        if ((failedBooking?.payment_status ?? '').toLowerCase() === 'paid') {
          await markProcessed('processed');
          return json({ success: true, ignored: true, alreadyPaid: true, bookingId });
        }
        // Phase 1855: PI-failed has no session id; create-booking clears payment_intent_id,
        // so PI-only stale checks ignore the first real decline. Correlate via current session.
        let eventCheckoutSessionId: string | null = null;
        const bookingCheckoutSessionId = failedBooking?.checkout_session_id ?? null;
        if (bookingCheckoutSessionId) {
          try {
            const openSession = await stripe.checkout.sessions.retrieve(bookingCheckoutSessionId);
            eventCheckoutSessionId = eventCheckoutSessionIdForPaymentIntentFailure({
              bookingCheckoutSessionId,
              eventPaymentIntentId: paymentIntentId,
              sessionPaymentIntentId: checkoutSessionPaymentIntentId(openSession),
            });
          } catch {
            /* leave null — fall through to PI-only stale rules */
          }
        }
        if (
          !staleCheckoutFailureShouldApply({
            eventCheckoutSessionId,
            eventPaymentIntentId: paymentIntentId,
            bookingCheckoutSessionId,
            bookingPaymentIntentId: failedBooking?.payment_intent_id ?? null,
          })
        ) {
          await markProcessed('processed');
          return json({
            success: true,
            ignored: true,
            reason: 'stale payment_intent failure for superseded checkout',
            eventId: event.id,
            bookingId,
          });
        }
        const { error: bookingErr } = await admin
          .from('bookings')
          .update({
            payment_status: 'failed',
            payment_provider: 'stripe',
            payment_intent_id: paymentIntentId,
          })
          .eq('id', bookingId)
          .eq('payment_status', 'pending');
        if (bookingErr) throw new Error(bookingErr.message);

        await admin.from('booking_payment_events').insert({
          booking_id: bookingId,
          event_id: event.id,
          event_type: event.type,
          payment_intent_id: paymentIntentId,
          amount,
          currency,
          payload: event as unknown as Record<string, unknown>,
        });

        await markProcessed('processed');
        return json({ success: true, eventId: event.id, bookingId, status: 'failed' });
      }

      if (event.type === 'checkout.session.expired') {
        const session = event.data.object as Stripe.Checkout.Session;
        const bookingId = session.metadata?.booking_id ?? null;
        let row: {
          id: string;
          payment_status: string | null;
          checkout_session_id?: string | null;
          payment_intent_id?: string | null;
        } | null = null;
        if (bookingId) {
          const found = await admin
            .from('bookings')
            .select('id, payment_status, checkout_session_id, payment_intent_id')
            .eq('id', bookingId)
            .maybeSingle();
          row = found.data;
        }
        if (!row && session.id) {
          const found = await admin
            .from('bookings')
            .select('id, payment_status, checkout_session_id, payment_intent_id')
            .eq('checkout_session_id', session.id)
            .maybeSingle();
          row = found.data;
        }
        if (!row) {
          await markProcessed('ignored', 'Expired session had no matching pending booking');
          return json({ success: true, ignored: true, reason: 'no booking for expired session' });
        }
        if ((row.payment_status ?? '').toLowerCase() === 'paid') {
          await markProcessed('processed');
          return json({ success: true, ignored: true, alreadyPaid: true, bookingId: row.id });
        }
        if ((row.payment_status ?? '').toLowerCase() !== 'pending') {
          await markProcessed('processed');
          return json({ success: true, duplicate: true, bookingId: row.id, status: row.payment_status });
        }
        if (
          !staleCheckoutFailureShouldApply({
            eventCheckoutSessionId: session.id,
            bookingCheckoutSessionId: row.checkout_session_id ?? null,
            bookingPaymentIntentId: row.payment_intent_id ?? null,
          })
        ) {
          await markProcessed('processed');
          return json({
            success: true,
            ignored: true,
            reason: 'stale checkout.session.expired for superseded session',
            eventId: event.id,
            bookingId: row.id,
          });
        }
        // Release rental inventory before flipping payment_status. A failure
        // must still see payment_status=pending so Stripe retries. Non-rentals
        // return not_a_rental_booking and are ignored.
        const { error: releaseErr } = await admin.rpc('release_rental_checkout_booking', {
          p_booking_id: row.id,
          p_reason: 'checkout_session_expired',
        });
        if (releaseErr) throw new Error(releaseErr.message);
        const { error: expireErr } = await admin
          .from('bookings')
          .update({ payment_status: 'failed' })
          .eq('id', row.id)
          .eq('payment_status', 'pending');
        if (expireErr) throw new Error(expireErr.message);
        await admin.from('booking_payment_events').insert({
          booking_id: row.id,
          event_id: event.id,
          event_type: event.type,
          checkout_session_id: session.id,
          payload: event as unknown as Record<string, unknown>,
        });
        await markProcessed('processed');
        return json({ success: true, eventId: event.id, bookingId: row.id, status: 'expired' });
      }

      if (event.type === 'charge.refunded') {
        const charge = event.data.object as Stripe.Charge;
        const paymentIntentId =
          typeof charge.payment_intent === 'string'
            ? charge.payment_intent
            : charge.payment_intent?.id ?? null;
        if (!paymentIntentId) {
          await markProcessed('ignored', 'Refunded charge missing payment_intent');
          return json({ success: true, ignored: true, reason: 'no payment intent' });
        }

        let booking: {
          id: string;
          payment_status: string | null;
          payment_intent_id?: string | null;
          listing_id?: string | null;
          booking_date?: string | null;
          check_out?: string | null;
          guests?: number | null;
          guest_email?: string | null;
          guest_name?: string | null;
          booking_number?: number | null;
          amount_paid?: number | null;
          original_amount_paid?: number | null;
          refunded_amount?: number | null;
          currency?: string | null;
          status?: string | null;
          refund_choice?: string | null;
        } | null = null;
        // Phase 1758: include payment_intent_id so meta fallback can refuse a live PI mismatch.
        const refundBookingSelect =
          'id, payment_status, payment_intent_id, status, refund_choice, listing_id, booking_date, check_out, guests, guest_email, guest_name, booking_number, amount_paid, original_amount_paid, refunded_amount, currency';
        const byPi = await admin
          .from('bookings')
          .select(refundBookingSelect)
          .eq('payment_intent_id', paymentIntentId)
          .maybeSingle();
        booking = byPi.data;
        if (!booking) {
          let metaBookingId = String(charge.metadata?.booking_id ?? '').trim();
          if (!metaBookingId) {
            try {
              const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
              metaBookingId = String(pi.metadata?.booking_id ?? '').trim();
            } catch {
              /* ignore */
            }
          }
          if (metaBookingId) {
            const byMeta = await admin
              .from('bookings')
              .select(refundBookingSelect)
              .eq('id', metaBookingId)
              .maybeSingle();
            const metaRow = byMeta.data;
            if (
              metaRow &&
              chargeRefundMetaBookingMatchesPaymentIntent({
                eventPaymentIntentId: paymentIntentId,
                bookingPaymentIntentId: metaRow.payment_intent_id ?? null,
              })
            ) {
              booking = metaRow;
            }
          }
        }
        if (!booking) {
          await markProcessed('ignored', 'Refunded charge had no matching booking');
          return json({ success: true, ignored: true, reason: 'no booking' });
        }

        const refundAmount = amountToMajor(charge.amount_refunded ?? charge.amount ?? null);
        const currency = (charge.currency ?? 'eur').toUpperCase();
        const fullyRefunded = isStripeChargeFullyRefunded(charge);
        let latestRefundId =
          Array.isArray(charge.refunds?.data) && charge.refunds.data[0]?.id
            ? String(charge.refunds.data[0].id)
            : null;
        if (!latestRefundId && charge.id) {
          try {
            const listed = await stripe.refunds.list({ charge: charge.id, limit: 1 });
            latestRefundId = listed.data[0]?.id ?? null;
          } catch {
            latestRefundId = null;
          }
        }

        // B2B.9.1: already-refunded retries must still reverse earnings / close instructions.
        if (
          alreadyRefundedWebhookShouldReconcileLedger({
            bookingPaymentStatus: booking.payment_status,
            fullyRefunded,
          })
        ) {
          const { error: reverseErr } = await admin.rpc('reverse_paid_booking_earnings', {
            p_booking_id: booking.id,
          });
          if (reverseErr) throw new Error(reverseErr.message);
          await admin.rpc('mark_booking_refund_instructions_succeeded', {
            p_booking_id: booking.id,
            p_stripe_refund_id: latestRefundId,
          });
          await markProcessed('processed');
          return json({
            success: true,
            duplicate: true,
            alreadyRefunded: true,
            ledgerReconciled: true,
            bookingId: booking.id,
          });
        }

        const refundBeforePaidStatus = refundBeforePaidRecordedStatus({
          bookingPaymentStatus: booking.payment_status,
          fullyRefunded,
        });
        if (refundBeforePaidStatus) {
          const refundBeforePaidUpdate: {
            payment_status: 'refunded';
            payment_provider: string;
            payment_intent_id: string;
            amount_paid?: number;
          } = {
            payment_status: refundBeforePaidStatus,
            payment_provider: 'stripe',
            payment_intent_id: paymentIntentId,
          };
          if (typeof refundAmount === 'number' && Number.isFinite(refundAmount) && refundAmount > 0) {
            refundBeforePaidUpdate.amount_paid = refundAmount;
          }
          const { error: failErr } = await admin
            .from('bookings')
            .update(refundBeforePaidUpdate)
            .eq('id', booking.id)
            .in('payment_status', ['pending', 'failed']);
          if (failErr) throw new Error(failErr.message);
          await admin.from('booking_payment_events').insert({
            booking_id: booking.id,
            event_id: event.id,
            event_type: event.type,
            payment_intent_id: paymentIntentId,
            amount: refundAmount,
            currency,
            payload: {
              ...(event as unknown as Record<string, unknown>),
              reason: 'full_refund_before_paid_promotion',
            },
          });
          // Phase 1720: traveler must learn the reverse (refund_completed never runs).
          await notifyTravelerCheckoutCaptureReversed({
            admin,
            supabaseUrl: supabaseUrl!,
            serviceRoleKey: serviceRoleKey!,
            existingBooking: booking as Record<string, unknown>,
            bookingId: booking.id,
            sessionId: paymentIntentId || event.id,
            amountPaid: refundAmount,
            currency,
            reasonKey: 'full_refund_before_paid_promotion',
            fieldBefore: 'Checkout was charged before the booking was confirmed paid',
            fieldAfter: 'Stripe payment fully reversed — no booking',
            ensureCancelled: true,
          });
          await markProcessed('processed');
          return json({
            success: true,
            eventId: event.id,
            bookingId: booking.id,
            status: refundBeforePaidStatus,
            fullyRefunded: true,
            refundBeforePaid: true,
          });
        }

        if ((booking.payment_status ?? '').toLowerCase() !== 'paid') {
          await markProcessed('processed');
          return json({ success: true, ignored: true, reason: 'booking was not paid', bookingId: booking.id });
        }

        // Partial refunds must not flip payment_status or release inventory.
        // Phase 1735: shrink amount_paid to remaining charge + email both parties.
        if (!fullyRefunded) {
          const remainingPaid = remainingPaidMajorFromCharge(charge);
          const bookingStatus = String(booking.status ?? '')
            .trim()
            .toLowerCase();
          const refundChoice = String(booking.refund_choice ?? '')
            .trim()
            .toLowerCase();
          // Phase 1740: cancelled + Refund due already posted a ledger refund
          // reversing booking_earnings — do not shrink that row again (net would go negative).
          const cancelledRefundDue =
            bookingStatus === 'cancelled' && refundChoice !== 'no_refund';
          if (remainingPaid != null) {
            const originalPaid =
              typeof (booking as { original_amount_paid?: number | null }).original_amount_paid === 'number'
                ? Number((booking as { original_amount_paid?: number | null }).original_amount_paid)
                : typeof booking.amount_paid === 'number'
                  ? booking.amount_paid
                  : remainingPaid;
            const refundedSoFar = Math.round((originalPaid - remainingPaid) * 100) / 100;
            const { error: partialAmtErr } = await admin
              .from('bookings')
              .update({
                amount_paid: remainingPaid,
                refunded_amount: refundedSoFar > 0 ? refundedSoFar : 0,
              })
              .eq('id', booking.id)
              .eq('payment_status', 'paid');
            if (partialAmtErr) throw new Error(partialAmtErr.message);
            // Append one adjustment per Stripe refund. Original capture and commission rows stay unchanged.
            if (!cancelledRefundDue) {
              let refunds: { id: string; amount: number; created: number }[] = [];
              try {
                const listed = await stripe.refunds.list({ charge: charge.id, limit: 20 });
                refunds = (listed.data ?? [])
                  .filter((row) => row.status === 'succeeded' || row.status === 'pending')
                  .map((row) => ({ id: row.id, amount: row.amount ?? 0, created: row.created ?? 0 }))
                  .sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
              } catch {
                throw new Error('stripe_refund_list_unavailable');
              }
              if (refunds.length === 0) {
                throw new Error('stripe_refund_list_empty');
              }
              const { data: existingAdj } = await admin
                .from('supplier_ledger_entries')
                .select('source_id')
                .eq('booking_id', booking.id)
                .eq('kind', 'adjustment');
              const recorded = new Set(
                (existingAdj ?? [])
                  .map((row) => String(row.source_id ?? ''))
                  .filter((source) => source.endsWith(':supplier'))
                  .map((source) => source.split(':')[1] ?? '')
              );
              const originalMinor = Math.round(Number(originalPaid) * 100);
              let refundedMinor = 0;
              const pending = refunds.filter((row) => !recorded.has(row.id));
              if (pending.length === 0) {
                // Every listed refund already has its own adjustment. Do not
                // attach a combined remaining delta to the newest refund id.
              } else {
                for (const refund of refunds) {
                  refundedMinor += refund.amount;
                  if (recorded.has(refund.id)) continue;
                  const remainingMajor = Math.max(0, originalMinor - refundedMinor) / 100;
                  const { error: shrinkEarnErr } = await admin.rpc('shrink_paid_booking_earnings', {
                    p_booking_id: booking.id,
                    p_remaining: remainingMajor,
                    p_refund_ref: refund.id,
                    p_payment_intent_id: paymentIntentId,
                  });
                  if (shrinkEarnErr) throw new Error(shrinkEarnErr.message);
                }
              }
            }
          }
          await admin.from('booking_payment_events').insert({
            booking_id: booking.id,
            event_id: event.id,
            event_type: event.type,
            payment_intent_id: paymentIntentId,
            amount: refundAmount,
            currency,
            payload: event as unknown as Record<string, unknown>,
          });

          const guestEmail = (booking.guest_email ?? '').trim().toLowerCase();
          let listingTitle = 'Your experience';
          let listingSupplierId: string | null = null;
          if (booking.listing_id) {
            const { data: lt } = await admin
              .from('listings')
              .select('title, supplier_id')
              .eq('id', booking.listing_id)
              .maybeSingle();
            if (lt?.title?.trim()) listingTitle = lt.title.trim();
            if (typeof lt?.supplier_id === 'string' && lt.supplier_id.trim()) {
              listingSupplierId = lt.supplier_id.trim();
            }
          }
          const incrementalRefund =
            typeof booking.amount_paid === 'number' &&
            Number.isFinite(booking.amount_paid) &&
            remainingPaid != null
              ? Math.round((booking.amount_paid - remainingPaid) * 100) / 100
              : refundAmount;
          const notifyAmount =
            typeof incrementalRefund === 'number' && incrementalRefund > 0
              ? incrementalRefund
              : refundAmount;

          // Phase 1789: always notify — edge resolves auth email when guest_email blank (1788).
          if (supabaseUrl && serviceRoleKey) {
            try {
              // Phase 1859: log non-OK notify without failing refund truth.
              const res = await fetch(`${supabaseUrl}/functions/v1/notify-customer-booking`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${serviceRoleKey}`,
                  apikey: serviceRoleKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  customerEmail: guestEmail || 'resolve@guest.local',
                  customerName: booking.guest_name ?? undefined,
                  listingTitle,
                  bookingId: booking.id,
                  bookingNumber:
                    typeof booking.booking_number === 'number' ? booking.booking_number : undefined,
                  bookingDate: booking.booking_date ?? undefined,
                  guests: typeof booking.guests === 'number' ? booking.guests : undefined,
                  totalAmount: notifyAmount ?? undefined,
                  currency: currency || booking.currency || 'EUR',
                  emailKind: 'partial_refund_recorded',
                  publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL') ?? 'https://www.traverion.com',
                  idempotencyKey: `customer:partial_refund_recorded:${booking.id}:${event.id}`,
                }),
              });
              if (!res.ok) {
                console.error(
                  JSON.stringify({
                    source: 'stripe-webhook',
                    channel: 'customer',
                    emailKind: 'partial_refund_recorded',
                    eventId: event.id,
                    bookingId: booking.id,
                    status: res.status,
                    body: (await res.text()).slice(0, 400),
                  })
                );
              }
            } catch (emailErr) {
              console.error(
                JSON.stringify({
                  source: 'stripe-webhook',
                  eventId: event.id,
                  bookingId: booking.id,
                  emailError:
                    emailErr instanceof Error ? emailErr.message : 'partial refund traveler email failed',
                })
              );
            }
          }
          if (listingSupplierId && supabaseUrl && serviceRoleKey) {
            try {
              const res = await fetch(`${supabaseUrl}/functions/v1/notify-supplier-event`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${serviceRoleKey}`,
                  apikey: serviceRoleKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  supplierId: listingSupplierId,
                  eventType: 'partial_refund_recorded',
                  listingId: booking.listing_id ?? undefined,
                  listingTitle,
                  bookingId: booking.id,
                  bookingNumber:
                    typeof booking.booking_number === 'number' ? booking.booking_number : undefined,
                  bookingDate: booking.booking_date ?? undefined,
                  guests: typeof booking.guests === 'number' ? booking.guests : undefined,
                  guestName: booking.guest_name ?? undefined,
                  // Phase 1738: host mail must cite refund + remaining Collected figures.
                  refundAmount: notifyAmount ?? undefined,
                  amountPaidRemaining: remainingPaid ?? undefined,
                  currency: currency || booking.currency || 'EUR',
                  portalBaseUrl: Deno.env.get('PUBLIC_SITE_URL') ?? 'https://www.traverion.com',
                  idempotencyKey: `supplier:partial_refund_recorded:${booking.id}:${event.id}`,
                }),
              });
              if (!res.ok) {
                console.error(
                  JSON.stringify({
                    source: 'stripe-webhook',
                    channel: 'supplier',
                    eventType: 'partial_refund_recorded',
                    eventId: event.id,
                    bookingId: booking.id,
                    status: res.status,
                    body: (await res.text()).slice(0, 400),
                  })
                );
              }
            } catch (hostEmailErr) {
              console.error(
                JSON.stringify({
                  source: 'stripe-webhook',
                  eventId: event.id,
                  bookingId: booking.id,
                  emailError:
                    hostEmailErr instanceof Error
                      ? hostEmailErr.message
                      : 'partial refund host email failed',
                })
              );
            }
          }

          const partialRefundKey = String(
            charge.refunds?.data?.[0]?.metadata?.traverion_refund_key ?? ''
          ).trim();
          if (partialRefundKey) {
            await admin.rpc('mark_refund_instruction_submitted', {
              p_idempotency_key: partialRefundKey,
              p_stripe_refund_id: latestRefundId,
              p_stripe_status: 'succeeded',
            });
          }

          await markProcessed('processed');
          return json({
            success: true,
            eventId: event.id,
            bookingId: booking.id,
            status: 'partial_refund_recorded',
            fullyRefunded: false,
            amountRefunded: refundAmount,
            amountPaidRemaining: remainingPaid,
          });
        }

        // Full refund keeps original_amount_paid immutable. amount_paid becomes
        // net collected (zero). refunded_amount is the cumulative Stripe refund.
        const originalPaid =
          typeof (booking as { original_amount_paid?: number | null }).original_amount_paid === 'number'
            ? Number((booking as { original_amount_paid?: number | null }).original_amount_paid)
            : typeof refundAmount === 'number' && Number.isFinite(refundAmount)
              ? refundAmount
              : booking.amount_paid;
        const fullRefundUpdate: {
          payment_status: string;
          amount_paid: number;
          refunded_amount: number;
          original_amount_paid?: number;
        } = {
          payment_status: 'refunded',
          amount_paid: 0,
          refunded_amount:
            typeof originalPaid === 'number' && Number.isFinite(originalPaid) ? originalPaid : 0,
        };
        if (
          (booking as { original_amount_paid?: number | null }).original_amount_paid == null &&
          typeof originalPaid === 'number' &&
          Number.isFinite(originalPaid)
        ) {
          fullRefundUpdate.original_amount_paid = originalPaid;
        }
        const { data: refundedRows, error: refundErr } = await admin
          .from('bookings')
          .update(fullRefundUpdate)
          .eq('id', booking.id)
          .eq('payment_status', 'paid')
          .select('id');
        if (refundErr) throw new Error(refundErr.message);
        const flippedToRefunded = (refundedRows ?? []).length > 0;
        if (!flippedToRefunded) {
          // Concurrent charge.refunded may have won the paid→refunded race.
          const { data: again } = await admin
            .from('bookings')
            .select('payment_status')
            .eq('id', booking.id)
            .maybeSingle();
          if ((again?.payment_status ?? '').toLowerCase() !== 'refunded') {
            throw new Error('Full refund update matched no paid booking row');
          }
        }

        // A full compensation refund does not cancel the reservation or release seats.
        // Inventory releases only when the booking status is cancelled.
        // Always reverse earnings even when a concurrent event already flipped status
        // (idempotent RPC) so retries after partial failure cannot strand the ledger.
        const { error: reverseErr } = await admin.rpc('reverse_paid_booking_earnings', {
          p_booking_id: booking.id,
        });
        if (reverseErr) throw new Error(reverseErr.message);

        // Step 2.3: mark durable cancel-refund instructions succeeded (idempotent).
        await admin.rpc('mark_booking_refund_instructions_succeeded', {
          p_booking_id: booking.id,
          p_stripe_refund_id: latestRefundId,
        });

        if (flippedToRefunded) {
          // Notify traveler only after payment_status is actually refunded (not on partial).
          // Phase 1789: always notify — edge resolves auth email when guest_email blank (1788).
          const guestEmail = (booking.guest_email ?? '').trim().toLowerCase();
          let listingTitle = 'Your experience';
          let listingSupplierId: string | null = null;
          if (booking.listing_id) {
            const { data: lt } = await admin
              .from('listings')
              .select('title, supplier_id')
              .eq('id', booking.listing_id)
              .maybeSingle();
            if (lt?.title?.trim()) listingTitle = lt.title.trim();
            if (typeof lt?.supplier_id === 'string' && lt.supplier_id.trim()) {
              listingSupplierId = lt.supplier_id.trim();
            }
          }
          if (supabaseUrl && serviceRoleKey) {
            try {
              const res = await fetch(`${supabaseUrl}/functions/v1/notify-customer-booking`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${serviceRoleKey}`,
                  apikey: serviceRoleKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  customerEmail: guestEmail || 'resolve@guest.local',
                  customerName: booking.guest_name ?? undefined,
                  listingTitle,
                  bookingId: booking.id,
                  bookingNumber:
                    typeof booking.booking_number === 'number' ? booking.booking_number : undefined,
                  bookingDate: booking.booking_date ?? undefined,
                  guests: typeof booking.guests === 'number' ? booking.guests : undefined,
                  totalAmount:
                    typeof refundAmount === 'number'
                      ? refundAmount
                      : typeof booking.amount_paid === 'number'
                        ? booking.amount_paid
                        : undefined,
                  currency: currency || booking.currency || 'EUR',
                  emailKind: 'refund_completed',
                  publicSiteUrl: Deno.env.get('PUBLIC_SITE_URL') ?? 'https://www.traverion.com',
                  idempotencyKey: `customer:refund_completed:${booking.id}`,
                }),
              });
              if (!res.ok) {
                console.error(
                  JSON.stringify({
                    source: 'stripe-webhook',
                    channel: 'customer',
                    emailKind: 'refund_completed',
                    eventId: event.id,
                    bookingId: booking.id,
                    status: res.status,
                    body: (await res.text()).slice(0, 400),
                  })
                );
              }
            } catch (emailErr) {
              console.error(
                JSON.stringify({
                  source: 'stripe-webhook',
                  eventId: event.id,
                  bookingId: booking.id,
                  emailError: emailErr instanceof Error ? emailErr.message : 'refund email failed',
                })
              );
            }
          }
          // Phase 1733: host must learn Money reversed — traveler path alone was silent for partners.
          if (listingSupplierId && supabaseUrl && serviceRoleKey) {
            try {
              const res = await fetch(`${supabaseUrl}/functions/v1/notify-supplier-event`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${serviceRoleKey}`,
                  apikey: serviceRoleKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  supplierId: listingSupplierId,
                  eventType: 'refund_completed',
                  listingId: booking.listing_id ?? undefined,
                  listingTitle,
                  bookingId: booking.id,
                  bookingNumber:
                    typeof booking.booking_number === 'number' ? booking.booking_number : undefined,
                  bookingDate: booking.booking_date ?? undefined,
                  guests: typeof booking.guests === 'number' ? booking.guests : undefined,
                  guestName: booking.guest_name ?? undefined,
                  // Phase 1738: host mail cites cumulative Stripe refund (same as traveler).
                  refundAmount: typeof refundAmount === 'number' ? refundAmount : undefined,
                  currency: currency || booking.currency || 'EUR',
                  portalBaseUrl: Deno.env.get('PUBLIC_SITE_URL') ?? 'https://www.traverion.com',
                  idempotencyKey: `supplier:refund_completed:${booking.id}`,
                }),
              });
              if (!res.ok) {
                console.error(
                  JSON.stringify({
                    source: 'stripe-webhook',
                    channel: 'supplier',
                    eventType: 'refund_completed',
                    eventId: event.id,
                    bookingId: booking.id,
                    status: res.status,
                    body: (await res.text()).slice(0, 400),
                  })
                );
              }
            } catch (hostEmailErr) {
              console.error(
                JSON.stringify({
                  source: 'stripe-webhook',
                  eventId: event.id,
                  bookingId: booking.id,
                  emailError:
                    hostEmailErr instanceof Error ? hostEmailErr.message : 'host refund email failed',
                })
              );
            }
          }
        }
        await admin.from('booking_payment_events').insert({
          booking_id: booking.id,
          event_id: event.id,
          event_type: event.type,
          payment_intent_id: paymentIntentId,
          amount: refundAmount,
          currency,
          payload: event as unknown as Record<string, unknown>,
        });
        await captureFeeWithoutBlockingPayment(admin, booking.id, stripeSecret);
        await markProcessed('processed');
        return json({
          success: true,
          eventId: event.id,
          bookingId: booking.id,
          status: 'refunded',
          fullyRefunded: true,
        });
      }

      // Disputes / chargebacks — NOT refunds. Represent separately; block payouts while open/lost.
      if (
        event.type === 'charge.dispute.created' ||
        event.type === 'charge.dispute.updated' ||
        event.type === 'charge.dispute.closed' ||
        event.type === 'charge.dispute.funds_withdrawn' ||
        event.type === 'charge.dispute.funds_reinstated'
      ) {
        const dispute = event.data.object as Stripe.Dispute;
        let paymentIntentId =
          typeof dispute.payment_intent === 'string'
            ? dispute.payment_intent
            : dispute.payment_intent?.id ?? null;
        let bookingId: string | null = null;
        if (paymentIntentId) {
          const { data: byPi } = await admin
            .from('bookings')
            .select('id')
            .eq('payment_intent_id', paymentIntentId)
            .maybeSingle();
          bookingId = byPi?.id ?? null;
        }
        if (!bookingId) {
          const metaBookingId = String(dispute.metadata?.booking_id ?? '').trim();
          if (metaBookingId) bookingId = metaBookingId;
        }
        // Dispute events can arrive before checkout promotion writes payment_intent_id.
        // Charge and PaymentIntent metadata still identify the Traverion booking.
        let retrievedBookingHint = Boolean(String(dispute.metadata?.booking_id ?? '').trim());
        let retrieveFailed = false;
        if (!bookingId) {
          const chargeId =
            typeof dispute.charge === 'string' ? dispute.charge : dispute.charge?.id ?? null;
          if (chargeId) {
            try {
              const charge = await stripe.charges.retrieve(chargeId);
              if (!paymentIntentId) {
                paymentIntentId =
                  typeof charge.payment_intent === 'string'
                    ? charge.payment_intent
                    : charge.payment_intent?.id ?? null;
              }
              const chargeBookingId = String(charge.metadata?.booking_id ?? '').trim();
              if (chargeBookingId) {
                bookingId = chargeBookingId;
                retrievedBookingHint = true;
              }
            } catch {
              retrieveFailed = true;
            }
          }
        }
        if (!bookingId && paymentIntentId) {
          try {
            const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
            const intentBookingId = String(intent.metadata?.booking_id ?? '').trim();
            if (intentBookingId) {
              bookingId = intentBookingId;
              retrievedBookingHint = true;
            }
          } catch {
            retrieveFailed = true;
          }
        }
        if (bookingId) {
          const { data: bookingRow } = await admin
            .from('bookings')
            .select('id')
            .eq('id', bookingId)
            .maybeSingle();
          if (!bookingRow?.id) bookingId = null;
        }
        if (!bookingId && (retrievedBookingHint || retrieveFailed)) {
          await markProcessed('failed', 'dispute booking not matched yet');
          return json({ success: false, error: 'dispute booking not matched yet', eventId: event.id }, 503);
        }
        if (!bookingId) {
          await markProcessed('ignored', 'dispute_unmatched_unknown_charge');
          return json({ success: true, ignored: true, eventId: event.id, status: 'dispute_unmatched_unknown_charge' });
        }
        const { data: disputeResult, error: disputeErr } = await admin.rpc(
          'apply_booking_dispute_event',
          {
            p_booking_id: bookingId,
            p_stripe_event_id: event.id,
            p_stripe_dispute_id: dispute.id,
            p_event_type: event.type,
            p_status: dispute.status,
            p_amount_minor: typeof dispute.amount === 'number' ? dispute.amount : null,
            p_currency: typeof dispute.currency === 'string' ? dispute.currency.toUpperCase() : null,
            p_reason: typeof dispute.reason === 'string' ? dispute.reason : null,
            p_payload: event as unknown as Record<string, unknown>,
          }
        );
        if (disputeErr) throw new Error(disputeErr.message);
        if (bookingId) {
          await admin.from('booking_payment_events').insert({
            booking_id: bookingId,
            event_id: event.id,
            event_type: event.type,
            payment_intent_id: paymentIntentId,
            amount:
              typeof dispute.amount === 'number' ? dispute.amount / 100 : null,
            currency: typeof dispute.currency === 'string' ? dispute.currency.toUpperCase() : null,
            payload: event as unknown as Record<string, unknown>,
          });
          await captureFeeWithoutBlockingPayment(admin, bookingId, stripeSecret);
        }
        await markProcessed('processed');
        return json({
          success: true,
          eventId: event.id,
          bookingId,
          status: 'dispute_recorded',
          dispute: disputeResult,
        });
      }

      if (event.type === 'account.application.deauthorized') {
        const accountId = String(event.account ?? '').trim();
        if (!accountId) {
          await markProcessed('ignored', 'account.application.deauthorized without account');
          return json({ success: true, ignored: true, eventId: event.id });
        }
        const { data: supplierRows, error: deauthErr } = await admin
          .from('supplier_profiles')
          .select('id, stripe_connected_account_id, connect_legacy_account_id, connect_disabled_reason, archived_at')
          .or(`stripe_connected_account_id.eq.${accountId},connect_legacy_account_id.eq.${accountId}`)
          .order('archived_at', { ascending: true, nullsFirst: true })
          .limit(5);
        const supplier = (supplierRows ?? []).find((row) => !row.archived_at) ?? supplierRows?.[0] ?? null;
        if (deauthErr) throw new Error(deauthErr.message);
        if (!supplier) {
          await markProcessed('processed', 'unknown_connect_account');
          return json({ success: true, eventId: event.id, status: 'unknown_connect_account' });
        }
        const eventIso = typeof event.created === 'number' && event.created > 0
          ? new Date(event.created * 1000).toISOString()
          : new Date().toISOString();
        await admin
          .from('supplier_profiles')
          .update({
            connect_payouts_enabled: false,
            connect_onboarding_status: 'restricted',
            connect_disabled_reason: supplier.connect_disabled_reason === 'account_closed'
              ? 'account_closed'
              : 'application_deauthorized',
            stripe_transfers_status: 'inactive',
            connect_last_synced_at: eventIso,
            updated_at: eventIso,
          })
          .eq('id', supplier.id);
        await admin.from('supplier_payout_reconciliation_events').insert({
          supplier_id: supplier.id,
          event_type: 'account.application.deauthorized',
          severity: 'warn',
          payload: { account_id: accountId, stripe_event_id: event.id },
        });
        await markProcessed('processed', 'connect_application_deauthorized');
        return json({ success: true, eventId: event.id, supplierId: supplier.id, status: 'connect_application_deauthorized' });
      }

      // Connect verification. v1 account.updated remains the Express snapshot path.
      // Accounts v2 thin events only identify the account; status is retrieved.
      if (event.type === 'account.updated' || event.type === 'capability.updated' || isAccountsV2LifecycleEvent(event.type)) {
        const snapshotAccount =
          event.type === 'account.updated' ? (event.data.object as Stripe.Account) : null;
        const capabilityAccountId =
          event.type === 'capability.updated'
            ? String((event.data.object as { account?: string | null }).account ?? event.account ?? '').trim()
            : '';
        const accountId =
          event.type === 'account.updated'
            ? snapshotAccount?.id ?? ''
            : event.type === 'capability.updated'
              ? capabilityAccountId
              : v2AccountIdFromThinEvent(event as { related_object?: { id?: string; url?: string }; account?: string }) ?? '';
        if (!accountId) {
          await markProcessed('ignored', `${event.type} without a connected account id`);
          return json({ success: true, ignored: true, eventId: event.id, status: 'unknown_connect_account' });
        }
        const { data: supplierRows, error: supplierErr } = await admin
          .from('supplier_profiles')
          .select('id, verification_status, connect_account_livemode, connect_account_type, connect_last_synced_at, connect_disabled_reason, stripe_connected_account_id, connect_legacy_account_id, archived_at')
          .or(`stripe_connected_account_id.eq.${accountId},connect_legacy_account_id.eq.${accountId}`)
          .order('archived_at', { ascending: true, nullsFirst: true })
          .limit(5);
        const supplier = (supplierRows ?? []).find((row) => !row.archived_at) ?? supplierRows?.[0] ?? null;
        if (supplierErr) throw new Error(supplierErr.message);

        // Accounts v2 closure is authoritative from the thin event and the
        // stored account id. A failed or missing v1 retrieve must not skip it.
        if (event.type === 'v2.core.account.closed') {
          const closure = v2ClosureDecision({
            supplierId: supplier?.id ?? null,
            supplierLivemode: supplier?.connect_account_livemode ?? null,
            eventLivemode: event.livemode === true,
          });
          if (closure.action === 'ignore' || !supplier) {
            await markProcessed('processed', closure.reason);
            return json({ success: true, eventId: event.id, status: closure.reason });
          }
          const created = event.created as unknown;
          const createdMs = typeof created === 'number' && created > 0
            ? created * 1000
            : typeof created === 'string'
              ? Date.parse(created)
              : Number.NaN;
          const eventIso = Number.isFinite(createdMs) ? new Date(createdMs).toISOString() : new Date().toISOString();
          const { data: priorAudit, error: priorAuditErr } = await admin
            .from('supplier_payout_reconciliation_events')
            .select('id')
            .eq('supplier_id', supplier.id)
            .eq('event_type', 'v2.core.account.closed')
            .filter('payload->>stripe_event_id', 'eq', event.id)
            .limit(1);
          if (priorAuditErr) throw new Error(priorAuditErr.message);
          if (!priorAudit?.length) {
            const { error: auditErr } = await admin.from('supplier_payout_reconciliation_events').insert({
              supplier_id: supplier.id,
              event_type: 'v2.core.account.closed',
              severity: 'warn',
              payload: {
                account_id: accountId,
                connect_disabled_reason: 'account_closed',
                connect_payouts_enabled: false,
                stripe_event_id: event.id,
                verification_status: supplier.verification_status ?? null,
              },
            });
            if (auditErr) throw new Error(auditErr.message);
          }
          const { error: closedErr } = await admin
            .from('supplier_profiles')
            .update(closedConnectPatch(eventIso))
            .eq('id', supplier.id);
          if (closedErr) throw new Error(closedErr.message);
          await markProcessed('processed', 'v2 account closed');
          return json({ success: true, eventId: event.id, supplierId: supplier.id, status: 'connect_account_closed' });
        }

        if (supplier?.connect_disabled_reason === 'account_closed') {
          await markProcessed('processed', 'closed_account_retained');
          return json({ success: true, eventId: event.id, supplierId: supplier.id, status: 'closed_account_retained' });
        }

        const expressSnapshot = snapshotAccount?.type === 'express';
        let account = snapshotAccount;
        if (!expressSnapshot) {
          try {
            account = await stripe.accounts.retrieve(accountId);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (/no such account|resource_missing|does not exist|does not have access to account/i.test(message)) {
              if (supplier?.id) {
                await admin
                  .from('supplier_profiles')
                  .update({
                    connect_last_sync_error: message.slice(0, 240),
                    connect_disabled_reason:
                      supplier.connect_disabled_reason === 'account_closed' ? 'account_closed' : 'sync_failed',
                    updated_at: new Date().toISOString(),
                  })
                  .eq('id', supplier.id);
                await markProcessed('processed', 'connect_sync_failed');
                return json({ success: true, eventId: event.id, supplierId: supplier.id, status: 'connect_sync_failed' });
              }
              await markProcessed('processed', 'unknown_connect_account');
              return json({ success: true, eventId: event.id, status: 'unknown_connect_account' });
            }
            throw new Error(message);
          }
        }
        if (!account) throw new Error('Connected account could not be retrieved');

        const metadataSupplierId = (account.metadata?.traverion_supplier_id ?? '').trim() || null;
        const link = connectAccountLinkDecision({
          supplierId: supplier?.id ?? null,
          supplierLivemode: supplier?.connect_account_livemode ?? null,
          eventLivemode: event.livemode === true,
          metadataSupplierId,
          accountType: (account.type as string | null) ?? supplier?.connect_account_type ?? null,
        });
        if (link.action === 'ignore') {
          await markProcessed('processed', link.reason);
          return json({ success: true, eventId: event.id, status: link.reason });
        }

        let mirror = mirrorConnectAccount(account as Parameters<typeof mirrorConnectAccount>[0]);
        let stripeTransfersStatus: string | null = null;
        const v2Native =
          account.metadata?.traverion_account_api === 'v2' || (account.type as string | null) === 'none';
        if (v2Native) {
          const include = V2_RETRIEVE_INCLUDE.map((item) => `include=${encodeURIComponent(item)}`).join('&');
          const response = await fetch(`https://api.stripe.com/v2/core/accounts/${accountId}?${include}`, {
            headers: {
              Authorization: `Bearer ${stripeSecret}`,
              'Stripe-Version': ACCOUNTS_V2_STRIPE_VERSION,
            },
          });
          const payload = (await response.json()) as V2AccountSnapshot & { error?: { message?: string }; closed?: boolean };
          if (!response.ok) {
            throw new Error(payload.error?.message || 'Accounts v2 retrieve failed');
          }
          const v2Owner = (payload.metadata?.traverion_supplier_id ?? '').trim() || null;
          const v2Link = connectAccountLinkDecision({
            supplierId: supplier?.id ?? null,
            supplierLivemode: supplier?.connect_account_livemode ?? null,
            eventLivemode: event.livemode === true,
            metadataSupplierId: v2Owner ?? metadataSupplierId,
            accountType: 'custom',
          });
          if (v2Link.action === 'ignore') {
            await markProcessed('processed', v2Link.reason);
            return json({ success: true, eventId: event.id, status: v2Link.reason });
          }
          if (typeof payload.livemode === 'boolean' && payload.livemode !== (event.livemode === true)) {
            await markProcessed('processed', 'retrieved_livemode_mismatch');
            return json({ success: true, eventId: event.id, status: 'retrieved_livemode_mismatch' });
          }
          stripeTransfersStatus = payload.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? 'missing';
          mirror = applyAuthoritativeV2Status(mirror, payload);
          mirror = { ...mirror, stripe_transfers_status: stripeTransfersStatus };
          mirror = mirrorRetainsClosedAccount(supplier?.connect_disabled_reason, mirror);
        }
        if (mirror.connect_account_livemode == null && typeof supplier?.connect_account_livemode === 'boolean') {
          mirror = { ...mirror, connect_account_livemode: supplier.connect_account_livemode };
        }
        const eventIso = typeof event.created === 'number' && event.created > 0
          ? new Date(event.created * 1000).toISOString()
          : new Date().toISOString();
        const { data: savedMirror, error: updErr } = await admin
          .from('supplier_profiles')
          .update({ ...mirror, connect_last_synced_at: eventIso, connect_last_sync_error: null, updated_at: eventIso })
          .eq('id', supplier!.id)
          .or(`connect_last_synced_at.is.null,connect_last_synced_at.lte."${eventIso}"`)
          .select('id')
          .maybeSingle();
        if (updErr) throw new Error(updErr.message);
        if (!savedMirror) {
          await markProcessed('processed', 'stale_connect_event');
          return json({ success: true, eventId: event.id, status: 'stale_connect_event' });
        }
        const bankLast4 = await readStripeBankLast4(stripe, accountId);
        if (bankLast4) {
          await admin
            .from('supplier_profiles')
            .update({ payout_iban_last4: bankLast4, updated_at: eventIso })
            .eq('id', supplier!.id);
        }
        const dueNow = [
          ...(Array.isArray(mirror.connect_requirements_currently_due) ? mirror.connect_requirements_currently_due : []),
          ...(Array.isArray(mirror.connect_requirements_past_due) ? mirror.connect_requirements_past_due : []),
        ].map((item) => String(item)).filter((item) => item && !/pending_verification/i.test(item));
        await admin
          .from('supplier_onboarding_jobs')
          .update({
            ...(dueNow.length === 0 ? { status: 'waiting', locked_at: null, last_error: null } : {}),
            next_attempt_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('supplier_id', supplier!.id)
          .in('status', dueNow.length === 0
            ? ['queued', 'retry', 'waiting', 'action_required']
            : ['queued', 'retry', 'waiting']);
        await admin.from('supplier_payout_reconciliation_events').insert({
          supplier_id: supplier!.id,
          event_type: event.type === 'account.updated' ? 'connect.account.updated' : event.type,
          severity: 'info',
          payload: {
            account_id: accountId,
            connect_onboarding_status: mirror.connect_onboarding_status,
            connect_payouts_enabled: mirror.connect_payouts_enabled,
            stripe_transfers_status: stripeTransfersStatus,
            requirement_count:
              mirror.connect_requirements_currently_due.length + mirror.connect_requirements_past_due.length,
            stripe_event_id: event.id,
          },
        });
        await markProcessed('processed');
        // Stripe requirement lists stay on the admin record. They do not email the supplier
        // or reopen a submitted application. Staff request-changes is the only correction notice.
        const payoutsOn = mirror.connect_payouts_enabled === true;
        const liveAccount = mirror.connect_account_livemode === true;
        const businessVerified = String(supplier?.verification_status ?? '').toLowerCase() === 'verified';
        if (payoutsOn && liveAccount && businessVerified) {
          try {
            const { data: gateRows } = await admin
              .from('commercial_runtime_config')
              .select('key, value_int')
              .in('key', ['payout_execution_enabled', 'stripe_connect_transfers_enabled']);
            const gateOn = (key: string) =>
              (gateRows ?? []).some((row) => row.key === key && row.value_int === 1);
            const notify = payoutReadyNoticeAllowed({
              transfersActive: true,
              livemode: true,
              payoutExecutionEnabled: gateOn('payout_execution_enabled'),
              connectTransfersEnabled: gateOn('stripe_connect_transfers_enabled'),
            });
            if (notify && supabaseUrl && serviceRoleKey) {
              await fetch(`${supabaseUrl}/functions/v1/notify-supplier-event`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${serviceRoleKey}`,
                  apikey: serviceRoleKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  supplierId: supplier!.id,
                  eventType: 'payout_ready',
                  idempotencyKey: `supplier:payout_ready:${supplier!.id}`,
                }),
              });
            }
          } catch (noticeErr) {
            console.error(
              JSON.stringify({
                source: 'stripe-webhook',
                eventId: event.id,
                supplierId: supplier!.id,
                noticeError: noticeErr instanceof Error ? noticeErr.message : 'payout ready notice failed',
              })
            );
          }
        }
        return json({
          success: true,
          eventId: event.id,
          supplierId: supplier!.id,
          status: 'connect_account_mirrored',
          onboarding_status: mirror.connect_onboarding_status,
        });
      }

      // SCAT transfer lifecycle (TEST). Transfer success ≠ bank payout.
      if (
        event.type === 'transfer.created' ||
        event.type === 'transfer.updated' ||
        event.type === 'transfer.reversed'
      ) {
        const transfer = event.data.object as Stripe.Transfer;
        const { data: attempt } = await admin
          .from('supplier_transfer_attempts')
          .select('id, payout_period_id, supplier_id, status')
          .eq('stripe_transfer_id', transfer.id)
          .maybeSingle();
        if (!attempt?.id) {
          await markProcessed('processed', `${event.type} unmatched transfer`);
          return json({ success: true, eventId: event.id, status: 'unmatched_transfer' });
        }
        if (event.type === 'transfer.reversed') {
          await admin
            .from('supplier_transfer_attempts')
            .update({
              status: 'reversed',
              updated_at: new Date().toISOString(),
              error_code: 'transfer_reversed',
              error_message: 'Stripe transfer.reversed',
            })
            .eq('id', attempt.id);
          await admin
            .from('supplier_payout_periods')
            .update({ connect_lifecycle: 'reversed' })
            .eq('id', attempt.payout_period_id);

          // P4: confirm queued/pending reversal attempts for this transfer (idempotent).
          const reversalObj = transfer as Stripe.Transfer & {
            reversals?: { data?: Array<{ id: string; amount?: number }> };
          };
          const revList = reversalObj.reversals?.data ?? [];
          const { data: pendingRevs } = await admin
            .from('supplier_transfer_reversal_attempts')
            .select('id, amount_minor, stripe_reversal_id, status')
            .eq('transfer_attempt_id', attempt.id)
            .in('status', ['queued', 'pending', 'succeeded']);
          for (const pr of pendingRevs ?? []) {
            if (pr.status === 'succeeded' && pr.stripe_reversal_id) continue;
            const match =
              revList.find((r) => r.id === pr.stripe_reversal_id) ||
              revList.find((r) => Number(r.amount) === Number(pr.amount_minor)) ||
              revList[0];
            if (!match?.id) continue;
            await admin.rpc('confirm_connect_transfer_reversal', {
              p_reversal_attempt_id: pr.id,
              p_stripe_reversal_id: match.id,
              p_amount_minor: Number(match.amount ?? pr.amount_minor),
              p_outcome: 'succeeded',
            });
          }
        } else if (attempt.status !== 'transfer_completed' && attempt.status !== 'reversed') {
          await admin
            .from('supplier_transfer_attempts')
            .update({
              status: 'transfer_completed',
              transferred_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              stripe_balance_transaction_id:
                typeof transfer.balance_transaction === 'string'
                  ? transfer.balance_transaction
                  : transfer.balance_transaction?.id ?? null,
            })
            .eq('id', attempt.id);
          await admin
            .from('supplier_payout_periods')
            .update({
              connect_lifecycle: 'transfer_completed',
              latest_transfer_attempt_id: attempt.id,
            })
            .eq('id', attempt.payout_period_id);
        }
        await admin.from('supplier_payout_reconciliation_events').insert({
          supplier_id: attempt.supplier_id,
          payout_period_id: attempt.payout_period_id,
          transfer_attempt_id: attempt.id,
          event_type: event.type,
          severity: event.type === 'transfer.reversed' ? 'warn' : 'info',
          payload: { stripe_transfer_id: transfer.id, stripe_event_id: event.id },
        });
        await markProcessed('processed');
        return json({ success: true, eventId: event.id, transferAttemptId: attempt.id, eventType: event.type });
      }

      // Connected-account bank payout lifecycle (distinct from Transfer).
      if (
        event.type === 'payout.created' ||
        event.type === 'payout.paid' ||
        event.type === 'payout.failed' ||
        event.type === 'payout.canceled' ||
        event.type === 'payout.updated'
      ) {
        const payout = event.data.object as Stripe.Payout;
        const { data: bankAttempt } = await admin
          .from('supplier_bank_payout_attempts')
          .select('id, payout_period_id, supplier_id, status')
          .eq('stripe_payout_id', payout.id)
          .maybeSingle();
        // Also match by metadata if we created the payout with period id
        let attempt = bankAttempt;
        if (!attempt?.id && payout.metadata?.traverion_bank_payout_attempt_id) {
          const { data: byMeta } = await admin
            .from('supplier_bank_payout_attempts')
            .select('id, payout_period_id, supplier_id, status')
            .eq('id', payout.metadata.traverion_bank_payout_attempt_id)
            .maybeSingle();
          attempt = byMeta;
        }
        if (!attempt?.id) {
          const connectedAccount = String(event.account ?? '').trim();
          if (connectedAccount && payout.id) {
            try {
              const retrieved = await stripe.payouts.retrieve(payout.id, { stripeAccount: connectedAccount });
              const metaAttempt = String(retrieved.metadata?.traverion_bank_payout_attempt_id ?? '').trim();
              if (metaAttempt) {
                const { data: byRetrieve } = await admin
                  .from('supplier_bank_payout_attempts')
                  .select('id, payout_period_id, supplier_id, status')
                  .eq('id', metaAttempt)
                  .maybeSingle();
                attempt = byRetrieve;
              }
              if (!attempt?.id) {
                const { data: byPayout } = await admin
                  .from('supplier_bank_payout_attempts')
                  .select('id, payout_period_id, supplier_id, status')
                  .eq('stripe_payout_id', retrieved.id)
                  .maybeSingle();
                attempt = byPayout;
              }
            } catch {
              /* Retrieve reconciliation stays best-effort; unmatched events remain visible. */
            }
          }
        }
        if (!attempt?.id) {
          await markProcessed('processed', `${event.type} unmatched payout`);
          return json({ success: true, eventId: event.id, status: 'unmatched_payout' });
        }
        const statusMap: Record<string, string> = {
          'payout.created': 'pending',
          'payout.updated': payout.status === 'in_transit' ? 'in_transit' : payout.status === 'paid' ? 'paid' : payout.status === 'failed' ? 'failed' : payout.status === 'canceled' ? 'canceled' : 'pending',
          'payout.paid': 'paid',
          'payout.failed': 'failed',
          'payout.canceled': 'canceled',
        };
        const nextStatus = statusMap[event.type] ?? 'unknown';
        await admin
          .from('supplier_bank_payout_attempts')
          .update({
            status: nextStatus,
            stripe_payout_id: payout.id,
            stripe_balance_transaction_id:
              typeof payout.balance_transaction === 'string'
                ? payout.balance_transaction
                : payout.balance_transaction?.id ?? null,
            arrival_date: payout.arrival_date
              ? new Date(payout.arrival_date * 1000).toISOString().slice(0, 10)
              : null,
            failure_code: payout.failure_code ?? null,
            failure_message: payout.failure_message ?? null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', attempt.id);
        const lifecycle =
          nextStatus === 'paid'
            ? 'bank_payout_paid'
            : nextStatus === 'failed' || nextStatus === 'canceled'
              ? 'bank_payout_failed'
              : 'bank_payout_pending';
        if (nextStatus === 'paid') {
          // P4: bank confirmation is the only Connect path that marks period + items paid.
          const marked = await admin.rpc('mark_payout_period_bank_paid', {
            p_period_id: attempt.payout_period_id,
            p_payment_reference: payout.id,
            p_paid_at: new Date().toISOString(),
          });
          const markedResult = marked.data as { ok?: boolean; error?: string } | null;
          if (markedResult?.ok === true && markedResult.error !== 'zero_settlement_no_money') {
            await admin
              .from('supplier_payout_periods')
              .update({
                connect_lifecycle: 'bank_payout_paid',
                latest_bank_payout_attempt_id: attempt.id,
              })
              .eq('id', attempt.payout_period_id)
              .neq('status', 'settled_zero');
          }
        } else {
          await admin
            .from('supplier_payout_periods')
            .update({
              connect_lifecycle: lifecycle,
              latest_bank_payout_attempt_id: attempt.id,
            })
            .eq('id', attempt.payout_period_id);
        }
        await admin.from('supplier_payout_reconciliation_events').insert({
          supplier_id: attempt.supplier_id,
          payout_period_id: attempt.payout_period_id,
          bank_payout_attempt_id: attempt.id,
          event_type: event.type,
          severity: nextStatus === 'failed' ? 'error' : 'info',
          payload: { stripe_payout_id: payout.id, stripe_event_id: event.id, status: nextStatus },
        });
        await markProcessed('processed');
        return json({ success: true, eventId: event.id, bankPayoutAttemptId: attempt.id, eventType: event.type });
      }

      await markProcessed('ignored', `Unhandled event type: ${event.type}`);
      return json({ success: true, ignored: true, eventType: event.type });
    } catch (e) {
      const msg = (e instanceof Error ? e.message : 'Unknown processing error').replace(
        /sk_(?:test|live)_[A-Za-z0-9*]+/g,
        '[redacted]'
      );
      console.error(
        JSON.stringify({
          source: 'stripe-webhook',
          eventId: event.id,
          eventType: event.type,
          error: msg,
        })
      );
      await markProcessed('failed', msg);
      return json({ success: false, error: msg }, 500);
    }
  } catch (e) {
    return json({ success: false, error: e instanceof Error ? e.message : 'Unknown error' }, 500);
  }
});
