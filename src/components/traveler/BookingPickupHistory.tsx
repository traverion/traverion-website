import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

type PickupChangeRow = {
  id: string;
  previous_address: string | null;
  new_name: string;
  new_address: string;
  created_at: string;
};

export default function BookingPickupHistory({ bookingId }: { bookingId: string }) {
  const [rows, setRows] = useState<PickupChangeRow[]>([]);

  useEffect(() => {
    if (!supabase || !bookingId) return;
    let cancelled = false;
    void supabase
      .from('booking_pickup_changes')
      .select('id, previous_address, new_name, new_address, created_at')
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        if (!cancelled) setRows((data ?? []) as PickupChangeRow[]);
      });
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  if (rows.length === 0) return null;

  return (
    <div className="mt-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Pickup history</p>
      <ul className="mt-1 space-y-1">
        {rows.map((row) => (
          <li key={row.id} className="text-xs text-ink-muted">
            {new Date(row.created_at).toLocaleString()} · {row.previous_address?.trim() || 'Not provided'} →{' '}
            {row.new_name}
            {row.new_address && row.new_address !== row.new_name ? ` · ${row.new_address}` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
