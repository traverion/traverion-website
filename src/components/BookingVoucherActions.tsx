import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import type { BookingRow } from '../data/supabase-bookings';
import type { ListingOpsMeta } from '../data/supabase-listings';
import { loadBookingVoucherModel } from '../lib/booking-voucher';
import { downloadBookingVoucherPdf, printBookingVoucher } from '../lib/booking-voucher-export';

type Props = {
  booking: BookingRow;
  listingTitle?: string | null;
  optionLabel?: string | null;
  listingOps?: ListingOpsMeta | null;
  compact?: boolean;
};

export default function BookingVoucherActions({
  booking,
  listingTitle,
  optionLabel,
  listingOps,
  compact = false,
}: Props) {
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: 'print' | 'pdf') => {
    setBusy(kind);
    setError(null);
    try {
      const model = await loadBookingVoucherModel({
        booking,
        listingTitle,
        optionLabel,
        listingOps,
      });
      if (kind === 'print') await printBookingVoucher(model);
      else await downloadBookingVoucherPdf(model);
    } catch {
      setError('Could not prepare the voucher. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const btn = compact
    ? 'tv-btn-ghost text-xs min-h-9 px-2 print:hidden'
    : 'tv-btn-ghost text-sm print:hidden';

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {/* Phase 1674 / 1677: Print voucher and Download PDF share one A4 template. */}
      <button
        type="button"
        className={btn}
        aria-label="Print voucher"
        disabled={busy !== null}
        onClick={() => void run('print')}
      >
        <Printer className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden />
        {busy === 'print' ? 'Preparing…' : 'Print voucher'}
      </button>
      <button
        type="button"
        className={btn}
        aria-label="Download PDF"
        disabled={busy !== null}
        onClick={() => void run('pdf')}
      >
        <Download className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden />
        {busy === 'pdf' ? 'Preparing…' : 'Download PDF'}
      </button>
      {error ? <span className="text-xs text-rose-700">{error}</span> : null}
    </span>
  );
}
