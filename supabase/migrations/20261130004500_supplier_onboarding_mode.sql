-- Public onboarding stays off. 0 = pilot, 1 = public.
-- This row does not enable live account creation, transfers, or payouts.
insert into public.commercial_runtime_config (key, value_int, note)
values (
  'supplier_onboarding_mode',
  0,
  '0 = pilot: allowlist and pilot approval stay required. 1 = public: a business-verified supplier may start a payout account. The live creation gate and payout execution gates stay independent.'
)
on conflict (key) do nothing;

-- Legacy plaintext bank numbers are not migrated by this change.
-- New saves write ciphertext and last4, then clear payout_iban only when the business is not verified.
-- A later reviewed job may encrypt remaining unverified plaintext rows one at a time, after a decrypt check, and never log the number.
-- Verified payout accounts, including rows with connect_payouts_enabled, stay unchanged until that job is explicitly approved.
