import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js';
import { businessCountryName } from './business-address';
import { normalizeCountryCode } from './business-identity-validation';

export type PhoneCountryOption = {
  value: string;
  label: string;
  hint: string;
};

function isCountryCode(value: string): value is CountryCode {
  return getCountries().includes(value as CountryCode);
}

let cachedOptions: PhoneCountryOption[] | null = null;

/** Searchable country calling-code list, in country-name order. */
export function phoneCountryOptions(): PhoneCountryOption[] {
  if (cachedOptions) return cachedOptions;
  cachedOptions = getCountries()
    .map((code) => {
      const dial = `+${getCountryCallingCode(code)}`;
      const name = businessCountryName(code);
      return { value: code, label: `${name} ${dial}`, hint: dial };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return cachedOptions;
}

function localePhoneCountry(): CountryCode | null {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || '';
    const region = locale.split('-')[1]?.toUpperCase() ?? '';
    if (isCountryCode(region)) return region;
  } catch {
    return null;
  }
  return null;
}

/** Dial-code country for a new number. Follows the registered business country, then the browser locale. */
export function defaultPhoneCountry(businessCountry: string | null | undefined): CountryCode {
  const code = normalizeCountryCode(businessCountry);
  if (code && isCountryCode(code)) return code;
  return localePhoneCountry() ?? 'US';
}

export function splitStoredPhone(
  stored: string | null | undefined,
  businessCountry: string | null | undefined
): { country: CountryCode; national: string } {
  const fallback = defaultPhoneCountry(businessCountry);
  const raw = (stored ?? '').trim();
  if (!raw) return { country: fallback, national: '' };
  const parsed = parsePhoneNumberFromString(raw);
  if (parsed?.country && parsed.nationalNumber) {
    return { country: parsed.country, national: parsed.formatNational() };
  }
  return { country: fallback, national: '' };
}

export function internationalPhone(
  country: string,
  national: string
): { ok: true; e164: string; display: string } | { ok: false; error: string } {
  if (!national.trim()) return { ok: false, error: 'Enter a phone number.' };
  if (!isCountryCode(country)) return { ok: false, error: 'Choose a country code.' };
  const parsed = parsePhoneNumberFromString(national, country);
  if (!parsed?.isValid() || (parsed.country && parsed.country !== country)) {
    return { ok: false, error: 'Enter a valid phone number for the selected country.' };
  }
  return { ok: true, e164: parsed.number, display: parsed.formatInternational() };
}

/** Readable international form for a stored E.164 number. */
export function formatStoredPhone(stored: string | null | undefined): string {
  const raw = (stored ?? '').trim();
  if (!raw) return '';
  const parsed = parsePhoneNumberFromString(raw);
  return parsed?.isValid() ? parsed.formatInternational() : raw;
}
