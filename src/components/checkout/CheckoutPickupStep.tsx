import { MapPin } from 'lucide-react';
import PickupCoverageMap from '../supplier/PickupCoverageMap';
import PickupLocationSearch from './PickupLocationSearch';
import {
  PICKUP_AREA_MISSING_MESSAGE,
  PICKUP_LOCATION_TO_BE_CONFIRMED,
  type PickupArea,
  type TravelerPickupPoint,
} from '../../lib/pickup-area';
import type { TourCheckoutPickupMode } from '../../lib/tour-checkout-journey';

type Props = {
  pickupMode: TourCheckoutPickupMode;
  pickupArea: PickupArea | null;
  selectedPickup: TravelerPickupPoint | null;
  pickupLater: boolean;
  meetingAddress: string;
  meetingInstructions: string;
  meetingMapsHref: string;
  pickupContinueBlocked: boolean;
  pickupError?: string | null;
  onSelectPickup: (place: TravelerPickupPoint | null) => void;
  onPickupLater: () => void;
};

export default function CheckoutPickupStep({
  pickupMode,
  pickupArea,
  selectedPickup,
  pickupLater,
  meetingAddress,
  meetingInstructions,
  meetingMapsHref,
  pickupContinueBlocked,
  pickupError,
  onSelectPickup,
  onPickupLater,
}: Props) {
  if (pickupMode === 'meet') {
    return (
      <>
        <h2 className="font-sans text-xl font-semibold tracking-tight text-ink">Your meeting point</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Please arrive at the meeting point before your scheduled departure.
        </p>
        <div className="mt-5 rounded-2xl border border-black/10 bg-white p-4">
          <div className="flex items-start gap-3">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-finland" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink break-words">{meetingAddress || 'Meeting point'}</p>
              {meetingInstructions ? (
                <p className="mt-2 text-sm leading-relaxed text-ink-muted whitespace-pre-wrap">{meetingInstructions}</p>
              ) : (
                <p className="mt-2 text-sm text-ink-muted">
                  {meetingAddress
                    ? 'The operator has not added extra arrival instructions for this option.'
                    : 'The operator has not added a meeting address for this option.'}
                </p>
              )}
              {meetingMapsHref ? (
                <a
                  href={meetingMapsHref}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex text-sm font-semibold text-finland hover:underline"
                >
                  Open in Google Maps
                </a>
              ) : null}
            </div>
          </div>
        </div>
      </>
    );
  }

  if (pickupMode !== 'pickup') {
    return (
      <>
        <h2 className="font-sans text-xl font-semibold tracking-tight text-ink">Pickup and meeting point</h2>
        <p className="mt-1 text-sm text-ink-muted">
          This option does not include a pickup or a meeting point. You can continue to payment.
        </p>
      </>
    );
  }

  return (
    <>
      <h2 className="font-sans text-xl font-semibold tracking-tight text-ink">Where should we pick you up?</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Search by hotel, accommodation, or address inside the pickup area.
      </p>
      {pickupArea ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-ink-muted">
            Pickup area: {pickupArea.label || 'operator center'} · {pickupArea.radiusKm} km radius
          </p>
          <PickupCoverageMap
            lat={pickupArea.lat}
            lng={pickupArea.lng}
            radiusKm={pickupArea.radiusKm}
            marker={
              !pickupLater && selectedPickup
                ? { lat: selectedPickup.lat, lng: selectedPickup.lng }
                : null
            }
            fallback="The pickup map could not be loaded. Choose a hotel or address from search. A location is confirmed only after it is verified inside the pickup area."
            gestureHandling="cooperative"
            ariaLabel={`Pickup coverage map, ${pickupArea.radiusKm} kilometre radius`}
            markerTitle={selectedPickup?.name || selectedPickup?.formattedAddress || 'Selected pickup'}
            className="tv-checkout-pickup-map"
          />
        </div>
      ) : (
        <p className="mt-4 text-sm text-amber-800" role="status">
          {PICKUP_AREA_MISSING_MESSAGE}
        </p>
      )}
      <div className="mt-4">
        {pickupLater ? (
          <div className="tv-checkout-pickup-selected">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-faint">Pickup</p>
            <p className="mt-1 text-sm font-bold text-ink">{PICKUP_LOCATION_TO_BE_CONFIRMED}</p>
            <p className="mt-1 text-sm text-ink-muted">
              We’ll remind you before departure until a valid location is added.
            </p>
            <button
              type="button"
              className="mt-3 text-sm font-semibold text-finland hover:underline"
              onClick={() => onSelectPickup(null)}
            >
              Choose a location instead
            </button>
          </div>
        ) : (
          <PickupLocationSearch
            id="booking-pickup-location"
            label="Hotel, accommodation, or address"
            placeholder="Search hotel or address"
            presentation="checkout"
            bias={pickupArea ? { lat: pickupArea.lat, lng: pickupArea.lng, radiusKm: pickupArea.radiusKm } : null}
            area={pickupArea}
            selected={selectedPickup}
            onSelect={onSelectPickup}
          />
        )}
      </div>
      {!pickupLater ? (
        <div className="mt-4">
          <button
            type="button"
            className="tv-checkout-pickup-later"
            aria-pressed={false}
            onClick={onPickupLater}
          >
            I’ll provide my pickup location later
            <span className="mt-1 block text-xs font-normal text-ink-muted">
              We’ll remind you before departure until a valid location is added.
            </span>
          </button>
        </div>
      ) : null}
      {pickupContinueBlocked && pickupError ? (
        <p id="booking-pickup-eligibility" className="mt-3 text-sm text-red-800" role="status">
          {pickupError}
        </p>
      ) : null}
    </>
  );
}
