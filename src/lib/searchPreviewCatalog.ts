import type { TourPackage } from '../types/tour';
import { buildCardPreviewCatalog } from './cardPreviewCatalog';

export type SearchPreviewCount = '0' | '1' | '2' | '3' | '4' | '12' | '50';

const COUNTS: SearchPreviewCount[] = ['0', '1', '2', '3', '4', '12', '50'];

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

const PLACES = [
  { city: 'Rovaniemi', country: 'Finland', region: 'Lapland' },
  { city: 'Helsinki', country: 'Finland', region: 'Uusimaa' },
  { city: 'Tromso', country: 'Norway', region: 'Troms' },
] as const;

function previewTour(index: number): TourPackage {
  const place = PLACES[index % PLACES.length];
  return {
    id: `search-preview-tour-${index + 1}`,
    title: `${place.city} experience ${index + 1}`,
    destination: `${place.city}, ${place.country}`,
    duration: index % 2 === 0 ? '3 hours' : '5 hours',
    style: 'Local experience',
    startLocation: place.city,
    endLocation: place.city,
    price: {
      startingFrom: 79 + (index % 9) * 10,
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
    listingExtras: { galleryImageUrls: [IMAGES[(index + 1) % IMAGES.length]] },
    description: 'Local preview listing for search layout checks.',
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
    experienceStartStyle: 'operator_pickup',
    tags: index % 3 === 0 ? ['free-cancellation'] : [],
    cancellationPolicy: index % 3 === 0 ? 'Free cancellation up to 24 hours before' : '',
    experienceLanguage: index % 2 === 0 ? 'en' : 'fi',
  };
}

/** Local visual-test catalog. Never used on production or preview hosts. */
export function readSearchPreviewCount(): SearchPreviewCount | null {
  if (!import.meta.env.DEV) return null;
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return null;
  const value = new URLSearchParams(window.location.search).get('searchPreview');
  return COUNTS.includes(value as SearchPreviewCount) ? (value as SearchPreviewCount) : null;
}

export function buildSearchPreviewTours(count: SearchPreviewCount): TourPackage[] {
  const n = Number(count);
  return Array.from({ length: n }, (_, index) => previewTour(index));
}

export function buildSearchPreviewStays(count: SearchPreviewCount): TourPackage[] {
  const stay = buildCardPreviewCatalog().find((item) => item.listingExtras?.inventoryFamily === 'stay');
  if (!stay) return [];
  const n = Number(count);
  return Array.from({ length: n }, (_, index) => ({
    ...stay,
    id: `search-preview-stay-${index + 1}`,
    title: `${stay.city ?? 'Rovaniemi'} stay ${index + 1}`,
  }));
}

export function buildSearchPreviewRentals(count: SearchPreviewCount): TourPackage[] {
  const rental = buildCardPreviewCatalog().find((item) => item.listingExtras?.inventoryFamily === 'rental');
  if (!rental) return [];
  const n = Number(count);
  return Array.from({ length: n }, (_, index) => ({
    ...rental,
    id: `search-preview-rental-${index + 1}`,
    title: `${rental.city ?? 'Rovaniemi'} rental ${index + 1}`,
  }));
}
