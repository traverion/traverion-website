import { useMemo, useState } from 'react';
import NoticeCallout from '../NoticeCallout';
import ConfirmDialog from '../feedback/ConfirmDialog';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import {
  formatCommissionRate,
  manualPayoutVerificationLabel,
  supplierProfileCapabilities,
  supplierVerificationLabel,
  type SupplierAdminRole,
} from '../../lib/admin-supplier-directory';

type ProfilePayload = {
  role: SupplierAdminRole;
  item: {
    id: string;
    company_name: string;
    legal_name: string | null;
    email: string | null;
    phone: string | null;
    logo_url: string | null;
    business_id: string | null;
    country: string | null;
    city: string | null;
    tab: string;
    verification_status: string | null;
    commission_bps: number | null;
    payout_cadence: string | null;
    payout_status: string;
    registered_at: string | null;
  };
  listings: Array<{ id: string; title: string | null; status: string | null; price: number | null; currency: string | null; open_dates: number; availability_recorded?: boolean }>;
  bookings: Array<{
    id: string;
    public_reference: string | null;
    guest_name: string | null;
    status: string | null;
    payment_status: string | null;
    booking_date: string | null;
    start_time: string | null;
    amount_paid: number | null;
  }>;
  finance: {
    gross_sales_minor: number;
    refunds_minor: number;
    commission_minor: number;
    supplier_earnings_minor: number;
    pending_minor: number;
    available_minor: number;
    paid_minor: number;
    outstanding_minor: number;
    debt_minor: number;
    holds: Array<{ reason_code: string | null; active: boolean | null; created_at: string | null }>;
    payouts: Array<{ period_key: string | null; status: string | null; amount_minor: number | null; paid_at: string | null }>;
    agreement: { plan_code: string | null; commission_bps: number | null; payout_cadence: string | null; effective_from: string | null; effective_until: string | null } | null;
    agreement_history: Array<{ commission_bps: number | null; payout_cadence: string | null; effective_from: string | null; effective_until: string | null; status: string | null }>;
  } | null;
  verification: {
    legal_name: string | null;
    business_id: string | null;
    status: string | null;
    identity_document_submitted: boolean;
    company_document_submitted: boolean;
    supplier_terms_accepted: boolean;
    recipient_agreement_accepted: boolean;
    stripe_status: string;
    stripe_requirements: string[];
    manual_payout_verification: string | null;
    payout_rail: string | null;
  };
  activity: Array<{ at: string | null; label: string }>;
  notes: Array<{ id: string; author_email: string; body: string; created_at: string }>;
  notes_available: boolean;
  closure_blockers: string[];
  diagnostics: Record<string, unknown> | null;
};

const SECTIONS = ['Overview', 'Listings', 'Bookings', 'Finance', 'Verification', 'Activity', 'Settings'] as const;

function money(minor: number | null | undefined): string {
  if (minor == null || !Number.isFinite(minor)) return 'Unavailable';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(minor / 100);
}

function accountLabel(tab: string): string {
  if (tab === 'pending') return 'Pending approval';
  if (tab === 'active') return 'Active';
  if (tab === 'rejected') return 'Rejected';
  if (tab === 'suspended') return 'Suspended';
  return 'Archived';
}

