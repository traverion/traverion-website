import { describe, expect, it } from 'vitest';
import {
  defaultPhoneCountry,
  formatStoredPhone,
  internationalPhone,
  phoneCountryOptions,
  splitStoredPhone,
} from './contact-phone';

describe('contact phone', () => {
  it('defaults the dial code from the registered business country', () => {
    expect(defaultPhoneCountry('FI')).toBe('FI');
    expect(defaultPhoneCountry('Finland')).toBe('FI');
    expect(defaultPhoneCountry('DE')).toBe('DE');
    expect(defaultPhoneCountry('')).toMatch(/^[A-Z]{2}$/);
    expect(defaultPhoneCountry('Atlantis')).toBe(defaultPhoneCountry(''));
  });

  it('validates a national number and stores it in international format', () => {
    const saved = internationalPhone('FI', '040 123 4567');
    expect(saved).toEqual({ ok: true, e164: '+358401234567', display: '+358 40 1234567' });
    expect(internationalPhone('FI', '40 123 4567')).toMatchObject({ ok: true, e164: '+358401234567' });
    expect(internationalPhone('FI', '050 123 4567')).toMatchObject({ ok: true, e164: '+358501234567' });
    expect(internationalPhone('FI', '50 123 4567')).toMatchObject({ ok: true, e164: '+358501234567' });
    expect(internationalPhone('FI', '+358 (0)40 1234567')).toMatchObject({ ok: true, e164: '+358401234567' });
    expect(internationalPhone('FI', '')).toMatchObject({ ok: false });
    expect(internationalPhone('FI', '123')).toMatchObject({ ok: false });
    expect(internationalPhone('DE', '+358401234567')).toMatchObject({ ok: false });
  });

  it('restores a saved number into the country selector', () => {
    expect(splitStoredPhone('+358401234567', 'DE').country).toBe('FI');
    expect(splitStoredPhone('', 'SE')).toEqual({ country: 'SE', national: '' });
    expect(formatStoredPhone('+358401234567')).toBe('+358 40 1234567');
    const options = phoneCountryOptions();
    expect(options.some((option) => option.value === 'FI' && option.hint === '+358')).toBe(true);
    expect(options.map((option) => option.label)).toEqual([...options.map((option) => option.label)].sort((a, b) => a.localeCompare(b)));
  });
});
