import { useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../../lib/supabase';
import { isPartnerMarketingPathForCurrentHost } from '../../lib/partnerHost';
import {
  PARTNER_EMAIL_VERIFIED_PATH,
  PARTNER_LANDING_DEV_PATH,
  PARTNER_RESET_PASSWORD_PATH,
  PARTNER_SIGNUP_PATH,
  partnerMarketingPageFromPathname,
} from '../../lib/partnerPortalPaths';
import PartnerAuthPage from './PartnerAuthPage';
import PartnerLandingPage from './PartnerLandingPage';
import PartnerMarketingStaticPage from './PartnerMarketingStaticPage';
import PartnerEmailVerifiedPage from './PartnerEmailVerifiedPage';
import PartnerResetPasswordPage from './PartnerResetPasswordPage';

function normalize(pathname: string): string {
  return pathname.replace(/\/$/, '') || '/';
}

function isLanding(pathname: string): boolean {
  const path = normalize(pathname);
  if (path === PARTNER_LANDING_DEV_PATH) return true;
  return window.location.hostname === 'partner.traverion.com' && path === '/';
}

/**
 * Login, signup, landing, legal pages, and confirmation links.
 * These mount before the partner workspace and before supplier data loads.
 */
export default function PartnerPublicRoutes({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [pathEpoch, setPathEpoch] = useState(0);
  useEffect(() => {
    const onPop = () => setPathEpoch((value) => value + 1);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  void pathEpoch;

  const pathname = window.location.pathname;
  const path = normalize(pathname);
  if (path === PARTNER_EMAIL_VERIFIED_PATH) return <PartnerEmailVerifiedPage />;
  if (path === PARTNER_RESET_PASSWORD_PATH) return <PartnerResetPasswordPage />;
  const marketing = partnerMarketingPageFromPathname(pathname);
  if (marketing && isPartnerMarketingPathForCurrentHost(pathname)) {
    return <PartnerMarketingStaticPage pageId={marketing} />;
  }
  if (isLanding(pathname)) return <PartnerLandingPage />;
  return (
    <PartnerAuthPage
      mode={path === PARTNER_SIGNUP_PATH ? 'signup' : 'signin'}
      onAuthenticated={onAuthenticated}
      isSupabase={isSupabaseConfigured()}
    />
  );
}
