import { describe, expect, it } from 'vitest';
import {
  PRODUCTION_SUPABASE_PROJECT_REF,
  STAGING_SUPABASE_PROJECT_REF,
  hostIsAdmin,
  hostIsPartner,
  hostIsTravelerMarketing,
  staffLoginUrlForMarketingHost,
  validateDeploymentEnvironment,
} from './deployment-environment';

const stagingUrl = `https://${STAGING_SUPABASE_PROJECT_REF}.supabase.co`;
const productionUrl = `https://${PRODUCTION_SUPABASE_PROJECT_REF}.supabase.co`;

describe('deployment environment isolation', () => {
  it('accepts staging only with the staging project and test Stripe keys', () => {
    expect(
      validateDeploymentEnvironment({
        deployment: 'staging',
        supabaseUrl: stagingUrl,
        publishableKey: 'pk_test_example',
        secretKey: 'sk_test_example',
      }).ok,
    ).toBe(true);
  });

  it('rejects a staging build pointed at production or a live key', () => {
    expect(
      validateDeploymentEnvironment({
        deployment: 'staging',
        supabaseUrl: productionUrl,
        publishableKey: 'pk_test_example',
      }).ok,
    ).toBe(false);
    expect(
      validateDeploymentEnvironment({
        deployment: 'staging',
        supabaseUrl: stagingUrl,
        publishableKey: 'pk_live_example',
      }).ok,
    ).toBe(false);
    expect(
      validateDeploymentEnvironment({
        deployment: 'staging',
        supabaseUrl: stagingUrl,
        secretKey: 'sk_live_example',
      }).ok,
    ).toBe(false);
  });

  it('rejects a production build pointed at staging', () => {
    expect(
      validateDeploymentEnvironment({ deployment: 'production', supabaseUrl: stagingUrl }).ok,
    ).toBe(false);
  });

  it('keeps the three staging surfaces on their own hosts', () => {
    expect(hostIsTravelerMarketing('staging.traverion.com')).toBe(true);
    expect(hostIsPartner('partner.staging.traverion.com')).toBe(true);
    expect(hostIsAdmin('admin.staging.traverion.com')).toBe(true);
    expect(hostIsPartner('preview.vercel.app', 'staging', 'partner')).toBe(true);
    expect(hostIsPartner('preview.vercel.app', 'production', 'partner')).toBe(false);
    expect(hostIsAdmin('partner.traverion.com')).toBe(false);
  });

  it('sends a staging marketing host to staging staff login', () => {
    expect(
      staffLoginUrlForMarketingHost({
        hostname: 'staging.traverion.com',
        adminPortalUrl: 'https://admin.traverion.com',
      }),
    ).toBe('https://admin.staging.traverion.com/login');
    expect(
      staffLoginUrlForMarketingHost({
        hostname: 'www.traverion.com',
        deployment: 'production',
      }),
    ).toBe('https://admin.traverion.com/login');
  });
});
