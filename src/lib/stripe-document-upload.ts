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

export type IdentityDocumentType = 'passport' | 'identity_card' | 'driving_license';

export type IdentitySideSlot = 'person_primary' | 'person_secondary';

const IDENTITY_TYPES: Record<
  IdentityDocumentType,
  { label: string; sides: Array<'front' | 'back'> }
> = {
  passport: { label: 'Passport', sides: ['front'] },
  identity_card: { label: 'Identity card', sides: ['front', 'back'] },
  driving_license: { label: "Driver's license", sides: ['front', 'back'] },
};

export const IDENTITY_DOCUMENT_TYPE_OPTIONS = (
  Object.entries(IDENTITY_TYPES) as Array<[IdentityDocumentType, { label: string; sides: Array<'front' | 'back'> }]>
).map(([id, spec]) => ({
  id,
  label: spec.label,
  detail: spec.sides.length === 1 ? 'Photo page only' : 'Front and back',
}));

export function isIdentityDocumentType(value: unknown): value is IdentityDocumentType {
  return value === 'passport' || value === 'identity_card' || value === 'driving_license';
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
