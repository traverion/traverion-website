import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tourPreviewStageRows } from '../../../lib/listing-preview-readiness';
import type { TourOnboardingCheck } from '../../../lib/tour-onboarding';

const __dirname = dirname(fileURLToPath(import.meta.url));

const incompleteTour: TourOnboardingCheck = {
  experienceKind: '',
  experienceLanguage: '',
  city: '',
  country: '',
  title: '',
  subtitle: '',
  description: '',
  includes: [],
  excludes: [],
  bookingOptions: [],
  optionsContinueReady: false,
  photoCount: 0,
  photosPublishReady: false,
  isNewCreation: true,
  bookingContactPhoneE164: '',
  additionalLanguages: [],
};

describe('ListingPreviewPublishStage', () => {
  it('uses a wide traveler preview, viewport modes, and a real-stage checklist', () => {
    const stage = readFileSync(resolve(__dirname, 'ListingPreviewPublishStage.tsx'), 'utf8');
    const panel = readFileSync(resolve(__dirname, 'ListingPublishReadinessPanel.tsx'), 'utf8');
    const preview = readFileSync(resolve(__dirname, 'ListingTravelerPreview.tsx'), 'utf8');
    const gallery = readFileSync(resolve(__dirname, '../../ListingPdpPhotoGallery.tsx'), 'utf8');
    const workspace = readFileSync(resolve(__dirname, 'ListingCreationWorkspace.tsx'), 'utf8');
    const stay = readFileSync(resolve(__dirname, 'StayOnboardingFlow.tsx'), 'utf8');
    const css = readFileSync(resolve(__dirname, '../../../index.css'), 'utf8');

    expect(stage).toContain('Preview & Publish');
    expect(stage).toContain('setViewport');
    expect(stage).toContain('listing-preview-frame--mobile');
    expect(stage).toContain('Desktop');
    expect(stage).toContain('Mobile');
    expect(panel).toContain('Ready to publish');
    expect(panel).toContain('Preventing publication');
    expect(panel).toContain('Edit');
    expect(panel).toContain('Back to Listings');
    expect(preview).toContain('ListingPdpPhotoGallery');
    expect(preview).toContain('TourListingSections');
    expect(preview).toContain('StayTravelerPreview');
    expect(preview).toContain('RentalTravelerPreview');
    expect(preview).not.toContain('Supplier preview');
    expect(preview).not.toContain('bookingContactPhone');
    expect(preview).not.toContain('internalReference');
    expect(preview).not.toContain('stayCheckInAddress');
    expect(gallery).toContain('object-cover');
    expect(gallery).toContain("layout?: 'responsive' | 'desktop' | 'mobile'");
    expect(gallery).toContain("layout === 'desktop'");
    expect(gallery).toContain('h-full min-h-0');
    expect(gallery).toContain('photoCount === 3');
    expect(gallery).toContain('object-cover');
    expect(workspace).toContain('wide={wide}');
    expect(css).toContain('.listing-creation-column--wide');
    expect(css).toContain('max-width: 1160px');
    expect(css).toContain('minmax(0, 3fr) minmax(16.5rem, 1fr)');
    expect(stay).toContain('onFinalPreview');
    expect(stay).not.toContain('This is what guests see');
    expect(stay).not.toContain('Ready to publish?');
  });

  it('derives tour checklist completion from stage validation', () => {
    const rows = tourPreviewStageRows(incompleteTour);
    expect(rows.length).toBeGreaterThan(8);
    expect(rows.every((row) => row.id !== 'preview')).toBe(true);
    expect(rows.find((row) => row.id === 'languages-contact')?.ready).toBe(false);
    expect(rows.find((row) => row.id === 'highlights')?.ready).toBe(true);
  });
});
