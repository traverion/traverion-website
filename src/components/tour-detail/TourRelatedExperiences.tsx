import { PublicListingBrowseCard } from '../PublicListingBrowseCard';
import type { ListingDiscount } from '../../data/supabase-discounts';
import type { TourPackage } from '../../types/tour';
import { travelerListingPath } from '../../lib/travelerListingPath';

type Props = {
  tours: TourPackage[];
  discountsByListing: Map<string, ListingDiscount[]> | null;
};

export default function TourRelatedExperiences({ tours, discountsByListing }: Props) {
  if (tours.length === 0) return null;
  return (
    <section className="tv-pdp-section tv-tour-related" aria-labelledby="tour-related-heading">
      <h2 id="tour-related-heading" className="tv-section-heading">
        Related experiences
      </h2>
      <div className="tv-tour-related__grid">
        {tours.map((tour, index) => (
          <PublicListingBrowseCard
            key={tour.id}
            tour={tour}
            index={index}
            onSelect={() => {
              window.location.assign(travelerListingPath(tour));
            }}
            discountsByListing={discountsByListing}
            tagLabels={{}}
            hideFamilyChip
          />
        ))}
      </div>
    </section>
  );
}
