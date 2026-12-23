import type { ListingDiscount } from '../data/supabase-discounts';
import type { TourPackage } from '../types/tour';

const CARD_PREVIEW_FLAG = 'grid';

function baseTour(partial: Partial<TourPackage> & Pick<TourPackage, 'id' | 'title'>): TourPackage {
  return {
    destination: 'Rovaniemi, Finland',
    duration: '5 hours',
    style: 'Local experience',
    startLocation: 'Rovaniemi',
    endLocation: 'Rovaniemi',
    price: {
      startingFrom: 149,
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
    image: '/vacation1.jpg',
    description: 'Local preview listing for product card layout checks.',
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
    city: 'Rovaniemi',
    region: 'Lapland',
    country: 'Finland',
    status: 'published',
    experienceStartStyle: 'operator_pickup',
    tags: ['free-cancellation'],
    cancellationPolicy: 'Free cancellation up to 24 hours before',
    ...partial,
  };
}

/** Local visual-test catalog. Never used on production or preview hosts. */
export function readCardPreviewMode(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return false;
  return new URLSearchParams(window.location.search).get('cardPreview') === CARD_PREVIEW_FLAG;
}

export function buildCardPreviewCatalog(): TourPackage[] {
  return [
    baseTour({
      id: 'card-preview-long-title',
      title: 'Guaranteed Northern Lights Tour with hotel pickup across Rovaniemi and nearby villages',
      listingExtras: { galleryImageUrls: ['/banner1.jpg', '/thailand1.jpg'] },
    }),
    baseTour({
      id: 'card-preview-missing-photo',
      title: 'Evening photography walk',
      image: '',
      duration: '2 hours',
      tags: [],
      cancellationPolicy: '',
      experienceStartStyle: 'fixed_meeting_place',
    }),
    baseTour({
      id: 'card-preview-usd',
      title: 'City highlights walk',
      image: '/laos1.jpg',
      price: {
        startingFrom: 89,
        currency: 'USD',
        perPerson: true,
        twinOccupancy: false,
        customQuote: false,
        singleSupplement: 0,
        validity: '',
      },
      duration: '3 hours',
      tags: [],
      cancellationPolicy: '',
    }),
    baseTour({
      id: 'card-preview-discount',
      title: 'Husky farm visit',
      image: '/cambodia1.jpg',
      price: {
        startingFrom: 180,
        currency: 'EUR',
        perPerson: true,
        twinOccupancy: false,
        customQuote: false,
        singleSupplement: 0,
        validity: '',
      },
    }),
    baseTour({
      id: 'card-preview-stay',
      title: 'Lakeside cabin for four',
      image: '/beachphoto1.jpg',
      listingExtras: {
        inventoryFamily: 'stay',
        galleryImageUrls: ['/beachphoto2.jpg'],
        stay: {
          propertyType: 'Cabin',
          bedrooms: 2,
          maxGuests: 4,
          nightlyPriceUsd: 165,
        },
      },
      price: {
        startingFrom: 165,
        currency: 'EUR',
        perPerson: false,
        twinOccupancy: false,
        customQuote: false,
        singleSupplement: 0,
        validity: '',
      },
      tags: [],
      cancellationPolicy: '',
    }),
    baseTour({
      id: 'card-preview-rental',
      title: 'Fatbike rental',
      image: '/myanmar1.jpg',
      listingExtras: {
        inventoryFamily: 'rental',
        rental: {
          category: 'bikes',
          returnSameAsPickup: true,
          calendarDayRentals: true,
          durationMode: 'daily',
          bufferMinutes: 0,
          bookingNoticeHours: 0,
          operatingDays: [],
          sharedPricing: { currency: 'EUR', pricePerDayMinor: 4500 },
          variants: [
            {
              id: 'card-preview-rental-standard',
              name: 'Standard',
              quantity: 4,
              pricingOverride: null,
            },
          ],
          highlights: [],
          inclusions: [],
          extras: [],
          specifications: {},
          requirements: {},
          creatorComplete: true,
        },
      },
      price: {
        startingFrom: 45,
        currency: 'EUR',
        perPerson: false,
        twinOccupancy: false,
        customQuote: false,
        singleSupplement: 0,
        validity: '',
      },
      tags: [],
      cancellationPolicy: '',
    }),
    baseTour({
      id: 'card-preview-single-photo',
      title: 'Santa Claus Village transfer',
      image: '/vietnam1.jpg',
      duration: '1 hour',
    }),
    baseTour({
      id: 'card-preview-rated',
      title: 'Aurora photography workshop',
      image: '/banner1.jpg',
      listingExtras: { galleryImageUrls: ['/vacation1.jpg'] },
    }),
  ];
}

export function buildCardPreviewDiscounts(): Map<string, ListingDiscount[]> {
  return new Map([
    [
      'card-preview-discount',
      [
        {
          id: 'card-preview-discount-offer',
          listing_id: 'card-preview-discount',
          type: 'percent',
          value: 15,
          code: null,
          valid_from: null,
          valid_until: null,
          booking_option_id: null,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    ],
  ]);
}

export function buildCardPreviewReviews(): Map<string, { rating: number; count: number }> {
  return new Map([['card-preview-rated', { rating: 4.8, count: 26 }]]);
}
