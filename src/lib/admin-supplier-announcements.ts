export type AnnouncementTab = 'active' | 'scheduled' | 'drafts' | 'expired' | 'archived';
export type AnnouncementType = 'info' | 'success' | 'warning' | 'urgent' | 'maintenance';
export type AudienceMode = 'all' | 'suppliers' | 'country' | 'destination' | 'verification' | 'product_type';

export function announcementTypeLabel(type: string | null | undefined): string {
  const value = String(type ?? '').trim().toLowerCase();
  if (value === 'success') return 'Success';
  if (value === 'warning') return 'Warning';
  if (value === 'urgent') return 'Urgent';
  if (value === 'maintenance') return 'Maintenance';
  return 'Information';
}

export function announcementIsPersistent(type: string | null | undefined): boolean {
  const value = String(type ?? '').trim().toLowerCase();
  return value === 'warning' || value === 'urgent' || value === 'maintenance';
}

export function announcementTabFor(input: {
  status?: string | null;
  publish_at?: string | null;
  expires_at?: string | null;
  now?: Date;
}): AnnouncementTab {
  const status = String(input.status ?? 'published').trim().toLowerCase();
  const now = input.now ?? new Date();
  if (status === 'archived') return 'archived';
  if (status === 'draft' || status === 'unpublished') return 'drafts';
  const expires = input.expires_at ? new Date(input.expires_at) : null;
  if (expires && !Number.isNaN(expires.getTime()) && expires.getTime() <= now.getTime()) return 'expired';
  const publishAt = input.publish_at ? new Date(input.publish_at) : null;
  if (status === 'scheduled' || (publishAt && publishAt.getTime() > now.getTime())) return 'scheduled';
  return 'active';
}

export function audienceLabel(audience: string | null | undefined, filter?: Record<string, unknown> | null): string {
  const value = String(audience ?? '').trim().toLowerCase();
  if (value === 'all') return 'All active suppliers';
  if (value === 'supplier' || value === 'suppliers') {
    const count = Array.isArray(filter?.supplier_ids) ? filter?.supplier_ids.length : 1;
    return count === 1 ? '1 supplier' : `${count} suppliers`;
  }
  if (value === 'country') return `Country · ${String(filter?.country ?? 'Selected')}`;
  if (value === 'destination') return `Destination · ${String(filter?.destination ?? 'Selected')}`;
  if (value === 'verification') return `Verification · ${String(filter?.verification ?? 'Selected')}`;
  if (value === 'product_type') return `Product type · ${String(filter?.product_type ?? 'Selected')}`;
  return 'Selected suppliers';
}

export function recipientCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'recipient' : 'recipients'}`;
}

export function supplierInitials(name: string | null | undefined): string {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'SU';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function supplierPlaceLabel(city: string | null | undefined, country: string | null | undefined): string {
  return [city, country].map((value) => String(value ?? '').trim()).filter(Boolean).join(', ') || 'Location not set';
}

export function canPublishAudience(input: {
  mode: AudienceMode;
  supplierIds: string[];
  country?: string;
  destination?: string;
  verification?: string;
  productType?: string;
  recipientCount: number;
}): boolean {
  if (input.recipientCount <= 0) return false;
  if (input.mode === 'suppliers') return input.supplierIds.length > 0;
  if (input.mode === 'country') return Boolean(input.country?.trim());
  if (input.mode === 'destination') return Boolean(input.destination?.trim());
  if (input.mode === 'verification') return Boolean(input.verification?.trim());
  if (input.mode === 'product_type') return Boolean(input.productType?.trim());
  return input.mode === 'all';
}
