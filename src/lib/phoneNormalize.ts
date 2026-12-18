import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

/**
 * Canonical form for storing and deduplicating phone numbers.
 * Stores E.164. Finnish numbers match with or without the leading zero when
 * a country is supplied, and a trunk zero inside +358 (0)… is removed.
 * Same rules as Postgres `normalize_contact_phone`.
 *
 * Examples:
 * - "+358 40 123 4567" → "+358401234567"
 * - "0401234567" → "+358401234567"
 * - "401234567" with FI → "+358401234567"
 * - "+1 (555) 123-4567" → "+15551234567"
 */
export function normalizePhoneNumber(raw: string, country?: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const region = country?.trim().toUpperCase();
  if (region && /^[A-Z]{2}$/.test(region)) {
    const parsed = parsePhoneNumberFromString(trimmed, region as CountryCode);
    if (parsed?.isValid()) return parsed.number;
  }
  const international = parsePhoneNumberFromString(trimmed);
  if (international?.isValid()) return international.number;

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);

  const hadPlus = trimmed.startsWith('+') || trimmed.startsWith('00');
  if (/^3580[1-9]/.test(digits)) digits = `358${digits.slice(4)}`;
  if (digits.startsWith('358')) return `+${digits}`;

  if (!hadPlus && (/^04[0-9]\d{7,8}$/.test(digits) || /^050\d{7,8}$/.test(digits))) {
    return `+358${digits.slice(1)}`;
  }

  if (!hadPlus && region === 'FI' && /^[1-9]\d{4,11}$/.test(digits)) {
    const national = parsePhoneNumberFromString(digits, 'FI');
    if (national?.isValid()) return national.number;
  }

  return `+${digits}`;
}
