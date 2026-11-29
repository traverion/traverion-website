/** Dates kept for payout setup. Names stay on the onboarding draft; this record is dates only. */

export type IdentityOwnerDate = {
  id: string;
  date_of_birth: string;
};

export type IdentityPrivateRecord = {
  representative_date_of_birth: string | null;
  owners: IdentityOwnerDate[];
};

function isoDate(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function identityPrivateRecord(
  representativeDob: string | null | undefined,
  owners: { id: string; dob: string | null | undefined }[]
): IdentityPrivateRecord {
  const seen = new Set<string>();
  const dates: IdentityOwnerDate[] = [];
  for (const owner of owners) {
    const id = owner.id.trim();
    const date = isoDate(owner.dob);
    if (!id || !date || seen.has(id)) continue;
    seen.add(id);
    dates.push({ id, date_of_birth: date });
  }
  return {
    representative_date_of_birth: isoDate(representativeDob),
    owners: dates,
  };
}
