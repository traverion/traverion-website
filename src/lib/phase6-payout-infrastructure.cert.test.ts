import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifySupplierFinancialReadiness } from './supplier-financial-readiness';
import { pendingEligibilityReason, tourCompletionIsOutstanding } from './tour-completion-ops';
import { connectPayoutPresentationStatus } from './connect-payout-status';
const liveExecutor = readFileSync(
  resolve(__dirname, '../../supabase/functions/_shared/live-supplier-transfer-executor.ts'),
  'utf8'
);

const root = resolve(__dirname, '../..');
const mig = readFileSync(resolve(root, 'supabase/migrations/353_phase6_payout_infrastructure.sql'), 'utf8');
const mig354 = readFileSync(resolve(root, 'supabase/migrations/354_phase6_transfers_must_be_active.sql'), 'utf8');
const mig355 = readFileSync(resolve(root, 'supabase/migrations/355_phase6_refund_reversal_queue.sql'), 'utf8');
const mig356 = readFileSync(resolve(root, 'supabase/migrations/356_phase6_payable_identity_hardening.sql'), 'utf8');
const mig357 = readFileSync(resolve(root, 'supabase/migrations/357_phase6_recovery_hold_release.sql'), 'utf8');
const mig358 = readFileSync(resolve(root, 'supabase/migrations/358_phase6_tour_completion_eligibility.sql'), 'utf8');
const mig359 = readFileSync(resolve(root, 'supabase/migrations/359_phase6e_payout_certification.sql'), 'utf8');
const mig360 = readFileSync(resolve(root, 'supabase/migrations/360_phase6f_reserve_configuration.sql'), 'utf8');
const mig361 = readFileSync(resolve(root, 'supabase/migrations/361_phase6g_webhook_pilot_readiness.sql'), 'utf8');
const commercialPanel = readFileSync(resolve(root, 'src/components/admin/AdminCommercialPanel.tsx'), 'utf8');
const adminFn = readFileSync(resolve(root, 'supabase/functions/admin-supplier-verification/index.ts'), 'utf8');
const connectSync = readFileSync(resolve(root, 'supabase/functions/sync-connect-accounts/index.ts'), 'utf8');
const onboarding = readFileSync(resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'), 'utf8');
const reminders = readFileSync(resolve(root, 'supabase/functions/send-booking-reminders/index.ts'), 'utf8');
const supplierNotify = readFileSync(resolve(root, 'supabase/functions/notify-supplier-event/index.ts'), 'utf8');
const incomePage = readFileSync(resolve(root, 'src/pages/supplier/SupplierEarnings.tsx'), 'utf8');
const dashboard = readFileSync(resolve(root, 'src/pages/supplier/SupplierDashboard.tsx'), 'utf8');
const payoutWorkspace = readFileSync(resolve(root, 'src/components/admin/AdminPayoutWorkspace.tsx'), 'utf8');
const config = readFileSync(resolve(root, 'supabase/config.toml'), 'utf8');
const reversal = readFileSync(resolve(root, 'supabase/functions/execute-supplier-transfer-reversals/index.ts'), 'utf8');
const transfers = readFileSync(resolve(root, 'supabase/functions/execute-supplier-transfers/index.ts'), 'utf8');
const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');

describe('Phase 6 payout infrastructure', () => {
  it('lets the reversal cron reach in-function secret auth', () => {
    expect(config).toContain('[functions.execute-supplier-transfer-reversals]');
    expect(config).toMatch(/\[functions\.execute-supplier-transfer-reversals\][\s\S]*verify_jwt = false/);
    expect(reversal).toContain('cronSecretAuthorized');
    expect(reversal).toContain('Unauthorized');
  });

  it('keeps live transfer execution blocked', () => {
    expect(liveExecutor).toContain('export const LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED = false');
    expect(transfers).toContain('LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED');
  });

  it('requires approval and an authoritative payable Connect account', () => {
    expect(mig).toContain('approve_supplier_payout_period');
    expect(mig).toContain('period_not_approved');
    expect(mig).toContain('supplier_payable_connect_account');
    expect(mig).toContain("lower(p.status) = 'approved'");
    expect(mig).toContain('connect_account_closed');
    expect(mig354).toContain("coalesce(v_profile.stripe_transfers_status, '') <> 'active'");
    expect(mig354).toContain("coalesce(s.stripe_transfers_status, '') = 'active'");
    expect(mig356).toContain('supplier_archived');
    expect(mig356).toContain('supplier_suspended');
    expect(mig356).toContain('connect_application_deauthorized');
    expect(mig356).toContain('supplier_payable_connect_account(s.id)');
    expect(transfers).toContain('connected_account_mismatch');
  });

  it('does not treat a Stripe reversal as recovered money', () => {
    expect(mig).toContain('Recovery is not settled until connected balance is checked');
    expect(mig).toContain('record_recovery_balance_check');
    expect(reversal).toContain('record_recovery_balance_check');
    expect(reversal).toContain('recovery remains outstanding');
    expect(mig355).toContain('queue_connect_transfer_reversal_for_booking');
    expect(mig355).toContain('booking_has_connect_transfer');
    expect(transfers).toContain('mark_payout_period_bank_paid');
    expect(transfers).toContain('reconcilePendingBankPayouts');
    expect(transfers).toContain('retryFailedBankPayouts');
    expect(mig357).toContain("recovery-balance:%");
    expect(mig357).toContain('release_recovered_negative_balance_holds');
    expect(payoutWorkspace).toContain('Transfer reversals');
  });

  it('handles Connect deauthorization and never auto-completes tours', () => {
    expect(webhook).toContain('account.application.deauthorized');
    expect(mig).toContain('list_overdue_tour_completions');
    expect(mig).not.toContain("service_fulfillment_status = 'completed'");
  });

  it('never labels Traverion approval as financially ready', () => {
    const readiness = classifySupplierFinancialReadiness({
      verification_status: 'verified',
      connect_onboarding_status: 'pending',
      connect_payouts_enabled: false,
    });
    expect(readiness.traverionApplicationApproved).toBe(true);
    expect(readiness.financiallyReady).toBe(false);
    expect(readiness.partnerHeadline).toMatch(/Stripe/i);
  });

  it('keeps tour earnings pending until completion is attested', () => {
    expect(
      tourCompletionIsOutstanding({
        paymentStatus: 'paid',
        bookingStatus: 'confirmed',
        fulfillmentStatus: 'scheduled',
        departureStarted: true,
      })
    ).toBe(true);
    expect(
      pendingEligibilityReason({
        status: 'pending',
        isTour: true,
        fulfillmentStatus: 'scheduled',
      })
    ).toMatch(/does not release earnings/);
    expect(mig358).toContain('Unattested tours stay pending with null completion clocks');
    expect(mig358).toContain('item_eligible_at');
    expect(mig358).toContain('Duration alone never completes a tour');
    expect(reminders).toContain('tour_outcome_reminder');
    expect(reminders).toContain('list_overdue_tour_completions');
    expect(supplierNotify).toContain('tour_outcome_reminder');
    expect(incomePage).toContain('eligibleAt: selectedEarning.eligibleAt');
    expect(incomePage).toContain('isTour: selectedEarning.isTour');
    expect(dashboard).toContain('Tour completion overdue');
  });

  it('keeps the live payout pilot disabled and single-use', () => {
    expect(mig359).toContain('live_payout_pilot_execution_enabled');
    expect(mig359).toContain("'authorized', 'consumed', 'expired', 'disabled'");
    expect(mig359).toContain('live_payout_pilot_allows_transfer');
    expect(mig359).toContain('consume_live_payout_pilot');
    expect(mig359).toContain('disable_live_payout_pilot');
    expect(transfers).toContain('live_payout_pilot_allows_transfer');
    expect(liveExecutor).toContain('export const LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED = false');
  });

  it('persists Stripe-reported transfer status and recovers unmatched payouts by retrieve', () => {
    expect(onboarding).toContain("action === 'inspect_readiness'");
    expect(onboarding).toContain('livemode: v2.livemode === true');
    expect(onboarding).toContain('applyAuthoritativeV2Status(mirror, v2)');
    expect(webhook).toContain("event.type === 'capability.updated'");
    expect(webhook).toContain('stripe.payouts.retrieve');
    expect(webhook).toContain('dispute booking not matched yet');
    expect(webhook).toContain('charge.metadata?.booking_id');
    expect(connectSync).toContain('v2StripeTransfersStatus');
    expect(connectSync).toContain('Never fabricates');
    expect(mig359).toContain('collect the same supplier amount twice');
  });

  it('keeps conservative external reserves and scopes zero reserves to the live pilot', () => {
    expect(mig360).toContain('live_payout_pilot_refund_reserve_minor');
    expect(mig360).toContain('live_payout_pilot_operating_reserve_minor');
    expect(mig360).toContain('platform_refund_reserve_minor');
    expect(mig360).toContain('50000');
    expect(mig360).toContain('100000');
    expect(mig360).toContain('outstanding_obligations_minor');
    expect(mig360).toContain('least(v_transferable, v_available)');
    expect(transfers).toContain("stripeMoney.mode === 'live' ? 'live_pilot' : 'default'");
    expect(transfers).toContain('p_exclude_payout_period_id');
    expect(commercialPanel).toContain('Actual transferable balance');
    expect(commercialPanel).toContain('Save reserve configuration');
    expect(adminFn).toContain("body.action === 'platform_reserve_config_set'");
    expect(adminFn).toContain("body.action === 'platform_liquidity_status'");
    expect(onboarding).toContain("action === 'inspect_webhook_coverage'");
    expect(liveExecutor).toContain('export const LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED = false');
  });

  it('covers destination-correct webhooks and restricted off-cycle pilot prepare', () => {
    expect(mig361).toContain('below_minimum_payout');
    expect(mig361).toContain('pilot_supplier_not_authorized');
    expect(mig361).toContain('supplier_payable_connect_account');
    expect(onboarding).toContain("action === 'update_webhook_coverage'");
    expect(onboarding).toContain('CONNECT_WEBHOOK_EVENTS');
    expect(readFileSync(resolve(root, 'supabase/functions/_shared/stripe-webhook-coverage.ts'), 'utf8')).toContain('capability.updated');
    expect(readFileSync(resolve(root, 'supabase/functions/_shared/stripe-webhook-coverage.ts'), 'utf8')).toContain('payout.canceled');
    expect(adminFn).toContain("body.action === 'payout_readiness_status'");
    expect(adminFn).toContain("eq('company_legal_name', 'EM Global Oy')");
    expect(adminFn).toContain("eq('stripe_transfers_status', 'active')");
    expect(commercialPanel).toContain('Payout readiness');
    expect(commercialPanel).toContain('Webhook health');
    expect(commercialPanel).toContain('Minimum payout requirement');
    expect(commercialPanel).toContain('Available Stripe balance');
    expect(commercialPanel).toContain('Transferable balance');
    expect(commercialPanel).toContain('Outstanding obligations');
    expect(webhook).toContain('dispute_unmatched_unknown_charge');
    expect(webhook).toContain("event.type === 'capability.updated'");
    expect(webhook).toContain("event.type === 'payout.canceled'");
    expect(liveExecutor).toContain('export const LIVE_SUPPLIER_TRANSFER_EXECUTION_APPROVED = false');
  });

  it('does not call a prepared or transferred payout Paid', () => {
    expect(connectPayoutPresentationStatus({ periodStatus: 'ready' })).toBe('Prepared');
    expect(connectPayoutPresentationStatus({ periodStatus: 'approved' })).toBe('Approved — awaiting transfer');
    expect(
      connectPayoutPresentationStatus({
        periodStatus: 'processing',
        connectLifecycle: 'transfer_completed',
      })
    ).toBe('Sent to payout account');
  });
});
