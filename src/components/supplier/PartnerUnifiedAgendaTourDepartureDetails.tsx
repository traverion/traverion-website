import { useEffect, useMemo, useState } from 'react';
import type { BookingRow } from '../../data/supabase-bookings';
import { fetchBookingsForSupplier } from '../../data/supabase-bookings';
import type { TourPackage } from '../../types/tour';
import {
  partnerUnifiedConfirmedBookingsForTourDeparture,
  partnerUnifiedDepartureBookingReference,
  partnerUnifiedDepartureBookingStatusLabel,
  partnerUnifiedDepartureParticipantLabel,
  partnerUnifiedDeparturePickupLabel,
  partnerUnifiedDepartureSummary,
  partnerUnifiedDepartureSummaryLines,
  type PartnerUnifiedDepartureBooking,
} from '../../lib/partner-unified-departure-bookings';
import type { PartnerUnifiedCalendarEvent } from '../../lib/partner-unified-calendar';
import { openSupplierBooking, openSupplierInbox } from '../../lib/supplierPortalNavigation';

type Props = {
  event: PartnerUnifiedCalendarEvent;
  listing: TourPackage;
  bookings: BookingRow[];
  supplierId?: string | null;
};

export default function PartnerUnifiedAgendaTourDepartureDetails({
  event,
  listing,
  bookings,
  supplierId,
}: Props) {
  const seed = useMemo(
    () => partnerUnifiedConfirmedBookingsForTourDeparture(bookings, event),
    [bookings, event]
  );
  const [rows, setRows] = useState<PartnerUnifiedDepartureBooking[]>(seed);
  const [loading, setLoading] = useState(Boolean(supplierId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(seed);
  }, [seed]);

  useEffect(() => {
    const ownerId = (supplierId ?? '').trim();
    if (!ownerId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchBookingsForSupplier(ownerId, {
      listingId: event.listingId,
      fromDate: event.ymd,
      toDate: event.ymd,
      limit: 100,
    })
      .then((fresh) => {
        if (cancelled) return;
        setRows(partnerUnifiedConfirmedBookingsForTourDeparture(fresh, event));
      })
      .catch(() => {
        if (cancelled) return;
        setError('Could not refresh booking details.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    supplierId,
    event.key,
    event.listingId,
    event.ymd,
    event.timeHm,
    event.optionId,
    event.optionLabel,
    event.scheduleId,
  ]);

  const summary = partnerUnifiedDepartureSummary(rows, event);
  const lines = partnerUnifiedDepartureSummaryLines(summary);

  return (
    <div className="partner-unified-cal__departure-details">
      <div className="partner-unified-cal__departure-summary">
        <p>{lines.guests}</p>
        {lines.booked ? <p>{lines.booked}</p> : null}
        {summary.remaining != null ? (
          <p className="partner-unified-cal__departure-remaining">
            {summary.remaining} remaining
          </p>
        ) : null}
      </div>
      {error ? <p className="partner-unified-cal__departure-empty">{error}</p> : null}
      {rows.length === 0 ? (
        <p className="partner-unified-cal__departure-empty">
          {loading ? 'Loading bookings…' : 'No confirmed bookings on this departure.'}
        </p>
      ) : (
        <div className="partner-unified-cal__departure-table-wrap">
          <table className="partner-unified-cal__departure-table">
            <thead>
              <tr>
                <th>Lead guest</th>
                <th>Reference</th>
                <th>Participants</th>
                <th>Pickup</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((booking) => (
                <tr key={booking.id}>
                  <td data-label="Lead guest">
                    <button
                      type="button"
                      className="partner-unified-cal__departure-guest-btn"
                      onClick={() => openSupplierBooking(booking.id, { family: 'tour' })}
                    >
                      {booking.guest_name?.trim() || 'Guest'}
                    </button>
                  </td>
                  <td data-label="Reference">{partnerUnifiedDepartureBookingReference(booking)}</td>
                  <td data-label="Participants">{partnerUnifiedDepartureParticipantLabel(booking)}</td>
                  <td data-label="Pickup">{partnerUnifiedDeparturePickupLabel(booking, listing)}</td>
                  <td data-label="Status">{partnerUnifiedDepartureBookingStatusLabel(booking)}</td>
                  <td data-label="Actions">
                    <div className="partner-unified-cal__departure-actions">
                      <button
                        type="button"
                        className="partner-unified-cal__departure-action"
                        onClick={() => openSupplierInbox(booking.id)}
                      >
                        Message guest
                      </button>
                      <button
                        type="button"
                        className="partner-unified-cal__departure-action"
                        onClick={() => openSupplierBooking(booking.id, { family: 'tour' })}
                      >
                        View booking
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
