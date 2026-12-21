import { supabase, isSupabaseConfigured } from './supabase';
import { slugifyPlace } from './destinationCover';

export type DestinationProfile = {
  slug: string;
  kind: 'country' | 'region' | 'city';
  label: string;
  parentSlug: string | null;
  coverImageUrl: string | null;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
};

type DestinationProfileRow = {
  slug: string;
  kind: 'country' | 'region' | 'city';
  label: string;
  parent_slug: string | null;
  cover_image_url: string | null;
  description: string | null;
  seo_title: string | null;
  seo_description: string | null;
};

let cache: DestinationProfile[] | null = null;
let inflight: Promise<DestinationProfile[]> | null = null;

function mapRow(row: DestinationProfileRow): DestinationProfile {
  return {
    slug: slugifyPlace(row.slug),
    kind: row.kind,
    label: row.label,
    parentSlug: row.parent_slug ? slugifyPlace(row.parent_slug) : null,
    coverImageUrl: row.cover_image_url?.trim() || null,
    description: row.description?.trim() || null,
    seoTitle: row.seo_title?.trim() || null,
    seoDescription: row.seo_description?.trim() || null,
  };
}

export function clearDestinationProfileCache() {
  cache = null;
  inflight = null;
}

export async function fetchDestinationProfiles(): Promise<DestinationProfile[]> {
  if (!isSupabaseConfigured() || !supabase) return [];
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    const { data, error } = await supabase
      .from('destination_profiles')
      .select('slug,kind,label,parent_slug,cover_image_url,description,seo_title,seo_description');
    if (error) {
      inflight = null;
      return [];
    }
    cache = ((data ?? []) as DestinationProfileRow[]).map(mapRow);
    inflight = null;
    return cache;
  })();
  return inflight;
}

export function destinationProfileBySlug(
  profiles: DestinationProfile[],
  slug: string | null | undefined
): DestinationProfile | null {
  const needle = slugifyPlace(slug ?? '');
  if (!needle) return null;
  return profiles.find((profile) => profile.slug === needle) ?? null;
}
