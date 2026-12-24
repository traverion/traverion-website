import type { ReviewDisplay } from '../data/supabase-reviews';
import type { TourPackage } from '../types/tour';
import type { ListingBookingOption } from '../types/listingExtras';

export type PdpContentPreviewMode =
  | 'minimal'
  | 'extensive'
  | 'itinerary'
  | 'reviews'
  | 'related'
  | 'missing'
  | 'long'
  | 'pickup'
  | 'meeting';

const MODES: PdpContentPreviewMode[] = [
  'minimal',
  'extensive',
  'itinerary',
  'reviews',
  'related',
  'missing',
  'long',
  'pickup',
  'meeting',
];

function previewHost(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

/** Local visual-test switch. Never used on production or preview hosts. */
export function readPdpContentPreviewMode(): PdpContentPreviewMode | null {
  if (!previewHost()) return null;
  const raw = new URLSearchParams(window.location.search).get('pdpContent');
  return MODES.includes(raw as PdpContentPreviewMode) ? (raw as PdpContentPreviewMode) : null;
}

function firstOption(tour: TourPackage): ListingBookingOption | null {
  return tour.listingExtras?.bookingOptions?.[0] ?? null;
}

function withOption(
  tour: TourPackage,
  patch: Partial<ListingBookingOption>
): TourPackage {
  const extras = tour.listingExtras ?? {};
  const options = [...(extras.bookingOptions ?? [])];
  if (options[0]) options[0] = { ...options[0], ...patch };
  return { ...tour, listingExtras: { ...extras, bookingOptions: options } };
}

const LONG_DESCRIPTION = [
  'This preview description is intentionally long so the product page can be checked for readable wrapping, paragraph breaks, and Show more behaviour.',
  'The first paragraph stays fully visible. Later paragraphs keep the same contrast and spacing instead of fading out.',
  'A second paragraph continues the same supplier-style copy with enough length to trigger progressive disclosure on desktop and mobile.',
  'A third paragraph confirms that expanded text remains selectable and that Show less returns the section to the collapsed height.',
  'A fourth paragraph adds more lines so the collapsed state is shorter than the full description on a 390 pixel viewport.',
].join('\n\n');

/** Overlay presentation fields on the loaded listing. Booking identifiers stay unchanged. */
export function applyPdpContentPreview(
  tour: TourPackage,
  mode: PdpContentPreviewMode | null
): TourPackage {
  if (!mode) return tour;
  if (mode === 'minimal') {
    return {
      ...tour,
      subtitle: '',
      highlights: [],
      itinerary: [],
      includes: [],
      excludes: [],
      meetingPoint: '',
      pickupInstructions: '',
      difficulty: 'Easy',
      listingExtras: {
        ...(tour.listingExtras ?? {}),
        knowBeforeYouGo: '',
        whatToBring: '',
        whatToBringIds: [],
        notSuitableForIds: [],
        accessibilitySummary: '',
        accessibilityFeatureIds: [],
        additionalInfo: '',
        typicalTimelineNotes: '',
      },
    };
  }
  if (mode === 'missing') {
    return {
      ...tour,
      subtitle: '',
      highlights: tour.highlights.slice(0, 1),
      itinerary: [],
      excludes: [],
      listingExtras: {
        ...(tour.listingExtras ?? {}),
        additionalLanguages: [],
        accessibilitySummary: '',
        accessibilityFeatureIds: [],
        typicalTimelineNotes: '',
      },
    };
  }
  if (mode === 'long') {
    return { ...tour, description: LONG_DESCRIPTION };
  }
  if (mode === 'itinerary') {
    return {
      ...tour,
      startLocation: 'Rovaniemi',
      endLocation: 'Rovaniemi',
      itinerary: [
        {
          day: 1,
          title: 'Hotel pickup',
          description: 'The guide meets the group in the city pickup area.',
          meals: '',
          location: 'Rovaniemi',
          activities: ['Pickup'],
        },
        {
          day: 1,
          title: 'Wilderness drive',
          description: 'The vehicle leaves the city lights for darker viewing areas.',
          meals: '',
          location: 'Lapland wilderness',
          activities: ['Scenic drive'],
        },
        {
          day: 1,
          title: 'Aurora stop',
          description: 'The group stops where the sky is clearest that night.',
          meals: '',
          location: 'Viewing site',
          activities: ['Northern Lights viewing', 'Photography'],
        },
      ],
    };
  }
  if (mode === 'extensive') {
    return {
      ...tour,
      subtitle: 'A guided evening hunt with hotel pickup and photography.',
      highlights: [
        ...(tour.highlights ?? []),
        'Small-group guiding',
        'Warm drinks during the hunt',
      ].filter(Boolean),
      includes: [...(tour.includes ?? []), 'Guide', 'Hotel pickup'].filter(
        (item, index, all) => item && all.indexOf(item) === index
      ),
      excludes: ['Hotel stay', 'Personal expenses'],
      itinerary: [
        {
          day: 1,
          title: 'Pickup',
          description: 'Meet the guide in the pickup area.',
          meals: '',
          location: 'Rovaniemi',
          activities: ['Hotel pickup'],
        },
        {
          day: 1,
          title: 'Hunt',
          description: 'Drive to the best available viewing site.',
          meals: '',
          location: 'Lapland',
          activities: ['Aurora viewing'],
        },
      ],
      listingExtras: {
        ...(tour.listingExtras ?? {}),
        additionalLanguages: ['fi'],
        knowBeforeYouGo: 'Dress for Arctic conditions. The route depends on the sky.',
        whatToBringIds: ['warm_clothing', 'winter_boots'],
        additionalInfo: 'The tour can run longer if the lights appear farther from the city.',
      },
    };
  }
  if (mode === 'pickup') {
    const option = firstOption(tour);
    return withOption(
      {
        ...tour,
        experienceStartStyle: 'operator_pickup',
      },
      {
        fulfillment: 'pickup',
        pickupPlace: option?.pickupPlace || 'Rovaniemi',
        pickupCenterLat: option?.pickupCenterLat ?? 66.5039,
        pickupCenterLng: option?.pickupCenterLng ?? 25.7294,
        pickupRadiusKm: option?.pickupRadiusKm ?? 19,
      }
    );
  }
  if (mode === 'meeting') {
    return withOption(
      {
        ...tour,
        experienceStartStyle: 'fixed_meeting_place',
        meetingPoint: tour.meetingPoint?.trim() || 'Rovaniemi visitor centre',
      },
      {
        fulfillment: 'meeting_point',
        pickupPlace: 'Rovaniemi visitor centre',
        meetingLat: 66.5039,
        meetingLng: 25.7294,
      }
    );
  }
  return tour;
}

export function pdpContentPreviewReviews(listingId: string): ReviewDisplay[] {
  return [
    {
      id: 'preview-review-1',
      listing_id: listingId,
      guest_name: 'Alex M.',
      is_anonymous: false,
      rating: 5,
      title: 'Clear guiding',
      comment:
        'The guide explained the forecast, kept the group together, and stayed out until the lights appeared. Pickup was on time and the photographs were ready the next day.',
      images: [],
      created_at: '2026-12-12T18:00:00.000Z',
      verified: true,
    },
    {
      id: 'preview-review-2',
      listing_id: listingId,
      guest_name: 'Priya S.',
      is_anonymous: false,
      rating: 4,
      title: 'Worth the cold',
      comment: 'Long evening, well organised, and the meeting details were clear before departure.',
      images: [],
      created_at: '2026-12-04T18:00:00.000Z',
      verified: true,
    },
  ];
}

export function pdpContentPreviewRelated(current: TourPackage): TourPackage[] {
  const base = (id: string, title: string, city: string, tourType: TourPackage['tourType']): TourPackage => ({
    ...current,
    id,
    title,
    city,
    destination: `${city}, Finland`,
    tourType,
    image: current.image,
    status: 'published',
    listingExtras: {
      ...(current.listingExtras ?? {}),
      bookingOptions: [],
    },
  });
  return [
    base('pdp-related-same-dest', 'Rovaniemi evening photography walk', current.city || 'Rovaniemi', current.tourType),
    base('pdp-related-nearby', 'Levi husky farm visit', 'Levi', 'adventure'),
    base('pdp-related-culture', 'Santa Claus Village visit', current.city || 'Rovaniemi', 'cultural'),
  ];
}
