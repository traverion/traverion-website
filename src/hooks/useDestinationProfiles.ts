import { useEffect, useState } from 'react';
import { fetchDestinationProfiles, type DestinationProfile } from '../lib/destination-profiles';

export function useDestinationProfiles(): DestinationProfile[] {
  const [profiles, setProfiles] = useState<DestinationProfile[]>([]);
  useEffect(() => {
    let cancelled = false;
    void fetchDestinationProfiles().then((rows) => {
      if (!cancelled) setProfiles(rows);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return profiles;
}
