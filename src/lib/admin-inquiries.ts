export type InquiryFolder = 'all' | 'unread' | 'open' | 'awaiting' | 'resolved' | 'spam';

export type InquiryListItem = {
  id: string;
  name: string;
  subject: string;
  preview: string;
  inquiry_type: string | null;
  status: string | null;
  created_at: string;
  read_at: string | null;
  assigned_to: string | null;
  awaiting_response: boolean;
  reference_code: string | null;
};

export function inquiryCategoryLabel(type: string | null | undefined): string {
  const value = String(type ?? '').trim().toLowerCase();
  if (value === 'affiliate') return 'Affiliate';
  if (value === 'content_creator') return 'Creator';
  if (value === 'supplier') return 'Supplier';
  if (value === 'booking') return 'Booking';
  if (value === 'trip') return 'Trip';
  if (value === 'payment') return 'Payment';
  if (value === 'partner') return 'Partner';
  return 'General';
}

export function inquiryStatusLabel(input: {
  status?: string | null;
  awaiting_response?: boolean | null;
}): string {
  const status = String(input.status ?? '').trim().toLowerCase();
  if (status === 'spam') return 'Spam';
  if (status === 'resolved') return 'Resolved';
  if (input.awaiting_response) return 'Awaiting response';
  return 'Open';
}

export function inquiryIsUnread(input: { read_at?: string | null; status?: string | null }): boolean {
  return !input.read_at && String(input.status ?? '').trim().toLowerCase() !== 'spam';
}

export function inquiryInitials(name: string | null | undefined): string {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'IN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function inquiryPreview(message: string | null | undefined, limit = 120): string {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).trimEnd()}…`;
}

export function inquiryMatchesFolder(
  row: {
    status?: string | null;
    read_at?: string | null;
    awaiting_response?: boolean | null;
  },
  folder: InquiryFolder
): boolean {
  const status = String(row.status ?? 'new').trim().toLowerCase();
  if (folder === 'spam') return status === 'spam';
  if (status === 'spam') return false;
  if (folder === 'all') return true;
  if (folder === 'unread') return !row.read_at;
  if (folder === 'resolved') return status === 'resolved';
  if (folder === 'awaiting') return status !== 'resolved' && Boolean(row.awaiting_response);
  return status !== 'resolved';
}

export function inquiryCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'inquiry' : 'inquiries'}`;
}

export function formatInquiryWhen(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function contactSubmitErrorMessage(raw: string | null | undefined): string {
  const text = String(raw ?? '');
  if (text.includes('rate_limited')) return 'Please wait a few minutes before sending another message.';
  if (text.includes('invalid_email')) return 'Enter a valid email.';
  if (text.includes('invalid_name')) return 'Enter your name.';
  if (text.includes('invalid_subject')) return 'Enter a subject.';
  if (text.includes('invalid_message')) return 'Enter your message.';
  return text.trim() || 'Could not send your message.';
}
