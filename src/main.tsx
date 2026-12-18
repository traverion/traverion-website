import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { validateDeploymentEnvironment } from './lib/deployment-environment';
import { installStaleChunkReload } from './lib/stale-chunk-reload';
import { installWebVitalsLite } from './lib/web-vitals-lite';
import {
  redirectIfPasswordRecoveryLandingInWrongPlace,
  redirectLegacyTravelerResetPasswordPath,
} from './lib/authRecoveryRedirect';
import { redirectMainDomainAdminToStaffLogin } from './lib/adminHost';
import {
  redirectTravelerMarketingSupplierPathsToPartnerHost,
  rewriteTravelerMarketingLoginToTravelerAuth,
  rewriteLegacySupplierPathsOnPartnerHost,
  normalizePartnerHostForSupplierSpa,
} from './lib/partnerHost';
import App from './App.tsx';
import './index.css';

const deploymentCheck = validateDeploymentEnvironment({
  deployment: import.meta.env.VITE_DEPLOYMENT_ENV as string | undefined,
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  publishableKey: import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined,
});
if (!deploymentCheck.ok) {
  const root = document.getElementById('root');
  if (root) root.textContent = deploymentCheck.error;
  throw new Error(deploymentCheck.error);
}

installStaleChunkReload();
installWebVitalsLite();

redirectIfPasswordRecoveryLandingInWrongPlace();
redirectLegacyTravelerResetPasswordPath();
redirectMainDomainAdminToStaffLogin();
redirectTravelerMarketingSupplierPathsToPartnerHost();
rewriteTravelerMarketingLoginToTravelerAuth();
rewriteLegacySupplierPathsOnPartnerHost();
normalizePartnerHostForSupplierSpa();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
