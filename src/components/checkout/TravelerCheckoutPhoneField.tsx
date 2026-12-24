import { useEffect, useMemo, useState } from 'react';
import { getCountryCallingCode, type CountryCode } from 'libphonenumber-js';
import {
  defaultPhoneCountry,
  internationalPhone,
  phoneCountryOptions,
  splitStoredPhone,
} from '../../lib/contact-phone';

type Props = {
  id?: string;
  value: string;
  countryHint?: string | null;
  invalid?: boolean;
  describedBy?: string;
  onChange: (next: string) => void;
};

export default function TravelerCheckoutPhoneField({
  id = 'booking-phone',
  value,
  countryHint,
  invalid = false,
  describedBy,
  onChange,
}: Props) {
  const options = useMemo(() => phoneCountryOptions(), []);
  const initial = splitStoredPhone(value, countryHint);
  const [country, setCountry] = useState<CountryCode>(initial.country);
  const [national, setNational] = useState(initial.national);

  useEffect(() => {
    if (!value.trim()) return;
    const next = splitStoredPhone(value, countryHint);
    setCountry((current) => (next.country !== current && next.national ? next.country : current));
    setNational((current) => (current.trim() ? current : next.national || current));
  }, [value, countryHint]);

  const emit = (nextCountry: CountryCode, nextNational: string) => {
    const trimmed = nextNational.trim();
    if (!trimmed) {
      onChange('');
      return;
    }
    const parsed = internationalPhone(nextCountry, trimmed);
    onChange(parsed.ok ? parsed.display : `+${getCountryCallingCode(nextCountry)} ${trimmed}`);
  };

  return (
    <div className="tv-checkout-phone">
      <label htmlFor={`${id}-country`} className="sr-only">
        Country calling code
      </label>
      <select
        id={`${id}-country`}
        className="tv-checkout-phone__country"
        value={country}
        autoComplete="tel-country-code"
        onChange={(event) => {
          const next = event.target.value as CountryCode;
          setCountry(next);
          emit(next, national);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.hint} {option.label.replace(` ${option.hint}`, '')}
          </option>
        ))}
      </select>
      <input
        id={id}
        type="tel"
        value={national}
        onChange={(event) => {
          const next = event.target.value;
          setNational(next);
          emit(country, next);
        }}
        placeholder="40 123 4567"
        autoComplete="tel-national"
        inputMode="tel"
        enterKeyHint="next"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="tv-checkout-input tv-checkout-input--plain tv-checkout-phone__national"
      />
    </div>
  );
}
