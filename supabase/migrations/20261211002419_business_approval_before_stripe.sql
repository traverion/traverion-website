-- Staff can approve a submitted business before Stripe recipient provisioning.
-- This does not enable payout execution, transfers, or public onboarding.

alter table public.supplier_profiles
  add column if not exists business_approved_at timestamptz;

comment on column public.supplier_profiles.business_approved_at is
  'When Traverion approved the business application. Stripe verification and payout execution remain separate.';

update public.supplier_profiles
set business_approved_at = coalesce(verification_submitted_at, updated_at, now())
where verification_status = 'verified'
  and business_approved_at is null;
