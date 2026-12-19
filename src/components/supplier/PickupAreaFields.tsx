import { useEffect, useState } from 'react';
import PickupLocationSearch from '../checkout/PickupLocationSearch';
import PickupCoverageMap from './PickupCoverageMap';
import { pickupAreaFromOption, type TravelerPickupPoint } from '../../lib/pickup-area';
import { placesSearchConfigured } from '../../lib/places-client';
import {
  customPickupCenterPatch,
  pickupCenterPatchFromDestination,
  type VerifiedDestination,
} from '../../lib/destination-place';
import type { ListingBookingOption } from '../../types/listingExtras';

type Props = {
  option: ListingBookingOption;
  destination?: VerifiedDestination | null;
  onChange: (patch: Partial<ListingBookingOption>) => void;
};

function centerPoint(option: ListingBookingOption): TravelerPickupPoint | null {
  if (!option.pickupPlaceId || option.pickupCenterLat == null || option.pickupCenterLng == null) return null;
  return {
    lat: option.pickupCenterLat,
    lng: option.pickupCenterLng,
    placeId: option.pickupPlaceId,
    name: option.pickupPlace.trim() || 'Pickup center',
    formattedAddress: option.pickupFormattedAddress?.trim() || option.pickupPlace.trim(),
  };
}

function clampRadius(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  if (rounded < 1) return undefined;
  return Math.min(150, rounded);
}

function PickupRadiusFields({
  radiusKm,
  onChange,
}: {
  radiusKm: number | undefined;
  onChange: (radiusKm: number | undefined) => void;
}) {
  const [draft, setDraft] = useState(radiusKm != null ? String(radiusKm) : '');
  useEffect(() => {
    setDraft(radiusKm != null ? String(radiusKm) : '');
  }, [radiusKm]);
  const sliderValue = radiusKm ?? 1;
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor="booking-option-pickup-radius" className="block text-[13px] font-semibold text-ink">
          Pickup radius
        </label>
        <p className="text-[13px] font-semibold tabular-nums text-ink" aria-live="polite">
          {radiusKm != null ? `${radiusKm} km` : 'Not set'}
        </p>
      </div>
      <input
        id="booking-option-pickup-radius"
        type="range"
        min={1}
        max={150}
        step={1}
        value={sliderValue}
        aria-valuetext={radiusKm != null ? `${radiusKm} kilometres` : 'Not set'}
        onChange={(event) => onChange(clampRadius(Number(event.target.value)))}
        onPointerUp={(event) => onChange(clampRadius(Number(event.currentTarget.value)))}
        onKeyUp={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
            return;
          }
          onChange(clampRadius(Number(event.currentTarget.value)));
        }}
        className="w-full accent-finland"
      />
      <div className="flex items-center gap-2">
        <input
          id="booking-option-pickup-radius-number"
          type="number"
          min={1}
          max={150}
          step={1}
          inputMode="numeric"
          value={draft}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            if (raw.trim() === '') {
              onChange(undefined);
              return;
            }
            const next = clampRadius(Number(raw));
            if (next != null) onChange(next);
          }}
          onBlur={() => {
            if (draft.trim() === '') {
              onChange(undefined);
              return;
            }
            const next = clampRadius(Number(draft));
            onChange(next);
            setDraft(next != null ? String(next) : '');
          }}
          className="tv-input w-28 text-[15px]"
          aria-label="Pickup radius in kilometres"
        />
        <span className="text-[13px] font-medium text-ink-muted">km</span>
      </div>
      <p className="text-[12px] leading-relaxed text-ink-muted">
        Straight-line coverage around the center, from 1 to 150 km. Guests outside this circle cannot choose that pickup.
      </p>
    </div>
  );
}