export default function AdminSupplierProfile({
  detail,
  onBack,
  onReload,
  onAddNote,
}: {
  detail: ProfilePayload;
  onBack: () => void;
  onReload: () => Promise<void>;
  onAddNote: (note: string) => Promise<void>;
}) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]>('Overview');
  const [moreOpen, setMoreOpen] = useState(false);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [pending, setPending] = useState<'suspend_supplier' | 'unsuspend_supplier' | 'archive_supplier' | 'restore_supplier' | 'force_unpublish_listing' | null>(null);
  const [listingId, setListingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const caps = supplierProfileCapabilities(detail.role);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = detail.bookings.filter((row) => String(row.booking_date ?? '') >= today);
  const previous = detail.bookings.filter((row) => String(row.booking_date ?? '') < today);
  const visibleSections = SECTIONS.filter((name) => name !== 'Finance' || caps.viewFinance);

  const alerts = useMemo(() => {
    const rows: string[] = [];
    if (detail.item.payout_status !== 'Connected') rows.push(`Payout account: ${detail.item.payout_status}.`);
    if (detail.closure_blockers.length) rows.push(...detail.closure_blockers);
    if (detail.verification.stripe_requirements.length) rows.push('Stripe still needs more information.');
    return rows;
  }, [detail]);

  const run = async () => {
    if (!pending) return;
    if (reason.trim().length < 3) {
      setError('Enter a reason before confirming.');
      setPending(null);
      return;
    }
    setError(null);
    try {
      if (pending === 'force_unpublish_listing' && listingId) {
        await invokeAdminEdgeFunction({ action: pending, listingId, moderationReason: reason });
      } else {
        await invokeAdminEdgeFunction({ action: pending, supplierId: detail.item.id, archiveReason: reason });
      }
      setPending(null);
      setReason('');
      await onReload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    }
  };

  const applyCommission = async () => {
    if (confirmText.trim().toUpperCase() !== 'CONFIRM') {
      setError('Type CONFIRM to change commission terms.');
      return;
    }
    setError(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'commercial_terms_set',
        supplierId: detail.item.id,
        commercialPlanCode: 'standard',
        commercialCommissionBps: 1500,
        commercialPayoutCadence: 'monthly',
        commercialConfirm: true,
        commercialNote: reason.trim() || undefined,
      });
      setConfirmText('');
      await onReload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update commission');
    }
  };

  return (
    <div className="space-y-4">
      <button type="button" className="text-sm font-medium text-[#073b83]" onClick={onBack}>Back to suppliers</button>
      {error ? <NoticeCallout title="Supplier profile" tone="danger">{error}</NoticeCallout> : null}

      <section className="rounded-lg border border-[#e5e7eb] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {detail.item.logo_url ? (
              <img src={detail.item.logo_url} alt="" className="h-12 w-12 rounded-md object-cover" />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-md bg-[#f0f4fa] text-sm font-semibold text-[#073b83]">
                {detail.item.company_name.slice(0, 1)}
              </div>
            )}
            <div>
              <h1 className="text-xl font-semibold text-[#18181b]">{detail.item.company_name}</h1>
              <p className="text-sm text-[#52525b]">{[detail.item.city, detail.item.country].filter(Boolean).join(', ') || 'Location not set'}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {detail.item.email ? (
              <a className="tv-btn-secondary inline-flex h-9 items-center px-3 text-[13px]" href={`mailto:${detail.item.email}`}>Contact supplier</a>
            ) : null}
            <div className="relative">
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setMoreOpen((open) => !open)}>More actions</button>
              {moreOpen ? (
                <div className="absolute right-0 z-10 mt-1 w-44 rounded-md border border-[#e5e7eb] bg-white p-1 shadow-sm">
                  {visibleSections.map((name) => (
                    <button key={name} type="button" className="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-[#f8fafc]" onClick={() => { setSection(name); setMoreOpen(false); }}>
                      {name}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
          <div><dt className="text-[#71717a]">Account</dt><dd>{accountLabel(detail.item.tab)}</dd></div>
          <div><dt className="text-[#71717a]">Business verification</dt><dd>{supplierVerificationLabel(detail.item.verification_status)}</dd></div>
          <div><dt className="text-[#71717a]">Payout account</dt><dd>{detail.item.payout_status}</dd></div>
          <div><dt className="text-[#71717a]">Commission</dt><dd>{formatCommissionRate(detail.item.commission_bps)}</dd></div>
          <div><dt className="text-[#71717a]">Payout frequency</dt><dd className="capitalize">{detail.item.payout_cadence || '—'}</dd></div>
          <div><dt className="text-[#71717a]">Email</dt><dd>{detail.item.email || 'Email released'}</dd></div>
        </dl>
      </section>

      <div className="flex flex-wrap gap-1.5">
        {visibleSections.map((name) => (
          <button key={name} type="button" className={`h-8 rounded-md px-2.5 text-[13px] ${section === name ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'}`} onClick={() => setSection(name)}>
            {name}
          </button>
        ))}
      </div>

      {section === 'Overview' ? (
        <div className="space-y-3">
          <section className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
            {[
              ['Published listings', String(detail.listings.filter((row) => row.status === 'published').length)],
              ['Confirmed bookings', String(detail.bookings.filter((row) => row.status === 'confirmed').length)],
              ['Total sales', caps.viewFinance ? money(detail.finance?.gross_sales_minor) : 'Restricted'],
              ['Supplier earnings', caps.viewFinance ? money(detail.finance?.supplier_earnings_minor) : 'Restricted'],
              ['Traverion commission', caps.viewFinance ? money(detail.finance?.commission_minor) : 'Restricted'],
              ['Outstanding payouts', caps.viewFinance ? money(detail.finance?.outstanding_minor) : 'Restricted'],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2.5">
                <p className="text-[12px] text-[#71717a]">{label}</p>
                <p className="mt-1 text-sm font-semibold">{value}</p>
              </div>
            ))}
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
            <h2 className="font-semibold">Business information</h2>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              <div><dt className="text-[#71717a]">Legal name</dt><dd>{detail.item.legal_name || '—'}</dd></div>
              <div><dt className="text-[#71717a]">Business ID</dt><dd>{detail.item.business_id || '—'}</dd></div>
              <div><dt className="text-[#71717a]">Phone</dt><dd>{detail.item.phone || '—'}</dd></div>
              <div><dt className="text-[#71717a]">Registered</dt><dd>{detail.item.registered_at ? detail.item.registered_at.slice(0, 10) : '—'}</dd></div>
            </dl>
          </section>
          {alerts.length ? (
            <NoticeCallout title="Needs attention" tone="warn">
              <ul className="list-disc pl-4">{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul>
            </NoticeCallout>
          ) : null}
        </div>
      ) : null}

      {section === 'Listings' ? (
        <section className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
          <table className="min-w-full text-left text-[13px]">
            <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
              <tr>
                <th className="px-3 py-2 font-medium">Listing</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Price</th>
                <th className="px-3 py-2 font-medium">Availability</th>
                <th className="px-3 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {detail.listings.map((listing) => (
                <tr key={listing.id} className="border-b border-[#f4f4f5]">
                  <td className="px-3 py-2">{listing.title || 'Listing'}</td>
                  <td className="px-3 py-2">{listing.status === 'published' ? 'Published' : 'Draft'}</td>
                  <td className="px-3 py-2">{listing.price != null ? `${listing.currency || 'EUR'} ${Number(listing.price).toFixed(2)}` : '—'}</td>
                  <td className="px-3 py-2">{listing.availability_recorded ? (listing.open_dates > 0 ? `${listing.open_dates} open dates` : 'No open dates') : 'Not recorded'}</td>
                  <td className="px-3 py-2">
                    <a className="font-medium text-[#073b83]" href={`https://www.traverion.com/tours/${listing.id}`} target="_blank" rel="noreferrer">View listing</a>
                    {caps.manageAccount && listing.status === 'published' ? (
                      <button type="button" className="ml-3 font-medium text-[#073b83]" onClick={() => { setListingId(listing.id); setPending('force_unpublish_listing'); }}>Unpublish</button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {detail.listings.length === 0 ? <tr><td className="px-3 py-6 text-[#71717a]" colSpan={5}>No listings</td></tr> : null}
            </tbody>
          </table>
        </section>
      ) : null}

      {section === 'Bookings' ? (
        <div className="space-y-3">
          {([
            ['Upcoming', upcoming],
            ['Previous', previous],
          ] as const).map(([label, rows]) => (
            <section key={label} className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
              <h2 className="px-3 pt-3 text-sm font-semibold">{label}</h2>
              <table className="min-w-full text-left text-[13px]">
                <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Reference</th>
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium">Departure</th>
                    <th className="px-3 py-2 font-medium">Payment</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((booking) => (
                    <tr key={booking.id} className="border-b border-[#f4f4f5]">
                      <td className="px-3 py-2"><a className="font-medium text-[#073b83]" href={`#bookings?booking=${booking.id}`}>{booking.public_reference || 'Booking'}</a></td>
                      <td className="px-3 py-2">{booking.guest_name || 'Customer'}</td>
                      <td className="px-3 py-2">{[booking.booking_date, booking.start_time?.slice(0, 5)].filter(Boolean).join(' ') || '—'}</td>
                      <td className="px-3 py-2">{booking.payment_status || '—'}</td>
                      <td className="px-3 py-2">{booking.status || '—'}</td>
                    </tr>
                  ))}
                  {rows.length === 0 ? <tr><td className="px-3 py-4 text-[#71717a]" colSpan={5}>No bookings</td></tr> : null}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      ) : null}

      {section === 'Finance' && caps.viewFinance && detail.finance ? (
        <div className="space-y-3">
          <section className="grid gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {[
              ['Gross sales', detail.finance.gross_sales_minor],
              ['Customer refunds', detail.finance.refunds_minor],
              ['Traverion commission', detail.finance.commission_minor],
              ['Supplier earnings', detail.finance.supplier_earnings_minor],
              ['Pending earnings', detail.finance.pending_minor],
              ['Available payouts', detail.finance.available_minor],
              ['Paid payouts', detail.finance.paid_minor],
              ['Outstanding debt', detail.finance.debt_minor],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2.5">
                <p className="text-[12px] text-[#71717a]">{label}</p>
                <p className="mt-1 text-sm font-semibold">{money(Number(value))}</p>
              </div>
            ))}
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
            <h2 className="font-semibold">Commercial agreement</h2>
            <p className="mt-1">{formatCommissionRate(detail.finance.agreement?.commission_bps)} · {detail.finance.agreement?.payout_cadence || '—'} · from {detail.finance.agreement?.effective_from?.slice(0, 10) || '—'}</p>
            <h3 className="mt-3 font-medium">Financial holds</h3>
            <ul className="mt-1">{detail.finance.holds.filter((hold) => hold.active).map((hold, index) => <li key={index}>{hold.reason_code || 'Hold'}</li>)}</ul>
            {detail.finance.holds.every((hold) => !hold.active) ? <p className="text-[#71717a]">No active holds</p> : null}
            <h3 className="mt-3 font-medium">Payout history</h3>
            <ul className="mt-1">{detail.finance.payouts.map((payout, index) => <li key={index}>{payout.period_key || 'Payout'} · {payout.status} · {money(payout.amount_minor)}</li>)}</ul>
            {detail.finance.payouts.length === 0 ? <p className="text-[#71717a]">No payouts recorded</p> : null}
          </section>
          {caps.manageAccount ? (
            <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
              <h2 className="font-semibold">Change commission terms</h2>
              <p className="mt-1 text-[#52525b]">Standard terms are 15% commission, paid monthly. Existing booking amounts stay unchanged.</p>
              <input className="tv-input mt-2 h-9 w-full text-sm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="Type CONFIRM" aria-label="Confirm commission change" />
              <button type="button" className="tv-btn-secondary mt-2 h-9 px-3 text-[13px]" onClick={() => void applyCommission()}>Apply standard terms</button>
            </section>
          ) : null}
        </div>
      ) : null}

      {section === 'Verification' ? (
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="text-[#71717a]">Legal company</dt><dd>{detail.verification.legal_name || '—'}</dd></div>
            <div><dt className="text-[#71717a]">Business ID</dt><dd>{detail.verification.business_id || '—'}</dd></div>
            <div><dt className="text-[#71717a]">Verification</dt><dd>{supplierVerificationLabel(detail.verification.status)}</dd></div>
            <div><dt className="text-[#71717a]">Identity document</dt><dd>{detail.verification.identity_document_submitted ? 'Submitted' : 'Not submitted'}</dd></div>
            <div><dt className="text-[#71717a]">Company document</dt><dd>{detail.verification.company_document_submitted ? 'Submitted' : 'Not submitted'}</dd></div>
            <div><dt className="text-[#71717a]">Supplier terms</dt><dd>{detail.verification.supplier_terms_accepted ? 'Accepted' : 'Not recorded'}</dd></div>
            <div><dt className="text-[#71717a]">Stripe agreement</dt><dd>{detail.verification.recipient_agreement_accepted ? 'Accepted' : 'Not recorded'}</dd></div>
            <div><dt className="text-[#71717a]">Stripe verification</dt><dd>{detail.verification.stripe_status}</dd></div>
            <div><dt className="text-[#71717a]">Manual payout verification</dt><dd>{manualPayoutVerificationLabel(detail.verification.manual_payout_verification, detail.verification.payout_rail)}</dd></div>
            <div><dt className="text-[#71717a]">Outstanding requirements</dt><dd>{detail.verification.stripe_requirements.length ? detail.verification.stripe_requirements.join(', ') : 'None'}</dd></div>
          </dl>
        </section>
      ) : null}

      {section === 'Activity' ? (
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
          <ul className="space-y-2">
            {detail.activity.map((event, index) => (
              <li key={`${event.at}-${index}`}>{event.at ? event.at.slice(0, 10) : '—'} · {event.label}</li>
            ))}
          </ul>
          {caps.viewDiagnostics ? (
            <div className="mt-4 border-t border-[#e5e7eb] pt-3">
              <button type="button" className="font-medium text-[#073b83]" onClick={() => setAdvanced((open) => !open)}>{advanced ? 'Hide advanced details' : 'Advanced details'}</button>
              {advanced ? <pre className="mt-2 overflow-x-auto rounded bg-[#f8fafc] p-2 text-[12px]">{JSON.stringify(detail.diagnostics, null, 2)}</pre> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {section === 'Settings' ? (
        <div className="space-y-3">
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
            <h2 className="font-semibold">Internal notes</h2>
            {!detail.notes_available ? <p className="mt-2 text-[#71717a]">Notes are not available yet.</p> : null}
            <ul className="mt-2 space-y-2">{detail.notes.map((row) => <li key={row.id}>{row.created_at.slice(0, 10)} · {row.body}</li>)}</ul>
            {caps.addNotes && detail.notes_available ? (
              <div className="mt-3">
                <textarea className="tv-input w-full text-sm" rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Internal note" />
                <button type="button" className="tv-btn-secondary mt-2 h-9 px-3 text-[13px]" disabled={note.trim().length < 3} onClick={() => void onAddNote(note).then(() => setNote(''))}>Add note</button>
              </div>
            ) : null}
          </section>
          {caps.manageAccount ? (
            <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
              <button type="button" className="font-semibold" onClick={() => setDangerOpen((open) => !open)}>Danger zone</button>
              {dangerOpen ? (
                <div className="mt-3 space-y-2">
                  <textarea className="tv-input w-full text-sm" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Account action reason" />
                  <div className="flex flex-wrap gap-2">
                    {detail.item.tab !== 'suspended' && detail.item.tab !== 'archived' ? <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={reason.trim().length < 8} onClick={() => setPending('suspend_supplier')}>Suspend access</button> : null}
                    {detail.item.tab === 'suspended' ? <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setPending('unsuspend_supplier')}>Restore access</button> : null}
                    {detail.item.tab === 'archived' ? <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setPending('restore_supplier')}>Restore access</button> : null}
                    {detail.item.tab !== 'archived' ? <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={reason.trim().length < 8} onClick={() => setPending('archive_supplier')}>Archive supplier</button> : null}
                  </div>
                  <p className="text-[#52525b]">
                    {detail.closure_blockers.length
                      ? `Close Stripe account and archive is blocked. ${detail.closure_blockers.join(' ')}`
                      : 'Archive keeps the Stripe account, agreement, and audit history. Permanent Stripe closure is a separate owner-confirmed step after archive, and only when no earnings, settlements, transfers, refunds, disputes, recovery debts, balances, or customer obligations remain.'}
                  </p>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={pending != null}
        title="Confirm this action?"
        description="This changes account or listing access. Financial records stay in place."
        confirmLabel="Confirm"
        destructive
        onCancel={() => setPending(null)}
        onConfirm={() => void run()}
      />
    </div>
  );
}
