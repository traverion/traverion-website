/** Enrollment-only by default. Enforcement stays off unless explicitly required. */
export function adminMfaEnforcementRequired(value: string | null | undefined): boolean {
  return String(value ?? '').trim().toLowerCase() === 'required';
}

export function jwtAssuranceLevel(token: string): string | null {
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '=')));
    return typeof json?.aal === 'string' ? json.aal : null;
  } catch {
    return null;
  }
}

export function adminMfaChallengeSatisfied(input: {
  enforcement: string | null | undefined;
  aal: string | null | undefined;
}): boolean {
  if (!adminMfaEnforcementRequired(input.enforcement)) return true;
  return input.aal === 'aal2';
}

export function adminUiMfaEnforcementRequired(): boolean {
  return adminMfaEnforcementRequired(import.meta.env.VITE_ADMIN_MFA_ENFORCEMENT);
}
