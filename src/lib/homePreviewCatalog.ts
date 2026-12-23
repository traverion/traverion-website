import type { TourPackage } from '../types/tour';

export type HomePreviewMode = '0' | '1' | '2' | '4' | '12' | 'multi';

const PREVIEW_MODES: HomePreviewMode[] = ['0', '1', '2', '4', '12', 'multi'];

const IMAGES = [
  '/vacation1.jpg',
  '/banner1.jpg',
  '/thailand1.jpg',
  '/laos1.jpg',
  '/cambodia1.jpg',
  '/myanmar1.jpg',
  '/vietnam1.jpg',
  '/beachphoto1.jpg',
  '/beachphoto2.jpg',
] as const;

const CITIES = [
  { city: 'Rovaniemi', country: 'Finland', region: 'Lapland' },
  { city: 'Helsinki', country: 'Finland', region: 'Uusimaa' },
  { city: 'Tromso', country: 'Norway', region: 'Troms' },
  { city: 'Reykjavik', country: 'Iceland', region: 'Capital Region' },
] as const;

function previewListing(
  index: number,
  place: (typeof CITIES)[number]
): TourPackage {
  return {
    id: `home-preview-${index + 1}`,
    title: `${place.city} experience ${index + 1}`,
    destination: `${place.city}, ${place.country}`,
    duration: '3 hours',
    style: 'Local experience',
    startLocation: place.city,
    endLocation: place.city,
    price: {
      startingFrom: 89 + index * 10,
      currency: 'EUR',
      perPerson: true,
      twinOccupancy: false,
      customQuote: false,
      singleSupplement: 0,
      validity: '',
    },
    category: '4*',
    tourType: 'adventure',
    validity: '',
    image: IMAGES[index % IMAGES.length],
    description: 'Local preview listing for homepage layout checks.',
    highlights: [],
    itinerary: [],
    includes: [],
    excludes: [],
    hotels: [],
    difficulty: 'Easy',
    groupSize: 'Small group',
    bestTime: 'Year-round',
    rating: 0,
    reviews: 0,
    isPopular: false,
    city: place.city,
    region: place.region,
    country: place.country,
    status: 'published',
  };
}

/** Local visual-test catalog. Never used on production or preview hosts. */
export function readHomePreviewMode(): HomePreviewMode | null {
  if (!import.meta.env.DEV) return null;
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return null;
  const value = new URLSearchParams(window.location.search).get('homePreview');
  return PREVIEW_MODES.includes(value as HomePreviewMode) ? (value as HomePreviewMode) : null;
}

export function buildHomePreviewCatalog(mode: HomePreviewMode): TourPackage[] {
  if (mode === '0') return [];
  if (mode === 'multi') {
    return CITIES.flatMap((place, cityIndex) =>
      [0, 1, 2].map((offset) => previewListing(cityIndex * 3 + offset, place))
    );
  }
  const count = mode === '12' ? 14 : Number(mode);
  return Array.from({ length: count }, (_, index) => previewListing(index, CITIES[0]));
}
