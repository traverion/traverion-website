# Admin MFA recovery

Production MFA enforcement stays off until this recovery path is proven.

## Staging recovery

1. Unset `ADMIN_MFA_ENFORCEMENT` on the staging project, or set it to any value other than `required`.
2. Redeploy is not required for the secret change to take effect on the next function invocation.
3. If a disposable staging account is locked after authenticator enrollment, unenroll the TOTP factor with the Auth admin API, then sign in with password only.

## Owner lockout recovery

1. Confirm the owner can still reset the password through the normal Auth recovery email.
2. If the authenticator is lost, a project operator uses the Auth admin API or dashboard to unenroll the owner's MFA factors.
3. If the owner row itself is missing, restore it with `supabase/manual/grant_traverion_admin.sql`.
4. Do not enforce MFA in production until the owner has enrolled, challenged successfully, and completed this recovery drill on staging.

Never store authenticator secrets, recovery codes, or session tokens in audit logs.
