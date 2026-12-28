import { useState } from 'react';
import PickupLocationSearch from '../checkout/PickupLocationSearch';
import PickupCoverageMap from '../supplier/PickupCoverageMap';
import {
  PICKUP_AREA_MISSING_MESSAGE,
  travelerPickupAllowed,
  type PickupArea,
  type TravelerPickupPoint,
} from '../../lib/pickup-area';

type Props = {
  area: PickupArea | null;
  initial: TravelerPickupPoint | null;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (place: TravelerPickupPoint) => void;
};

export default function TravelerPickupEditor({
  area,
  initial,
  saving,
  error,
  onCancel,
  onSave,
}: Props) {
  const [selected, setSelected] = useState<TravelerPickupPoint | null>(initial);
  const decision = travelerPickupAllowed({
    fulfillment: 'pickup',
    area,
    point: selected,
  });

  return (
    <div className="mt-3 rounded-2xl border border-black/10 bg-white p-4">
      {area ? (
        <div className="mb-4 space-y-3">
          <p className="text-xs text-ink-muted">
            Pickup area: {area.label || 'operator center'} · {area.radiusKm} km radius
          </p>
          <PickupCoverageMap
            lat={area.lat}
            lng={area.lng}
            radiusKm={area.radiusKm}
            marker={selected ? { lat: selected.lat, lng: selected.lng } : null}
            fallback={`Pickup area ${area.label || 'set by the operator'}, ${area.radiusKm} km radius. The map could not be loaded. Choose a place inside that area.`}
          />
        </div>
      ) : (
        <p className="mb-4 text-sm text-amber-800" role="status">
          {PICKUP_AREA_MISSING_MESSAGE}
        </p>
      )}
      <PickupLocationSearch
        id="traveler-booking-pickup-location"
        label="Pickup location"
        bias={area ? { lat: area.lat, lng: area.lng, radiusKm: area.radiusKm } : null}
        area={area}
        selected={selected}
        onSelect={setSelected}
        placeholder="Hotel or address"
      />
      {selected ? (
        <div className="mt-3 rounded-xl border border-black/10 bg-[#f8fafc] px-3 py-2">
          <p className="text-sm font-semibold text-ink">{selected.name}</p>
          <p className="text-sm text-ink-muted">{selected.formattedAddress}</p>
        </div>
      ) : null}
      {!decision.ok && selected ? (
        <p className="mt-3 text-sm text-red-800" role="status">
          {decision.error}
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 text-sm text-red-800" role="status">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="tv-btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="tv-btn-primary"
          disabled={saving || !decision.ok || !selected}
          onClick={() => {
            if (selected && decision.ok) onSave(selected);
          }}
        >
          {saving ? 'Saving…' : 'Save pickup location'}
        </button>
      </div>
    </div>
  );
}
