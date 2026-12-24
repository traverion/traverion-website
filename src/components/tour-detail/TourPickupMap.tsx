import PickupCoverageMap from '../supplier/PickupCoverageMap';
import type { TourPickupMapModel } from '../../lib/tour-pdp-pickup-map';

type Props = {
  model: TourPickupMapModel;
};

export default function TourPickupMap({ model }: Props) {
  const fallback = model.placeLabel
    ? `Map unavailable. ${model.kindLabel}: ${model.placeLabel}.`
    : `Map unavailable. ${model.kindLabel}.`;
  return (
    <div className="tv-tour-pickup-map">
      <p className="tv-tour-pickup-map__kind">{model.kindLabel}</p>
      <PickupCoverageMap
        lat={model.lat}
        lng={model.lng}
        radiusKm={model.radiusKm}
        showRadius={model.radiusKm != null}
        marker={model.radiusKm == null ? { lat: model.lat, lng: model.lng } : null}
        pinZoom={model.radiusKm == null ? 13 : null}
        fallback={fallback}
        gestureHandling="cooperative"
        ariaLabel={
          model.radiusKm != null
            ? `${model.kindLabel}, ${model.radiusKm} kilometre radius`
            : model.kindLabel
        }
        markerTitle={model.placeLabel || model.kindLabel}
        className="tv-tour-pickup-map__canvas"
      />
    </div>
  );
}
