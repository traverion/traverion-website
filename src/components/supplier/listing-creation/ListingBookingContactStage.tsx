import { useEffect, useRef } from 'react';
import {
  suggestDefaultPhoneCountry,
  validateBookingContactPhone,
} from '../../../lib/listing-booking-contact-phone';
import BookingContactPhoneField from './BookingContactPhoneField';

/**
 * Dedicated booking-contact step. Seeds an empty listing number from the
 * supplier's business phone once, then leaves later edits on the listing.
 */
export function ListingBookingContactStage({
  valueE164,
  onChangeE164,
  businessCountry,
  businessPhone,
  error,
}: {
  valueE164: string;
  onChangeE164: (e164: string) => void;
  businessCountry?: string | null;
  businessPhone?: string | null;
  error?: string | null;
}) {
  const seeded = useRef(false);

  useEffect(() => {
    if (seeded.current || valueE164.trim()) return;
    const hint = businessPhone?.trim();
    if (!hint) return;
    const result = validateBookingContactPhone(hint, suggestDefaultPhoneCountry(businessCountry));
    if (!result.ok) return;
    seeded.current = true;
    onChangeE164(result.e164);
  }, [valueE164, businessPhone, businessCountry, onChangeE164]);

  return (
    <BookingContactPhoneField
      valueE164={valueE164}
      onChangeE164={onChangeE164}
      businessCountry={businessCountry}
      businessPhoneHint={businessPhone}
      error={error}
      requiredForPublish
    />
  );
}
