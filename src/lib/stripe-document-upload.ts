/**
 * File rules for documents that are sent to Stripe.
 * Identity files use purpose identity_document (JPEG, PNG, or PDF, 8 MB, under 8,000 px).
 * A company registration extract is stored first, then sent as account_requirement
 * (JPEG, PNG, or PDF). Traverion keeps the registration file at or below 10 MB.
 */

export const STRIPE_IDENTITY_MAX_BYTES = 8 * 1024 * 1024;
export const STRIPE_REGISTRATION_MAX_BYTES = 10 * 1024 * 1024;

export const STRIPE_IDENTITY_FORMAT_LABEL = 'JPEG, PNG, or PDF · 8 MB maximum';
export const STRIPE_REGISTRATION_FORMAT_LABEL = 'JPEG, PNG, or PDF · 10 MB maximum';

export type IdentityDocumentType = 'passport' | 'identity_card' | 'driving_license' | 'residence_permit';

export type IdentitySideSlot = 'person_primary' | 'person_secondary';

export type IdentityDocumentOption = {
  id: IdentityDocumentType;
  label: string;
  detail: string;
  sides: Array<'front' | 'back'>;
};

const IDENTITY_TYPES: Record<IdentityDocumentType, { label: string; sides: Array<'front' | 'back'> }> = {
  passport: { label: 'Passport', sides: ['front'] },
  identity_card: { label: 'Identity card', sides: ['front', 'back'] },
  driving_license: { label: "Driver's license", sides: ['front', 'back'] },
  residence_permit: { label: 'Residence permit', sides: ['front', 'back'] },
};

/** Countries where Stripe accepts a national identity card together with a passport and a license. */
const NATIONAL_ID_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IS',
  'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

function option(id: IdentityDocumentType, label = IDENTITY_TYPES[id].label): IdentityDocumentOption {
  const sides = IDENTITY_TYPES[id].sides;
  return {
    id,
    label,
    detail: sides.length === 1 ? 'Photo page' : 'Front and back',
    sides,
  };
}

/**
 * Documents Stripe accepts for identity verification in a country.
 * A passport is the photo page. A card, license, or permit includes the back.
 * https://docs.stripe.com/acceptable-verification-documents
 */
export function identityDocumentOptions(country: string): IdentityDocumentOption[] {
  const code = country.trim().toUpperCase();
  if (code === 'US') return [option('passport'), option('driving_license'), option('identity_card', 'State-issued ID')];
  if (code === 'GB' || code === 'UK') return [option('passport'), option('driving_license'), option('residence_permit')];
  if (code === 'CA' || code === 'AU' || code === 'NZ') {
    return [option('passport'), option('driving_license'), option('identity_card', 'Photo ID card')];
  }
  if (code === 'JP') return [option('passport'), option('driving_license'), option('identity_card', 'My Number card')];
  if (!code || NATIONAL_ID_COUNTRIES.has(code)) {
    return [option('passport'), option('identity_card'), option('driving_license')];
  }
  return [option('passport'), option('driving_license'), option('identity_card')];
}

export const IDENTITY_DOCUMENT_TYPE_OPTIONS = identityDocumentOptions('');

export function isIdentityDocumentType(value: unknown): value is IdentityDocumentType {
  return value === 'passport' || value === 'identity_card' || value === 'driving_license' || value === 'residence_permit';
}

export function identityDocumentTypeLabel(type: IdentityDocumentType): string {
  return IDENTITY_TYPES[type].label;
}

/** Sides Stripe still needs. A known requirement list wins over the document type. */
export function requiredIdentitySideSlots(input: {
  documentType: IdentityDocumentType | null;
  due: readonly string[];
  stripeSlots: readonly IdentitySideSlot[];
}): IdentitySideSlot[] {
  if (input.due.length > 0) return [...input.stripeSlots];
  if (!input.documentType) return [];
  const sides = IDENTITY_TYPES[input.documentType].sides;
  const required: IdentitySideSlot[] = [];
  if (sides.includes('front')) required.push('person_primary');
  if (sides.includes('back')) required.push('person_secondary');
  return required;
}

export function stripeIdentityFileError(file: { name: string; size: number; type: string }): string | null {
  if (file.size > STRIPE_IDENTITY_MAX_BYTES) return 'File must be 8 MB or smaller.';
  return stripeFileTypeError(file, 'Upload a JPEG, PNG, or PDF.');
}

export function stripeRegistrationFileError(file: { name: string; size: number; type: string }): string | null {
  if (file.size > STRIPE_REGISTRATION_MAX_BYTES) return 'File must be 10 MB or smaller.';
  return stripeFileTypeError(file, 'Upload a JPEG, PNG, or PDF.');
}

function stripeFileTypeError(
  file: { name: string; type: string },
  message: string
): string | null {
  const type = file.type.trim().toLowerCase();
  const name = file.name.trim().toLowerCase();
  const allowed =
    type === 'application/pdf' ||
    type === 'image/jpeg' ||
    type === 'image/jpg' ||
    type === 'image/png' ||
    name.endsWith('.pdf') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png');
  return allowed ? null : message;
}

export function identitySlotLabel(slot: IdentitySideSlot): string {
  return slot === 'person_primary' ? 'Front' : 'Back';
}