export default function PickupAreaFields({ option, destination = null, onChange }: Props) {
  const configured = placesSearchConfigured();
  const area = pickupAreaFromOption(option);

  if (option.fulfillment === 'meeting_point') {
    const meeting =
      option.meetingPlaceId && option.meetingLat != null && option.meetingLng != null
        ? {
            lat: option.meetingLat,
            lng: option.meetingLng,
            placeId: option.meetingPlaceId,
            name: option.pickupPlace.trim() || 'Meeting point',
            formattedAddress: option.pickupPlace.trim(),
          }
        : null;
    const mapsHref =
      meeting != null
        ? `https://www.google.com/maps/search/?api=1&query=${meeting.lat},${meeting.lng}`
        : option.pickupPlace.trim()
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(option.pickupPlace.trim())}`
          : '';
    return (
      <div className="space-y-3">
        {configured ? (
          <PickupLocationSearch
            id="supplier-meeting-point-search"
            label="Meeting point"
            placeholder="Search the meeting address"
            purpose="place"
            selected={meeting}
            onSelect={(place) => {
              if (!place) {
                onChange({ meetingLat: undefined, meetingLng: undefined, meetingPlaceId: undefined });
                return;
              }
              onChange({
                pickupPlace: place.formattedAddress,
                meetingLat: place.lat,
                meetingLng: place.lng,
                meetingPlaceId: place.placeId,
              });
            }}
          />
        ) : (
          <p className="text-[13px] text-ink-muted">
            Map search needs VITE_GOOGLE_MAPS_API_KEY. You can still enter the meeting address below.
          </p>
        )}
        {mapsHref ? (
          <a href={mapsHref} target="_blank" rel="noreferrer" className="inline-flex text-sm font-semibold text-finland hover:underline">
            Open in Google Maps
          </a>
        ) : null}
      </div>
    );
  }

  if (option.fulfillment !== 'pickup') return null;

  const followsDestination = option.pickupCenterSource === 'destination';
  const differs =
    Boolean(destination && centerPoint(option) && option.pickupPlaceId && option.pickupPlaceId !== destination?.placeId);

  const center = centerPoint(option);
  return (
    <div className="space-y-6">
      {!center ? (
        <p className="text-[13px] leading-relaxed text-ink-muted">
          Search for a central location. The map and pickup radius appear after you choose one.
        </p>
      ) : null}
      {!center && destination ? (
        <button
          type="button"
          className="rounded-lg border border-black/10 bg-white px-3 py-2 text-left text-[13px] font-semibold text-finland hover:bg-finland/[0.04]"
          onClick={() => onChange(pickupCenterPatchFromDestination(destination))}
        >
          Use tour destination · {destination.formatted}
        </button>
      ) : null}
      {configured ? (
        <PickupLocationSearch
          id="supplier-pickup-center-search"
          label="Pickup center"
          purpose="place"
          selected={center}
          onSelect={(place) => {
            if (!place) {
              onChange({
                pickupPlace: '',
                pickupCenterLat: undefined,
                pickupCenterLng: undefined,
                pickupPlaceId: undefined,
                pickupFormattedAddress: undefined,
                pickupCenterSource: undefined,
                pickupCenterLinkedPlaceId: undefined,
              });
              return;
            }
            onChange(customPickupCenterPatch(place, destination));
          }}
        />
      ) : (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-950">
          Location search needs VITE_GOOGLE_MAPS_API_KEY. This pickup option cannot accept traveler locations until a
          center and radius are saved.
        </p>
      )}
      {followsDestination ? (
        <p className="text-[12px] text-ink-muted">Based on your tour destination. You can change this.</p>
      ) : differs && destination ? (
        <p className="text-[12px] text-ink-muted">
          This pickup center differs from the tour destination ({destination.formatted}).
        </p>
      ) : null}
      {center ? (
        <PickupCoverageMap
          lat={center.lat}
          lng={center.lng}
          radiusKm={area?.radiusKm ?? null}
          marker={{ lat: center.lat, lng: center.lng }}
          markerTitle="Pickup center"
          gestureHandling="greedy"
          className="h-64 w-full overflow-hidden rounded-xl border border-[#e5e7eb] bg-white sm:h-80"
        />
      ) : null}
      {center ? (
        <PickupRadiusFields
          radiusKm={option.pickupRadiusKm}
          onChange={(pickupRadiusKm) => onChange({ pickupRadiusKm })}
        />
      ) : (
        <p className="text-[13px] leading-relaxed text-ink-muted">
          After the center is selected, set a radius from 1 to 150 km.
        </p>
      )}
    </div>
  );
}
