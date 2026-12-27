import { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, Plus } from 'lucide-react';
import { TourPackage } from '../../types/tour';
import type { ListingBookingOption, ListingExtras, ListingOptionSchedule, ScheduleStyle, VenueSetting } from '../../types/listingExtras';
import {
  formatBookingOptionDuration,
  isListingBookingOptionEffectivelyEmpty,
  materializedBookingOptions,
  normalizeListingBookingOption,
  parseBookingOptionDuration,
  parseListingExtras,
  TRAVERION_STANDARD_CANCELLATION_POLICY,
} from '../../types/listingExtras';
import {
  STAY_CANCELLATION_PRESETS,
  normalizeStayCancellationPreset,
  stayCancellationPresetLabel,
  stayGuestCancellationPolicyText,
  type StayCancellationPreset,
} from '../../lib/stay-cancellation-preset';
import ListingImageFields from '../../components/supplier/ListingImageFields';
import ListingInformationStage from '../../components/supplier/listing-creation/ListingInformationStage';
import { ListingPreviewPublishStage } from '../../components/supplier/listing-creation/ListingPreviewPublishStage';
import { TourTravelerPreview } from '../../components/supplier/listing-creation/ListingTravelerPreview';
import { tourPreviewStageRows } from '../../lib/listing-preview-readiness';
import {
  normalizeAccessibilityFeatureIds,
  normalizeNotSuitableForIds,
  normalizeSpokenLanguageIds,
  normalizeWhatToBringIds,
} from '../../lib/listing-information-catalogs';
import { useAuth } from '../../contexts/AuthContext';
import { fetchBookingsForSupplier, type BookingRow } from '../../data/supabase-bookings';
import { scheduleSpotsBelowSoldWarning, scheduleDepartureTimeMoveBlockReason } from '../../lib/capacity-reduction-warn';
import {
  occupyingGuestsForBookingOption,
  occupyingGuestsForOptionDeparture,
  removeBookingOptionOccupancyNotice,
  removeScheduleOccupancyNotice,
  schedulePersistAbandonsOccupiedSlot,
} from '../../lib/schedule-edit-impact';
import { summarizeOptionPricing } from '../../lib/price-categories';
import { headlineStartingAmountFromBookingOptions } from '../../lib/headline-price';
import { listingDurationForPersist } from '../../lib/listing-option-ownership';
import { itineraryForListingPersist } from '../../lib/tour-itinerary';
import { syncLinkedPickupCenters, travelerDestinationLabel, verifiedDestination } from '../../lib/destination-place';
import {
  TOUR_OPTION_SCENE_COUNT,
  clampTourOptionSceneIndex,
  duplicateBookingOption,
  nextTourOptionScene,
  previousTourOptionScene,
  readyBookingOptions,
  tourOptionReadiness,
  upsertBookingOption,
} from '../../lib/listing-option-scenes';
import {
  canContinueTourOptionScene,
  canVisitTourOptionScene,
  isTourOptionSceneSatisfied,
  lastTourOptionMeetingPart,
  tourOptionContextNavItems,
  tourOptionLockedReason,
  tourOptionSceneContinueHint,
  TOUR_OPTION_SCENES,
} from '../../lib/listing-option-progression';
import {
  OPTION_EDITOR_NEW_ID,
  clearOptionMeetingPart,
  clearOptionPricingPart,
  clearOptionSetupPart,
  optionEditorUrlId,
  readOptionEditorUrl,
  readOptionMeetingPart,
  readOptionPricingPart,
  readOptionSetupPart,
  writeOptionEditorUrl,
  writeOptionMeetingPart,
  writeOptionPricingPart,
  writeOptionSetupPart,
} from '../../lib/listing-option-editor-url';
import {
  bookingOptionIdentityIssues,
  bookingOptionSchedulePrereqIssues,
  firstBookingOptionIssueFocusId,
  getBookingOptionValidationMessages,
} from '../../lib/listing-option-validation';
import {
  blankOptionSchedule,
  duplicateOptionSchedule,
  ensureExplicitSchedules,
  hydrateScheduleCapacityFromOption,
  isImplicitScheduleId,
  listingOptionHasSchedules,
  newListingOptionScheduleId,
  removeOptionSchedule,
  upsertOptionSchedule,
} from '../../lib/listing-option-schedules';
import {
  canContinueTourScheduleScene,
  canVisitTourScheduleScene,
  firstScheduleIssueFocusId,
  nextTourScheduleScene,
  previousTourScheduleScene,
  scheduleCanSaveReady,
  tourScheduleSceneContinueHint,
  clampTourScheduleSceneIndex,
} from '../../lib/listing-schedule-wizard';
import {
  compactPhotoSlotsAndLabels,
  normalizePhotoSlots,
  normalizePhotoSlotLabels,
  normalizePhotoOriginalUrls,
  normalizePhotoCropSettings,
  orderedPhotoUrls,
  photoSlotsFromTourPackage,
  isPlaceholderListingImageUrl,
  LISTING_PHOTO_GRID_SLOTS,
  LISTING_PHOTO_MAX,
  LISTING_PHOTO_MIN,
  type ListingPhotoCropSettings,
} from '../../lib/listingPhotoGrid';
import { getListingPublishBlockers, publishBlockerListingWizardStep } from '../../lib/listingPublishGate';
import { applyListingSaveStatus } from '../../lib/listing-form-save';
import { stayFormCheckInOutFromExtras } from '../../lib/stay-form-check-times';
import {
  normalizeBookingCutoffHours,
  resolveDepartureTimezone,
  TRAVERION_DEPARTURE_TIMEZONE,
} from '../../lib/tour-departure-cutoff';
import {
  detectListingDepartureTimezone,
  listingTimezoneMatchesAuto,
} from '../../lib/listing-location-timezone';
import {
  listingPublishTruth,
  reviewBasicsSummary,
  reviewDetailsSummary,
  reviewInformationSummary,
  reviewOptionsSummary,
  reviewPhotosSummary,
  reviewStayLocationSummary,
} from '../../lib/listing-creation-review';
import { listingWizardPersistLabel } from '../../lib/listing-wizard-persist';
import {
  applyChargeModelChangeToOption,
  duplicateOptionForAlternateChargeModel,
  applyChargeModelWithoutReset,
  CHARGE_MODEL_CHANGE_BLOCKED_COPY,
  chargeModelChangeConfirmCopy,
  normalizeScheduleToOptionChargeModel,
  optionChargeModel,
  optionHasSchedulesForChargeModelChange,
} from '../../lib/listing-option-charge-model';
import { changeListingOptionChargeModel } from '../../data/supabase-option-charge-model';
import { ChargeModelChangeModal } from '../../components/supplier/listing-creation/ChargeModelChangeModal';
import { canAddOptionSchedule } from '../../lib/listing-schedule-list';
import { deriveListingTags } from '../../lib/listing-derived-tags';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import {
  listingCreationNavItems,
  listingCreationProgressCopy,
} from '../../lib/listing-creation-workspace';
import {
  canContinueFromPhotos,
  canVisitListingCreationStep,
  listingCreationContinueHint,
  listingCreationLockedReason,
  listingCreationMissingHint,
  photosMissingItems,
  tourDetailsMissingItems,
} from '../../lib/listing-creation-progression';
import {
  TOUR_BASICS_SCENE_COUNT,
  TOUR_BASICS_SUBTITLE_MAX,
  TOUR_HIGHLIGHT_MAX,
  TOUR_HIGHLIGHT_MIN_VISIBLE,
  canAdvanceTourBasicsScene,
  canSelectTourBasicsScene,
  canAddTourHighlight,
  addTourHighlight,
  removeTourHighlight,
  isTourIdentitySatisfied,
  isTourLocationSatisfied,
  isTourProductTypeSatisfied,
  clampTourBasicsSceneIndex,
  initialTourBasicsSceneIndex,
  nextTourBasicsScene,
  normalizeTourHighlightSlots,
  persistableTourHighlights,
  previousTourBasicsScene,
  tourBasicsSceneForFocusSection,
  type ListingCreationSceneDirection,
} from '../../lib/listing-creation-scenes';
import {
  TOUR_INFORMATION_SCENE_COUNT,
  bumpInformationFarthest,
  canAdvanceTourInformationScene,
  clampTourInformationSceneIndex,
  initialTourInformationSceneIndex,
  nextTourInformationScene,
  previousTourInformationScene,
  tourInformationSceneForFocusSection,
} from '../../lib/listing-information-scenes';
import {
  STAY_HIGHLIGHT_MAX,
  STAY_HIGHLIGHT_MIN_VISIBLE,
  TOUR_EXCLUDE_MAX,
  TOUR_EXCLUDE_MIN_REQUIRED,
  TOUR_EXCLUDE_MIN_VISIBLE,
  TOUR_INCLUDE_MAX,
  TOUR_INCLUDE_MIN_REQUIRED,
  TOUR_INCLUDE_MIN_VISIBLE,
  TOUR_LINE_ITEM_MAX_LENGTH,
  TOUR_LINE_ITEM_MIN_LENGTH,
  addProgressiveSlot,
  areFilledListingLineItemsValid,
  canAddProgressiveSlot,
  clampListingLineItemInput,
  normalizeProgressiveSlots,
  persistableProgressiveSlots,
  removeProgressiveSlot,
} from '../../lib/listing-creation-lines';import { ListingCreationWorkspace } from '../../components/supplier/listing-creation/ListingCreationWorkspace';
import { ListingCreationIdentityPreview } from '../../components/supplier/listing-creation/ListingCreationIdentityPreview';
import { TourBasicsGuidedScenes } from '../../components/supplier/listing-creation/TourBasicsGuidedScenes';
import { TourOptionGuidedScenes } from '../../components/supplier/listing-creation/TourOptionGuidedScenes';
import { TourOptionWorkspace } from '../../components/supplier/listing-creation/TourOptionWorkspace';
import { TourOptionCard } from '../../components/supplier/listing-creation/TourOptionCard';
import { tourOptionCardModel, scheduleBlockedExplanation } from '../../lib/listing-option-card';
import {
  deriveExperienceStartStyleFromOptions,
  optionsWithFulfillment,
} from '../../lib/listing-option-start-style';
import { TourScheduleWorkspace } from '../../components/supplier/listing-creation/TourScheduleWorkspace';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  shouldHydrateExistingListing,
  shouldResetWizardOnEditingIdChange,
} from '../../lib/listing-creation-persist';
import { userFacingError } from '../../lib/userFacingError';
import { partnerToast } from '../../lib/partner-toast';
import { beginMilestone, failMilestone, succeedMilestone } from '../../lib/feedback';
import SavedIndicator from '../../components/feedback/SavedIndicator';
import { useConfirmPrompt } from '../../components/feedback/useConfirmPrompt';
import { feedback } from '../../lib/feedback';
import { normalizeListingForDraftSave } from '../../lib/listingDraftUtils';
import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  MAX_LISTING_TITLE_LENGTH,
  MIN_LISTING_DESCRIPTION_LENGTH,
  MIN_LISTING_TITLE_LENGTH,
  clampListingDescriptionInput,
  clampListingTitleInput,
  isListingDescriptionLengthValid,
  isListingTitleLengthValid,
  isShortDescriptionLengthValid,
  shortDescriptionContinueMessage,
} from '../../lib/listingQualityScore';
import { DEFAULT_CURRENCY, formatMoney, normalizeCurrency } from '../../lib/money';
import { stayAmenityDisplayList } from '../../lib/stay-amenities';
import TraverionLocationSelector from '../../components/supplier/TraverionLocationSelector';
import {
  activeStayOptions,
  ensureStayOptions,
  normalizeStayOptions,
  projectStayOptions,
  stayStartingNightly,
  type StayAccommodationOption,
} from '../../lib/stay-options';
import {
  activeStayUnits,
  normalizeStayUnits,
  stayPropertyTypesForMode,
  stayUnitsReady,
  type StayAccommodationMode,
  type StayUnitDraft,
} from '../../lib/stay-accommodation';
import { normalizeStayRestrictions } from '../../lib/stay-restrictions';
import { normalizeStaySafetyConsiderations } from '../../lib/stay-safety';
import { normalizeStaySeasons, type StaySeasonWindow } from '../../lib/stay-season-quote';
import { normalizeStayBedMix, staySleepCapacity, type StayBedMix } from '../../lib/stay-beds';
import { normalizeStayGuestPolicy } from '../../lib/stay-guest-party';
import { STAY_ARRIVAL_METHODS, stayArrivalMethodHint } from '../../lib/stay-arrival';
import { fetchSupplierProfile } from '../../data/supabase-supplier-profile';
import { STAY_ONBOARDING_SCREENS, stayFinalPreviewIndex, stayScreenIndex, stayScreenIndexForPublishLine, stayScreenIndexFromStorage, stayStageBlocker } from '../../lib/stay-onboarding';
import {
  TOUR_ONBOARDING_SCREENS,
  tourOnboardingScreenStorageKey,
  tourScreenIndex,
  tourScreenIndexFromStorage,
  tourScreenIndexForFocusSection,
  tourScreenIndexForPublishLine,
  tourStageBlocker,
  type TourOnboardingCheck,
} from '../../lib/tour-onboarding';
import { parseLegacyStayAddress, stayAddressKey, stayPinMatchesAddress } from '../../lib/stay-address';
import StayAmenityPicker from '../../components/supplier/listing-creation/StayAmenityPicker';
import StayOptionsStep from '../../components/supplier/listing-creation/StayOptionsStep';
import StayBedroomPhotos from '../../components/supplier/listing-creation/StayBedroomPhotos';
import {
  RENTAL_ONBOARDING_SCREENS,
  rentalPublishBlockers,
  rentalScreenIndexFromStorage,
  rentalScreenIndexForPublishLine,
  rentalStageBlocker,
  type RentalOnboardingCheck,
} from '../../lib/rental-onboarding';
import {
  emptyRentalDetails,
  normalizeRentalDetails,
  rentalStartingFromMajor,
} from '../../lib/rental-details';
import type { RentalDetails } from '../../types/rental';
import { fetchSupplierActiveCommercialTerms } from '../../data/supabase-earnings';

import { publicListingProductUrl } from '../../lib/publicSiteUrl';
import { PARTNER_APP_BASE } from '../../lib/partnerPortalPaths';
import NoticeCallout from '../../components/NoticeCallout';

const StayOnboardingFlow = lazy(() => import('../../components/supplier/listing-creation/StayOnboardingFlow'));
const RentalOnboardingFlow = lazy(() => import('../../components/supplier/listing-creation/RentalOnboardingFlow'));
const TourOnboardingFlow = lazy(() => import('../../components/supplier/listing-creation/TourOnboardingFlow'));

function stayAmenityTokens(raw: string): string[] {
  return raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

const MAX_SUBTITLE_LENGTH = TOUR_BASICS_SUBTITLE_MAX;
const MAX_DESCRIPTION_LENGTH = MAX_LISTING_DESCRIPTION_LENGTH;

const MAX_ACCESSIBILITY_LENGTH = 500;
const MAX_TIMELINE_LENGTH = 800;
const MAX_KNOW_BEFORE_LENGTH = 800;
const MAX_WHAT_TO_BRING_LENGTH = 500;
const MAX_REQUIREMENTS_LENGTH = 500;
const MAX_ADDITIONAL_INFO_LENGTH = 800;

/** Tour stays at 6. Stay is 9: Location through Preview, with Arrival after Photos. */
function wizardStepCount(isStay: boolean): number {
  return isStay ? 9 : 6;
}

/** v7 index → v8. v7 policies (6) and preview (7) move forward for the arrival step. */
function migrateStayWizardV7ToV8(legacy: number): number {
  if (legacy <= 5) return legacy;
  if (legacy === 6) return 7;
  if (legacy === 7) return 8;
  return 0;
}

/** v5 six-step stay index → v6 eight-step index. */
function migrateStayWizardV5ToV6(legacy: number): number {
  if (legacy <= 2) return legacy;
  if (legacy === 3) return 5;
  if (legacy === 4) return 4;
  if (legacy === 5) return 7;
  return 0;
}

/** v6 index → current. v6 was Property, Location, Space, Description, Photos, Pricing, Policies, Preview. */
function migrateStayWizardV6ToV7(legacy: number): number {
  const map = [1, 0, 4, 2, 5, 4, 6, 7];
  return map[legacy] ?? 0;
}

function wizardStepStorageKey(editingId: string | null, isStay: boolean) {
  const version = isStay ? 'v8' : 'v5';
  return `traverion-listing-wizard-step-${version}-${isStay ? 'stay' : 'tour'}-${editingId ?? 'create'}`;
}

function readWizardStepFromStorage(editingId: string | null, isStay: boolean): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const max = wizardStepCount(isStay);
    const raw = sessionStorage.getItem(wizardStepStorageKey(editingId, isStay));
    if (!raw && isStay) {
      const id = editingId ?? 'create';
      const v7 = sessionStorage.getItem(`traverion-listing-wizard-step-v7-stay-${id}`);
      if (v7) {
        const n = Number.parseInt(v7, 10);
        if (Number.isNaN(n)) return null;
        const mapped = migrateStayWizardV7ToV8(n);
        return mapped >= 0 && mapped < max ? mapped : null;
      }
      const v6 = sessionStorage.getItem(`traverion-listing-wizard-step-v6-stay-${id}`);
      if (v6) {
        const n = Number.parseInt(v6, 10);
        if (Number.isNaN(n)) return null;
        const mapped = migrateStayWizardV7ToV8(migrateStayWizardV6ToV7(n));
        return mapped >= 0 && mapped < max ? mapped : null;
      }
      const legacy = sessionStorage.getItem(`traverion-listing-wizard-step-v5-stay-${id}`);
      const n = Number.parseInt(legacy ?? '', 10);
      if (Number.isNaN(n)) return null;
      const mapped = migrateStayWizardV7ToV8(migrateStayWizardV6ToV7(migrateStayWizardV5ToV6(n)));
      return mapped >= 0 && mapped < max ? mapped : null;
    }
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n) || n < 0 || n >= max) return null;
    return n;
  } catch {
    return null;
  }
}

function writeWizardStepToStorage(editingId: string | null, step: number, isStay: boolean) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(wizardStepStorageKey(editingId, isStay), String(step));
  } catch {
    // ignore quota / private mode
  }
}

function clearWizardStepStorage(editingId: string | null, isStay: boolean) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(wizardStepStorageKey(editingId, isStay));
  } catch {
    // ignore
  }
}

function basicsSceneStorageKey(editingId: string | null) {
  return `traverion-listing-wizard-basics-scene-v1-tour-${editingId ?? 'create'}`;
}

function readBasicsSceneFromStorage(editingId: string | null): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(basicsSceneStorageKey(editingId));
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n)) return null;
    return clampTourBasicsSceneIndex(n);
  } catch {
    return null;
  }
}

function writeBasicsSceneToStorage(editingId: string | null, scene: number) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(basicsSceneStorageKey(editingId), String(clampTourBasicsSceneIndex(scene)));
  } catch {
    // ignore quota / private mode
  }
}

function infoSceneStorageKey(editingId: string | null) {
  return `traverion-listing-wizard-info-scene-v1-tour-${editingId ?? 'create'}`;
}

function infoFarthestStorageKey(editingId: string | null) {
  return `traverion-listing-wizard-info-farthest-v1-tour-${editingId ?? 'create'}`;
}

function readInfoSceneFromStorage(editingId: string | null): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(infoSceneStorageKey(editingId));
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n)) return null;
    return clampTourInformationSceneIndex(n);
  } catch {
    return null;
  }
}

function writeInfoSceneToStorage(editingId: string | null, scene: number) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(infoSceneStorageKey(editingId), String(clampTourInformationSceneIndex(scene)));
  } catch {
    // ignore quota / private mode
  }
}

function readInfoFarthestFromStorage(editingId: string | null): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = sessionStorage.getItem(infoFarthestStorageKey(editingId));
    if (!raw) return 0;
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n)) return 0;
    return clampTourInformationSceneIndex(n);
  } catch {
    return 0;
  }
}

function writeInfoFarthestToStorage(editingId: string | null, farthest: number) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(
      infoFarthestStorageKey(editingId),
      String(clampTourInformationSceneIndex(farthest))
    );
  } catch {
    // ignore quota / private mode
  }
}

function listingDraftBackupKey(editingId: string | null) {
  return `traverion_listing_form_v1_${editingId ?? 'new'}`;
}

function migrateListingEditorStorage(fromId: string | null, toId: string, isStay: boolean) {
  if (typeof window === 'undefined' || !toId || fromId === toId) return;
  try {
    const copy = (fromKey: string, toKey: string) => {
      const value = sessionStorage.getItem(fromKey);
      if (value == null) return;
      if (sessionStorage.getItem(toKey) == null) sessionStorage.setItem(toKey, value);
      sessionStorage.removeItem(fromKey);
    };
    const fromKey = fromId ?? 'create';
    copy(wizardStepStorageKey(fromId, isStay), wizardStepStorageKey(toId, isStay));
    copy(basicsSceneStorageKey(fromId), basicsSceneStorageKey(toId));
    copy(infoSceneStorageKey(fromId), infoSceneStorageKey(toId));
    copy(infoFarthestStorageKey(fromId), infoFarthestStorageKey(toId));
    copy(listingDraftBackupKey(fromId), listingDraftBackupKey(toId));
    // Focused creators: preserve the current screen across create → first saved id.
    copy(tourOnboardingScreenStorageKey(fromId), tourOnboardingScreenStorageKey(toId));
    copy(
      `traverion-rental-onboarding-screen-v1-${fromKey}`,
      `traverion-rental-onboarding-screen-v1-${toId}`
    );
    if (isStay) {
      copy(`traverion-stay-onboarding-screen-v2-${fromKey}`, `traverion-stay-onboarding-screen-v2-${toId}`);
      copy(`traverion-stay-onboarding-screen-v2-${fromKey}-pin`, `traverion-stay-onboarding-screen-v2-${toId}-pin`);
      copy(`traverion-stay-onboarding-stage-v1-${fromKey}`, `traverion-stay-onboarding-stage-v1-${toId}`);
      copy(`traverion-stay-onboarding-stage-v1-${fromKey}-pin`, `traverion-stay-onboarding-stage-v1-${toId}-pin`);
    }
  } catch {
    // ignore quota / private mode
  }
}

function readListingDraftBackup(editingId: string | null): ListingFormState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(listingDraftBackupKey(editingId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { form?: ListingFormState; savedAt?: string };
    if (!parsed?.form || typeof parsed.form !== 'object') return null;
    return coerceListingFormState(parsed.form);
  } catch {
    return null;
  }
}

function writeListingDraftBackup(editingId: string | null, form: ListingFormState) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(
      listingDraftBackupKey(editingId),
      JSON.stringify({ savedAt: new Date().toISOString(), form })
    );
  } catch {
    /* quota / private mode */
  }
}

function clearListingDraftBackup(editingId: string | null) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(listingDraftBackupKey(editingId));
  } catch {
    /* ignore */
  }
}

function newBookingOptionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `opt-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createEmptyBookingOption(): ListingBookingOption {
  const id = newBookingOptionId();
  return normalizeListingBookingOption(
    {
      id,
      name: '',
      priceUsd: 0,
      startTime: '',
      duration: '',
      pickupPlace: '',
      minPersons: 1,
      maxPersons: 12,
      maxSpotsPerSlot: 12,
      optionInfo: '',
      weekdays: [true, true, true, true, true, false, false],
      availabilityDateFrom: '',
      availabilityDateTo: '',
      pricingMode: 'uniform',
      schedules: [],
    },
    id
  );
}

function parseMinMaxFromGroupSize(s: string): { min: number; max: number } {
  const t = s.trim();
  const range = t.match(/(\d+)\s*[-–]\s*(\d+)/);
  if (range) {
    const a = parseInt(range[1], 10);
    const b = parseInt(range[2], 10);
    if (!Number.isNaN(a) && !Number.isNaN(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }
  const upTo = t.match(/(?:up to|max\.?)\s*(\d+)/i);
  if (upTo) {
    const n = parseInt(upTo[1], 10);
    if (!Number.isNaN(n)) return { min: 1, max: Math.max(1, n) };
  }
  return { min: 1, max: 12 };
}

function legacyTourToBookingOptions(tour: TourPackage): ListingBookingOption[] {
  const extras = parseListingExtras(tour.listingExtras as unknown);
  if (extras.bookingOptions && extras.bookingOptions.length > 0) {
    return extras.bookingOptions;
  }
  const { min, max } = parseMinMaxFromGroupSize(tour.groupSize ?? '');
  const hi = Math.max(min, max);
  return [
    normalizeListingBookingOption(
      {
        id: newBookingOptionId(),
        name: 'Standard',
        priceUsd: typeof tour.price?.startingFrom === 'number' ? tour.price.startingFrom : 0,
        startTime: tour.defaultStartTime ?? '',
        duration: (tour.duration ?? '').trim(),
        pickupPlace: tour.meetingPoint ?? '',
        minPersons: min,
        maxPersons: hi,
        maxSpotsPerSlot: hi,
        optionInfo: 'Standard',
        travelerStartInstructions: tour.pickupInstructions ?? '',
        weekdays: [true, true, true, true, true, true, true],
        availabilityDateFrom: '',
        availabilityDateTo: '',
      },
      newBookingOptionId()
    ),
  ];
}

type OpenOptionEditOptions = {
  /** Start on this option scene (0 setup, 1 meeting, 2 pricing, 3 availability). */
  sceneIndex?: number;
  /** After the option sheet opens, immediately open a schedule editor. */
  action?: { kind: 'add_schedule' } | { kind: 'edit_schedule'; scheduleId: string };
};

function optionValidationMessages(
  o: ListingBookingOption,
  hasEndingDate?: boolean,
  listingCutoffHours?: number
): string[] {
  return getBookingOptionValidationMessages(o, {
    hasEndingDate: hasEndingDate ?? o.availabilityDateTo.trim().length > 0,
    listingCutoffHours,
  });
}

function focusListingField(fieldId: string | null) {
  if (!fieldId || typeof document === 'undefined') return;
  requestAnimationFrame(() => {
    const root = document.getElementById(fieldId);
    if (!root) return;
    root.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const target = root.matches('input, textarea, select, button')
      ? root
      : root.querySelector<HTMLElement>('input, textarea, select, button');
    target?.focus();
  });
}

function normalizeHighlightSlots(fromDb: string[] | undefined): string[] {
  return persistableProgressiveSlots(fromDb ?? [], STAY_HIGHLIGHT_MAX);
}

function ProgressiveLinesEditor({
  fieldId,
  label,
  hint,
  values,
  minVisible,
  max,
  placeholder,
  onChange,
  variant = 'plain',
  minRequired = 0,
  fieldError = null,
  addLabel = '+ Add another',
  emptyHint = null,
  enforceItemLength = false,
}: {
  fieldId: string;
  label: string;
  hint: string;
  values: string[];
  minVisible: number;
  max: number;
  placeholder: (index: number) => string;
  onChange: (next: string[]) => void;
  /** `include` / `exclude` render a sectioned card with a status badge and per-line markers. */
  variant?: 'plain' | 'include' | 'exclude';
  /** How many filled lines are needed (drives the badge). 0 = optional. */
  minRequired?: number;
  /** Inline guidance when the step cannot continue (required lists only). */
  fieldError?: string | null;
  addLabel?: string;
  emptyHint?: string | null;
  /** Inclusion/exclusion lines: 3–60 chars, live counter, legacy-safe clamp. */
  enforceItemLength?: boolean;
}) {
  const sectioned = variant !== 'plain';
  const filled = values.filter((line) => line.trim().length > 0).length;
  const lengthsOk = !enforceItemLength || areFilledListingLineItemsValid(values);
  const satisfied = (minRequired <= 0 || filled >= minRequired) && lengthsOk;
  const labelId = `${fieldId}-label`;
  const errorId = `${fieldId}-error`;
  const cleanLabel = label.replace(/\s*\*$/, '').replace(/\s*\(optional\)\s*$/i, '').trim();
  const canAdd = canAddProgressiveSlot(values, max);
  const atMax = values.length >= max && filled >= max;
  const lengthHint =
    enforceItemLength && !lengthsOk
      ? `Each item needs ${TOUR_LINE_ITEM_MIN_LENGTH}–${TOUR_LINE_ITEM_MAX_LENGTH} characters.`
      : null;

  const list = (
    <>
      {values.length === 0 && emptyHint ? (
        <p className="text-[12px] leading-relaxed text-ink-muted">{emptyHint}</p>
      ) : null}
      <div className={values.length > 0 ? 'space-y-2' : ''}>
        {values.map((line, index) => {
          const trimmedLen = line.trim().length;
          const tooShort = enforceItemLength && trimmedLen > 0 && trimmedLen < TOUR_LINE_ITEM_MIN_LENGTH;
          const overMax = enforceItemLength && line.length > TOUR_LINE_ITEM_MAX_LENGTH;
          const counterId = `${fieldId}-count-${index}`;
          return (
            <div
              key={`${fieldId}-${index}`}
              className={
                sectioned
                  ? 'grid grid-cols-[1.25rem_minmax(0,1fr)_4.25rem] items-start gap-x-2'
                  : 'flex items-start gap-2'
              }
            >
              {sectioned ? (
                <span
                  className={`mt-2.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                    variant === 'include' ? 'bg-finland/10 text-finland' : 'bg-red-50 text-red-700'
                  }`}
                  aria-hidden
                >
                  {variant === 'include' ? (
                    <Check className="h-3 w-3" strokeWidth={3} />
                  ) : (
                    <Minus className="h-3 w-3" strokeWidth={3} />
                  )}
                </span>
              ) : null}
              <div className={sectioned ? 'min-w-0' : 'min-w-0 flex-1'}>
                <input
                  type="text"
                  value={line}
                  onChange={(e) => {
                    const nextValue = enforceItemLength
                      ? clampListingLineItemInput(e.target.value, line)
                      : e.target.value;
                    onChange(values.map((s, i) => (i === index ? nextValue : s)));
                  }}
                  className="tv-input w-full min-w-0"
                  placeholder={placeholder(index)}
                  aria-label={`${cleanLabel} ${index + 1}`}
                  aria-invalid={tooShort || overMax || (Boolean(fieldError) && !satisfied) ? true : undefined}
                  aria-describedby={
                    enforceItemLength || (fieldError && !satisfied)
                      ? [enforceItemLength ? counterId : null, fieldError && !satisfied ? errorId : null]
                          .filter(Boolean)
                          .join(' ') || undefined
                      : undefined
                  }
                  maxLength={
                    enforceItemLength && line.length <= TOUR_LINE_ITEM_MAX_LENGTH
                      ? TOUR_LINE_ITEM_MAX_LENGTH
                      : undefined
                  }
                  minLength={enforceItemLength && trimmedLen > 0 ? TOUR_LINE_ITEM_MIN_LENGTH : undefined}
                />
                {enforceItemLength ? (
                  <p
                    id={counterId}
                    className={`mt-0.5 text-[11px] tabular-nums ${
                      overMax
                        ? 'text-red-600'
                        : tooShort
                          ? 'text-ink-muted'
                          : 'text-ink-faint'
                    }`}
                  >
                    {line.length} / {TOUR_LINE_ITEM_MAX_LENGTH}
                    {tooShort
                      ? ` · at least ${TOUR_LINE_ITEM_MIN_LENGTH}`
                      : overMax
                        ? ` · shorten to ${TOUR_LINE_ITEM_MAX_LENGTH}`
                        : null}
                  </p>
                ) : null}
              </div>
              {sectioned || index >= minVisible || line.trim() ? (
              <button
                type="button"
                onClick={() => onChange(removeProgressiveSlot(values, index, minVisible))}
                className={
                  sectioned
                    ? 'lux-flat mt-1.5 w-full shrink-0 px-1 py-1.5 text-center text-[12px] font-medium text-ink-muted hover:text-ink'
                    : 'lux-flat mt-1.5 shrink-0 rounded-lg px-2.5 py-2 text-[12px] font-semibold text-ink-muted hover:text-ink'
                }
              >
                {sectioned && index < minVisible && !line.trim() ? 'Clear' : 'Remove'}
              </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {canAdd ? (
        <button
          type="button"
          onClick={() => onChange(addProgressiveSlot(values, max))}
          className="mt-2 inline-flex min-h-10 items-center text-[13px] font-semibold text-finland"
        >
          {addLabel}
        </button>
      ) : atMax ? (
        <p className="mt-2 text-[12px] text-ink-muted">Maximum of {max} items.</p>
      ) : values.some((s) => !s.trim()) ? (
        <p className="mt-2 text-[12px] text-ink-muted">Fill the empty row before adding another.</p>
      ) : enforceItemLength && !lengthsOk ? (
        <p className="mt-2 text-[12px] text-ink-muted">{lengthHint}</p>
      ) : null}
      {(fieldError && !satisfied) || (enforceItemLength && !lengthsOk && filled >= minRequired) ? (
        <p id={errorId} className="mt-2 text-[12px] text-ink-muted" role="status">
          {fieldError && !satisfied ? fieldError : lengthHint}
        </p>
      ) : null}
    </>
  );
  if (!sectioned) {
    return (
      <div id={fieldId}>
        <label className="mb-1 block text-sm font-semibold text-ink">{label}</label>
        <p className="mb-2 text-xs text-ink-muted">{hint}</p>
        {list}
      </div>
    );
  }

  const counter =
    minRequired > 0
      ? satisfied
        ? `${filled} / ${max}`
        : `${filled} of ${minRequired} needed`
      : `${filled} / ${max}`;

  return (
    <section
      id={fieldId}
      aria-labelledby={labelId}
      className={`lc-section rounded-2xl border-l-4 px-4 py-3.5 sm:px-5 ${
        variant === 'include' ? 'border-l-finland' : 'border-l-red-300'
      }`}
    >
      <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h5 id={labelId} className="text-[14px] font-semibold tracking-tight text-ink">
            {label}
          </h5>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-muted">{hint}</p>
        </div>
        <span
          className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
            minRequired > 0 && !satisfied
              ? 'bg-paper text-ink-muted ring-1 ring-line'
              : 'bg-finland/10 text-finland'
          }`}
          role="status"
        >
          {counter}
          {minRequired <= 0 ? ' · optional' : null}
        </span>
      </div>
      {list}
    </section>
  );
}

/** ISO 639-1–style codes for the main language guests can expect. */
const LANGUAGE_OPTIONS: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'ja', label: 'Japanese' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ko', label: 'Korean' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ru', label: 'Russian' },
  { code: 'other', label: 'Other or multilingual (explain in the description)' },
];

function mapExperienceKindToStyle(kind: string): string {
  if (kind === 'ticket') return 'Ticket';
  if (kind === 'transportation') return 'Transportation';
  return 'Tour';
}

type ListingFormState = {
  experienceLanguage: string;
  experienceKind: '' | 'tour' | 'ticket' | 'transportation';
  title: string;
  /** Optional partner-only SKU / internal code for the listing. */
  internalReference: string;
  subtitle: string;
  highlights: string[];
  destination: string;
  duration: string;
  /** 4×3 grid, row-major; slot 0 = main / first for travelers. */
  photoSlots: string[];
  /** Optional friendly names per slot (e.g. original upload filename); parallel to photoSlots. */
  photoSlotLabels: string[];
  /** Master URLs for recrop; parallel to photoSlots. */
  photoOriginalUrls: string[];
  /** Crop/zoom state parallel to photoSlots (lossless re-edit). */
  photoCropSettings: ListingPhotoCropSettings[];
  description: string;
  city: string;
  country: string;
  destinationPlaceId: string;
  destinationCountryCode: string;
  destinationLat: number | null;
  destinationLng: number | null;
  destinationFormatted: string;
  tags: string[];
  difficulty: 'Easy' | 'Moderate' | 'Challenging';
  status: 'draft' | 'published';
  bookingOptions: ListingBookingOption[];
  experienceStartStyle: 'unspecified' | 'fixed_meeting_place' | 'operator_pickup' | 'either_available';
  includes: string[];
  excludes: string[];
  scheduleStyle: ScheduleStyle | '';
  typicalTimelineNotes: string;
  /** Hours before departure when online booking closes; empty = until start. */
  bookingCutoffHoursBeforeStart: string;
  /** IANA zone for departure wall clock; empty = Europe/Helsinki. */
  departureTimezone: string;
  /** When true, location changes must not overwrite departureTimezone. */
  departureTimezoneManual: boolean;
  accessibilitySummary: string;
  accessibilityFeatureIds: string[];
  minGuestAge: string;
  knowBeforeYouGo: string;
  whatToBring: string;
  whatToBringIds: string[];
  requirementsNotes: string;
  notSuitableForIds: string[];
  additionalInfo: string;
  bookingContactPhoneE164: string;
  venueSetting: VenueSetting;
  additionalLanguages: string[];
  inventoryFamily: 'tour' | 'stay' | 'rental';
  rental: RentalDetails;
  stayAccommodationMode: StayAccommodationMode;
  stayUnits: StayUnitDraft[];
  stayOptions: StayAccommodationOption[];
  stayPropertyType: string;
  stayBedrooms: string;
  stayBeds: string;
  stayBedMix: StayBedMix;
  stayBathrooms: string;
  stayMaxGuests: string;
  stayNightly: string;
  stayAvailabilityMode: 'open' | 'scheduled';
  staySeasons: StaySeasonWindow[];
  stayMinNights: string;
  stayCheckIn: string;
  stayCheckOut: string;
  stayAmenities: string;
  stayHouseRules: string;
  stayExteriorCamera: boolean;
  stayCameraLocation: string;
  staySafetyConsiderations: string[];
  staySafetyNote: string;
  stayPets: '' | 'allowed' | 'not_allowed' | 'approval';
  staySmoking: '' | 'allowed' | 'not_allowed';
  stayParties: '' | 'allowed' | 'not_allowed';
  stayChildren: '' | 'welcome' | 'not_suitable';
  stayQuietStart: string;
  stayQuietEnd: string;
  stayCheckInAddress: string;
  stayArrivalMethod: '' | 'self' | 'host' | 'lockbox' | 'smart_lock' | 'reception' | 'other';
  stayBookingMethod: 'instant' | 'request';
  stayArrivalNote: string;
  /** Guest-facing place label. Never written into the geographical destination. */
  stayLocationDisplayName: string;
  /** Parts of the private arrival address. Composed into stayCheckInAddress on edit. */
  stayAddressStreet: string;
  stayAddressUnit: string;
  stayAddressPostal: string;
  stayAddressNotes: string;
  stayPinLat: number | null;
  stayPinLng: number | null;
  stayPinPlaceId: string;
  stayPinSource: '' | 'address' | 'adjusted';
  stayPinAddressKey: string;
  stayCleaningFee: string;
  stayCutoffMinutes: number | null;
  /** Stay guest-cancellation preset (snapshotted onto bookings at checkout). */
  stayCancellationPreset: StayCancellationPreset;
};

function stayLocationDisplayNameFromListing(
  stored: string | undefined,
  destination: string,
  city: string,
  country: string
): string {
  const named = stored?.trim() ?? '';
  if (named) return named.slice(0, 80);
  const geo = travelerDestinationLabel(city, country);
  const legacy = destination.trim();
  if (legacy && legacy !== geo && legacy !== 'Various locations') return legacy.slice(0, 80);
  return '';
}

/** Stored listing destination label. Stays always keep the geographical place, never the display name. */
function resolveListingDestinationLabel(
  form: Pick<ListingFormState, 'destination' | 'city' | 'country' | 'inventoryFamily'>
): string {
  if (form.inventoryFamily === 'stay') {
    const geo = travelerDestinationLabel(form.city, form.country);
    return geo || 'Various locations';
  }
  const custom = form.destination.trim();
  if (custom) return custom;
  const city = form.city.trim();
  const country = form.country.trim();
  if (city && country) return `${city}, ${country}`;
  if (country) return country;
  if (city) return city;
  return 'Various locations';
}

function buildListingFromForm(form: ListingFormState, existingId?: string): TourPackage {
  const id = existingId ?? `supplier-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const isStay = form.inventoryFamily === 'stay';
  const isRental = form.inventoryFamily === 'rental';
  const resolvedDestination = resolveListingDestinationLabel(form);
  const startLoc = form.city.trim() || resolvedDestination;
  const endLoc = startLoc;
  const opts = form.bookingOptions;
  const activeOpts = materializedBookingOptions(opts);
  const first = activeOpts[0];
  const stayNightly = Number.parseFloat(form.stayNightly);
  const stayMaxGuests = Number.parseInt(form.stayMaxGuests, 10);
  const stayMinNights = Number.parseInt(form.stayMinNights, 10);
  const stayBedrooms = Number.parseInt(form.stayBedrooms, 10);
  const stayBeds = Number.parseInt(form.stayBeds, 10);
  const stayBaths = Number.parseFloat(form.stayBathrooms);
  const stayCleaning = Number.parseFloat(form.stayCleaningFee);
  const derivedStarting = isRental
    ? rentalStartingFromMajor(form.rental ?? emptyRentalDetails())
    : isStay && Number.isFinite(stayNightly) && stayNightly > 0
      ? stayNightly
      : headlineStartingAmountFromBookingOptions(activeOpts, 0);
  const groupSizeStr = isRental
    ? (() => {
        const n = (form.rental?.variants ?? []).length;
        return n <= 1 ? 'Rental options' : `${n} rental options`;
      })()
    : isStay
      ? Number.isFinite(stayMaxGuests) && stayMaxGuests >= 1
        ? `Up to ${stayMaxGuests} guests`
        : 'Guests'
      : activeOpts.length === 0
        ? '1–12 guests'
        : activeOpts.length === 1
          ? `${activeOpts[0].minPersons}–${activeOpts[0].maxPersons} guests`
          : `${activeOpts.length} bookable options`;
  const kind =
    form.experienceKind === 'tour' ||
    form.experienceKind === 'ticket' ||
    form.experienceKind === 'transportation'
      ? form.experienceKind
      : undefined;
  // Do not silently truncate over-max legacy descriptions on save; publish gate blocks until shortened.
  const desc = form.description.trim();
  const highlightList =
    form.inventoryFamily === 'stay'
      ? persistableProgressiveSlots(form.highlights, STAY_HIGHLIGHT_MAX)
      : persistableTourHighlights(form.highlights);
  const includeList = persistableProgressiveSlots(form.includes, TOUR_INCLUDE_MAX);
  const excludeList = persistableProgressiveSlots(form.excludes, TOUR_EXCLUDE_MAX);
  const orderedPhotos = orderedPhotoUrls(form.photoSlots);
  const mainImage = orderedPhotos[0] ?? '';
  const galleryList = orderedPhotos.slice(1);
  const spokenLangs = normalizeSpokenLanguageIds(form.additionalLanguages);
  const bringIds = normalizeWhatToBringIds(form.whatToBringIds);
  const notSuitableIds = normalizeNotSuitableForIds(form.notSuitableForIds);
  const a11yIds = normalizeAccessibilityFeatureIds(form.accessibilityFeatureIds);
  const labelsNorm = normalizePhotoSlotLabels(form.photoSlotLabels);
  const originalsNorm = normalizePhotoOriginalUrls(form.photoOriginalUrls);
  const cropsNorm = normalizePhotoCropSettings(form.photoCropSettings);
  const extras: ListingExtras = {
    ...(form.internalReference.trim()
      ? { internalReference: form.internalReference.trim().slice(0, 80) }
      : {}),
    ...(spokenLangs.length ? { additionalLanguages: spokenLangs } : {}),
    ...(form.venueSetting !== 'unspecified' ? { venueSetting: form.venueSetting } : {}),
    ...((form.accessibilitySummary ?? '').trim()
      ? {
          accessibilitySummary: (form.accessibilitySummary ?? '')
            .trim()
            .slice(0, MAX_ACCESSIBILITY_LENGTH),
        }
      : {}),
    ...(a11yIds.length ? { accessibilityFeatureIds: a11yIds } : {}),
    ...((form.minGuestAge ?? '').trim() ? { minGuestAge: (form.minGuestAge ?? '').trim() } : {}),
    ...((form.knowBeforeYouGo ?? '').trim()
      ? { knowBeforeYouGo: (form.knowBeforeYouGo ?? '').trim().slice(0, MAX_KNOW_BEFORE_LENGTH) }
      : {}),
    ...((form.whatToBring ?? '').trim()
      ? { whatToBring: (form.whatToBring ?? '').trim().slice(0, MAX_WHAT_TO_BRING_LENGTH) }
      : {}),
    ...(bringIds.length ? { whatToBringIds: bringIds } : {}),
    ...((form.requirementsNotes ?? '').trim()
      ? {
          requirementsNotes: (form.requirementsNotes ?? '')
            .trim()
            .slice(0, MAX_REQUIREMENTS_LENGTH),
        }
      : {}),
    ...(notSuitableIds.length ? { notSuitableForIds: notSuitableIds } : {}),
    ...((form.additionalInfo ?? '').trim()
      ? { additionalInfo: (form.additionalInfo ?? '').trim().slice(0, MAX_ADDITIONAL_INFO_LENGTH) }
      : {}),
    // Private table field — always present so save can upsert/clear listing_booking_contact.
    bookingContactPhoneE164: (form.bookingContactPhoneE164 ?? '').trim(),
    ...(form.scheduleStyle ? { scheduleStyle: form.scheduleStyle } : {}),
    ...((form.typicalTimelineNotes ?? '').trim()
      ? {
          typicalTimelineNotes: (form.typicalTimelineNotes ?? '')
            .trim()
            .slice(0, MAX_TIMELINE_LENGTH),
        }
      : {}),
    ...(normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart) > 0
      ? {
          bookingCutoffHoursBeforeStart: normalizeBookingCutoffHours(
            form.bookingCutoffHoursBeforeStart
          ),
        }
      : {}),
    ...(form.departureTimezone.trim()
      ? { departureTimezone: resolveDepartureTimezone(form.departureTimezone) }
      : {}),
    ...(form.departureTimezoneManual ? { departureTimezoneManual: true } : {}),
    ...(verifiedDestination({
      placeId: form.destinationPlaceId,
      city: form.city,
      country: form.country,
      countryCode: form.destinationCountryCode,
      lat: form.destinationLat,
      lng: form.destinationLng,
    })
      ? {
          destinationPlace: verifiedDestination({
            placeId: form.destinationPlaceId,
            city: form.city,
            country: form.country,
            countryCode: form.destinationCountryCode,
            lat: form.destinationLat,
            lng: form.destinationLng,
          })!,
        }
      : {}),
    ...(galleryList.length > 0 ? { galleryImageUrls: galleryList } : {}),
    ...(labelsNorm.some((l) => l.trim()) ? { photoSlotLabels: labelsNorm } : {}),
    ...(originalsNorm.some((u) => u.trim()) ? { photoOriginalUrls: originalsNorm } : {}),
    ...(cropsNorm.some(
      (c) => c.zoom !== 1 || c.crop.x !== 0 || c.crop.y !== 0 || c.areaPixels != null
    )
      ? { photoCropSettings: cropsNorm }
      : {}),
    ...(activeOpts.length > 0 && !isStay ? { bookingOptions: activeOpts } : {}),
    ...(isStay ? { inventoryFamily: 'stay' as const } : {}),
    ...(isStay
      ? { cancellationPreset: normalizeStayCancellationPreset(form.stayCancellationPreset) }
      : {}),
    ...(isStay
      ? {
          stay: {
            propertyType:
              (activeStayOptions(form.stayOptions)[0]?.propertyType || form.stayPropertyType).trim() || undefined,
            accommodationMode: form.stayAccommodationMode === 'multi' ? 'multi' : 'single',
            units: form.stayUnits.length > 0 ? form.stayUnits : undefined,
            options: form.stayOptions.length > 0 ? form.stayOptions : undefined,
            bedrooms: Number.isFinite(stayBedrooms) ? stayBedrooms : undefined,
            beds: Number.isFinite(stayBeds) ? stayBeds : undefined,
            bedMix: normalizeStayBedMix(form.stayBedMix),
            bathrooms: Number.isFinite(stayBaths) ? stayBaths : undefined,
            amenities: stayAmenityDisplayList(
              form.stayAmenities
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean)
            ),
            checkInTime: form.stayCheckIn.trim() || undefined,
            checkOutTime: form.stayCheckOut.trim() || undefined,
            houseRules: form.stayHouseRules.trim() || undefined,
            exteriorCamera: form.stayExteriorCamera ? true : undefined,
            cameraLocation: form.stayExteriorCamera ? form.stayCameraLocation.trim() || undefined : undefined,
            safetyConsiderations: (() => {
              const rows = normalizeStaySafetyConsiderations(form.staySafetyConsiderations);
              return rows.length > 0 ? rows : undefined;
            })(),
            safetyNote: form.staySafetyNote.trim() || undefined,
            restrictions: normalizeStayRestrictions({
              pets: form.stayPets,
              smoking: form.staySmoking,
              parties: form.stayParties,
              children: form.stayChildren,
              quietHours:
                form.stayQuietStart && form.stayQuietEnd
                  ? { start: form.stayQuietStart, end: form.stayQuietEnd }
                  : undefined,
            }),
            locationDisplayName: form.stayLocationDisplayName.trim().slice(0, 80) || undefined,
            checkInAddress: form.stayCheckInAddress.trim() || undefined,
            addressStreet: form.stayAddressStreet.trim() || undefined,
            addressUnit: form.stayAddressUnit.trim() || undefined,
            addressPostal: form.stayAddressPostal.trim() || undefined,
            pinLat: form.stayPinLat ?? undefined,
            pinLng: form.stayPinLng ?? undefined,
            pinPlaceId: form.stayPinPlaceId.trim() || undefined,
            arrivalMethod: form.stayArrivalMethod || undefined,
            bookingMethod: form.stayBookingMethod === 'request' ? 'request' : 'instant',
            arrivalNote: form.stayArrivalNote.trim() || undefined,
            guestPolicy: activeStayOptions(form.stayOptions)[0]
              ? normalizeStayGuestPolicy(activeStayOptions(form.stayOptions)[0]?.guestPolicy)
              : undefined,
            nightlyPriceUsd: Number.isFinite(stayNightly) && stayNightly > 0 ? stayNightly : undefined,
            availabilityMode: form.stayAvailabilityMode === 'scheduled' ? 'scheduled' : 'open',
            seasons: form.staySeasons.length > 0 ? form.staySeasons : undefined,
            minNights: Number.isFinite(stayMinNights) && stayMinNights >= 1 ? stayMinNights : 1,
            maxGuests: Number.isFinite(stayMaxGuests) && stayMaxGuests >= 1 ? stayMaxGuests : undefined,
            cleaningFeeUsd: Number.isFinite(stayCleaning) && stayCleaning >= 0 ? stayCleaning : undefined,
            reservationCutoffMinutes:
              typeof form.stayCutoffMinutes === 'number' && form.stayCutoffMinutes >= 0
                ? Math.floor(form.stayCutoffMinutes)
                : undefined,
          },
        }
      : {}),
    ...(isRental
      ? {
          inventoryFamily: 'rental' as const,
          // form.highlights is authoritative; keep rental.highlights mirrored for draft JSON consumers.
          rental: {
            ...(form.rental ?? emptyRentalDetails()),
            highlights: form.highlights.map((h) => h.trim()).filter(Boolean),
          },
        }
      : {}),
  };
  return {
    id,
    title: form.title,
    subtitle: form.subtitle.trim() || undefined,
    destination: resolvedDestination,
    duration: listingDurationForPersist({
      inventoryFamily: form.inventoryFamily,
      listingDuration: form.duration,
      bookingOptions: opts,
    }),
    style: mapExperienceKindToStyle(kind ?? 'tour'),
    startLocation: startLoc,
    endLocation: endLoc,
    price: {
      startingFrom: derivedStarting,
      currency: DEFAULT_CURRENCY,
      perPerson: isRental ? false : true,
      twinOccupancy: false,
      customQuote: false,
      singleSupplement: 0,
      validity: 'Year round',
    },
    category: '3*',
    tourType: 'cultural',
    validity: 'Year round',
    image: mainImage,
    description: desc,
    highlights: highlightList,
    itinerary: itineraryForListingPersist({
      title: form.title,
      description: desc,
      city: form.city,
      destination: resolvedDestination,
      typicalTimelineNotes: form.typicalTimelineNotes,
    }),
    includes: includeList,
    excludes: excludeList,
    hotels: [],
    difficulty: form.difficulty,
    groupSize: groupSizeStr,
    bestTime: 'Year round',
    rating: 0,
    reviews: 0,
    isPopular: false,
    city: form.city || undefined,
    country: form.country || undefined,
    tags: (() => {
      const derived = deriveListingTags({
        bookingOptions: activeOpts,
        cancellationPreset: isStay
          ? normalizeStayCancellationPreset(form.stayCancellationPreset)
          : 'free_24h',
      });
      return derived.length ? derived : undefined;
    })(),
    supplierId: 'current',
    status: form.status,
    cancellationPolicy: isStay
      ? stayGuestCancellationPolicyText(normalizeStayCancellationPreset(form.stayCancellationPreset))
      : TRAVERION_STANDARD_CANCELLATION_POLICY,
    listingExtras: Object.keys(extras).length > 0 ? extras : undefined,
    meetingPoint: first?.pickupPlace.trim() || undefined,
    pickupInstructions:
      (first?.travelerStartInstructions ?? '').trim() || first?.optionInfo.trim() || undefined,
    defaultStartTime: first?.startTime.trim() || undefined,
    // Derived from option fulfillments so Options overview no longer asks for listing start style.
    experienceStartStyle: deriveExperienceStartStyleFromOptions(activeOpts),
    dropoffMode: 'same_as_pickup',
    dropoffLocation: undefined,
    experienceLanguage: form.experienceLanguage.trim() || undefined,
    experienceKind: kind,
  };
}

function serializeListingFormState(f: ListingFormState): string {
  return JSON.stringify(f);
}

/** Four–twelve photos in order; first = main (not placeholder). */
function listingPhotosReadyToPublish(form: ListingFormState): boolean {
  const ordered = orderedPhotoUrls(normalizePhotoSlots(form.photoSlots));
  if (ordered.length < LISTING_PHOTO_MIN || ordered.length > LISTING_PHOTO_MAX) return false;
  return !isPlaceholderListingImageUrl(ordered[0] ?? '');
}

function isStepSatisfied(idx: number, form: ListingFormState): boolean {
  const isStay = form.inventoryFamily === 'stay';
  if (idx === 0) {
    const sub = form.subtitle.trim();
    const kindOk =
      isStay ||
      form.experienceKind === 'tour' ||
      form.experienceKind === 'ticket' ||
      form.experienceKind === 'transportation';
    if (isStay) {
      return (
        verifiedDestination({
          placeId: form.destinationPlaceId,
          city: form.city,
          country: form.country,
          countryCode: form.destinationCountryCode,
          lat: form.destinationLat,
          lng: form.destinationLng,
          formatted: form.destinationFormatted,
        }) != null
      );
    }
    return (
      kindOk &&
      form.experienceLanguage.trim().length > 0 &&
      form.city.trim().length > 0 &&
      form.country.trim().length > 0 &&
      isListingTitleLengthValid(form.title) &&
      isShortDescriptionLengthValid(sub, MAX_SUBTITLE_LENGTH)
    );
  }
  if (idx === 1) {
    if (isStay) {
      return (
        isListingTitleLengthValid(form.title) &&
        isShortDescriptionLengthValid(form.subtitle, MAX_SUBTITLE_LENGTH)
      );
    }
    const incLines = form.includes.map((s) => s.trim()).filter(Boolean);
    const excLines = form.excludes.map((s) => s.trim()).filter(Boolean);
    return (
      isListingDescriptionLengthValid(form.description) &&
      incLines.length >= TOUR_INCLUDE_MIN_REQUIRED &&
      incLines.length <= TOUR_INCLUDE_MAX &&
      excLines.length <= TOUR_EXCLUDE_MAX &&
      areFilledListingLineItemsValid(incLines) &&
      areFilledListingLineItemsValid(excLines)
    );
  }
  if (idx === 2) {
    if (form.inventoryFamily === 'stay') return isListingDescriptionLengthValid(form.description);
    // Information — optional for tours; never blocks Continue.
    return true;
  }
  if (idx === 3) {
    if (form.inventoryFamily === 'stay') return true;
    const active = materializedBookingOptions(form.bookingOptions);
    const listingCutoffHours = normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart);
    const ready = readyBookingOptions(active, (o) =>
      optionValidationMessages(o, undefined, listingCutoffHours)
    );
    return optionsWithFulfillment(ready).length >= 1;
  }
  if (idx === 4) {
    if (form.inventoryFamily === 'stay') return stayPricingReady(form);
    return listingPhotosReadyToPublish(form);
  }
  if (idx === 5) {
    if (form.inventoryFamily === 'stay') return listingPhotosReadyToPublish(form);
    // Preview & Publish is complete only after the listing is published — not merely ready.
    return form.status === 'published';
  }
  if (idx === 6 && form.inventoryFamily === 'stay') {
    return Boolean(form.stayArrivalMethod);
  }
  if (idx === 7 && form.inventoryFamily === 'stay') {
    return form.stayCheckInAddress.trim().length > 0 && stayRulesChosen(form);
  }
  if (idx === 8 && form.inventoryFamily === 'stay') {
    return form.status === 'published';
  }
  return true;
}

/** Soft gate so existing drafts can move past Photos with a single cover. New creation requires publish-ready photos. */
function stayTimesChosen(form: ListingFormState): boolean {
  return /^\d{2}:\d{2}$/.test(form.stayCheckIn.trim()) && /^\d{2}:\d{2}$/.test(form.stayCheckOut.trim());
}

function stayRulesChosen(form: ListingFormState): boolean {
  const pets = form.stayPets === 'allowed' || form.stayPets === 'not_allowed' || form.stayPets === 'approval';
  const smoking = form.staySmoking === 'allowed' || form.staySmoking === 'not_allowed';
  const parties = form.stayParties === 'allowed' || form.stayParties === 'not_allowed';
  return pets && smoking && parties;
}

function stayPricingReady(form: ListingFormState): boolean {
  if (!stayTimesChosen(form)) return false;
  const options = activeStayOptions(form.stayOptions);
  if (options.length > 0) {
    return options.some((option) => option.maxGuests != null && option.maxGuests >= 1 && stayStartingNightly(option) != null);
  }
  if (form.stayAccommodationMode === 'multi') return stayUnitsReady(form.stayUnits);
  const maxG = Number.parseInt(form.stayMaxGuests, 10);
  const nightly = Number.parseFloat(form.stayNightly);
  return Number.isFinite(maxG) && maxG >= 1 && Number.isFinite(nightly) && nightly > 0;
}

function canContinueListingStep(idx: number, form: ListingFormState, isNewCreation: boolean): boolean {
  const photosIdx = form.inventoryFamily === 'stay' ? 5 : 4;
  if (idx === photosIdx) {
    const photoCount = orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length;
    return canContinueFromPhotos({
      isNewCreation,
      photoCount,
      photosPublishReady: listingPhotosReadyToPublish(form),
    });
  }
  return isStepSatisfied(idx, form);
}

const emptyForm: ListingFormState = {
  experienceLanguage: '',
  experienceKind: '',
  title: '',
  internalReference: '',
  subtitle: '',
  highlights: Array.from({ length: TOUR_HIGHLIGHT_MIN_VISIBLE }, () => ''),
  destination: '',
  duration: '',
  photoSlots: Array.from({ length: LISTING_PHOTO_GRID_SLOTS }, () => ''),
  photoSlotLabels: Array.from({ length: LISTING_PHOTO_GRID_SLOTS }, () => ''),
  photoOriginalUrls: Array.from({ length: LISTING_PHOTO_GRID_SLOTS }, () => ''),
  photoCropSettings: normalizePhotoCropSettings([]),
  description: '',
  city: '',
  country: '',
  destinationPlaceId: '',
  destinationCountryCode: '',
  destinationLat: null,
  destinationLng: null,
  destinationFormatted: '',
  tags: [] as string[],
  difficulty: 'Easy',
  status: 'draft',
  bookingOptions: [],
  experienceStartStyle: 'unspecified',
  includes: Array.from({ length: TOUR_INCLUDE_MIN_VISIBLE }, () => ''),
  excludes: [],
  scheduleStyle: 'flexible',
  typicalTimelineNotes: '',
  bookingCutoffHoursBeforeStart: '',
  departureTimezone: '',
  departureTimezoneManual: false,
  accessibilitySummary: '',
  accessibilityFeatureIds: [] as string[],
  minGuestAge: '',
  knowBeforeYouGo: '',
  whatToBring: '',
  whatToBringIds: [] as string[],
  requirementsNotes: '',
  notSuitableForIds: [] as string[],
  additionalInfo: '',
  bookingContactPhoneE164: '',
  venueSetting: 'unspecified',
  additionalLanguages: [] as string[],
  inventoryFamily: 'tour',
  rental: emptyRentalDetails(),
  stayAccommodationMode: 'single',
  stayUnits: [],
  stayOptions: [],
  stayPropertyType: 'Apartment',
  stayBedrooms: '',
  stayBeds: '',
  stayBedMix: {},
  stayBathrooms: '',
  stayMaxGuests: '',
  stayNightly: '',
  stayAvailabilityMode: 'open',
  staySeasons: [],
  stayMinNights: '1',
  stayCheckIn: '',
  stayCheckOut: '',
  stayAmenities: '',
  stayHouseRules: '',
  stayExteriorCamera: false,
  stayCameraLocation: '',
  staySafetyConsiderations: [],
  staySafetyNote: '',
  stayPets: '',
  staySmoking: '',
  stayParties: '',
  stayChildren: '',
  stayQuietStart: '',
  stayQuietEnd: '',
  stayCheckInAddress: '',
  stayArrivalMethod: '',
  stayBookingMethod: 'instant',
  stayArrivalNote: '',
  stayLocationDisplayName: '',
  stayAddressStreet: '',
  stayAddressUnit: '',
  stayAddressPostal: '',
  stayAddressNotes: '',
  stayPinLat: null,
  stayPinLng: null,
  stayPinPlaceId: '',
  stayPinSource: '',
  stayPinAddressKey: '',
  stayCleaningFee: '',
  stayCutoffMinutes: null,
  stayCancellationPreset: 'free_24h',
};

/**
 * Session backups from older wizard builds may omit newer Information fields.
 * Merge onto emptyForm so .trim() / .length never run on undefined.
 */
function coerceListingFormState(raw: Partial<ListingFormState> | null | undefined): ListingFormState {
  const merged: ListingFormState = { ...emptyForm, ...(raw ?? {}) };
  merged.accessibilityFeatureIds = normalizeAccessibilityFeatureIds(merged.accessibilityFeatureIds);
  merged.whatToBringIds = normalizeWhatToBringIds(merged.whatToBringIds);
  merged.notSuitableForIds = normalizeNotSuitableForIds(merged.notSuitableForIds);
  merged.additionalLanguages = normalizeSpokenLanguageIds(merged.additionalLanguages);
  merged.accessibilitySummary =
    typeof merged.accessibilitySummary === 'string' ? merged.accessibilitySummary : '';
  merged.minGuestAge = typeof merged.minGuestAge === 'string' ? merged.minGuestAge : '';
  merged.knowBeforeYouGo = typeof merged.knowBeforeYouGo === 'string' ? merged.knowBeforeYouGo : '';
  merged.whatToBring = typeof merged.whatToBring === 'string' ? merged.whatToBring : '';
  merged.requirementsNotes =
    typeof merged.requirementsNotes === 'string' ? merged.requirementsNotes : '';
  merged.additionalInfo = typeof merged.additionalInfo === 'string' ? merged.additionalInfo : '';
  merged.bookingContactPhoneE164 =
    typeof merged.bookingContactPhoneE164 === 'string' ? merged.bookingContactPhoneE164 : '';
  merged.includes = Array.isArray(merged.includes)
    ? merged.includes.map((x) => String(x ?? ''))
    : emptyForm.includes;
  merged.excludes = Array.isArray(merged.excludes)
    ? merged.excludes.map((x) => String(x ?? ''))
    : [];
  merged.highlights = Array.isArray(merged.highlights)
    ? merged.highlights.map((x) => String(x ?? ''))
    : emptyForm.highlights;
  merged.photoSlots = normalizePhotoSlots(merged.photoSlots);
  merged.photoSlotLabels = normalizePhotoSlotLabels(merged.photoSlotLabels);
  merged.photoOriginalUrls = normalizePhotoOriginalUrls(merged.photoOriginalUrls);
  merged.photoCropSettings = normalizePhotoCropSettings(merged.photoCropSettings);
  merged.stayAddressStreet = typeof merged.stayAddressStreet === 'string' ? merged.stayAddressStreet : '';
  merged.stayAddressUnit = typeof merged.stayAddressUnit === 'string' ? merged.stayAddressUnit : '';
  merged.stayAddressPostal = typeof merged.stayAddressPostal === 'string' ? merged.stayAddressPostal : '';
  merged.stayAddressNotes = typeof merged.stayAddressNotes === 'string' ? merged.stayAddressNotes : '';
  merged.stayPinLat = typeof merged.stayPinLat === 'number' && Number.isFinite(merged.stayPinLat) ? merged.stayPinLat : null;
  merged.stayPinLng = typeof merged.stayPinLng === 'number' && Number.isFinite(merged.stayPinLng) ? merged.stayPinLng : null;
  merged.stayPinPlaceId = typeof merged.stayPinPlaceId === 'string' ? merged.stayPinPlaceId : '';
  merged.stayPinSource = merged.stayPinSource === 'address' || merged.stayPinSource === 'adjusted' ? merged.stayPinSource : '';
  merged.stayPinAddressKey = typeof merged.stayPinAddressKey === 'string' ? merged.stayPinAddressKey : '';
  merged.stayAccommodationMode = merged.stayAccommodationMode === 'multi' ? 'multi' : 'single';
  merged.stayPets =
    merged.stayPets === 'allowed' || merged.stayPets === 'not_allowed' || merged.stayPets === 'approval'
      ? merged.stayPets
      : '';
  merged.staySmoking = merged.staySmoking === 'allowed' || merged.staySmoking === 'not_allowed' ? merged.staySmoking : '';
  merged.stayParties = merged.stayParties === 'allowed' || merged.stayParties === 'not_allowed' ? merged.stayParties : '';
  merged.stayChildren = merged.stayChildren === 'welcome' || merged.stayChildren === 'not_suitable' ? merged.stayChildren : '';
  merged.stayQuietStart = /^\d{2}:\d{2}$/.test(merged.stayQuietStart ?? '') ? merged.stayQuietStart : '';
  merged.stayQuietEnd = /^\d{2}:\d{2}$/.test(merged.stayQuietEnd ?? '') ? merged.stayQuietEnd : '';
  merged.stayCameraLocation = typeof merged.stayCameraLocation === 'string' ? merged.stayCameraLocation.slice(0, 160) : '';
  merged.staySafetyConsiderations = normalizeStaySafetyConsiderations(merged.staySafetyConsiderations);
  merged.staySafetyNote = typeof merged.staySafetyNote === 'string' ? merged.staySafetyNote.slice(0, 160) : '';
  merged.stayExteriorCamera = merged.stayExteriorCamera === true;
  merged.stayArrivalMethod = ['self', 'host', 'lockbox', 'smart_lock', 'reception', 'other'].includes(merged.stayArrivalMethod)
    ? merged.stayArrivalMethod
    : '';
  merged.stayBookingMethod = merged.stayBookingMethod === 'request' ? 'request' : 'instant';
  merged.stayArrivalNote = typeof merged.stayArrivalNote === 'string' ? merged.stayArrivalNote.slice(0, 160) : '';
  merged.stayAvailabilityMode = merged.stayAvailabilityMode === 'scheduled' ? 'scheduled' : 'open';
  merged.staySeasons = normalizeStaySeasons(merged.staySeasons);
  merged.stayBedMix = normalizeStayBedMix(merged.stayBedMix) ?? {};
  merged.stayCutoffMinutes =
    typeof merged.stayCutoffMinutes === 'number' && merged.stayCutoffMinutes >= 0
      ? Math.floor(merged.stayCutoffMinutes)
      : null;
  merged.stayCancellationPreset = normalizeStayCancellationPreset(merged.stayCancellationPreset);
  merged.stayUnits = normalizeStayUnits(merged.stayUnits);
  merged.stayOptions = normalizeStayOptions(merged.stayOptions);
  if (
    !merged.stayAddressStreet.trim() &&
    !merged.stayAddressPostal.trim() &&
    merged.stayCheckInAddress.trim()
  ) {
    const parsed = parseLegacyStayAddress(merged.stayCheckInAddress, merged.city);
    merged.stayAddressStreet = parsed.street;
    if (!merged.stayAddressUnit.trim()) merged.stayAddressUnit = parsed.unit;
    merged.stayAddressPostal = parsed.postal;
  }
  return merged;
}

export type ListingEditorSaveResult = { success: boolean; error?: string; listingId?: string };

interface SupplierListingFormProps {
  editingId: string | null;
  existingListings: TourPackage[];
  onSave: (tour: TourPackage) => ListingEditorSaveResult | Promise<ListingEditorSaveResult>;
  /** When closing the sheet, persist a draft if the form changed (Supabase only; parent implements save). */
  enableDraftOnClose?: boolean;
  onSaveDraft?: (tour: TourPackage) => Promise<boolean>;
  onCancel: () => void;
  /** Deep link: scroll/focus this section (see supplier-listing-field-* ids). */
  focusSection?: string | null;
  onFocusConsumed?: () => void;
  /** False when business / payout verification blocks going live (Settings). */
  canPostNewListing?: boolean;
  /** Truthful account-gate copy when canPostNewListing is false. */
  publishAccountBlockedReason?: string | null;
  createFamily?: 'tour' | 'stay' | 'rental';
}

type StepId =
  | 'the_experience'
  | 'practical'
  | 'information'
  | 'cost_options'
  | 'stay_description'
  | 'stay_price'
  | 'stay_arrival'
  | 'stay_policies'
  | 'photos'
  | 'review';

export default function SupplierListingForm({
  editingId,
  existingListings,
  onSave,
  enableDraftOnClose = false,
  onSaveDraft,
  onCancel,
  focusSection,
  onFocusConsumed,
  canPostNewListing = true,
  publishAccountBlockedReason = null,
  createFamily = 'tour',
}: SupplierListingFormProps) {
  const { user } = useAuth();
  const [form, setForm] = useState<ListingFormState>(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [publishBlockers, setPublishBlockers] = useState<string[] | null>(null);
  const [publishOutcome, setPublishOutcome] = useState<'published' | 'saved' | null>(null);
  const isStayForm = form.inventoryFamily === 'stay' || createFamily === 'stay';
  const isRentalForm = form.inventoryFamily === 'rental' || createFamily === 'rental';
  const isTourForm = !isStayForm && !isRentalForm;
  const isFocusedCreator = isStayForm || isRentalForm || isTourForm;
  const infoEnterFromOptionsBackRef = useRef(false);
  const infoPendingSceneRef = useRef<number | null>(null);

  const [stepIdx, setStepIdx] = useState(
    () => readWizardStepFromStorage(editingId, createFamily === 'stay') ?? 0
  );
  const [stayPhotoStage, setStayPhotoStage] = useState<0 | 1>(0);
  const [stayStage, setStayStage] = useState(0);
  const [stayStageDir, setStayStageDir] = useState<'forward' | 'back'>('forward');
  const [stayStageAttempted, setStayStageAttempted] = useState(false);
  const [stayReturnStage, setStayReturnStage] = useState<number | null>(null);
  const [stayLocationConfirmed, setStayLocationConfirmed] = useState(false);
  const stayStageHydrated = useRef(false);
  const [rentalStage, setRentalStage] = useState(0);
  const [rentalStageDir, setRentalStageDir] = useState<'forward' | 'back'>('forward');
  const [rentalStageAttempted, setRentalStageAttempted] = useState(false);
  const [rentalPhotosBusy, setRentalPhotosBusy] = useState(false);
  const [rentalReturnStage, setRentalReturnStage] = useState<number | null>(null);
  const [listingCommissionBps, setListingCommissionBps] = useState<number | null>(null);
  const [businessPhone, setBusinessPhone] = useState<string | null>(null);
  const rentalStageHydrated = useRef(false);
  const [tourStage, setTourStage] = useState(0);
  const [tourStageDir, setTourStageDir] = useState<'forward' | 'back'>('forward');
  const [tourStageAttempted, setTourStageAttempted] = useState(false);
  const [tourReturnStage, setTourReturnStage] = useState<number | null>(null);
  const tourStageHydrated = useRef(false);
  const tourStageRef = useRef(0);
  useEffect(() => {
    if (!isStayForm || typeof window === 'undefined') return;
    const legacyKey = `traverion-stay-onboarding-stage-v1-${editingId ?? 'create'}`;
    const key = `traverion-stay-onboarding-screen-v2-${editingId ?? 'create'}`;
    setStayStage(stayScreenIndexFromStorage(sessionStorage.getItem(key), sessionStorage.getItem(legacyKey)));
    setStayLocationConfirmed(sessionStorage.getItem(`${legacyKey}-pin`) === '1' || sessionStorage.getItem(`${key}-pin`) === '1');
    stayStageHydrated.current = true;
  }, [isStayForm, editingId]);
  useEffect(() => {
    if (!isRentalForm || typeof window === 'undefined') return;
    const key = `traverion-rental-onboarding-screen-v1-${editingId ?? 'create'}`;
    setRentalStage(rentalScreenIndexFromStorage(sessionStorage.getItem(key)));
    rentalStageHydrated.current = true;
  }, [isRentalForm, editingId]);
  useEffect(() => {
    if (!isTourForm || typeof window === 'undefined') return;
    // create → first saved id: copy screen key before reading so hydrate does not reset to product-type.
    if (editingId) {
      const createKey = tourOnboardingScreenStorageKey(null);
      const idKey = tourOnboardingScreenStorageKey(editingId);
      const createVal = sessionStorage.getItem(createKey);
      if (createVal != null && sessionStorage.getItem(idKey) == null) {
        sessionStorage.setItem(idKey, createVal);
        sessionStorage.removeItem(createKey);
      }
    }
    const key = tourOnboardingScreenStorageKey(editingId);
    const stored = sessionStorage.getItem(key);
    // Avoid wiping an in-progress stage when the id flips but storage is briefly empty.
    if (stored == null && tourStageHydrated.current && tourStageRef.current > 0 && editingId) {
      sessionStorage.setItem(key, TOUR_ONBOARDING_SCREENS[tourStageRef.current]?.id ?? 'product-type');
    }
    const legacyStep = readWizardStepFromStorage(editingId, false);
    const legacyBasics = readBasicsSceneFromStorage(editingId);
    const legacyInfo = readInfoSceneFromStorage(editingId);
    const next = tourScreenIndexFromStorage(
      sessionStorage.getItem(key),
      legacyStep != null ? String(legacyStep) : null,
      legacyBasics != null ? String(legacyBasics) : null,
      legacyInfo != null ? String(legacyInfo) : null
    );
    setTourStage(next);
    tourStageRef.current = next;
    tourStageHydrated.current = true;
  }, [isTourForm, editingId]);
  useEffect(() => {
    if ((!isRentalForm && !isTourForm) || !user?.id) {
      setListingCommissionBps(null);
      return;
    }
    let cancelled = false;
    void fetchSupplierActiveCommercialTerms(user.id).then((row) => {
      if (cancelled) return;
      const bps = row?.commission_bps;
      setListingCommissionBps(typeof bps === 'number' && Number.isFinite(bps) ? bps : null);
    });
    return () => {
      cancelled = true;
    };
  }, [isRentalForm, isTourForm, user?.id]);
  useEffect(() => {
    if (!user?.id) {
      setBusinessPhone(null);
      return;
    }
    let cancelled = false;
    void fetchSupplierProfile(user.id).then((row) => {
      if (cancelled) return;
      const phone = row?.contact_phone?.trim() || '';
      setBusinessPhone(phone || null);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);
  const formRef = useRef(form);
  formRef.current = form;
  const stepIdxRef = useRef(stepIdx);
  stepIdxRef.current = stepIdx;
  const [basicsSceneIdx, setBasicsSceneIdx] = useState(() =>
    initialTourBasicsSceneIndex({
      stored: readBasicsSceneFromStorage(editingId),
      isEditing: Boolean(editingId),
      focusSection,
      productTypeSelected: Boolean(editingId),
    })
  );
  const [basicsSceneDirection, setBasicsSceneDirection] = useState<ListingCreationSceneDirection>('forward');
  const setBasicsSceneIdxPersisted = useCallback(
    (next: number | ((prev: number) => number), direction: ListingCreationSceneDirection = 'forward') => {
      setBasicsSceneIdx((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        const clamped = clampTourBasicsSceneIndex(resolved);
        writeBasicsSceneToStorage(editingId, clamped);
        return clamped;
      });
      setBasicsSceneDirection(direction);
    },
    [editingId]
  );
  const [infoSceneIdx, setInfoSceneIdx] = useState(() =>
    initialTourInformationSceneIndex({
      stored: readInfoSceneFromStorage(editingId),
      farthest: readInfoFarthestFromStorage(editingId),
      focusSection,
    })
  );
  const [infoSceneDirection, setInfoSceneDirection] =
    useState<ListingCreationSceneDirection>('forward');
  const [infoFarthest, setInfoFarthest] = useState(() =>
    Math.max(readInfoFarthestFromStorage(editingId), readInfoSceneFromStorage(editingId) ?? 0)
  );
  const setInfoSceneIdxPersisted = useCallback(
    (next: number | ((prev: number) => number), direction: ListingCreationSceneDirection = 'forward') => {
      setInfoSceneIdx((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        const clamped = clampTourInformationSceneIndex(resolved);
        writeInfoSceneToStorage(editingId, clamped);
        setInfoFarthest((far) => {
          const bumped = bumpInformationFarthest(far, clamped);
          writeInfoFarthestToStorage(editingId, bumped);
          return bumped;
        });
        return clamped;
      });
      setInfoSceneDirection(direction);
    },
    [editingId]
  );
  const [draftCloseBusy, setDraftCloseBusy] = useState(false);
  /** Smooth slide-out before returning to listings home after Save draft. */
  const [shellExiting, setShellExiting] = useState(false);
  const shellExitTimerRef = useRef<number | null>(null);
  const [draftCloseError, setDraftCloseError] = useState<string | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** Confirmed server result — never set before onSave resolves. */
  const [saveFlash, setSaveFlash] = useState<'draft' | 'published' | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const leaveDialogRef = useRef<HTMLDivElement | null>(null);
  const publishChecklistKey = editingId ? `traverion-publish-checklist-${editingId}` : null;
  const [publishChecklistDismissed, setPublishChecklistDismissed] = useState(false);
  /**
   * After moving to the last step, the footer swaps Continue for Save in the same screen area.
   * A second pointer/activation (common on touch) can immediately submit → insert + close editor,
   * which feels like “wizard jumped back to the start” when you reopen create.
   */
  const [lastStepSubmitArmed, setLastStepSubmitArmed] = useState(true);
  const { ask: askConfirm, dialog: confirmDialog } = useConfirmPrompt();
  const [stepLockHint, setStepLockHint] = useState<string | null>(null);
  const submitInFlightRef = useRef(false);
  const lastFocused = useRef<string | null>(null);
  const stepContainerRef = useRef<HTMLDivElement | null>(null);
  const initialFormSnapshotRef = useRef<string>(serializeListingFormState(emptyForm));
  /** When creating (editingId null), avoid resetting the form every time parent `listings` refetches. */
  const createModeEmptySeededRef = useRef(false);
  /** When editing, hydrate from server only once per opened listing — refetches must not wipe in-progress steps (e.g. photos). */
  const editModeHydratedIdRef = useRef<string | null>(null);
  /**
   * Pinned once per mount: true only if this editor opened as "Add listing" (editingId was null on first render).
   * If editingId briefly flickers to null during an edit session, we must not run the create empty reset — that
   * was wiping the wizard when opening Tour photos (flash + back to step 1).
   */
  const sessionOpenedAsCreateRef = useRef<boolean | null>(null);
  if (sessionOpenedAsCreateRef.current === null) {
    sessionOpenedAsCreateRef.current = editingId === null;
  }
  const closeIntentRunningRef = useRef(false);
  const [optionModalOpen, setOptionModalOpen] = useState(false);
  const [optionModalDraft, setOptionModalDraft] = useState<ListingBookingOption | null>(null);
  const [optionModalEditingId, setOptionModalEditingId] = useState<string | null>(null);
  const [optionModalErrors, setOptionModalErrors] = useState<string[]>([]);
  const [optionSceneIdx, setOptionSceneIdx] = useState(0);
  const [optionSetupPart, setOptionSetupPart] = useState<0 | 1 | 2>(0);
  const [pendingChargeModel, setPendingChargeModel] = useState<'per_person' | 'flat_group' | null>(null);
  const [chargeModelChangeBusy, setChargeModelChangeBusy] = useState(false);
  const [chargeModelChangeError, setChargeModelChangeError] = useState<string | null>(null);
  const [chargeModelChangeBlocked, setChargeModelChangeBlocked] = useState(false);
  const [optionMeetingPart, setOptionMeetingPart] = useState<0 | 1 | 2 | 3>(0);
  const [optionPricingPart, setOptionPricingPart] = useState<0 | 1 | 2>(0);
  const [optionSceneDirection, setOptionSceneDirection] = useState<ListingCreationSceneDirection>('forward');
  const [optionPendingDeleteId, setOptionPendingDeleteId] = useState<string | null>(null);
  const [optionLockHint, setOptionLockHint] = useState<string | null>(null);
  const [optionAttempted, setOptionAttempted] = useState(false);
  const optionSessionOpenedAsCreateRef = useRef(false);
  const listingCurrency = useMemo(() => {
    const existing = editingId ? existingListings.find((t) => t.id === editingId) : undefined;
    return normalizeCurrency(existing?.price?.currency ?? DEFAULT_CURRENCY);
  }, [editingId, existingListings]);

  useEffect(() => {
    document.body.dataset.partnerOverlay = '1';
    return () => {
      delete document.body.dataset.partnerOverlay;
    };
  }, []);
  const [optionModalHasEndingDate, setOptionModalHasEndingDate] = useState(false);
  const optionModalOpenRef = useRef(false);
  /** Escape/backdrop must persist the option draft — keep a stable callback for the capture-phase listener. */
  const saveOptionAsDraftRef = useRef<() => void>(() => {});
  const [scheduleDraft, setScheduleDraft] = useState<ListingOptionSchedule | null>(null);
  const [scheduleSceneIdx, setScheduleSceneIdx] = useState(0);
  const [scheduleWhenPart, setScheduleWhenPart] = useState<0 | 1>(0);
  const [scheduleHasEndingDate, setScheduleHasEndingDate] = useState(true);
  const [scheduleAttempted, setScheduleAttempted] = useState(false);
  const [schedulePersistLabel, setSchedulePersistLabel] = useState<string | null>(null);
  const [scheduleSaveError, setScheduleSaveError] = useState<string | null>(null);
  const [scheduleLeaveOpen, setScheduleLeaveOpen] = useState(false);
  const [pendingScheduleDeleteId, setPendingScheduleDeleteId] = useState<string | null>(null);
  const [listingOccupancyBookings, setListingOccupancyBookings] = useState<BookingRow[]>([]);
  const [listingOccupancyLoadError, setListingOccupancyLoadError] = useState<string | null>(null);
  /** Phase 1108: [] before first successful fetch must not mean “no sold seats”. */
  const [listingOccupancyReady, setListingOccupancyReady] = useState(false);
  const scheduleSessionOpenedAsCreateRef = useRef(false);
  const pendingScheduleActionRef = useRef<OpenOptionEditOptions['action'] | null>(null);
  const scheduleSnapshotRef = useRef<string>('');
  /** Start time when the schedule editor was opened — sold seats stay on this purchased slot. */
  const scheduleOpenedStartTimeRef = useRef('');
  /**
   * Phase 1109: first-seen startTime for this schedule id in the edit session.
   * Survives draft-save + reopen so partners cannot bypass the sold-seat move block.
   */
  const scheduleSoldSeatAnchorRef = useRef<{ id: string; startTimeHm: string } | null>(null);
  const scheduleDraftRef = useRef<ListingOptionSchedule | null>(null);
  const addScheduleLockRef = useRef(false);
  /** Prevent double-click duplicate ready saves on Save schedule. */
  const scheduleSaveLockRef = useRef(false);

  useEffect(() => {
    if (!user?.id || !editingId) {
      setListingOccupancyBookings([]);
      setListingOccupancyLoadError(null);
      setListingOccupancyReady(false);
      return;
    }
    let cancelled = false;
    setListingOccupancyReady(false);
    void fetchBookingsForSupplier(user.id)
      .then((rows) => {
        if (cancelled) return;
        setListingOccupancyBookings(rows.filter((b) => b.listing_id === editingId));
        setListingOccupancyLoadError(null);
        setListingOccupancyReady(true);
      })
      .catch((e) => {
        if (cancelled) return;
        // Keep prior occupancy; never pretend sold seats are zero.
        setListingOccupancyReady(false);
        setListingOccupancyLoadError(
          userFacingError(e, 'Could not verify sold seats for this listing. Reload before changing schedules.')
        );
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, editingId]);

  const steps = useMemo(() => {
    const stay = form.inventoryFamily === 'stay' || createFamily === 'stay';
    if (stay) {
      return [
        { id: 'practical' as StepId, label: 'Location' },
        { id: 'the_experience' as StepId, label: 'Property' },
        { id: 'stay_description' as StepId, label: 'Description' },
        { id: 'information' as StepId, label: 'Amenities' },
        { id: 'stay_price' as StepId, label: 'Options & availability' },
        { id: 'photos' as StepId, label: 'Photos' },
        { id: 'stay_arrival' as StepId, label: 'Arrival instructions' },
        { id: 'stay_policies' as StepId, label: 'Policies' },
        { id: 'review' as StepId, label: 'Preview' },
      ];
    }
    return [
      { id: 'the_experience' as StepId, label: 'Basics' },
      { id: 'practical' as StepId, label: 'Experience' },
      { id: 'information' as StepId, label: 'Information' },
      { id: 'cost_options' as StepId, label: 'Options' },
      { id: 'photos' as StepId, label: 'Photos' },
      { id: 'review' as StepId, label: 'Preview & Publish' },
    ];
  }, [form.inventoryFamily, createFamily]);

  const reviewRows = useMemo(() => {
    const photoCount = orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length;
    const coverUrl = orderedPhotoUrls(normalizePhotoSlots(form.photoSlots))[0] ?? '';
    const coverSelected = Boolean(coverUrl && !isPlaceholderListingImageUrl(coverUrl));
    const photosStepIdx = isStayForm ? 5 : 4;
    const photosMissing = !isStepSatisfied(photosStepIdx, form)
      ? photoCount < LISTING_PHOTO_MIN
        ? `Add at least ${LISTING_PHOTO_MIN} photos, with a real cover.`
        : 'Replace the placeholder cover photo.'
      : null;
    if (isStayForm) {
      const nightly = Number.parseFloat(form.stayNightly);
      const nightlyLabel = Number.isFinite(nightly) && nightly > 0 ? formatMoney(nightly, listingCurrency) + ' / night' : '';
      const spaceSummary = [
        form.stayMaxGuests.trim() ? `${form.stayMaxGuests} guests` : null,
        form.stayBedrooms.trim() ? `${form.stayBedrooms} bedroom${form.stayBedrooms === '1' ? '' : 's'}` : null,
        form.stayBeds.trim() ? `${form.stayBeds} bed${form.stayBeds === '1' ? '' : 's'}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const rulesSummary = [form.stayPets, form.staySmoking, form.stayParties].filter(Boolean).length;
      return [
        {
          step: 0,
          label: 'Location',
          summary: reviewStayLocationSummary(form.city, form.country),
          ready: isStepSatisfied(0, form),
          missing: !isStepSatisfied(0, form) ? 'Choose a location from search.' : null,
        },
        {
          step: 1,
          label: 'Property',
          summary: form.title.trim() || 'Untitled stay',
          ready: isStepSatisfied(1, form),
          missing: !isStepSatisfied(1, form)
            ? !isListingTitleLengthValid(form.title)
              ? 'Add a title guests will recognize.'
              : 'Add a subtitle.'
            : null,
        },
        {
          step: 2,
          label: 'Description',
          summary: form.description.trim()
            ? `${form.description.trim().length} characters`
            : 'Description not written',
          ready: isStepSatisfied(2, form),
          missing: !isStepSatisfied(2, form) ? 'Describe the stay.' : null,
        },
        {
          step: 3,
          label: 'Amenities',
          summary: `${stayAmenityDisplayList(form.stayAmenities.split(',').map((item) => item.trim())).length} amenities selected`,
          ready: isStepSatisfied(3, form),
          missing: null,
        },
        {
          step: 4,
          label: 'Options & availability',
          summary:
            form.stayAccommodationMode === 'multi'
              ? `${activeStayUnits(form.stayUnits).length} room type${activeStayUnits(form.stayUnits).length === 1 ? '' : 's'}`
              : [spaceSummary, nightlyLabel].filter(Boolean).join(' · ') || 'Price not set',
          ready: isStepSatisfied(4, form),
          missing: !isStepSatisfied(4, form)
            ? form.stayAccommodationMode === 'multi'
              ? 'Add a room type and set check-in and check-out times.'
              : 'Set guests, a nightly rate, and check-in times.'
            : null,
        },
        {
          step: 5,
          label: 'Photos',
          summary: reviewPhotosSummary(photoCount, coverSelected && photoCount > 0),
          ready: isStepSatisfied(5, form),
          missing: photosMissing,
        },
        {
          step: 6,
          label: 'Arrival instructions',
          summary: form.stayArrivalMethod ? 'Arrival method saved' : 'Arrival method not set',
          ready: isStepSatisfied(6, form),
          missing: !isStepSatisfied(6, form) ? 'Choose how guests arrive.' : null,
        },
        {
          step: 7,
          label: 'Policies',
          summary: form.stayCheckInAddress.trim()
            ? rulesSummary === 3
              ? 'Arrival address and house rules saved'
              : 'House rules still need pets, smoking, and parties'
            : 'Arrival address missing',
          ready: isStepSatisfied(7, form),
          missing: !isStepSatisfied(7, form)
            ? !form.stayCheckInAddress.trim()
              ? 'Add the private arrival address.'
              : 'Choose pets, smoking, and parties.'
            : null,
        },
      ];
    }
    const languageLabel =
      LANGUAGE_OPTIONS.find((row) => row.code === form.experienceLanguage)?.label ?? form.experienceLanguage;
    const options = materializedBookingOptions(form.bookingOptions);
    const listingCutoffHours = normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart);
    const readyCount = readyBookingOptions(options, (o) =>
      optionValidationMessages(o, undefined, listingCutoffHours)
    ).length;
    const amount = headlineStartingAmountFromBookingOptions(options);
    const priceSummary =
      typeof amount === 'number' && amount > 0 ? `From ${formatMoney(amount, listingCurrency)}` : '';
    const placeLabel = [form.city.trim(), form.country.trim()].filter(Boolean).join(', ');
    const descReady = form.description.trim().length >= MIN_LISTING_DESCRIPTION_LENGTH;
    return [
      {
        step: 0,
        label: 'Basics',
        summary: reviewBasicsSummary(form.title, form.experienceKind, languageLabel, placeLabel),
        ready: isStepSatisfied(0, form),
        missing: !isStepSatisfied(0, form)
          ? 'Finish product type, place, listing language, title, and subtitle.'
          : null,
      },
      {
        step: 1,
        label: 'Experience',
        summary: reviewDetailsSummary(
          form.includes.map((s) => s.trim()).filter(Boolean).length,
          form.excludes.map((s) => s.trim()).filter(Boolean).length,
          descReady
        ),
        ready: isStepSatisfied(1, form),
        missing: !isStepSatisfied(1, form)
          ? 'Add description and at least two inclusions.'
          : null,
      },
      {
        step: 2,
        label: 'Information',
        summary: reviewInformationSummary(
          [
            form.knowBeforeYouGo,
            form.whatToBring,
            form.requirementsNotes,
            form.accessibilitySummary,
            form.additionalInfo,
            form.bookingContactPhoneE164,
          ].filter((s) => typeof s === 'string' && s.trim()).length +
            (form.whatToBringIds?.length ?? 0) +
            (form.notSuitableForIds?.length ?? 0) +
            (form.accessibilityFeatureIds?.length ?? 0) +
            (form.additionalLanguages?.length ?? 0)
        ),
        ready: true,
        missing: null,
      },
      {
        step: 3,
        label: 'Options',
        summary: reviewOptionsSummary(readyCount, options.length, priceSummary),
        ready: isStepSatisfied(3, form),
        missing: !isStepSatisfied(3, form)
          ? 'Add at least one complete bookable option with meeting point or pickup.'
          : null,
      },
      {
        step: 4,
        label: 'Photos',
        summary: reviewPhotosSummary(photoCount, Boolean(coverSelected && photoCount > 0)),
        ready: isStepSatisfied(4, form),
        missing: photosMissing,
      },
    ];
  }, [form, isStayForm, listingCurrency]);

  useEffect(() => {
    const last = steps.length - 1;
    if (stepIdx !== last) {
      setLastStepSubmitArmed(true);
      return;
    }
    setLastStepSubmitArmed(false);
    const t = window.setTimeout(() => setLastStepSubmitArmed(true), 550);
    return () => window.clearTimeout(t);
  }, [stepIdx, steps.length]);

  useEffect(() => {
    document.querySelector('.listing-creation-content')?.scrollTo({ top: 0 });
  }, [stepIdx, tourStage, stayStage, rentalStage]);

  useEffect(() => {
    document.querySelector('.listing-creation-option-body')?.scrollTo({ top: 0 });
    document.querySelector('.listing-creation-schedule-body')?.scrollTo({ top: 0 });
  }, [optionSceneIdx, optionSetupPart, optionMeetingPart, optionPricingPart, scheduleSceneIdx, scheduleWhenPart]);

  const setStepIdxPersisted = useCallback(
    (next: number | ((prev: number) => number)) => {
      const prev = stepIdxRef.current;
      const resolved = typeof next === 'function' ? (next as (p: number) => number)(prev) : next;
      const currentForm = formRef.current;
      const isNew = sessionOpenedAsCreateRef.current === true;
      const allowed = canVisitListingCreationStep({
        targetIndex: resolved,
        isNewCreation: isNew,
        isSatisfied: (i) => isStepSatisfied(i, currentForm),
      });
      if (!allowed) {
        setStepLockHint(
          listingCreationLockedReason({
            targetIndex: resolved,
            isStay: currentForm.inventoryFamily === 'stay',
            isSatisfied: (i) => isStepSatisfied(i, currentForm),
          })
        );
        return;
      }
      setStepLockHint(null);
      writeWizardStepToStorage(editingId, resolved, currentForm.inventoryFamily === 'stay');
      stepIdxRef.current = resolved;
      setStepIdx(resolved);
      // Entering Information: restore sub-scene (Options Back → last; publish focus → pending).
      if (currentForm.inventoryFamily !== 'stay' && resolved === 2 && prev !== 2) {
        const pending = infoPendingSceneRef.current;
        infoPendingSceneRef.current = null;
        const fromOptionsBack = infoEnterFromOptionsBackRef.current;
        infoEnterFromOptionsBackRef.current = false;
        const scene =
          pending != null
            ? clampTourInformationSceneIndex(pending)
            : initialTourInformationSceneIndex({
                stored: readInfoSceneFromStorage(editingId),
                farthest: readInfoFarthestFromStorage(editingId),
                enterFromOptionsBack: fromOptionsBack,
              });
        setInfoSceneIdx(scene);
        writeInfoSceneToStorage(editingId, scene);
        setInfoFarthest((far) => {
          const bumped = bumpInformationFarthest(far, scene);
          writeInfoFarthestToStorage(editingId, bumped);
          return bumped;
        });
        setInfoSceneDirection(fromOptionsBack || prev > 2 ? 'back' : 'forward');
      }
    },
    [editingId]
  );

  useLayoutEffect(() => {
    if (sessionOpenedAsCreateRef.current !== true) return;
    if (
      canVisitListingCreationStep({
        targetIndex: stepIdx,
        isNewCreation: true,
        isSatisfied: (i) => isStepSatisfied(i, form),
      })
    ) {
      return;
    }
    let next = 0;
    for (let i = 0; i <= stepIdx; i += 1) {
      if (
        canVisitListingCreationStep({
          targetIndex: i,
          isNewCreation: true,
          isSatisfied: (idx) => isStepSatisfied(idx, form),
        })
      ) {
        next = i;
      }
    }
    if (next !== stepIdx) setStepIdxPersisted(next);
  }, [form, stepIdx, setStepIdxPersisted]);

  const focusToStep: Record<string, number> = useMemo(() => {
    const stay = form.inventoryFamily === 'stay';
    const photos = stay ? 5 : 4;
    const options = stay ? 4 : 3;
    const information = 2;
    return {
      language: 0,
      title: stay ? 1 : 0,
      category: stay ? 1 : 0,
      kind: stay ? 1 : 0,
      subtitle: stay ? 1 : 0,
      city: 0,
      country: 0,
      location: 0,
      highlights: stay ? 2 : 1,
      description: stay ? 2 : 1,
      includes: 1,
      excludes: 1,
      accessibility: information,
      venue: information,
      languages: information,
      destination: 0,
      know_before: information,
      what_to_bring: information,
      requirements: information,
      additional_info: information,
      booking_contact: information,
      duration: options,
      schedule: options,
      start: options,
      price: options,
      group: options,
      tags: options,
      meeting: options,
      pickup: options,
      pickup_timing: options,
      dropoff: options,
      image: photos,
      gallery: photos,
      hero: photos,
      photos: photos,
      review: stay ? 8 : 5,
    };
  }, [form.inventoryFamily]);
  useEffect(() => {
    if (editingId) {
      createModeEmptySeededRef.current = false;
      const existing = existingListings.find(t => t.id === editingId);
      if (existing) {
        if (
          !shouldHydrateExistingListing({
            sessionOpenedAsCreate: Boolean(sessionOpenedAsCreateRef.current),
            editingId,
            alreadyHydratedId: editModeHydratedIdRef.current,
          })
        ) {
          editModeHydratedIdRef.current = editingId;
          return;
        }
        editModeHydratedIdRef.current = editingId;
        const extras = parseListingExtras(existing.listingExtras as unknown);
        const packed = compactPhotoSlotsAndLabels(
          photoSlotsFromTourPackage(existing),
          normalizePhotoSlotLabels(extras.photoSlotLabels),
          normalizePhotoOriginalUrls(extras.photoOriginalUrls),
          normalizePhotoCropSettings(extras.photoCropSettings)
        );
        const listingIsStay = extras.inventoryFamily === 'stay';
        const loadedAddress = parseLegacyStayAddress(extras.stay?.checkInAddress ?? '', existing.city ?? '');
        const loadedStreet = extras.stay?.addressStreet?.trim() || loadedAddress.street;
        const loadedUnit = extras.stay?.addressUnit?.trim() || loadedAddress.unit;
        const loadedPostal = extras.stay?.addressPostal?.trim() || loadedAddress.postal;
        const loadedPinLat = typeof extras.stay?.pinLat === 'number' && Number.isFinite(extras.stay.pinLat) ? extras.stay.pinLat : null;
        const loadedPinLng = typeof extras.stay?.pinLng === 'number' && Number.isFinite(extras.stay.pinLng) ? extras.stay.pinLng : null;
        const next: ListingFormState = {
          experienceLanguage: existing.experienceLanguage ?? '',
          experienceKind:
            existing.experienceKind === 'tour' ||
            existing.experienceKind === 'ticket' ||
            existing.experienceKind === 'transportation'
              ? existing.experienceKind
              : '',
          title: existing.title,
          internalReference: extras.internalReference ?? '',
          subtitle: existing.subtitle?.trim() ?? '',
          highlights: listingIsStay
            ? normalizeHighlightSlots(existing.highlights)
            : normalizeTourHighlightSlots(existing.highlights),
          destination: existing.destination,
          duration: existing.duration,
          photoSlots: packed.slots,
          photoSlotLabels: packed.labels,
          photoOriginalUrls: packed.originals,
          photoCropSettings: packed.crops,
          description: existing.description,
          city: existing.city ?? '',
          country: existing.country ?? '',
          destinationPlaceId: extras.destinationPlace?.placeId ?? '',
          destinationCountryCode: extras.destinationPlace?.countryCode ?? '',
          destinationLat: extras.destinationPlace?.lat ?? null,
          destinationLng: extras.destinationPlace?.lng ?? null,
          destinationFormatted: extras.destinationPlace?.formatted ?? '',
          tags: existing.tags ?? [],
          difficulty: existing.difficulty,
          status: existing.status === 'draft' || existing.status === 'published' ? existing.status : 'draft',
          bookingOptions: legacyTourToBookingOptions(existing),
          experienceStartStyle: existing.experienceStartStyle ?? 'unspecified',
          includes: normalizeProgressiveSlots(existing.includes, TOUR_INCLUDE_MIN_VISIBLE, TOUR_INCLUDE_MAX),
          excludes: normalizeProgressiveSlots(existing.excludes, TOUR_EXCLUDE_MIN_VISIBLE, TOUR_EXCLUDE_MAX),
          scheduleStyle: extras.scheduleStyle ?? 'flexible',
          typicalTimelineNotes: extras.typicalTimelineNotes ?? '',
          bookingCutoffHoursBeforeStart:
            extras.bookingCutoffHoursBeforeStart && extras.bookingCutoffHoursBeforeStart > 0
              ? String(extras.bookingCutoffHoursBeforeStart)
              : '',
          departureTimezone: extras.departureTimezone?.trim() || '',
          departureTimezoneManual:
            extras.departureTimezoneManual === true ||
            Boolean(
              extras.departureTimezone?.trim() &&
                !listingTimezoneMatchesAuto(
                  existing.country ?? '',
                  existing.city ?? '',
                  extras.departureTimezone
                )
            ),
          accessibilitySummary: extras.accessibilitySummary ?? '',
          accessibilityFeatureIds: normalizeAccessibilityFeatureIds(extras.accessibilityFeatureIds),
          minGuestAge: extras.minGuestAge ?? '',
          knowBeforeYouGo: extras.knowBeforeYouGo ?? '',
          whatToBring: extras.whatToBring ?? '',
          whatToBringIds: normalizeWhatToBringIds(extras.whatToBringIds),
          requirementsNotes: extras.requirementsNotes ?? '',
          notSuitableForIds: normalizeNotSuitableForIds(extras.notSuitableForIds),
          additionalInfo: extras.additionalInfo ?? '',
          bookingContactPhoneE164: extras.bookingContactPhoneE164 ?? '',
          venueSetting: extras.venueSetting ?? 'unspecified',
          additionalLanguages: normalizeSpokenLanguageIds(extras.additionalLanguages),
          inventoryFamily:
            extras.inventoryFamily === 'stay'
              ? 'stay'
              : extras.inventoryFamily === 'rental'
                ? 'rental'
                : 'tour',
          rental: normalizeRentalDetails(extras.rental) ?? emptyRentalDetails(),
          stayAccommodationMode: extras.stay?.accommodationMode === 'multi' ? 'multi' : 'single',
          stayUnits: extras.stay?.units ?? [],
          stayOptions: ensureStayOptions({
            options: extras.stay?.options,
            units: extras.stay?.units,
            title: existing.title,
            propertyType: extras.stay?.propertyType,
            maxGuests: extras.stay?.maxGuests,
            bedrooms: extras.stay?.bedrooms,
            bathrooms: extras.stay?.bathrooms,
            beds: extras.stay?.beds,
            bedMix: extras.stay?.bedMix,
            nightlyPrice: extras.stay?.nightlyPriceUsd,
            cleaningFee: extras.stay?.cleaningFeeUsd,
            minNights: extras.stay?.minNights,
            availabilityMode: extras.stay?.availabilityMode,
            seasons: extras.stay?.seasons,
          }),
          stayPropertyType: extras.stay?.propertyType ?? 'Apartment',
          stayBedrooms: extras.stay?.bedrooms != null ? String(extras.stay.bedrooms) : '',
          stayBeds: extras.stay?.beds != null ? String(extras.stay.beds) : '',
          stayBedMix: extras.stay?.bedMix ?? {},
          stayBathrooms: extras.stay?.bathrooms != null ? String(extras.stay.bathrooms) : '',
          stayMaxGuests: extras.stay?.maxGuests != null ? String(extras.stay.maxGuests) : '',
          stayNightly: extras.stay?.nightlyPriceUsd != null ? String(extras.stay.nightlyPriceUsd) : '',
          stayAvailabilityMode: extras.stay?.availabilityMode === 'scheduled' ? 'scheduled' : 'open',
          staySeasons: extras.stay?.seasons ?? [],
          stayMinNights: extras.stay?.minNights != null ? String(extras.stay.minNights) : '1',
          stayCheckIn: stayFormCheckInOutFromExtras(extras.stay).stayCheckIn,
          stayCheckOut: stayFormCheckInOutFromExtras(extras.stay).stayCheckOut,
          stayAmenities: (extras.stay?.amenities ?? []).join(', '),
          stayHouseRules: extras.stay?.houseRules ?? '',
          stayExteriorCamera: extras.stay?.exteriorCamera === true,
          stayCameraLocation:
            extras.stay?.cameraLocation?.trim() ||
            (extras.stay?.exteriorCamera === true && !extras.stay?.cameraLocation ? extras.stay?.safetyNote ?? '' : ''),
          staySafetyConsiderations: extras.stay?.safetyConsiderations ?? [],
          staySafetyNote:
            extras.stay?.exteriorCamera === true && !extras.stay?.cameraLocation
              ? ''
              : extras.stay?.safetyNote ?? '',
          stayPets: extras.stay?.restrictions?.pets ?? '',
          staySmoking: extras.stay?.restrictions?.smoking ?? '',
          stayParties: extras.stay?.restrictions?.parties ?? '',
          stayChildren: extras.stay?.restrictions?.children ?? '',
          stayQuietStart: extras.stay?.restrictions?.quietHours?.start ?? '',
          stayQuietEnd: extras.stay?.restrictions?.quietHours?.end ?? '',
          stayCheckInAddress: extras.stay?.checkInAddress ?? '',
          stayArrivalMethod: extras.stay?.arrivalMethod ?? '',
          stayBookingMethod: extras.stay?.bookingMethod === 'request' ? 'request' : 'instant',
          stayArrivalNote: extras.stay?.arrivalNote ?? '',
          stayLocationDisplayName: stayLocationDisplayNameFromListing(
            extras.stay?.locationDisplayName,
            existing.destination,
            existing.city ?? '',
            existing.country ?? ''
          ),
          stayAddressStreet: loadedStreet,
          stayAddressUnit: loadedUnit,
          stayAddressPostal: loadedPostal,
          stayAddressNotes: '',
          stayPinLat: loadedPinLat,
          stayPinLng: loadedPinLng,
          stayPinPlaceId: extras.stay?.pinPlaceId ?? '',
          stayPinSource: loadedPinLat != null && loadedPinLng != null ? 'address' : '',
          stayPinAddressKey:
            loadedPinLat != null && loadedPinLng != null
              ? stayAddressKey(loadedStreet, loadedPostal, existing.city ?? '')
              : '',
          stayCleaningFee: extras.stay?.cleaningFeeUsd != null ? String(extras.stay.cleaningFeeUsd) : '',
          stayCutoffMinutes:
            typeof extras.stay?.reservationCutoffMinutes === 'number' ? extras.stay.reservationCutoffMinutes : null,
          stayCancellationPreset: normalizeStayCancellationPreset(extras.cancellationPreset),
        };
        const coercedNext = coerceListingFormState(next);
        initialFormSnapshotRef.current = serializeListingFormState(coercedNext);
        const backup = readListingDraftBackup(editingId);
        const applied =
          backup && serializeListingFormState(backup) !== serializeListingFormState(coercedNext)
            ? backup
            : coercedNext;
        setForm(applied);
        setLastSavedAt(Date.now());
        const scene = initialTourBasicsSceneIndex({
          stored: readBasicsSceneFromStorage(editingId),
          isEditing: true,
          productTypeSelected:
            applied.experienceKind === 'tour' ||
            applied.experienceKind === 'ticket' ||
            applied.experienceKind === 'transportation',
        });
        setBasicsSceneIdx(scene);
        writeBasicsSceneToStorage(editingId, scene);
      }
    } else {
      // Only clear edit hydration when we're genuinely in a create session (not a transient editingId=null during edit).
      if (sessionOpenedAsCreateRef.current) {
        editModeHydratedIdRef.current = null;
      }
      // Create flow: seed empty template once — never when this mount started as an edit (see sessionOpenedAsCreateRef).
      if (sessionOpenedAsCreateRef.current && !createModeEmptySeededRef.current) {
        createModeEmptySeededRef.current = true;
        const seeded = {
          ...emptyForm,
          inventoryFamily: createFamily,
          ...(createFamily === 'stay'
            ? {
                experienceLanguage: 'en',
                duration: 'Per night',
                experienceKind: 'tour' as const,
                highlights: [],
              }
            : {}),
          ...(createFamily === 'rental'
            ? {
                experienceLanguage: 'en',
                duration: 'Per rental',
                experienceKind: 'tour' as const,
                highlights: [],
                rental: emptyRentalDetails(),
              }
            : {}),
        };
        initialFormSnapshotRef.current = serializeListingFormState(seeded);
        const backup = readListingDraftBackup(null);
        setForm(
          backup && backup.inventoryFamily === createFamily && serializeListingFormState(backup) !== serializeListingFormState(seeded)
            ? backup
            : seeded
        );
      }
    }
  }, [editingId, existingListings, createFamily]);

  useEffect(() => {
    optionModalOpenRef.current = optionModalOpen;
  }, [optionModalOpen]);

  useEffect(() => {
    scheduleDraftRef.current = scheduleDraft;
  }, [scheduleDraft]);

  // Auto-detect listing departure timezone from Basics location unless manually overridden.
  useEffect(() => {
    if (isStayForm || form.departureTimezoneManual) return;
    const hasSchedules = form.bookingOptions.some(
      (o) => (o.schedules?.length ?? 0) > 0 || listingOptionHasSchedules(o)
    );
    const hasBookings = listingOccupancyBookings.length > 0;
    if (hasSchedules || hasBookings) return;
    if (editingId && !listingOccupancyReady) return;
    const detected = detectListingDepartureTimezone(form.country, form.city, form.destinationCountryCode);
    if (!detected.detected) return;
    const current = resolveDepartureTimezone(form.departureTimezone || TRAVERION_DEPARTURE_TIMEZONE);
    if (current === detected.timezone) return;
    setForm((f) => {
      if (f.departureTimezoneManual) return f;
      const next = detectListingDepartureTimezone(f.country, f.city, f.destinationCountryCode);
      if (!next.detected) return f;
      if (resolveDepartureTimezone(f.departureTimezone || TRAVERION_DEPARTURE_TIMEZONE) === next.timezone) {
        return f;
      }
      return { ...f, departureTimezone: next.timezone };
    });
  }, [
    form.country,
    form.city,
    form.destinationCountryCode,
    form.departureTimezoneManual,
    form.departureTimezone,
    form.bookingOptions,
    isStayForm,
    listingOccupancyBookings.length,
    listingOccupancyReady,
    editingId,
  ]);

  useEffect(() => {
    if (!publishChecklistKey) {
      setPublishChecklistDismissed(false);
      return;
    }
    setPublishChecklistDismissed(sessionStorage.getItem(publishChecklistKey) === '1');
  }, [publishChecklistKey]);

  const prevEditingIdForWizardRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prevEditingIdForWizardRef.current === undefined) {
      prevEditingIdForWizardRef.current = editingId;
      return;
    }
    if (prevEditingIdForWizardRef.current !== editingId) {
      const previousId = prevEditingIdForWizardRef.current ?? null;
      prevEditingIdForWizardRef.current = editingId;
      lastFocused.current = null;
      if (
        !shouldResetWizardOnEditingIdChange({
          sessionOpenedAsCreate: Boolean(sessionOpenedAsCreateRef.current),
          previousId,
          nextId: editingId,
        })
      ) {
        if (editingId) migrateListingEditorStorage(previousId, editingId, form.inventoryFamily === 'stay');
        return;
      }
      const stored = readWizardStepFromStorage(editingId, form.inventoryFamily === 'stay');
      const next = stored !== null ? stored : 0;
      writeWizardStepToStorage(editingId, next, form.inventoryFamily === 'stay');
      setStepIdx(next);
      setBasicsSceneIdx(
        initialTourBasicsSceneIndex({
          stored: readBasicsSceneFromStorage(editingId),
          isEditing: Boolean(editingId),
          productTypeSelected: Boolean(editingId),
        })
      );
    }
  }, [editingId, form.inventoryFamily]);

  /** Backup: keep storage aligned if step changes without going through setStepIdxPersisted (e.g. focus effect). */
  useLayoutEffect(() => {
    writeWizardStepToStorage(editingId, stepIdx, form.inventoryFamily === 'stay');
  }, [stepIdx, editingId, form.inventoryFamily]);

  useEffect(() => {
    if (form.status === 'draft') setPublishBlockers(null);
  }, [form.status]);

  useEffect(() => {
    if (!focusSection || !editingId) return;
    const focusKey = `${editingId}:${focusSection}`;
    if (lastFocused.current === focusKey) return;

    if (isRentalForm) {
      const line =
        focusSection === 'subtitle'
          ? 'Short description'
          : focusSection === 'description'
            ? 'Full description'
            : focusSection;
      const next = rentalScreenIndexForPublishLine(line);
      setRentalStageDir('forward');
      setRentalStage(next);
      setRentalStageAttempted(true);
      lastFocused.current = focusKey;
      if (typeof window !== 'undefined') {
        const key = `traverion-rental-onboarding-screen-v1-${editingId}`;
        sessionStorage.setItem(key, RENTAL_ONBOARDING_SCREENS[next]?.id ?? 'category');
      }
      onFocusConsumed?.();
      return;
    }
    if (isStayForm) {
      const line =
        focusSection === 'subtitle'
          ? 'Short description'
          : focusSection === 'description'
            ? 'Full description'
            : focusSection;
      const next = stayScreenIndexForPublishLine(line);
      setStayStageDir('forward');
      setStayStage(next);
      setStayStageAttempted(true);
      lastFocused.current = focusKey;
      if (typeof window !== 'undefined') {
        const key = `traverion-stay-onboarding-screen-v2-${editingId}`;
        sessionStorage.setItem(key, STAY_ONBOARDING_SCREENS[next]?.id ?? 'location');
      }
      onFocusConsumed?.();
      return;
    }

    if (isTourForm) {
      const focusedScreen =
        tourScreenIndexForFocusSection(focusSection) ??
        tourScreenIndexForPublishLine(
          focusSection === 'subtitle'
            ? 'Short description'
            : focusSection === 'description'
              ? 'Full description'
              : focusSection
        );
      rememberTourStage(focusedScreen, 'forward');
      setTourStageAttempted(true);

      const optionFieldSections = new Set(['price', 'meeting', 'pickup', 'group', 'pickup_timing']);
      if (optionFieldSections.has(focusSection)) {
        const preferredOptionId =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('option')
            : null;
        const existing =
          (preferredOptionId
            ? form.bookingOptions.find((o) => o.id === preferredOptionId)
            : null) ?? form.bookingOptions[0];
        if (!existing) {
          // Options may still be hydrating — do not consume focus yet.
          return;
        }
        setOptionModalEditingId(existing.id);
        setOptionModalDraft(
          normalizeListingBookingOption({ ...(existing as unknown as Record<string, unknown>) }, existing.id)
        );
        setOptionModalHasEndingDate(existing.availabilityDateTo.trim().length > 0);
        setOptionModalErrors([]);
        setOptionModalOpen(true);
      }

      const focusField = () => {
        const el = document.getElementById(`supplier-listing-field-${focusSection}`);
        if (!el) return false;
        lastFocused.current = focusKey;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = el.querySelector<HTMLElement>('input, textarea, select, button');
        focusable?.focus?.();
        onFocusConsumed?.();
        return true;
      };
      if (focusField()) return;
      const t = window.setTimeout(() => {
        if (!focusField()) {
          lastFocused.current = focusKey;
          onFocusConsumed?.();
        }
      }, 80);
      return () => window.clearTimeout(t);
    }

    const targetStep = focusToStep[focusSection];
    if (typeof targetStep !== 'number') return;

    writeWizardStepToStorage(editingId, targetStep, form.inventoryFamily === 'stay');
    setStepIdx(targetStep);
    const scene = tourBasicsSceneForFocusSection(focusSection);
    if (scene !== null) {
      writeBasicsSceneToStorage(editingId, scene);
      setBasicsSceneIdx(scene);
    }
    const infoScene = tourInformationSceneForFocusSection(focusSection);
    if (infoScene !== null) {
      writeInfoSceneToStorage(editingId, infoScene);
      setInfoSceneIdx(infoScene);
      setInfoFarthest((far) => {
        const bumped = bumpInformationFarthest(far, infoScene);
        writeInfoFarthestToStorage(editingId, bumped);
        return bumped;
      });
    }

    const focusField = () => {
      const el = document.getElementById(`supplier-listing-field-${focusSection}`);
      if (!el) return false;
      lastFocused.current = focusKey;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = el.querySelector<HTMLElement>('input, textarea, select, button');
      focusable?.focus?.();
      onFocusConsumed?.();
      return true;
    };

    if (focusField()) return;

    const optionFieldSections = new Set(['price', 'meeting', 'pickup', 'group', 'pickup_timing']);
    if (scene !== null) {
      const t = window.setTimeout(() => {
        focusField();
      }, 50);
      return () => window.clearTimeout(t);
    }

    if (optionFieldSections.has(focusSection) && targetStep === 3) {
      const preferredOptionId =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('option')
          : null;
      const existing =
        (preferredOptionId
          ? form.bookingOptions.find((o) => o.id === preferredOptionId)
          : null) ?? form.bookingOptions[0];
      if (!existing) {
        // Options may still be hydrating — do not consume focus yet.
        return;
      }
      setOptionModalEditingId(existing.id);
      setOptionModalDraft(
        normalizeListingBookingOption({ ...(existing as unknown as Record<string, unknown>) }, existing.id)
      );
      setOptionModalHasEndingDate(existing.availabilityDateTo.trim().length > 0);
      setOptionModalErrors([]);
      setOptionModalOpen(true);
      const t = window.setTimeout(() => {
        const inner = document.getElementById(`supplier-listing-field-${focusSection}`);
        if (!inner) return;
        lastFocused.current = focusKey;
        inner.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = inner.querySelector<HTMLElement>('input, textarea, select, button');
        focusable?.focus?.();
        onFocusConsumed?.();
      }, 100);
      return () => window.clearTimeout(t);
    }
  }, [
    focusSection,
    editingId,
    onFocusConsumed,
    focusToStep,
    form.bookingOptions,
    isStayForm,
    isRentalForm,
    isTourForm,
  ]);

  useEffect(() => {
    if (!stepContainerRef.current) return;
    stepContainerRef.current.scrollTo({ top: 0, behavior: 'auto' });
  }, [stepIdx, basicsSceneIdx, infoSceneIdx, tourStage, stayStage, rentalStage]);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;
    const scrollY = window.scrollY;
    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    return () => {
      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.overflow = prevBodyOverflow;
      body.style.position = prevBodyPosition;
      body.style.top = prevBodyTop;
      body.style.left = prevBodyLeft;
      body.style.right = prevBodyRight;
      body.style.width = prevBodyWidth;
      window.scrollTo(0, scrollY);
    };
  }, []);

  const isDirty = useCallback(() => {
    return serializeListingFormState(form) !== initialFormSnapshotRef.current;
  }, [form]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (serializeListingFormState(form) !== initialFormSnapshotRef.current) {
        writeListingDraftBackup(editingId, form);
        setSaveFlash(null);
      }
    }, 700);
    return () => window.clearTimeout(t);
  }, [form, editingId]);

  useDialogFocus(leaveConfirmOpen, leaveDialogRef, () => {
    if (draftCloseBusy || submitting) return;
    setDraftCloseError(null);
    setLeaveConfirmOpen(false);
  });

  useEffect(() => {
    /**
     * Background flush: local backup always; server persist only when dirty.
     * Never force `draft` onto a published listing (would unpublish on tab hide).
     */
    const persist = () => {
      const current = formRef.current;
      if (serializeListingFormState(current) === initialFormSnapshotRef.current) return;
      writeListingDraftBackup(editingId, current);
      if (!enableDraftOnClose) return;
      if (current.status === 'published' && current.inventoryFamily !== 'rental') {
        const listing = buildListingFromForm({ ...current, status: 'published' }, editingId ?? undefined);
        void Promise.resolve(onSave(listing)).then((result) => {
          if (!result.success) return;
          initialFormSnapshotRef.current = serializeListingFormState({ ...current, status: 'published' });
          setLastSavedAt(Date.now());
        });
        return;
      }
      if (!onSaveDraft) return;
      const listing = normalizeListingForDraftSave(
        buildListingFromForm({ ...current, status: 'draft' }, editingId ?? undefined)
      );
      void onSaveDraft(listing).then((ok) => {
        if (!ok) return;
        initialFormSnapshotRef.current = serializeListingFormState({ ...current, status: 'draft' });
        setLastSavedAt(Date.now());
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') persist();
    };
    window.addEventListener('pagehide', persist);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', persist);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [form, editingId, enableDraftOnClose, onSaveDraft, onSave]);

  const publishBlockersPreview = useMemo(() => {
    const asPublished = buildListingFromForm({ ...form, status: 'published' }, editingId ?? undefined);
    return getListingPublishBlockers(asPublished);
  }, [form, editingId]);

  const jumpToPublishBlocker = useCallback(
    (line: string) => {
      const t = line.toLowerCase();
      const step = publishBlockerListingWizardStep(line, isStayForm);
      if (isRentalForm) {
        const next = rentalScreenIndexForPublishLine(line);
        setRentalStageDir('forward');
        setRentalStage(next);
        setRentalStageAttempted(true);
        setPublishBlockers(null);
        if (typeof window !== 'undefined') {
          const key = `traverion-rental-onboarding-screen-v1-${editingId ?? 'create'}`;
          sessionStorage.setItem(key, RENTAL_ONBOARDING_SCREENS[next]?.id ?? 'category');
        }
        return;
      }
      if (isStayForm) {
        const next = stayScreenIndexForPublishLine(line);
        setStayStageDir('forward');
        setStayStage(next);
        setStayStageAttempted(true);
        setPublishBlockers(null);
        if (typeof window !== 'undefined') {
          const key = `traverion-stay-onboarding-screen-v2-${editingId ?? 'create'}`;
          sessionStorage.setItem(key, STAY_ONBOARDING_SCREENS[next]?.id ?? 'location');
        }
        return;
      }
      if (isTourForm) {
        const next = Math.max(
          0,
          Math.min(TOUR_ONBOARDING_SCREENS.length - 1, tourScreenIndexForPublishLine(line))
        );
        setTourStageDir('forward');
        setTourStage(next);
        setTourStageAttempted(true);
        setPublishBlockers(null);
        if (typeof window !== 'undefined') {
          const key = `traverion-tour-onboarding-screen-v1-${editingId ?? 'create'}`;
          sessionStorage.setItem(key, TOUR_ONBOARDING_SCREENS[next]?.id ?? 'product-type');
        }
        return;
      }
      setStepIdxPersisted(step);
      if (step === 0 && !isStayForm) {
        const scene = /short description|subtitle|title/.test(t)
          ? 2
          : /language|city|country|location|destination/.test(t)
            ? 1
            : 0;
        setBasicsSceneIdxPersisted(scene, 'forward');
      }
      if (step === 2 && !isStayForm) {
        let infoScene = 2;
        if (/know before|what to bring/.test(t)) infoScene = 0;
        else if (/accessib|not suitable|conflicts with/.test(t) && !/additional information/.test(t)) {
          infoScene = 1;
        } else if (/booking contact|phone number|additional information|spoken language/.test(t)) {
          infoScene = 2;
        }
        infoPendingSceneRef.current = infoScene;
        setInfoSceneIdxPersisted(infoScene, 'forward');
        window.setTimeout(() => {
          const el = document.getElementById(
            /booking contact|phone number/.test(t)
              ? 'supplier-listing-field-booking-contact'
              : /know before/.test(t)
                ? 'supplier-listing-field-know-before'
                : /what to bring/.test(t)
                  ? 'supplier-listing-field-what-to-bring'
                  : /additional information/.test(t)
                    ? 'supplier-listing-field-additional-info'
                    : /accessib|conflicts/.test(t)
                      ? 'supplier-listing-field-accessibility'
                      : 'supplier-listing-field-requirements'
          );
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const focusable = el?.querySelector<HTMLElement>('input,textarea,button');
          focusable?.focus();
        }, 80);
      }
    },
    [
      isStayForm,
      isRentalForm,
      isTourForm,
      editingId,
      setStepIdxPersisted,
      setBasicsSceneIdxPersisted,
      setInfoSceneIdxPersisted,
    ]
  );

  const publishButtonTitle = useMemo(() => {
    if (!canPostNewListing) {
      return 'Business and payout verification (IBAN + BIC) required — see Settings.';
    }
    if (publishBlockersPreview.length > 0) {
      return publishBlockersPreview[0];
    }
    return 'Publish this listing on Traverion for travelers to book.';
  }, [canPostNewListing, publishBlockersPreview]);

  const finishCloseEditor = useCallback(
    (opts?: { animated?: boolean }) => {
      if (shellExiting) return;
      setLeaveConfirmOpen(false);
      clearWizardStepStorage(editingId, form.inventoryFamily === 'stay');
      const preferMotion =
        typeof window !== 'undefined' &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const animated = opts?.animated !== false && preferMotion;
      if (!animated) {
        if (shellExitTimerRef.current != null) {
          window.clearTimeout(shellExitTimerRef.current);
          shellExitTimerRef.current = null;
        }
        onCancel();
        return;
      }
      setShellExiting(true);
      if (shellExitTimerRef.current != null) window.clearTimeout(shellExitTimerRef.current);
      shellExitTimerRef.current = window.setTimeout(() => {
        shellExitTimerRef.current = null;
        onCancel();
      }, 380);
    },
    [editingId, form.inventoryFamily, onCancel, shellExiting]
  );

  useEffect(() => {
    return () => {
      if (shellExitTimerRef.current != null) {
        window.clearTimeout(shellExitTimerRef.current);
        shellExitTimerRef.current = null;
      }
    };
  }, []);

  const handleCloseIntent = useCallback(() => {
    if (closeIntentRunningRef.current || submitting || draftCloseBusy || shellExiting) return;
    setDraftCloseError(null);
    if (isDirty()) {
      setLeaveConfirmOpen(true);
      return;
    }
    finishCloseEditor({ animated: true });
  }, [submitting, draftCloseBusy, shellExiting, isDirty, finishCloseEditor]);

  const leaveWithoutSaving = useCallback(() => {
    if (closeIntentRunningRef.current || submitting || draftCloseBusy || shellExiting) return;
    finishCloseEditor({ animated: true });
  }, [submitting, draftCloseBusy, shellExiting, finishCloseEditor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (leaveConfirmOpen) {
        e.preventDefault();
        e.stopPropagation();
        setLeaveConfirmOpen(false);
        return;
      }
      if (scheduleDraftRef.current) {
        e.preventDefault();
        e.stopPropagation();
        setScheduleLeaveOpen(true);
        return;
      }
      if (optionModalOpenRef.current) {
        e.preventDefault();
        e.stopPropagation();
        // Match backdrop / Back to options — never discard unsaved option work on Escape.
        saveOptionAsDraftRef.current();
        return;
      }
      e.preventDefault();
      handleCloseIntent();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [handleCloseIntent, leaveConfirmOpen]);

  const runSubmit = useCallback(
    async (
      targetStatus: 'draft' | 'published',
      opts?: { bypassLastStepArm?: boolean; closeOnSuccess?: boolean }
    ): Promise<boolean> => {
      if (submitInFlightRef.current) return false;
      const last = steps.length - 1;
      // Draft saves are always armed — only Publish/Save-changes needs the last-step click guard.
      if (
        targetStatus === 'published' &&
        stepIdx === last &&
        !lastStepSubmitArmed &&
        !opts?.bypassLastStepArm
      ) {
        return false;
      }

      submitInFlightRef.current = true;
      try {
        // Capture at click time so the payload matches what the supplier intended to save.
        // After await, merge only status into the latest form so mid-save edits are kept.
        const savedSnapshot = formRef.current;
        const effectiveStatus: 'draft' | 'published' = targetStatus;
        const listing = buildListingFromForm(
          { ...savedSnapshot, status: effectiveStatus },
          editingId ?? undefined
        );
        // Full publish bar only when entering Live. Already-Live saves must persist
        // (including listings with legacy validation warnings); DB still guards while published.
        const enteringPublished =
          effectiveStatus === 'published' && savedSnapshot.status !== 'published';
        if (enteringPublished) {
          if (!canPostNewListing) {
            const msg =
              'Publishing needs Traverion to verify your business and your payout (IBAN + BIC). Finish both in Settings, then try again.';
            setPublishBlockers(null);
            if (opts?.closeOnSuccess) {
              setDraftCloseError(msg);
              setLeaveConfirmOpen(true);
            } else {
              setSubmitError(msg);
              setSaveFlash(null);
            }
            return false;
          }
          const blockers = getListingPublishBlockers(listing);
          if (blockers.length > 0) {
            setPublishBlockers(blockers);
            setSaveFlash(null);
            const first = blockers[0];
            if (first) jumpToPublishBlocker(first);
            if (opts?.closeOnSuccess) {
              setDraftCloseError(first ?? 'Finish the remaining listing details before saving.');
              setLeaveConfirmOpen(true);
            } else {
              setSubmitError(null);
            }
            return false;
          }
        } else if (effectiveStatus === 'published') {
          const family = listing.listingExtras?.inventoryFamily;
          if (family !== 'stay' && family !== 'rental') {
            const languageBlocker = getListingPublishBlockers(listing).find((line) =>
              /spoken language/i.test(line)
            );
            if (languageBlocker) {
              setPublishBlockers([languageBlocker]);
              setSaveFlash(null);
              jumpToPublishBlocker(languageBlocker);
              if (opts?.closeOnSuccess) {
                setDraftCloseError(languageBlocker);
                setLeaveConfirmOpen(true);
              }
              return false;
            }
          }
          setPublishBlockers(null);
        }
        setPublishBlockers(null);
        setSubmitError(null);
        setDraftCloseError(null);
        setSaveFlash(null);
        setSubmitting(true);
        const milestoneId = enteringPublished
          ? beginMilestone('Publishing your listing...', 'Saving it for travelers.')
          : 0;
        try {
          if (enteringPublished && onSaveDraft) {
            const draftSaved = await onSaveDraft(
              normalizeListingForDraftSave(
                buildListingFromForm({ ...savedSnapshot, status: 'draft' }, editingId ?? undefined)
              )
            );
            if (!draftSaved) {
              const msg = 'Could not save the latest draft before publishing. Please try again.';
              failMilestone(milestoneId, msg);
              setSubmitError(msg);
              return false;
            }
          }
          const result = await onSave(listing);
          if (!result.success) {
            const msg = userFacingError(result.error, 'Could not save your listing. Please try again.');
            if (enteringPublished) failMilestone(milestoneId, msg);
            else partnerToast.error(msg);
            if (opts?.closeOnSuccess) {
              setDraftCloseError(msg);
              setLeaveConfirmOpen(true);
            } else {
              setSubmitError(msg);
            }
            return false;
          }
          if (result.listingId && result.listingId !== editingId) {
            migrateListingEditorStorage(editingId, result.listingId, savedSnapshot.inventoryFamily === 'stay');
          }
          setForm((current) => applyListingSaveStatus(current, effectiveStatus));
          initialFormSnapshotRef.current = serializeListingFormState({
            ...savedSnapshot,
            status: effectiveStatus,
          });
          setLastSavedAt(Date.now());
          setSaveFlash(effectiveStatus === 'published' ? 'published' : 'draft');
          if (enteringPublished) {
            succeedMilestone(milestoneId, true, {
              title: 'Listing published',
              message: 'This listing is live for travelers.',
              page: 'partner',
            });
            setPublishOutcome('published');
            clearListingDraftBackup(editingId);
          } else {
            partnerToast.success(
              !editingId
                ? 'Listing created'
                : effectiveStatus === 'published'
                  ? 'Listing updated'
                  : 'Listing saved'
            );
            if (effectiveStatus === 'published') setPublishOutcome('saved');
          }
          if (opts?.closeOnSuccess) {
            clearListingDraftBackup(editingId);
            finishCloseEditor({ animated: true });
          }
          return true;
        } finally {
          setSubmitting(false);
        }
      } finally {
        submitInFlightRef.current = false;
      }
    },
    [
      editingId,
      onSave,
      onSaveDraft,
      stepIdx,
      lastStepSubmitArmed,
      steps.length,
      canPostNewListing,
      jumpToPublishBlocker,
      finishCloseEditor,
    ]
  );

  /**
   * Published listings have no draft path — leave dialog must still persist edits.
   * Reuses runSubmit('published') so leave-save cannot invent a different status contract.
   * Draft leave uses leaveAndSaveDraft (status stays draft).
   */
  const leaveAndSavePublished = useCallback(async () => {
    if (closeIntentRunningRef.current || submitting || draftCloseBusy) return;
    if (form.status !== 'published') return;
    closeIntentRunningRef.current = true;
    setDraftCloseBusy(true);
    setDraftCloseError(null);
    try {
      const ok = await runSubmit('published', { bypassLastStepArm: true, closeOnSuccess: true });
      if (!ok) setLeaveConfirmOpen(true);
    } catch (e) {
      const message = userFacingError(e, 'Could not save your listing. Please try again.');
      setDraftCloseError(message);
      partnerToast.error(message);
      setLeaveConfirmOpen(true);
    } finally {
      setDraftCloseBusy(false);
      closeIntentRunningRef.current = false;
    }
  }, [submitting, draftCloseBusy, form.status, runSubmit]);

  const leaveAndSaveDraft = useCallback(async () => {
    if (closeIntentRunningRef.current || submitting || draftCloseBusy) return;
    if (form.status === 'published') return;
    setDraftCloseError(null);
    closeIntentRunningRef.current = true;
    setDraftCloseBusy(true);
    try {
      const listing = normalizeListingForDraftSave(
        buildListingFromForm({ ...form, status: 'draft' }, editingId ?? undefined)
      );
      // Prefer onSaveDraft (same contract as background flush). Fall back to onSave.
      if (onSaveDraft) {
        const ok = await onSaveDraft(listing);
        if (!ok) {
          const message = 'Could not save your draft. Check your connection and try again.';
          setDraftCloseError(message);
          partnerToast.error(message);
          setLeaveConfirmOpen(true);
          return;
        }
      } else {
        const result = await Promise.resolve(onSave(listing));
        if (!result.success) {
          const message = userFacingError(result.error, 'Could not save your draft. Please try again.');
          setDraftCloseError(message);
          partnerToast.error(message);
          setLeaveConfirmOpen(true);
          return;
        }
        if (result.listingId && result.listingId !== editingId) {
          migrateListingEditorStorage(editingId, result.listingId, form.inventoryFamily === 'stay');
        }
      }
      clearListingDraftBackup(editingId);
      initialFormSnapshotRef.current = serializeListingFormState(formRef.current);
      setLastSavedAt(Date.now());
      partnerToast.success(editingId ? 'Listing saved' : 'Listing created');
      finishCloseEditor({ animated: true });
    } catch (e) {
      const message = userFacingError(e, 'Could not save your draft. Please try again.');
      setDraftCloseError(message);
      partnerToast.error(message);
      setLeaveConfirmOpen(true);
    } finally {
      setDraftCloseBusy(false);
      closeIntentRunningRef.current = false;
    }
  }, [
    submitting,
    draftCloseBusy,
    onSaveDraft,
    onSave,
    form,
    editingId,
    finishCloseEditor,
  ]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSubmit(form.status === 'published' ? 'published' : 'draft');
  };

  const removeBookingOption = useCallback(
    (optionId: string) => {
      if (editingId && (!listingOccupancyReady || listingOccupancyLoadError)) {
        return;
      }
      if (editingId && listingOccupancyReady) {
        const sold = occupyingGuestsForBookingOption({
          bookings: listingOccupancyBookings,
          listingId: editingId,
          optionId,
        });
        // Phase 1110: refuse option delete while purchased seats remain on any slot.
        if (sold >= 1) {
          return;
        }
      }
      setForm((f) => ({ ...f, bookingOptions: f.bookingOptions.filter((o) => o.id !== optionId) }));
      setOptionPendingDeleteId(null);
    },
    [editingId, listingOccupancyReady, listingOccupancyLoadError, listingOccupancyBookings]
  );

  const duplicateOption = useCallback((optionId: string) => {
    setForm((f) => {
      const source = f.bookingOptions.find((o) => o.id === optionId);
      if (!source) return f;
      return {
        ...f,
        bookingOptions: [...f.bookingOptions, duplicateBookingOption(source, newBookingOptionId())],
      };
    });
  }, []);

  const closeOptionModal = useCallback(() => {
    setOptionModalOpen(false);
    setOptionModalDraft(null);
    setOptionModalEditingId(null);
    setOptionModalErrors([]);
    setOptionModalHasEndingDate(false);
    setOptionSceneIdx(0);
    setOptionSetupPart(0);
    clearOptionSetupPart();
    setOptionMeetingPart(0);
    clearOptionMeetingPart();
    setOptionPricingPart(0);
    clearOptionPricingPart();
    setOptionSceneDirection('forward');
    setOptionLockHint(null);
    setOptionAttempted(false);
    setScheduleDraft(null);
    setPendingScheduleDeleteId(null);
    optionSessionOpenedAsCreateRef.current = false;
    scheduleSessionOpenedAsCreateRef.current = false;
    pendingScheduleActionRef.current = null;
    writeOptionEditorUrl(null, 'replace');
  }, []);

  const optionEndingState = useCallback(
    (): { hasEndingDate: boolean; listingCutoffHours: number } => ({
      hasEndingDate: optionModalHasEndingDate,
      listingCutoffHours: normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart),
    }),
    [optionModalHasEndingDate, form.bookingCutoffHoursBeforeStart]
  );

  const setOptionSceneIdxPersisted = useCallback(
    (index: number, direction: ListingCreationSceneDirection) => {
      const draft = optionModalDraft;
      if (!draft) return;
      const ending = optionEndingState();
      const isNewOption = optionSessionOpenedAsCreateRef.current;
      const allowed = canVisitTourOptionScene({
        targetIndex: index,
        isNewOption,
        option: draft,
        ending,
      });
      if (!allowed) {
        const reason = tourOptionLockedReason({ targetIndex: index, option: draft, ending });
        setOptionLockHint(reason);
        setOptionAttempted(true);
        focusListingField(firstBookingOptionIssueFocusId(draft, ending));
        return;
      }
      setOptionLockHint(null);
      setOptionAttempted(false);
      setOptionSceneDirection(direction);
      const next = clampTourOptionSceneIndex(index);
      setOptionSceneIdx(next);
      if (next !== 0) {
        setOptionSetupPart(0);
        writeOptionSetupPart(0);
      }
      if (next !== 2) {
        setOptionPricingPart(0);
        writeOptionPricingPart(0);
      }
      writeOptionEditorUrl(
        {
          optionId: optionEditorUrlId(draft.id, optionSessionOpenedAsCreateRef.current),
          sceneIndex: next,
        },
        'replace'
      );
    },
    [optionModalDraft, optionEndingState]
  );

  const openOptionModalCreate = useCallback((historyMode: 'push' | 'replace' | 'none' = 'push') => {
    optionSessionOpenedAsCreateRef.current = true;
    pendingScheduleActionRef.current = null;
    setOptionModalEditingId(null);
    setOptionModalDraft(createEmptyBookingOption());
    setOptionModalErrors([]);
    setOptionModalHasEndingDate(false);
    setOptionSceneIdx(0);
    const restoredPart = historyMode === 'none' ? readOptionSetupPart() : 0;
    setOptionSetupPart(restoredPart);
    writeOptionSetupPart(restoredPart);
    setOptionMeetingPart(0);
    writeOptionMeetingPart(0);
    setOptionPricingPart(0);
    writeOptionPricingPart(0);
    setOptionSceneDirection('forward');
    setOptionLockHint(null);
    setOptionAttempted(false);
    setScheduleDraft(null);
    setOptionModalOpen(true);
    if (historyMode !== 'none') {
      writeOptionEditorUrl({ optionId: OPTION_EDITOR_NEW_ID, sceneIndex: 0 }, historyMode);
    }
  }, []);

  const openOptionModalEdit = useCallback(
    (id: string, opts?: OpenOptionEditOptions, historyMode: 'push' | 'replace' | 'none' = 'push') => {
      const opt = form.bookingOptions.find((o) => o.id === id);
      if (!opt) return;
      optionSessionOpenedAsCreateRef.current = false;
      pendingScheduleActionRef.current = opts?.action ?? null;
      const sceneIndex = clampTourOptionSceneIndex(opts?.sceneIndex ?? 0);
      setOptionModalEditingId(id);
      setOptionModalDraft(
        ensureExplicitSchedules(
          normalizeListingBookingOption({ ...(opt as unknown as Record<string, unknown>) }, opt.id)
        )
      );
      setOptionModalErrors([]);
      setOptionModalHasEndingDate(opt.availabilityDateTo.trim().length > 0);
      setOptionSceneIdx(sceneIndex);
      const restoredPart = sceneIndex === 0 && historyMode === 'none' ? readOptionSetupPart() : 0;
      setOptionSetupPart(restoredPart);
      writeOptionSetupPart(restoredPart);
      const restoredMeeting = sceneIndex === 1 && historyMode === 'none' ? readOptionMeetingPart() : 0;
      setOptionMeetingPart(restoredMeeting);
      writeOptionMeetingPart(restoredMeeting);
      setOptionPricingPart(0);
      writeOptionPricingPart(0);
      setOptionSceneDirection('forward');
      setOptionLockHint(null);
      setOptionAttempted(false);
      setScheduleDraft(null);
      setOptionModalOpen(true);
      if (historyMode !== 'none') {
        writeOptionEditorUrl({ optionId: id, sceneIndex }, historyMode);
      }
    },
    [form.bookingOptions]
  );

  const persistOptionDraftToForm = useCallback(
    (draft: ListingBookingOption) => {
      const durParts = parseBookingOptionDuration(draft.duration);
      const canonicalDuration = formatBookingOptionDuration(durParts.amount, durParts.unit);
      const normalized = normalizeListingBookingOption(
        {
          ...(draft as unknown as Record<string, unknown>),
          duration: canonicalDuration,
        },
        draft.id
      );
      setForm((f) => ({ ...f, bookingOptions: upsertBookingOption(f.bookingOptions, normalized) }));
      setOptionModalEditingId(normalized.id);
      if (optionSessionOpenedAsCreateRef.current) {
        writeOptionEditorUrl({ optionId: normalized.id, sceneIndex: optionSceneIdx }, 'replace');
      }
      return normalized;
    },
    [optionSceneIdx]
  );

  const patchOptionDraft = useCallback(
    (patch: Partial<ListingBookingOption>) => {
      if (!optionModalDraft) return;
      const next = normalizeListingBookingOption(
        { ...(optionModalDraft as unknown as Record<string, unknown>), ...patch } as Record<string, unknown>,
        optionModalDraft.id
      );
      setOptionModalDraft(next);
      if (
        patch.startMode === 'fixed' ||
        patch.startMode === 'flexible' ||
        patch.maxSpotsPerSlot !== undefined ||
        patch.minPersons !== undefined ||
        patch.maxPersons !== undefined ||
        patch.maxGroupsPerSlot !== undefined
      ) {
        persistOptionDraftToForm(next);
      }
    },
    [optionModalDraft, persistOptionDraftToForm]
  );

  const applyChargeModelLocally = useCallback(
    (nextModel: 'per_person' | 'flat_group', resetSchedules: boolean) => {
      if (!optionModalDraft) return;
      const next = resetSchedules
        ? applyChargeModelChangeToOption(optionModalDraft, nextModel)
        : normalizeListingBookingOption(
            {
              ...(optionModalDraft as unknown as Record<string, unknown>),
              ...applyChargeModelWithoutReset(optionModalDraft, nextModel),
            } as Record<string, unknown>,
            optionModalDraft.id
          );
      setOptionModalDraft(next);
      persistOptionDraftToForm(next);
    },
    [optionModalDraft, persistOptionDraftToForm]
  );

  const requestChargeModelChange = useCallback(
    (nextModel: 'per_person' | 'flat_group') => {
      if (!optionModalDraft) return;
      const current = optionChargeModel(optionModalDraft);
      if (current === nextModel) return;
      if (!optionHasSchedulesForChargeModelChange(optionModalDraft) || current == null) {
        applyChargeModelLocally(nextModel, false);
        return;
      }
      setChargeModelChangeError(null);
      setChargeModelChangeBlocked(false);
      setPendingChargeModel(nextModel);
    },
    [optionModalDraft, applyChargeModelLocally]
  );

  const cancelChargeModelChange = useCallback(() => {
    if (chargeModelChangeBusy) return;
    setPendingChargeModel(null);
    setChargeModelChangeError(null);
    setChargeModelChangeBlocked(false);
  }, [chargeModelChangeBusy]);

  const confirmChargeModelChange = useCallback(() => {
    if (!optionModalDraft || !pendingChargeModel) return;
    const current = optionChargeModel(optionModalDraft);
    void (async () => {
      setChargeModelChangeBusy(true);
      setChargeModelChangeError(null);
      try {
        if (editingId) {
          const result = await changeListingOptionChargeModel({
            listingId: editingId,
            optionId: optionModalDraft.id,
            nextModel: pendingChargeModel,
            expectedModel: current,
          });
          if (!result.ok) {
            setChargeModelChangeBlocked(result.blocked);
            setChargeModelChangeError(result.error);
            return;
          }
        }
        applyChargeModelLocally(pendingChargeModel, true);
        setPendingChargeModel(null);
        setChargeModelChangeBlocked(false);
      } finally {
        setChargeModelChangeBusy(false);
      }
    })();
  }, [optionModalDraft, pendingChargeModel, editingId, applyChargeModelLocally]);

  const saveOptionModal = useCallback(() => {
    if (!optionModalDraft) return;
    const ending = optionEndingState();
    const errs = optionValidationMessages(
      optionModalDraft,
      ending.hasEndingDate,
      ending.listingCutoffHours
    );
    if (errs.length) {
      setOptionAttempted(true);
      setOptionModalErrors(errs);
      setOptionLockHint(errs[0] ?? 'Finish the remaining option details before completing.');
      const firstIncomplete = [0, 1, 2, 3].find(
        (idx) => !isTourOptionSceneSatisfied(idx, optionModalDraft, ending)
      );
      if (firstIncomplete != null) {
        setOptionSceneIdxPersisted(firstIncomplete, 'back');
      }
      focusListingField(firstBookingOptionIssueFocusId(optionModalDraft, ending));
      return;
    }
    persistOptionDraftToForm(optionModalDraft);
    closeOptionModal();
  }, [
    optionModalDraft,
    optionEndingState,
    persistOptionDraftToForm,
    closeOptionModal,
    setOptionSceneIdxPersisted,
  ]);

  const advanceOptionScene = useCallback(() => {
    if (!optionModalDraft) return;
    const ending = optionEndingState();
    const canContinue = canContinueTourOptionScene({
      sceneIndex: optionSceneIdx,
      option: optionModalDraft,
      ending,
      setupPart: optionSceneIdx === 0 ? optionSetupPart : undefined,
      meetingPart: optionSceneIdx === 1 ? optionMeetingPart : undefined,
    });
    if (!canContinue) {
      setOptionAttempted(true);
      const hint = tourOptionSceneContinueHint({
        sceneIndex: optionSceneIdx,
        option: optionModalDraft,
        ending,
        canContinue: false,
        setupPart: optionSceneIdx === 0 ? optionSetupPart : undefined,
        meetingPart: optionSceneIdx === 1 ? optionMeetingPart : undefined,
      });
      setOptionLockHint(hint);
      focusListingField(firstBookingOptionIssueFocusId(optionModalDraft, ending));
      return;
    }
    persistOptionDraftToForm(optionModalDraft);
    setOptionLockHint(null);
    setOptionAttempted(false);
    setOptionModalErrors([]);
    if (optionSceneIdx === 0 && optionSetupPart === 0) {
      setOptionSetupPart(1);
      writeOptionSetupPart(1);
      setOptionSceneDirection('forward');
      return;
    }
    if (optionSceneIdx === 0 && optionSetupPart === 1) {
      setOptionSetupPart(2);
      writeOptionSetupPart(2);
      setOptionSceneDirection('forward');
      return;
    }
    if (optionSceneIdx === 0) {
      setOptionSetupPart(0);
      writeOptionSetupPart(0);
    }
    if (optionSceneIdx === 1 && optionMeetingPart < lastTourOptionMeetingPart(optionModalDraft)) {
      const nextPart = (optionMeetingPart + 1) as 0 | 1 | 2 | 3;
      setOptionMeetingPart(nextPart);
      writeOptionMeetingPart(nextPart);
      setOptionSceneDirection('forward');
      return;
    }
    if (optionSceneIdx === 1) {
      setOptionMeetingPart(0);
      writeOptionMeetingPart(0);
    }
    setOptionSceneIdxPersisted(nextTourOptionScene(optionSceneIdx), 'forward');
  }, [
    optionModalDraft,
    optionEndingState,
    optionSceneIdx,
    optionSetupPart,
    optionMeetingPart,
    optionPricingPart,
    persistOptionDraftToForm,
    setOptionSceneIdxPersisted,
  ]);

  const scheduleIsDirty = useCallback(() => {
    if (!scheduleDraft) return false;
    return JSON.stringify(scheduleDraft) !== scheduleSnapshotRef.current;
  }, [scheduleDraft]);

  const closeScheduleWorkspace = useCallback((force = false) => {
    if (!force && scheduleIsDirty()) {
      setScheduleLeaveOpen(true);
      return;
    }
    setScheduleLeaveOpen(false);
    setScheduleDraft(null);
    setScheduleSaveError(null);
    setScheduleAttempted(false);
    setSchedulePersistLabel(null);
    scheduleSessionOpenedAsCreateRef.current = false;
  }, [scheduleIsDirty]);

  const applyScheduleToOptionDraft = useCallback(
    (schedule: ListingOptionSchedule, persist: boolean) => {
      if (!optionModalDraft) return optionModalDraft;
      const prepared = ensureExplicitSchedules(optionModalDraft);
      const aligned = normalizeScheduleToOptionChargeModel(schedule, optionModalDraft);
      const existed = (prepared.schedules ?? []).some((s) => s.id === aligned.id);
      if (!existed) {
        const addGate = canAddOptionSchedule(prepared);
        if (!addGate.ok) {
          setScheduleSaveError(addGate.reason);
          setOptionLockHint(addGate.reason);
          return optionModalDraft;
        }
      }
      const next = upsertOptionSchedule(prepared, aligned);
      if (!existed && !(next.schedules ?? []).some((s) => s.id === aligned.id)) {
        const msg = canAddOptionSchedule(prepared).reason ?? 'Couldn’t add another schedule.';
        setScheduleSaveError(msg);
        setOptionLockHint(msg);
        return optionModalDraft;
      }
      setOptionModalDraft(next);
      if (persist) persistOptionDraftToForm(next);
      return next;
    },
    [optionModalDraft, persistOptionDraftToForm]
  );

  const openScheduleCreate = useCallback(() => {
    if (!optionModalDraft || addScheduleLockRef.current) return;
    const prereq = bookingOptionSchedulePrereqIssues(optionModalDraft);
    if (prereq.length > 0) {
      // Go to Setup and keep the reason visible (setOptionSceneIdxPersisted would clear the hint).
      setOptionSceneDirection('back');
      setOptionSceneIdx(0);
      const startPart =
        bookingOptionIdentityIssues(optionModalDraft).length > 0
          ? 0
          : optionModalDraft.startMode !== 'fixed' && optionModalDraft.startMode !== 'flexible'
            ? 1
            : 2;
      setOptionSetupPart(startPart);
      writeOptionSetupPart(startPart);
      setOptionLockHint(scheduleBlockedExplanation(prereq));
      setOptionAttempted(true);
      window.setTimeout(() => {
        focusListingField(
          startPart === 0
            ? firstBookingOptionIssueFocusId(optionModalDraft, optionEndingState())
            : startPart === 1
              ? 'supplier-listing-field-option-start-mode'
              : 'supplier-listing-field-option-charge-model'
        );
      }, 80);
      return;
    }
    const addGate = canAddOptionSchedule(ensureExplicitSchedules(optionModalDraft));
    if (!addGate.ok) {
      setOptionLockHint(addGate.reason);
      return;
    }
    addScheduleLockRef.current = true;
    window.setTimeout(() => {
      addScheduleLockRef.current = false;
    }, 400);
    // Materialize explicit schedules for overlap checks, but do not upsert the blank
    // until the first save — cancel must not leave an empty orphan schedule.
    const prepared = ensureExplicitSchedules(optionModalDraft);
    if (prepared !== optionModalDraft) setOptionModalDraft(prepared);
    const blank = blankOptionSchedule(newListingOptionScheduleId());
    scheduleSessionOpenedAsCreateRef.current = true;
    scheduleOpenedStartTimeRef.current = '';
    scheduleSoldSeatAnchorRef.current = null;
    scheduleSnapshotRef.current = JSON.stringify(blank);
    setScheduleDraft(blank);
    setScheduleSceneIdx(0);
    setScheduleWhenPart(0);
    setScheduleHasEndingDate(false);
    setScheduleAttempted(false);
    setSchedulePersistLabel(null);
    setScheduleSaveError(null);
    setScheduleLeaveOpen(false);
  }, [optionModalDraft]);

  const openScheduleEdit = useCallback(
    (scheduleId: string) => {
      if (!optionModalDraft) return;
      const prepared = ensureExplicitSchedules(optionModalDraft);
      const rows = prepared.schedules ?? [];
      // Implicit schedule ids (`${optionId}-implicit`) are remapped to new UUIDs by
      // ensureExplicitSchedules — resolve the remapped row so Finish schedule still opens.
      let existing = rows.find((s) => s.id === scheduleId);
      if (!existing && isImplicitScheduleId(scheduleId) && rows.length === 1) {
        existing = rows[0];
      }
      if (!existing && isImplicitScheduleId(scheduleId) && rows.length > 0) {
        existing = rows.find((s) => s.status === 'draft') ?? rows[0];
      }
      if (!existing) return;
      scheduleSessionOpenedAsCreateRef.current = false;
      // Phase 1109: lock sold-seat anchor to the first open of this schedule id.
      if (scheduleSoldSeatAnchorRef.current?.id !== existing.id) {
        scheduleSoldSeatAnchorRef.current = {
          id: existing.id,
          startTimeHm: existing.startTime ?? '',
        };
      }
      scheduleOpenedStartTimeRef.current = scheduleSoldSeatAnchorRef.current.startTimeHm;
      const synced = hydrateScheduleCapacityFromOption(existing, prepared);
      scheduleSnapshotRef.current = JSON.stringify(synced);
      setOptionModalDraft(prepared);
      setScheduleDraft(synced);
      setScheduleSceneIdx(0);
      setScheduleWhenPart(0);
      setScheduleHasEndingDate(existing.availabilityDateTo.trim().length > 0);
      setScheduleAttempted(false);
      setSchedulePersistLabel(null);
      setScheduleSaveError(null);
      setScheduleLeaveOpen(false);
    },
    [optionModalDraft]
  );

  const duplicateSchedule = useCallback(
    (scheduleId: string) => {
      if (!optionModalDraft || addScheduleLockRef.current) return;
      const prepared = ensureExplicitSchedules(optionModalDraft);
      const addGate = canAddOptionSchedule(prepared);
      if (!addGate.ok) {
        setOptionLockHint(addGate.reason);
        return;
      }
      addScheduleLockRef.current = true;
      window.setTimeout(() => {
        addScheduleLockRef.current = false;
      }, 400);
      const rows = prepared.schedules ?? [];
      let source = rows.find((s) => s.id === scheduleId);
      if (!source && isImplicitScheduleId(scheduleId) && rows.length === 1) {
        source = rows[0];
      }
      if (!source && isImplicitScheduleId(scheduleId) && rows.length > 0) {
        source = rows.find((s) => s.status === 'draft') ?? rows[0];
      }
      if (!source) return;
      // Editable draft copy — not upserted until Save draft / Finish (cancel leaves no orphan).
      const copy = normalizeScheduleToOptionChargeModel(
        duplicateOptionSchedule(source, newListingOptionScheduleId()),
        prepared
      );
      copy.status = 'draft';
      scheduleSessionOpenedAsCreateRef.current = true;
      scheduleOpenedStartTimeRef.current = '';
      scheduleSoldSeatAnchorRef.current = null;
      scheduleSnapshotRef.current = JSON.stringify(copy);
      if (prepared !== optionModalDraft) setOptionModalDraft(prepared);
      setScheduleDraft(copy);
      setScheduleSceneIdx(0);
      setScheduleWhenPart(0);
      setScheduleHasEndingDate(copy.availabilityDateTo.trim().length > 0);
      setScheduleAttempted(false);
      setSchedulePersistLabel(null);
      setScheduleSaveError(null);
      setScheduleLeaveOpen(false);
      setOptionLockHint(null);
    },
    [optionModalDraft]
  );

  const deleteSchedule = useCallback(
    (scheduleId: string) => {
      if (!optionModalDraft) return;
      if (editingId && (!listingOccupancyReady || listingOccupancyLoadError)) {
        setOptionLockHint(
          listingOccupancyLoadError ??
            'Sold seats are still loading. Wait a moment, then try again.'
        );
        return;
      }
      if (editingId && listingOccupancyReady) {
        const prepared = ensureExplicitSchedules(optionModalDraft);
        const schedulesAfter = (prepared.schedules ?? []).filter((s) => s.id !== scheduleId);
        // Phase 1110: refuse deletes that abandon an occupied purchased wall-clock.
        const abandoned = schedulePersistAbandonsOccupiedSlot({
          bookings: listingOccupancyBookings,
          listingId: editingId,
          optionId: optionModalDraft.id,
          schedulesAfterPersist: schedulesAfter,
        });
        if (abandoned) {
          setOptionLockHint(
            `${abandoned} Keep this schedule and shorten its end date to close future availability. Existing bookings stay in place.`
          );
          setPendingScheduleDeleteId(null);
          return;
        }
      }
      if (pendingScheduleDeleteId !== scheduleId) {
        setPendingScheduleDeleteId(scheduleId);
        return;
      }
      const next = removeOptionSchedule(ensureExplicitSchedules(optionModalDraft), scheduleId);
      setOptionModalDraft(next);
      persistOptionDraftToForm(next);
      setPendingScheduleDeleteId(null);
      if (scheduleSoldSeatAnchorRef.current?.id === scheduleId) {
        scheduleSoldSeatAnchorRef.current = null;
        scheduleOpenedStartTimeRef.current = '';
      }
    },
    [
      optionModalDraft,
      pendingScheduleDeleteId,
      persistOptionDraftToForm,
      listingOccupancyLoadError,
      listingOccupancyReady,
      listingOccupancyBookings,
      editingId,
    ]
  );

  const persistScheduleDraft = useCallback(
    (schedule: ListingOptionSchedule) => {
      if (editingId && optionModalDraft && !scheduleSessionOpenedAsCreateRef.current) {
        if (!listingOccupancyReady || listingOccupancyLoadError) {
          setScheduleSaveError(
            listingOccupancyLoadError ??
              'Sold seats are still loading. Wait a moment, then try again.'
          );
          return false;
        }
        const prepared = ensureExplicitSchedules(optionModalDraft);
        const schedulesAfter = upsertOptionSchedule(prepared, schedule).schedules ?? [];
        // Phase 1109: refuse draft/ready persists that abandon an occupied wall-clock
        // (blocks draft-save + reopen bypass of the Phase 1100 move hard-block).
        const abandoned = schedulePersistAbandonsOccupiedSlot({
          bookings: listingOccupancyBookings,
          listingId: editingId,
          optionId: optionModalDraft.id,
          schedulesAfterPersist: schedulesAfter,
        });
        if (abandoned) {
          setScheduleSaveError(abandoned);
          return false;
        }
        const previousStart =
          scheduleSoldSeatAnchorRef.current?.id === schedule.id
            ? scheduleSoldSeatAnchorRef.current.startTimeHm
            : scheduleOpenedStartTimeRef.current;
        const occupyingPrevious = occupyingGuestsForOptionDeparture({
          bookings: listingOccupancyBookings,
          listingId: editingId,
          optionId: optionModalDraft.id,
          startTimeHm: previousStart,
        });
        const moveBlocked = scheduleDepartureTimeMoveBlockReason({
          previousStartTimeHm: previousStart,
          nextStartTimeHm: schedule.startTime,
          occupyingGuestsOnPrevious: occupyingPrevious,
        });
        if (moveBlocked) {
          setScheduleSaveError(moveBlocked);
          return false;
        }
      }
      try {
        applyScheduleToOptionDraft(schedule, true);
        scheduleSnapshotRef.current = JSON.stringify(schedule);
        setSchedulePersistLabel('Draft saved');
        setScheduleSaveError(null);
        return true;
      } catch (err) {
        setSchedulePersistLabel('Save failed');
        setScheduleSaveError(userFacingError(err, 'Couldn’t save this schedule. Your changes are still here.'));
        return false;
      }
    },
    [
      applyScheduleToOptionDraft,
      editingId,
      optionModalDraft,
      listingOccupancyReady,
      listingOccupancyLoadError,
      listingOccupancyBookings,
    ]
  );

  const patchScheduleDraft = useCallback((patch: Partial<ListingOptionSchedule>) => {
    setScheduleDraft((d) => (d ? { ...d, ...patch } : d));
    setSchedulePersistLabel(null);
  }, []);

  const setScheduleSceneIdxPersisted = useCallback(
    (index: number) => {
      if (!scheduleDraft) return;
      const allowed = canVisitTourScheduleScene({
        targetIndex: index,
        isNewSchedule: scheduleSessionOpenedAsCreateRef.current,
        schedule: scheduleDraft,
        option: optionModalDraft ?? undefined,
      });
      if (!allowed) {
        setScheduleAttempted(true);
        focusListingField(
          firstScheduleIssueFocusId(scheduleDraft, {
            startMode: optionModalDraft?.startMode,
            option: optionModalDraft ?? undefined,
          })
        );
        return;
      }
      setScheduleSceneIdx(clampTourScheduleSceneIndex(index));
      if (index !== 0) setScheduleWhenPart(0);
      setScheduleAttempted(false);
    },
    [scheduleDraft, optionModalDraft]
  );

  const saveScheduleAsDraft = useCallback(() => {
    if (!scheduleDraft) return;
    persistScheduleDraft({ ...scheduleDraft, status: 'draft' });
  }, [scheduleDraft, persistScheduleDraft]);

  const advanceScheduleScene = useCallback(() => {
    if (!scheduleDraft || !optionModalDraft) return;
    const canContinue = canContinueTourScheduleScene({
      sceneIndex: scheduleSceneIdx,
      schedule: scheduleDraft,
      option: optionModalDraft,
      whenPart: scheduleSceneIdx === 0 ? scheduleWhenPart : undefined,
    });
    if (!canContinue) {
      setScheduleAttempted(true);
      focusListingField(
        firstScheduleIssueFocusId(scheduleDraft, {
          startMode: optionModalDraft.startMode,
          option: optionModalDraft,
          whenPart: scheduleSceneIdx === 0 ? scheduleWhenPart : undefined,
        })
      );
      return;
    }
    persistScheduleDraft({ ...scheduleDraft, status: 'draft' });
    if (scheduleSceneIdx === 0 && scheduleWhenPart === 0) {
      setScheduleWhenPart(1);
      return;
    }
    if (scheduleSceneIdx === 0) setScheduleWhenPart(0);
    setScheduleSceneIdx(nextTourScheduleScene(scheduleSceneIdx));
  }, [scheduleDraft, optionModalDraft, scheduleSceneIdx, scheduleWhenPart, persistScheduleDraft]);

  const saveScheduleReady = useCallback(() => {
    if (!scheduleDraft || !optionModalDraft || scheduleSaveLockRef.current) return;
    const draft = scheduleDraft;
    const option = optionModalDraft;
    void (async () => {
    const groupReady =
      optionChargeModel(option) === 'flat_group'
        ? {
            ...draft,
            minPersons: draft.minPersons >= 1 ? draft.minPersons : 1,
            maxSpotsPerSlot:
              typeof draft.maxGroupsPerSlot === 'number' &&
              draft.maxGroupsPerSlot >= 1 &&
              draft.maxPersons >= 1
                ? draft.maxGroupsPerSlot * draft.maxPersons
                : draft.maxSpotsPerSlot,
          }
        : draft;
    const ready = { ...groupReady, status: 'ready' as const, needsConfiguration: undefined };
    const gate = scheduleCanSaveReady(ready, option);
    if (!gate.ok) {
      setScheduleAttempted(true);
      setScheduleSaveError(gate.error);
      focusListingField(
        firstScheduleIssueFocusId(ready, {
          startMode: option.startMode,
          option,
        })
      );
      return;
    }
    scheduleSaveLockRef.current = true;
    window.setTimeout(() => {
      scheduleSaveLockRef.current = false;
    }, 600);
    if (editingId) {
      if (!listingOccupancyReady || listingOccupancyLoadError) {
        setScheduleSaveError(
          listingOccupancyLoadError ??
            'Sold seats are still loading. Wait a moment, then try again.'
        );
        return;
      }
      const previousStart = scheduleOpenedStartTimeRef.current;
      const occupyingPrevious = occupyingGuestsForOptionDeparture({
        bookings: listingOccupancyBookings,
        listingId: editingId,
        optionId: option.id,
        startTimeHm: previousStart,
      });
      // Phase 1100: sold seats stay on the purchased wall-clock — refuse startTime
      // moves that would open a second full-capacity marketing departure.
      const moveBlocked = scheduleDepartureTimeMoveBlockReason({
        previousStartTimeHm: previousStart,
        nextStartTimeHm: ready.startTime,
        occupyingGuestsOnPrevious: occupyingPrevious,
      });
      if (moveBlocked) {
        setScheduleSaveError(moveBlocked);
        return;
      }
      const occupying = occupyingGuestsForOptionDeparture({
        bookings: listingOccupancyBookings,
        listingId: editingId,
        optionId: option.id,
        startTimeHm: ready.startTime,
      });
      const underSold = scheduleSpotsBelowSoldWarning({
        newMaxSpots: ready.maxSpotsPerSlot,
        occupyingGuests: occupying,
        startTimeHm: ready.startTime,
      });
      if (underSold) {
        const ok = await askConfirm({
          title: 'Save this schedule?',
          description: `${underSold} Saved bookings stay on this departure.`,
          confirmLabel: 'Save schedule',
          destructive: true,
        });
        if (!ok) return;
      }
    }
    if (!persistScheduleDraft(ready)) return;
    setScheduleDraft(null);
    setScheduleLeaveOpen(false);
    scheduleSessionOpenedAsCreateRef.current = false;
    })();
  }, [scheduleDraft, optionModalDraft, persistScheduleDraft, editingId, listingOccupancyBookings, listingOccupancyLoadError, listingOccupancyReady, askConfirm]);

  const occupancyNoticeForSchedule = useCallback(
    (schedule: ListingOptionSchedule) => {
      if (!editingId || !optionModalDraft) return null;
      const occupying = occupyingGuestsForOptionDeparture({
        bookings: listingOccupancyBookings,
        listingId: editingId,
        optionId: optionModalDraft.id,
        startTimeHm: schedule.startTime,
      });
      return removeScheduleOccupancyNotice(occupying, schedule.startTime);
    },
    [editingId, optionModalDraft, listingOccupancyBookings]
  );

  // Option-card CTAs ("Add schedule" / "Finish schedule") open the option sheet, then the schedule editor.
  useEffect(() => {
    const action = pendingScheduleActionRef.current;
    if (!action || !optionModalOpen || !optionModalDraft || scheduleDraft) return;
    pendingScheduleActionRef.current = null;
    if (action.kind === 'add_schedule') openScheduleCreate();
    else openScheduleEdit(action.scheduleId);
  }, [optionModalOpen, optionModalDraft, scheduleDraft, openScheduleCreate, openScheduleEdit]);

  const scheduleContinueHint =
    scheduleDraft && optionModalDraft
      ? tourScheduleSceneContinueHint({
          sceneIndex: scheduleSceneIdx,
          schedule: scheduleDraft,
          option: optionModalDraft,
          canContinue: canContinueTourScheduleScene({
            sceneIndex: scheduleSceneIdx,
            schedule: scheduleDraft,
            option: optionModalDraft,
            whenPart: scheduleSceneIdx === 0 ? scheduleWhenPart : undefined,
          }),
          whenPart: scheduleSceneIdx === 0 ? scheduleWhenPart : undefined,
        })
      : null;

  const saveOptionAsDraft = useCallback(() => {
    if (!optionModalDraft) return;
    if (!isListingBookingOptionEffectivelyEmpty(optionModalDraft)) {
      persistOptionDraftToForm(optionModalDraft);
    }
    closeOptionModal();
  }, [optionModalDraft, persistOptionDraftToForm, closeOptionModal]);

  saveOptionAsDraftRef.current = saveOptionAsDraft;

  const optionUrlRestoredRef = useRef(false);
  const openOptionModalCreateRef = useRef(openOptionModalCreate);
  const openOptionModalEditRef = useRef(openOptionModalEdit);
  openOptionModalCreateRef.current = openOptionModalCreate;
  openOptionModalEditRef.current = openOptionModalEdit;

  // Refresh recovery: reopen the full-screen option editor from ?option=&optionScene=
  useEffect(() => {
    if (isStayForm || optionUrlRestoredRef.current) return;
    const state = readOptionEditorUrl();
    if (!state) {
      optionUrlRestoredRef.current = true;
      return;
    }
    if (state.optionId !== OPTION_EDITOR_NEW_ID) {
      const exists = form.bookingOptions.some((o) => o.id === state.optionId);
      if (!exists) {
        // Options may still be hydrating for an existing listing.
        if (editingId && form.bookingOptions.length === 0) return;
        optionUrlRestoredRef.current = true;
        writeOptionEditorUrl(null, 'replace');
        return;
      }
    }
    optionUrlRestoredRef.current = true;
    setStepIdxPersisted(3);
    if (isTourForm) {
      const optionsStage = tourScreenIndex('options');
      setTourStageDir('forward');
      setTourStage(optionsStage);
      tourStageRef.current = optionsStage;
      if (typeof window !== 'undefined') {
        sessionStorage.setItem(tourOnboardingScreenStorageKey(editingId), 'options');
      }
    }
    if (state.optionId === OPTION_EDITOR_NEW_ID) {
      openOptionModalCreateRef.current('none');
      return;
    }
    openOptionModalEditRef.current(state.optionId, { sceneIndex: state.sceneIndex }, 'none');
  }, [isStayForm, isTourForm, editingId, form.bookingOptions, setStepIdxPersisted]);

  // Browser Back/Forward: keep the option editor in sync with the URL.
  useEffect(() => {
    if (isStayForm) return;
    const onPopState = () => {
      const state = readOptionEditorUrl();
      if (!state) {
        if (optionModalOpenRef.current) {
          saveOptionAsDraftRef.current();
        }
        return;
      }
      setStepIdxPersisted(3);
      if (isTourForm) {
        const optionsStage = tourScreenIndex('options');
        setTourStageDir('forward');
        setTourStage(optionsStage);
        tourStageRef.current = optionsStage;
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(tourOnboardingScreenStorageKey(editingId), 'options');
        }
      }
      if (state.optionId === OPTION_EDITOR_NEW_ID) {
        if (!optionModalOpenRef.current || !optionSessionOpenedAsCreateRef.current) {
          openOptionModalCreateRef.current('none');
        } else {
          const nextScene = clampTourOptionSceneIndex(state.sceneIndex);
          setOptionSceneIdx(nextScene);
          const restoredPart = nextScene === 0 ? readOptionSetupPart() : 0;
          setOptionSetupPart(restoredPart);
          const restoredMeeting = nextScene === 1 ? readOptionMeetingPart() : 0;
          setOptionMeetingPart(restoredMeeting);
          const restoredPricing = nextScene === 2 ? readOptionPricingPart() : 0;
          setOptionPricingPart(restoredPricing);
        }
        return;
      }
      openOptionModalEditRef.current(state.optionId, { sceneIndex: state.sceneIndex }, 'none');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isStayForm, isTourForm, editingId, setStepIdxPersisted]);

  const tourOptionGuided = Boolean(optionModalOpen && optionModalDraft && !isStayForm);
  const optionEnding = {
    hasEndingDate: optionModalHasEndingDate,
    listingCutoffHours: normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart),
  };
  // Only surface footer hints after Continue/Finish is attempted — avoid permanent "still needed" noise.
  const optionContinueHint =
    tourOptionGuided && optionModalDraft && optionAttempted
      ? tourOptionSceneContinueHint({
          sceneIndex: optionSceneIdx,
          option: optionModalDraft,
          ending: optionEnding,
          canContinue: canContinueTourOptionScene({
            sceneIndex: optionSceneIdx,
            option: optionModalDraft,
            ending: optionEnding,
            setupPart: optionSceneIdx === 0 ? optionSetupPart : undefined,
            meetingPart: optionSceneIdx === 1 ? optionMeetingPart : undefined,
            pricingPart: optionSceneIdx === 2 ? optionPricingPart : undefined,
          }),
          setupPart: optionSceneIdx === 0 ? optionSetupPart : undefined,
          meetingPart: optionSceneIdx === 1 ? optionMeetingPart : undefined,
          pricingPart: optionSceneIdx === 2 ? optionPricingPart : undefined,
        })
      : null;

  const persistLabel = scheduleDraft
    ? scheduleIsDirty()
      ? 'Unsaved changes'
      : schedulePersistLabel
    : listingWizardPersistLabel({
    saving: draftCloseBusy || submitting,
    failed: Boolean(draftCloseError || submitError),
    dirty: isDirty(),
    serverSaved: lastSavedAt != null || Boolean(editingId),
    published: form.status === 'published',
  });

  const canContinueStep = () => canContinueListingStep(stepIdx, form, sessionOpenedAsCreateRef.current === true);
  const tourBasicsGuided = !isStayForm && stepIdx === 0;
  const tourInformationGuided = !isStayForm && stepIdx === 2;
  const canContinueBasicsScene = canAdvanceTourBasicsScene(basicsSceneIdx, form);
  const canContinueInfoScene = canAdvanceTourInformationScene(infoSceneIdx);
  const tourBasicsContinueHint = !canContinueBasicsScene
    ? basicsSceneIdx === 0 && !isTourProductTypeSatisfied(form)
      ? 'Choose a product type to continue.'
      : basicsSceneIdx === 1 && !isTourLocationSatisfied(form)
        ? 'Add listing language, country, and city to continue.'
        : basicsSceneIdx === 2 && !isTourIdentitySatisfied(form)
          ? form.title.trim().length > 0 && form.title.trim().length < MIN_LISTING_TITLE_LENGTH
            ? `Title needs at least ${MIN_LISTING_TITLE_LENGTH} characters to continue.`
            : form.title.trim().length > MAX_LISTING_TITLE_LENGTH
              ? `Title must be ${MAX_LISTING_TITLE_LENGTH} characters or fewer to continue.`
              : shortDescriptionContinueMessage(form.subtitle, MAX_SUBTITLE_LENGTH) ??
                'Add a title and short description to continue.'
          : listingCreationContinueHint({
              stepIndex: 0,
              isStay: false,
              canContinue: false,
            })
    : null;

  // Specific "what is missing" line for tour steps after Basics (falls back to the generic requirement).
  const specificTourContinueHint = (() => {
    if (isStayForm || stepIdx === 0 || canContinueStep()) return null;
    if (stepIdx === 1) {
      return listingCreationMissingHint(
        tourDetailsMissingItems({
          includeCount: form.includes.filter((line) => line.trim()).length,
          excludeCount: form.excludes.filter((line) => line.trim()).length,
          descriptionLength: form.description.trim().length,
          minDescriptionLength: MIN_LISTING_DESCRIPTION_LENGTH,
        })
      );
    }
    if (stepIdx === 2) return null;
    if (stepIdx === 3) {
      const active = materializedBookingOptions(form.bookingOptions);
      if (active.length === 0) return 'To continue: add a bookable option and finish it.';
      const listingCutoffHours = normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart);
      const ready = readyBookingOptions(active, (o) =>
        optionValidationMessages(o, undefined, listingCutoffHours)
      );
      if (optionsWithFulfillment(ready).length === 0) {
        const withoutMeet = ready.find(
          (o) => o.fulfillment !== 'pickup' && o.fulfillment !== 'meeting_point'
        );
        if (withoutMeet) {
          return `To continue: choose meeting point or pickup on “${withoutMeet.name.trim() || 'Untitled option'}”.`;
        }
        const blocked = active.find(
          (o) =>
            tourOptionReadiness(o, optionValidationMessages(o, undefined, listingCutoffHours)) !==
            'ready'
        );
        const first = blocked
          ? optionValidationMessages(blocked, undefined, listingCutoffHours)[0]
          : null;
        if (blocked && first) {
          return `To continue: finish “${blocked.name.trim() || 'Untitled option'}” — ${first.replace(/\.$/, '').replace(/^Add /, 'add ')}.`;
        }
        return 'To continue: finish a bookable option with meeting point or pickup.';
      }
      return null;
    }
    if (stepIdx === 4) {
      return listingCreationMissingHint(
        photosMissingItems({
          photoCount: orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length,
          minPhotos: LISTING_PHOTO_MIN,
          isNewCreation: sessionOpenedAsCreateRef.current === true,
          photosPublishReady: listingPhotosReadyToPublish(form),
        })
      );
    }
    return null;
  })();

  const stayOnboardingBlocker = isStayForm
    ? stayStageBlocker(STAY_ONBOARDING_SCREENS[stayStage]?.id ?? 'location', {
        city: form.city,
        country: form.country,
        hasPlace: Boolean(
          verifiedDestination({
            placeId: form.destinationPlaceId,
            city: form.city,
            country: form.country,
            countryCode: form.destinationCountryCode,
            lat: form.destinationLat,
            lng: form.destinationLng,
            formatted: form.destinationFormatted,
          })
        ),
        street: form.stayAddressStreet,
        postal: form.stayAddressPostal,
        locationConfirmed: stayLocationConfirmed,
        pinReady: stayPinMatchesAddress({
          source: form.stayPinSource,
          addressKey: form.stayPinAddressKey,
          street: form.stayAddressStreet,
          postal: form.stayAddressPostal,
          city: form.city,
          lat: form.stayPinLat,
          lng: form.stayPinLng,
        }),
        title: form.title,
        maxTitle: MAX_LISTING_TITLE_LENGTH,
        subtitle: form.subtitle,
        maxSubtitle: MAX_SUBTITLE_LENGTH,
        propertyType:
          (activeStayOptions(form.stayOptions)[0]?.propertyType || form.stayPropertyType).trim() || form.stayPropertyType,
        areasWithBeds: (activeStayOptions(form.stayOptions)[0]?.sleepingAreas ?? []).filter((area) => area.beds.some((bed) => bed.count > 0)).length,
        maxGuests: Number.parseInt(form.stayMaxGuests, 10) || null,
        minNights: Number.parseInt(form.stayMinNights, 10) || null,
        maxNights: activeStayOptions(form.stayOptions)[0]?.schedules[0]?.maxNights ?? null,
        sleepCapacity: staySleepCapacity(activeStayOptions(form.stayOptions)[0]?.bedMix),
        nightly: Number.parseFloat(form.stayNightly) || null,
        checkIn: form.stayCheckIn,
        checkOut: form.stayCheckOut,
        arrivalMethod: form.stayArrivalMethod,
        photoCount: orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length,
        address: form.stayCheckInAddress,
        rulesChosen: stayRulesChosen(form),
        descriptionLength: form.description.trim().length,
        minDescription: MIN_LISTING_DESCRIPTION_LENGTH,
        minTitle: MIN_LISTING_TITLE_LENGTH,
        exteriorCamera: form.stayExteriorCamera,
        cameraLocation: form.stayCameraLocation,
        safetyNote: form.staySafetyNote,
        bookingContactPhoneE164: form.bookingContactPhoneE164,
      })
    : null;

  const rentalOnboardingCheck: RentalOnboardingCheck = {
    title: form.title,
    subtitle: form.subtitle,
    description: form.description,
    highlights: form.highlights,
    galleryCount: orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length,
    city: form.city,
    country: form.country,
    experienceLanguage: form.experienceLanguage,
    rental: form.rental ?? emptyRentalDetails(),
    bookingContactPhoneE164: form.bookingContactPhoneE164,
  };
  const rentalOnboardingBlocker = isRentalForm
    ? rentalStageBlocker(
        RENTAL_ONBOARDING_SCREENS[rentalStage]?.id ?? 'category',
        rentalOnboardingCheck
      )
    : null;
  const tourOptionsContinueReady = (() => {
    const active = materializedBookingOptions(form.bookingOptions);
    const listingCutoffHours = normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart);
    const ready = readyBookingOptions(active, (o) =>
      optionValidationMessages(o, undefined, listingCutoffHours)
    );
    return optionsWithFulfillment(ready).length >= 1;
  })();
  const tourOnboardingCheck: TourOnboardingCheck = {
    experienceKind: form.experienceKind,
    experienceLanguage: form.experienceLanguage,
    city: form.city,
    country: form.country,
    title: form.title,
    subtitle: form.subtitle,
    description: form.description,
    includes: form.includes,
    excludes: form.excludes,
    bookingOptions: form.bookingOptions,
    optionsContinueReady: tourOptionsContinueReady,
    photoCount: orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length,
    photosPublishReady: listingPhotosReadyToPublish(form),
    isNewCreation: sessionOpenedAsCreateRef.current === true,
    bookingContactPhoneE164: form.bookingContactPhoneE164,
    additionalLanguages: form.additionalLanguages,
  };
  const tourOnboardingBlocker = isTourForm
    ? tourStageBlocker(TOUR_ONBOARDING_SCREENS[tourStage]?.id ?? 'product-type', tourOnboardingCheck)
    : null;
  const tourScreenId = TOUR_ONBOARDING_SCREENS[tourStage]?.id ?? 'product-type';
  const onCreationLastStep = isRentalForm
    ? rentalStage >= RENTAL_ONBOARDING_SCREENS.length - 1
    : isStayForm
      ? stayStage >= STAY_ONBOARDING_SCREENS.length - 1 ||
        STAY_ONBOARDING_SCREENS[stayStage]?.id === 'preview'
      : isTourForm
        ? tourStage >= TOUR_ONBOARDING_SCREENS.length - 1
        : stepIdx >= steps.length - 1;

  const rememberStayStage = (next: number, dir: 'forward' | 'back') => {
    const bounded = Math.max(0, Math.min(STAY_ONBOARDING_SCREENS.length - 1, next));
    setStayStageDir(dir);
    setStayStage(bounded);
    setStayStageAttempted(false);
    if (typeof window === 'undefined') return;
    const key = `traverion-stay-onboarding-screen-v2-${editingId ?? 'create'}`;
    sessionStorage.setItem(key, STAY_ONBOARDING_SCREENS[bounded]?.id ?? 'location');
  };
  const rememberRentalStage = (next: number, dir: 'forward' | 'back') => {
    const clamped = Math.max(0, Math.min(RENTAL_ONBOARDING_SCREENS.length - 1, next));
    setRentalStageDir(dir);
    setRentalStage(clamped);
    setRentalStageAttempted(false);
    if (typeof window !== 'undefined') {
      const key = `traverion-rental-onboarding-screen-v1-${editingId ?? 'create'}`;
      sessionStorage.setItem(key, RENTAL_ONBOARDING_SCREENS[clamped]?.id ?? 'category');
    }
  };
  const rememberTourStage = (next: number, dir: 'forward' | 'back') => {
    const clamped = Math.max(0, Math.min(TOUR_ONBOARDING_SCREENS.length - 1, next));
    const screenId = TOUR_ONBOARDING_SCREENS[clamped]?.id ?? 'product-type';
    setTourStageDir(dir);
    setTourStage(clamped);
    tourStageRef.current = clamped;
    setTourStageAttempted(false);
    if (screenId === 'guest-prep' || screenId === 'suitability' || screenId === 'languages-contact') {
      const infoScene =
        screenId === 'guest-prep' ? 0 : screenId === 'suitability' ? 1 : 2;
      setInfoFarthest((far) => {
        const bumped = Math.max(far, infoScene);
        writeInfoFarthestToStorage(editingId, bumped);
        return bumped;
      });
    }
    // Keep a coarse legacy wizard step so older restore paths stay aligned.
    const legacyStep =
      screenId === 'product-type' || screenId === 'location' || screenId === 'identity'
        ? 0
        : screenId === 'experience' || screenId === 'highlights' || screenId === 'included'
          ? 1
          : screenId === 'guest-prep' ||
              screenId === 'suitability' ||
              screenId === 'languages-contact' ||
              screenId === 'booking-contact'
            ? 2
            : screenId === 'options'
              ? 3
              : screenId === 'photos'
                ? 4
                : 5;
    writeWizardStepToStorage(editingId, legacyStep, false);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(tourOnboardingScreenStorageKey(editingId), screenId);
    }
  };


  const creationTitle = editingId
    ? form.title.trim() ||
      (form.inventoryFamily === 'stay' ? 'Stay' : form.inventoryFamily === 'rental' ? 'Rental' : 'Tour')
    : createFamily === 'stay'
      ? 'Create a stay'
      : createFamily === 'rental'
        ? 'Create a rental'
        : 'Create a tour';
  const creationNavLabel = editingId
    ? form.inventoryFamily === 'stay'
      ? 'Stay sections'
      : form.inventoryFamily === 'rental'
        ? 'Rental sections'
        : 'Tour sections'
    : createFamily === 'stay'
      ? 'Create stay steps'
      : createFamily === 'rental'
        ? 'Create rental steps'
        : 'Create tour steps';
  const creationNavItems = listingCreationNavItems(steps, stepIdx, (idx) => isStepSatisfied(idx, form), {
    isNewCreation: sessionOpenedAsCreateRef.current === true,
    summaryForIndex: (idx) => {
      const row = reviewRows.find((r) => r.step === idx);
      if (!row) return null;
      if (row.ready) return row.summary;
      return row.missing;
    },
  });
  const creationProgressCopy = listingCreationProgressCopy(
    steps.filter((_, idx) => isStepSatisfied(idx, form)).length,
    steps.length
  );

  const shell = (
    <div
      className="fixed inset-0 z-[80] flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="supplier-listing-editor-title"
    >
      <button
        type="button"
        className={`absolute inset-0 z-0 bg-slate-900/35 backdrop-blur-md supports-[backdrop-filter]:bg-slate-900/25 cursor-pointer border-0 p-0 ${
          shellExiting
            ? 'listing-creation-backdrop--exit'
            : 'motion-safe:animate-fade-in'
        }`}
        aria-label={form.inventoryFamily === 'stay' || createFamily === 'stay' ? 'Close stay editor' : 'Close tour editor'}
        onClick={() => handleCloseIntent()}
        disabled={shellExiting}
      />
      <div className="relative z-10 flex h-full min-h-0 w-full flex-1 flex-col justify-stretch px-0 py-0">
        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const el = e.target as HTMLElement;
            if (el.tagName === 'TEXTAREA') return;
            if (el.tagName === 'BUTTON') return;
            e.preventDefault();
          }}
          onClick={(e) => e.stopPropagation()}
          className={`relative flex min-h-0 w-full max-w-none flex-1 flex-col overflow-hidden border-0 bg-white shadow-none h-full rounded-none motion-reduce:animate-none ${
            shellExiting
              ? 'listing-creation-shell--exit'
              : 'listing-creation-shell--enter'
          }`}
          aria-busy={shellExiting || undefined}
        >
        <ListingCreationWorkspace
          title={creationTitle}
          titleId="supplier-listing-editor-title"
          persistLabel={persistLabel}
          progressCopy={creationProgressCopy}
          items={creationNavItems}
          navLabel={creationNavLabel}
          currentLabel={steps[stepIdx].label}
          onSelectIndex={(idx) => {
            if (tourOptionGuided) saveOptionAsDraft();
            setStepIdxPersisted(idx);
          }}
          onExit={() => handleCloseIntent()}
          exitDisabled={draftCloseBusy || submitting || shellExiting}
          exitBusy={draftCloseBusy || shellExiting}
          contextNav={null}
          overlay={null}
          scrollRef={stepContainerRef}
          focused={isFocusedCreator}
          wide={
            isTourForm
              ? tourScreenId === 'preview'
              : isStayForm
                ? STAY_ONBOARDING_SCREENS[stayStage]?.id === 'preview' ||
                  STAY_ONBOARDING_SCREENS[stayStage]?.id === 'publish'
                : isRentalForm
                  ? RENTAL_ONBOARDING_SCREENS[rentalStage]?.id === 'preview'
                  : false
          }
          banners={
            <>
              {optionLockHint ? (
                <div className="listing-creation-hint shrink-0 px-4 pt-3 sm:px-8 lg:px-12" role="status">
                  <p className="text-sm text-ink-muted">{optionLockHint}</p>
                </div>
              ) : null}
              {stepLockHint ? (
                <div className="listing-creation-hint shrink-0 px-4 pt-3 sm:px-8 lg:px-12" role="status">
                  <p className="text-sm text-ink-muted">{stepLockHint}</p>
                </div>
              ) : null}
              {draftCloseError ? (
                <div className="shrink-0 px-4 pt-3 sm:px-8 lg:px-12">
                  <NoticeCallout title="Could not save draft" tone="danger">
                    {draftCloseError}
                  </NoticeCallout>
                </div>
              ) : null}
              {submitError ? (
                <div className="shrink-0 px-4 pt-3 sm:px-8 lg:px-12">
                  <NoticeCallout title="Could not save listing" tone="danger">
                    {submitError}
                  </NoticeCallout>
                </div>
              ) : null}
              {saveFlash === 'draft' ? (
                <div className="shrink-0 px-4 pt-3 sm:px-8 lg:px-12" role="status">
                  <NoticeCallout title="Draft saved" tone="success">
                    Your progress is on the server. You can leave and reopen this listing anytime.
                  </NoticeCallout>
                </div>
              ) : null}
              {saveFlash === 'published' ? (
                <div className="shrink-0 px-4 pt-3 sm:px-8 lg:px-12" role="status">
                  <NoticeCallout title="Published" tone="success">
                    This listing is live for travelers. Availability and pricing match what you saved.
                  </NoticeCallout>
                </div>
              ) : null}
              {publishBlockers && publishBlockers.length > 0 ? (
                <div className="mx-4 mt-3 shrink-0 rounded-2xl bg-amber-50 p-3.5 text-sm text-amber-950 ring-1 ring-amber-200/80 sm:mx-8 sm:p-4 lg:mx-12">
                  <p className="font-semibold text-amber-900">Finish these before publishing</p>
                  <ul className="mt-2.5 space-y-1.5">
                    {publishBlockers.map((line) => (
                      <li key={line}>
                        <button
                          type="button"
                          className="lux-flat text-left text-sm text-amber-950/90 underline-offset-2 hover:text-ink hover:underline"
                          onClick={() => jumpToPublishBlocker(line)}
                        >
                          {line}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => setPublishBlockers(null)}
                    className="mt-3 text-xs font-medium text-finland hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
            </>
          }
          footer={
            <div className="listing-creation-footer-actions flex flex-col gap-2">
            {isFocusedCreator ? (
              <div
                className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-[#E6EAF0]"
                role="progressbar"
                aria-valuemin={1}
                aria-valuemax={
                  isRentalForm
                    ? RENTAL_ONBOARDING_SCREENS.length
                    : isStayForm
                      ? STAY_ONBOARDING_SCREENS.length
                      : TOUR_ONBOARDING_SCREENS.length
                }
                aria-valuenow={
                  (isRentalForm ? rentalStage : isStayForm ? stayStage : tourStage) + 1
                }
                aria-label={`Step ${(isRentalForm ? rentalStage : isStayForm ? stayStage : tourStage) + 1} of ${
                  isRentalForm
                    ? RENTAL_ONBOARDING_SCREENS.length
                    : isStayForm
                      ? STAY_ONBOARDING_SCREENS.length
                      : TOUR_ONBOARDING_SCREENS.length
                }`}
              >
                <div
                  className="h-full bg-[#0B397E] transition-[width] duration-200 motion-reduce:transition-none"
                  style={{
                    width: `${
                      (((isRentalForm ? rentalStage : isStayForm ? stayStage : tourStage) + 1) /
                        (isRentalForm
                          ? RENTAL_ONBOARDING_SCREENS.length
                          : isStayForm
                            ? STAY_ONBOARDING_SCREENS.length
                            : TOUR_ONBOARDING_SCREENS.length)) *
                      100
                    }%`,
                  }}
                />
              </div>
            ) : null}
            <SavedIndicator saving={submitting || draftCloseBusy} savedAt={lastSavedAt} />
            <div className={isFocusedCreator ? 'grid grid-cols-3 items-center gap-2' : 'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3'}>
              <div className={isFocusedCreator ? 'contents' : 'order-2 flex gap-2 sm:order-1 sm:contents'}>
                <button
                  type="button"
                  onClick={() => {
                    if (isRentalForm) {
                      rememberRentalStage(Math.max(0, rentalStage - 1), 'back');
                      return;
                    }
                    if (isStayForm) {
                      const previous = Math.max(0, stayStage - 1);
                      rememberStayStage(
                        STAY_ONBOARDING_SCREENS[stayStage]?.id === 'publish' &&
                          STAY_ONBOARDING_SCREENS[previous]?.id === 'preview'
                          ? stayScreenIndex('safety')
                          : previous,
                        'back'
                      );
                      return;
                    }
                    if (isTourForm) {
                      rememberTourStage(Math.max(0, tourStage - 1), 'back');
                      return;
                    }
                    if (tourBasicsGuided && basicsSceneIdx > 0) {
                      setBasicsSceneIdxPersisted(previousTourBasicsScene(basicsSceneIdx), 'back');
                      return;
                    }
                    if (tourInformationGuided && infoSceneIdx > 0) {
                      setInfoSceneIdxPersisted(previousTourInformationScene(infoSceneIdx), 'back');
                      return;
                    }
                    if (stepIdx === 3 && !isStayForm) {
                      infoEnterFromOptionsBackRef.current = true;
                    }
                    setStepIdxPersisted((s) => Math.max(0, s - 1));
                  }}
                  disabled={
                    (isRentalForm
                      ? rentalStage === 0
                      : isStayForm
                      ? stayStage === 0
                      : isTourForm
                        ? tourStage === 0
                      : tourBasicsGuided
                      ? basicsSceneIdx === 0
                      : tourInformationGuided
                        ? false
                        : stepIdx === 0) ||
                    draftCloseBusy ||
                    submitting
                  }
                  className={isFocusedCreator ? 'stay-nav-btn stay-nav-btn--start touch-manipulation tv-btn-ghost !min-h-11 disabled:opacity-50' : 'touch-manipulation tv-btn-ghost !min-h-12 flex-1 sm:!min-h-11 sm:w-auto sm:flex-none disabled:opacity-50'}
                >
                  Back
                </button>
                {!onCreationLastStep ? (
                  <button
                    type="button"
                    onClick={() =>
                      void runSubmit(form.status === 'published' ? 'published' : 'draft', {
                        bypassLastStepArm: true,
                        // Save draft / Save changes → persist & glide back to listings.
                        closeOnSuccess: true,
                      })
                    }
                    disabled={submitting || draftCloseBusy || shellExiting}
                    className={isFocusedCreator ? 'stay-nav-btn touch-manipulation tv-btn-secondary !min-h-11 disabled:opacity-50' : 'touch-manipulation tv-btn-secondary !min-h-12 flex-1 sm:!min-h-11 sm:w-auto sm:flex-none disabled:opacity-50'}
                  >
                    {submitting || shellExiting
                      ? 'Saving…'
                      : form.status === 'published'
                        ? 'Save changes'
                        : 'Save draft'}
                  </button>
                ) : form.status !== 'published' ? (
                  <button
                    type="button"
                    onClick={() =>
                      void runSubmit('draft', {
                        bypassLastStepArm: true,
                        closeOnSuccess: true,
                      })
                    }
                    disabled={submitting || draftCloseBusy || shellExiting}
                    className={isFocusedCreator ? 'stay-nav-btn touch-manipulation tv-btn-secondary !min-h-11 disabled:opacity-50' : 'touch-manipulation tv-btn-secondary !min-h-12 flex-1 sm:!min-h-11 sm:w-auto sm:flex-none disabled:opacity-50'}
                  >
                    {submitting || shellExiting ? 'Saving…' : 'Save as draft'}
                  </button>
                ) : isFocusedCreator ? (
                  <span aria-hidden className="block" />
                ) : null}
              </div>
              <div className={isFocusedCreator ? 'contents' : 'order-1 flex w-full min-w-0 sm:order-2 sm:w-auto'}>
                {!onCreationLastStep ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (isRentalForm) {
                        if (rentalPhotosBusy) {
                          setRentalStageAttempted(true);
                          return;
                        }
                        if (rentalOnboardingBlocker) {
                          setRentalStageAttempted(true);
                          return;
                        }
                        rememberRentalStage(rentalStage + 1, 'forward');
                        return;
                      }
                      if (isStayForm) {
                        if (stayOnboardingBlocker) {
                          setStayStageAttempted(true);
                          return;
                        }
                        const nextStayStage = stayStage + 1;
                        rememberStayStage(
                          STAY_ONBOARDING_SCREENS[nextStayStage]?.id === 'preview'
                            ? stayFinalPreviewIndex()
                            : nextStayStage,
                          'forward'
                        );
                        return;
                      }
                      if (isTourForm) {
                        // Keep Continue clickable so blockers can surface as hints (disabled buttons never fire).
                        if (tourOnboardingBlocker) {
                          setTourStageAttempted(true);
                          return;
                        }
                        rememberTourStage(tourStage + 1, 'forward');
                        return;
                      }
                      if (tourBasicsGuided && basicsSceneIdx < TOUR_BASICS_SCENE_COUNT - 1) {
                        setBasicsSceneIdxPersisted(nextTourBasicsScene(basicsSceneIdx), 'forward');
                        return;
                      }
                      if (
                        tourInformationGuided &&
                        infoSceneIdx < TOUR_INFORMATION_SCENE_COUNT - 1
                      ) {
                        setInfoSceneIdxPersisted(nextTourInformationScene(infoSceneIdx), 'forward');
                        return;
                      }
                      setStepIdxPersisted((s) => Math.min(steps.length - 1, s + 1));
                    }}
                    disabled={
                      (isRentalForm
                        ? Boolean(rentalOnboardingBlocker) || rentalPhotosBusy
                        : isStayForm
                        ? Boolean(stayOnboardingBlocker)
                        : isTourForm
                          ? tourScreenId === 'languages-contact' && Boolean(tourOnboardingBlocker)
                        : tourBasicsGuided
                        ? !canContinueBasicsScene
                        : tourInformationGuided
                          ? !canContinueInfoScene || !canContinueStep()
                          : !canContinueStep()) ||
                      draftCloseBusy ||
                      submitting ||
                      shellExiting
                    }
                    className={isFocusedCreator ? 'stay-nav-btn stay-nav-btn--end touch-manipulation tv-btn-primary !min-h-11 disabled:opacity-50' : 'touch-manipulation tv-btn-primary !min-h-12 w-full sm:!min-h-11 sm:w-auto disabled:opacity-50'}
                  >
                    Continue
                  </button>
                ) : publishOutcome ? (
                  <button
                    type="button"
                    onClick={() => finishCloseEditor({ animated: true })}
                    className={isFocusedCreator ? 'stay-nav-btn stay-nav-btn--end touch-manipulation tv-btn-primary !min-h-11' : 'touch-manipulation tv-btn-primary !min-h-12 w-full sm:!min-h-11 sm:w-auto'}
                  >
                    Back to Listings
                  </button>
                ) : form.status === 'published' ? (
                  <button
                    type="button"
                    onClick={() =>
                      void runSubmit('published', {
                        bypassLastStepArm: true,
                        closeOnSuccess: false,
                      })
                    }
                    disabled={submitting || draftCloseBusy || shellExiting}
                    title={
                      publishBlockersPreview.length > 0
                        ? publishBlockersPreview[0]
                        : 'Save updates to your live listing'
                    }
                    className={isFocusedCreator ? 'stay-nav-btn stay-nav-btn--end touch-manipulation tv-btn-primary !min-h-11 disabled:opacity-50' : 'touch-manipulation tv-btn-primary !min-h-12 w-full sm:!min-h-11 sm:w-auto disabled:opacity-50'}
                  >
                    {submitting || shellExiting ? 'Saving…' : 'Save changes'}
                  </button>
                ) : isRentalForm ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (rentalPhotosBusy) {
                        setRentalStageAttempted(true);
                        setPublishBlockers([
                          'Wait for photo uploads to finish, then try again. Uploaded photos are kept.',
                        ]);
                        return;
                      }
                      const issues = rentalPublishBlockers(rentalOnboardingCheck);
                      if (issues.length > 0) {
                        setRentalStageAttempted(true);
                        setPublishBlockers(issues);
                        return;
                      }
                      // Sync formRef before runSubmit — setState alone would race and drop creatorComplete.
                      const nextForm: ListingFormState = {
                        ...formRef.current,
                        rental: {
                          ...(formRef.current.rental ?? emptyRentalDetails()),
                          creatorComplete: true,
                        },
                        status: 'published',
                      };
                      formRef.current = nextForm;
                      setForm(nextForm);
                      void runSubmit('published', { closeOnSuccess: false, bypassLastStepArm: true });
                    }}
                    disabled={submitting || draftCloseBusy || shellExiting || rentalPhotosBusy}
                    title={
                      rentalPhotosBusy
                        ? 'Wait for photo uploads to finish'
                        : publishButtonTitle || 'Publish this rental for travelers'
                    }
                    className="stay-nav-btn stay-nav-btn--end touch-manipulation tv-btn-primary !min-h-11 disabled:opacity-50"
                  >
                    {submitting || shellExiting
                      ? 'Publishing…'
                      : rentalPhotosBusy
                        ? 'Uploading photos…'
                        : 'Publish rental'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void runSubmit('published', { closeOnSuccess: false })}
                    disabled={submitting || draftCloseBusy || shellExiting || !lastStepSubmitArmed}
                    title={publishButtonTitle}
                    className={isFocusedCreator ? 'stay-nav-btn stay-nav-btn--end touch-manipulation tv-btn-primary !min-h-11 disabled:opacity-50' : 'touch-manipulation tv-btn-primary !min-h-12 w-full sm:!min-h-11 sm:w-auto disabled:opacity-50'}
                  >
                    {submitting || shellExiting ? 'Publishing…' : isStayForm ? 'Publish property' : 'Publish experience'}
                  </button>
                )}
              </div>
            </div>
            {!onCreationLastStep
              ? (() => {
                  const hint = isRentalForm
                    ? rentalStageAttempted
                      ? rentalPhotosBusy
                        ? 'Wait for photo uploads to finish before continuing.'
                        : rentalOnboardingBlocker
                      : null
                    : isStayForm
                    ? stayStageAttempted
                      ? stayOnboardingBlocker
                      : null
                    : isTourForm
                      ? tourStageAttempted
                        ? tourOnboardingBlocker
                        : null
                    : form.inventoryFamily === 'stay' &&
                    form.stayAccommodationMode === 'multi' &&
                    !canContinueStep() &&
                    stepIdx === 4
                      ? 'Add a room type with a name, capacity, quantity, and nightly price.'
                      : tourBasicsGuided
                        ? tourBasicsContinueHint
                        : specificTourContinueHint ??
                          listingCreationContinueHint({
                            stepIndex: stepIdx,
                            isStay: isStayForm,
                            canContinue: canContinueStep(),
                          });
                  return hint ? (
                    <p
                      id="listing-creation-continue-hint"
                      className="listing-creation-hint px-0.5 text-[12px] leading-relaxed text-ink-muted sm:text-right"
                      role="status"
                    >
                      {hint}
                    </p>
                  ) : null;
                })()
              : null}
            </div>
          }
        >
          {isRentalForm ? (
            <Suspense
              fallback={
                <div
                  className="min-h-[16rem] rounded-xl bg-black/[0.03] animate-pulse motion-reduce:animate-none"
                  aria-busy="true"
                  aria-label="Loading rental editor"
                />
              }
            >
              <RentalOnboardingFlow
                stage={rentalStage}
                direction={rentalStageDir}
                attemptedContinue={rentalStageAttempted}
                values={{
                  title: form.title,
                  internalReference: form.internalReference,
                  subtitle: form.subtitle,
                  description: form.description,
                  highlights: form.highlights,
                  city: form.city,
                  country: form.country,
                  destinationPlaceId: form.destinationPlaceId,
                  destinationCountryCode: form.destinationCountryCode,
                  destinationLat: form.destinationLat,
                  destinationLng: form.destinationLng,
                  destinationFormatted: form.destinationFormatted,
                  departureTimezone: form.departureTimezone,
                  experienceLanguage: form.experienceLanguage,
                  photoSlots: form.photoSlots,
                  photoSlotLabels: form.photoSlotLabels,
                  photoOriginalUrls: form.photoOriginalUrls,
                  photoCropSettings: form.photoCropSettings,
                  rental: form.rental ?? emptyRentalDetails(),
                }}
                onChange={(patch) =>
                  setForm((current) => {
                    const next = { ...current, ...patch } as ListingFormState;
                    if (patch.rental) {
                      next.rental = { ...(current.rental ?? emptyRentalDetails()), ...patch.rental };
                    }
                    return next;
                  })
                }
                onEditStage={(stage) => {
                  setRentalReturnStage(rentalStage);
                  rememberRentalStage(stage, 'back');
                }}
                returnStage={rentalReturnStage}
                onBackToPreview={() => {
                  if (rentalReturnStage == null) return;
                  const back = rentalReturnStage;
                  setRentalReturnStage(null);
                  rememberRentalStage(back, 'forward');
                }}
                commissionBps={listingCommissionBps}
                listingCurrency={listingCurrency}
                userId={user?.id}
                uploadsEnabled={isSupabaseConfigured() && !!user?.id}
                onPhotosBusyChange={setRentalPhotosBusy}
                listingPublished={form.status === 'published'}
                publishOutcome={publishOutcome}
                onBackToListings={() => finishCloseEditor({ animated: true })}
                canPostNewListing={canPostNewListing}
                publishAccountBlockedReason={publishAccountBlockedReason}
                publishIssues={publishBlockersPreview}
                liveListingHref={
                  form.status === 'published' && editingId ? publicListingProductUrl(editingId, 'rental') : null
                }
                bookingContactPhoneE164={form.bookingContactPhoneE164}
                businessPhone={businessPhone}
                onBookingContactChange={(bookingContactPhoneE164) =>
                  setForm((current) => ({ ...current, bookingContactPhoneE164 }))
                }
              />
            </Suspense>
          ) : isStayForm ? (
            <Suspense
              fallback={
                <div
                  className="min-h-[16rem] rounded-xl bg-black/[0.03] animate-pulse motion-reduce:animate-none"
                  aria-busy="true"
                  aria-label="Loading stay editor"
                />
              }
            >
            <StayOnboardingFlow
              stage={stayStage}
              direction={stayStageDir}
              attempted={stayStageAttempted}
              blocker={stayOnboardingBlocker}
              currency={listingCurrency}
              userId={user?.id}
              uploadsEnabled={isSupabaseConfigured() && !!user?.id}
              publishIssues={publishBlockersPreview}
              listingPublished={form.status === 'published'}
              publishOutcome={publishOutcome}
              onBackToListings={() => finishCloseEditor({ animated: true })}
              canPostNewListing={canPostNewListing}
              publishAccountBlockedReason={publishAccountBlockedReason}
              liveListingHref={
                form.status === 'published' && editingId ? publicListingProductUrl(editingId, 'stay') : null
              }
              locationConfirmed={stayLocationConfirmed}
              onConfirmLocation={(confirmed) => {
                setStayLocationConfirmed(confirmed);
                const key = `traverion-stay-onboarding-screen-v2-${editingId ?? 'create'}`;
                sessionStorage.setItem(`${key}-pin`, confirmed ? '1' : '0');
              }}
              selectedPlace={verifiedDestination({
                placeId: form.destinationPlaceId,
                city: form.city,
                country: form.country,
                countryCode: form.destinationCountryCode,
                lat: form.destinationLat,
                lng: form.destinationLng,
                formatted: form.destinationFormatted,
              })}
              savedPlaceLabel={
                form.city.trim() && form.country.trim() ? travelerDestinationLabel(form.city, form.country) : ''
              }
              legacyPlaceHint={
                form.city.trim() && form.country.trim() && !form.destinationPlaceId && !form.stayAddressStreet.trim()
                  ? `Previously saved as ${travelerDestinationLabel(form.city, form.country)}. Search and select it to confirm.`
                  : undefined
              }
              onSelectPlace={(place) =>
                setForm((current) => ({
                  ...current,
                  city: place.city,
                  country: place.country,
                  destinationPlaceId: place.placeId,
                  destinationCountryCode: place.countryCode,
                  destinationLat: place.lat,
                  destinationLng: place.lng,
                  destinationFormatted: place.formatted,
                }))
              }
              onClearPlace={() =>
                setForm((current) => ({
                  ...current,
                  city: '',
                  country: '',
                  destinationPlaceId: '',
                  destinationCountryCode: '',
                  destinationLat: null,
                  destinationLng: null,
                  destinationFormatted: '',
                }))
              }
              values={form}
              onChange={(patch) =>
                setForm((current) => {
                  const next = { ...current, ...patch };
                  if (!patch.stayOptions) return next as ListingFormState;
                  const projected = projectStayOptions(patch.stayOptions, next.stayPropertyType);
                  return {
                    ...next,
                    ...projected,
                    stayCheckIn: patch.stayCheckIn ?? (projected.stayCheckIn === null ? next.stayCheckIn : projected.stayCheckIn),
                    stayCheckOut: patch.stayCheckOut ?? (projected.stayCheckOut === null ? next.stayCheckOut : projected.stayCheckOut),
                  } as ListingFormState;
                })
              }
              returnStage={stayReturnStage}
              onReturn={() => {
                if (stayReturnStage == null) return;
                const back = stayReturnStage;
                setStayReturnStage(null);
                rememberStayStage(back, 'forward');
              }}
              onEditStage={(stage) => {
                setStayReturnStage(stayStage);
                rememberStayStage(stage, 'back');
              }}
              minTitle={MIN_LISTING_TITLE_LENGTH}
              maxTitle={MAX_LISTING_TITLE_LENGTH}
              minDescription={MIN_LISTING_DESCRIPTION_LENGTH}
              maxDescription={MAX_LISTING_DESCRIPTION_LENGTH}
              maxSubtitle={MAX_SUBTITLE_LENGTH}
              bookingContactPhoneE164={form.bookingContactPhoneE164}
              businessPhone={businessPhone}
              onBookingContactChange={(bookingContactPhoneE164) =>
                setForm((current) => ({ ...current, bookingContactPhoneE164 }))
              }
            />
            </Suspense>
          ) : (
          <Suspense
            fallback={
              <div
                className="min-h-[16rem] rounded-xl bg-black/[0.03] animate-pulse motion-reduce:animate-none"
                aria-busy="true"
                aria-label="Loading tour editor"
              />
            }
          >
          <TourOnboardingFlow
            stage={tourStage}
            direction={tourStageDir}
            attemptedContinue={tourStageAttempted}
            blocker={tourOnboardingBlocker}
            basics={{
              experienceKind: form.experienceKind,
              experienceLanguage: form.experienceLanguage,
              city: form.city,
              country: form.country,
              destinationPlaceId: form.destinationPlaceId,
              destinationCountryCode: form.destinationCountryCode,
              destinationLat: form.destinationLat,
              destinationLng: form.destinationLng,
              destinationFormatted: form.destinationFormatted,
              title: form.title,
              internalReference: form.internalReference,
              subtitle: form.subtitle,
            }}
            onBasicsChange={(patch) =>
              setForm((f) => {
                const next = { ...f, ...patch };
                const place = verifiedDestination({
                  placeId: patch.destinationPlaceId,
                  city: patch.city,
                  country: patch.country,
                  countryCode: patch.destinationCountryCode,
                  lat: patch.destinationLat,
                  lng: patch.destinationLng,
                });
                if (place && place.placeId !== f.destinationPlaceId) {
                  next.destination = '';
                  if (f.destinationPlaceId) {
                    next.bookingOptions = syncLinkedPickupCenters(
                      f.bookingOptions,
                      f.destinationPlaceId,
                      place
                    );
                  }
                }
                return next;
              })
            }
            languageOptions={LANGUAGE_OPTIONS}
            languageLabel={
              LANGUAGE_OPTIONS.find((o) => o.code === form.experienceLanguage)?.label ?? null
            }
            allowDirectSceneAccess={Boolean(editingId)}
            information={{
              experienceKind: form.experienceKind,
              knowBeforeYouGo: form.knowBeforeYouGo,
              whatToBring: form.whatToBring,
              whatToBringIds: form.whatToBringIds,
              requirementsNotes: form.requirementsNotes,
              notSuitableForIds: form.notSuitableForIds,
              accessibilitySummary: form.accessibilitySummary,
              accessibilityFeatureIds: form.accessibilityFeatureIds,
              additionalInfo: form.additionalInfo,
              additionalLanguages: form.additionalLanguages,
              bookingContactPhoneE164: form.bookingContactPhoneE164,
            }}
            onInformationChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
            informationFarthestReached={infoFarthest}
            bookingContactPhoneE164={form.bookingContactPhoneE164}
            businessPhone={businessPhone}
            onBookingContactChange={(bookingContactPhoneE164) =>
              setForm((current) => ({ ...current, bookingContactPhoneE164 }))
            }
            returnStage={tourReturnStage}
            onReturnToPreview={() => {
              if (tourReturnStage == null) return;
              const back = tourReturnStage;
              setTourReturnStage(null);
              rememberTourStage(back, 'forward');
            }}
            extraPanel={
          <div className="w-full">
          {/* Focused TourOnboardingFlow owns screen titles — skip the legacy step header. */}
          {false ? (
            <header className="mb-6 sm:mb-7">
              <h3 className="font-display text-[1.65rem] font-bold tracking-tight text-ink sm:text-[1.85rem]">
                {steps[stepIdx].label}
              </h3>
            </header>
          ) : null}
          {stepIdx === 1 && isStayForm && (
            <div className="space-y-7">
              <div>
                <p className="mb-3 text-sm font-semibold text-ink">What type of accommodation are you listing?</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      {
                        id: 'single' as const,
                        title: 'One accommodation',
                        body: 'Guests book one accommodation with its own availability and nightly price.',
                      },
                      {
                        id: 'multi' as const,
                        title: 'Multiple rooms or units',
                        body: 'Create room or accommodation types with separate prices, capacity and availability.',
                      },
                    ] as const
                  ).map((choice) => {
                    const selected = form.stayAccommodationMode === choice.id;
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          if (form.stayAccommodationMode === choice.id) return;
                          void (async () => {
                            if (
                              choice.id === 'single' &&
                              activeStayUnits(form.stayUnits).some((unit) => unit.name.trim())
                            ) {
                              const ok = await askConfirm({
                                title: 'Switch to one accommodation?',
                                description:
                                  'Room drafts stay saved. Guests would book this as one accommodation, using the property price rather than each room type.',
                                confirmLabel: 'Switch',
                                destructive: true,
                              });
                              if (!ok) return;
                            }
                            setForm((f) => ({ ...f, stayAccommodationMode: choice.id }));
                          })();
                        }}
                        className={`lc-choice rounded-xl px-4 py-4 text-left ${
                          selected ? 'lc-choice--selected' : ''
                        }`}
                      >
                        <span className="block text-sm font-semibold text-[#111827]">{choice.title}</span>
                        <span className="mt-1 block text-xs leading-relaxed text-ink-muted">{choice.body}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
                <div id="supplier-listing-field-stay-type">
                  <label className="block text-sm font-semibold text-ink mb-1">Property type *</label>
                  <p className="text-xs text-ink-muted mb-3">
                    {form.stayAccommodationMode === 'multi'
                      ? 'The property guests arrive at. Each room type is added on Rooms.'
                      : 'What travelers are booking — not a tour option.'}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {(() => {
                      const types = stayPropertyTypesForMode(form.stayAccommodationMode);
                      const current = form.stayPropertyType.trim();
                      const shown = current && !types.includes(current) ? [current, ...types] : types;
                      return shown.map((type) => {
                      const selected = (form.stayPropertyType || 'Apartment') === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          aria-pressed={selected}
                          onClick={() =>
                            setForm((f) => {
                              const active = f.stayOptions.filter((option) => !option.archived);
                              const stayOptions =
                                active.length === 1
                                  ? f.stayOptions.map((option) =>
                                      option.id === active[0].id ? { ...option, propertyType: type } : option
                                    )
                                  : f.stayOptions;
                              return { ...f, stayPropertyType: type, stayOptions };
                            })
                          }
                          className={`lc-choice rounded-xl px-3 py-3 text-left text-sm font-semibold ${
                            selected ? 'lc-choice--selected text-[#111827]' : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          {type}
                        </button>
                      );
                      });
                    })()}
                  </div>
                  {form.stayAccommodationMode === 'single' ? (
                    <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                      {(form.stayPropertyType || 'Apartment') === 'Room'
                        ? 'Guests book this room, not the whole property. Set bedrooms on the accommodation option.'
                        : 'Guests book the whole place. Bedrooms, beds, and guest capacity are set on the accommodation option.'}
                    </p>
                  ) : null}
                </div>
              <div id="supplier-listing-field-title">
                <label htmlFor="supplier-listing-title" className="block text-sm font-semibold text-ink mb-1">
                  Title *
                </label>
                <p className="text-xs text-ink-muted mb-2">
                  A clear, specific name travelers will see in search and on the listing page (
                  {MIN_LISTING_TITLE_LENGTH}–{MAX_LISTING_TITLE_LENGTH} characters).
                </p>
                <input
                  id="supplier-listing-title"
                  type="text"
                  value={form.title}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, title: clampListingTitleInput(e.target.value, f.title) }))
                  }
                  className="tv-input"
                  placeholder="e.g. Harbour apartment · two bedrooms"
                  minLength={MIN_LISTING_TITLE_LENGTH}
                  maxLength={
                    form.title.length > MAX_LISTING_TITLE_LENGTH ? undefined : MAX_LISTING_TITLE_LENGTH
                  }
                  required
                />
                <p
                  className={`mt-1 text-xs tabular-nums ${
                    form.title.length > MAX_LISTING_TITLE_LENGTH
                      ? 'text-red-600'
                      : 'text-ink-muted'
                  }`}
                >
                  {form.title.length} / {MAX_LISTING_TITLE_LENGTH}
                  {form.title.length > MAX_LISTING_TITLE_LENGTH
                    ? ` · shorten to ${MAX_LISTING_TITLE_LENGTH} to publish`
                    : null}
                </p>
              </div>
              <div id="supplier-listing-field-subtitle">
                <label htmlFor="supplier-listing-subtitle" className="block text-sm font-semibold text-ink mb-1">
                  Subtitle *
                </label>
                <p className="text-xs text-ink-muted mb-2">
                  A short line under the title on the listing page (max {MAX_SUBTITLE_LENGTH} characters).
                </p>
                <textarea
                  id="supplier-listing-subtitle"
                  value={form.subtitle}
                  maxLength={MAX_SUBTITLE_LENGTH}
                  onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value.slice(0, MAX_SUBTITLE_LENGTH) }))}
                  rows={2}
                  className="tv-input min-h-[4.5rem] resize-y"
                  placeholder="e.g. Quiet cabin with a sauna, a short walk from the lake"
                />
                <p className="text-xs text-ink-muted mt-1 tabular-nums">
                  {form.subtitle.length}/{MAX_SUBTITLE_LENGTH}
                </p>
              </div>
              {/* Phase 1687: tour identity preview parity for stay title/subtitle. */}
              <div className="xl:sticky xl:top-2 min-w-0">
                <ListingCreationIdentityPreview
                  title={form.title}
                  subtitle={form.subtitle}
                  languageLabel={null}
                  sans
                />
              </div>
            </div>
          )}
          {stepIdx === 2 && isStayForm && (
            <div className="space-y-8">
              <section className="space-y-3" aria-labelledby="stay-about-heading">
                <h4 id="stay-about-heading" className="text-sm font-semibold text-[#111827]">
                  About this stay
                </h4>
              <div id="supplier-listing-field-description">
                <label htmlFor="supplier-listing-description" className="block text-sm font-semibold text-ink mb-1">
                  Description *
                </label>
                <p className="text-xs text-ink-muted mb-2">
                  What the place is like, who it suits, and what guests should expect (
                  {MIN_LISTING_DESCRIPTION_LENGTH.toLocaleString('en-US')}–
                  {MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')} characters).
                </p>
                <textarea
                  id="supplier-listing-description"
                  value={form.description}
                  maxLength={
                    form.description.length > MAX_DESCRIPTION_LENGTH ? undefined : MAX_DESCRIPTION_LENGTH
                  }
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      description: clampListingDescriptionInput(e.target.value, f.description),
                    }))
                  }
                  rows={6}
                  className={`tv-input min-h-[8.5rem] ${
                    form.description.trim().length > 0 &&
                    form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH
                      ? 'border-amber-300 focus:ring-amber-200 focus:border-amber-400'
                      : ''
                  }`}
                  placeholder="Describe the place, who it suits, and what guests should expect when they arrive."
                  aria-invalid={
                    form.description.trim().length > 0 &&
                    form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH
                  }
                  aria-describedby={
                    form.description.trim().length > 0 &&
                    form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH
                      ? 'supplier-listing-description-hint supplier-listing-description-error'
                      : 'supplier-listing-description-hint'
                  }
                />
                <p
                  id="supplier-listing-description-hint"
                  className={`text-xs mt-1 tabular-nums ${
                    form.description.length > MAX_DESCRIPTION_LENGTH
                      ? 'text-red-600'
                      : 'text-ink-muted'
                  }`}
                >
                  {form.description.length.toLocaleString('en-US')} /{' '}
                  {MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')}
                  {form.description.length > MAX_DESCRIPTION_LENGTH
                    ? ` · shorten to ${MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')} to publish`
                    : null}
                </p>
                {form.description.trim().length > 0 &&
                form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH ? (
                  <p
                    id="supplier-listing-description-error"
                    className="text-sm text-red-600 mt-1.5"
                    role="alert"
                  >
                    Add at least {MIN_LISTING_DESCRIPTION_LENGTH} characters to continue — describe the stay, what guests
                    should expect, and any practical details.
                  </p>
                ) : null}
              </div>
              </section>
              <section className="space-y-3 border-t border-[#E6EAF0] pt-6" aria-labelledby="stay-highlights-heading">
                <h4 id="stay-highlights-heading" className="text-sm font-semibold text-[#111827]">
                  Highlights
                </h4>
              <ProgressiveLinesEditor
                fieldId="supplier-listing-field-highlights"
                label="Highlights"
                hint={`Optional. Add up to ${STAY_HIGHLIGHT_MAX} short points guests will notice.`}
                values={form.highlights}
                minVisible={STAY_HIGHLIGHT_MIN_VISIBLE}
                max={STAY_HIGHLIGHT_MAX}
                placeholder={() => 'e.g. Lakeside sauna'}
                onChange={(highlights) => setForm((f) => ({ ...f, highlights }))}
                addLabel="Add highlight"
                emptyHint={null}
              />
              </section>
            </div>
          )}
          {false && tourScreenId === 'product-type' && (
            <TourBasicsGuidedScenes
              form={{
                experienceKind: form.experienceKind,
                experienceLanguage: form.experienceLanguage,
                city: form.city,
                country: form.country,
                destinationPlaceId: form.destinationPlaceId,
                destinationCountryCode: form.destinationCountryCode,
                destinationLat: form.destinationLat,
                destinationLng: form.destinationLng,
                destinationFormatted: form.destinationFormatted,
                title: form.title,
                internalReference: form.internalReference,
                subtitle: form.subtitle,
              }}
              sceneIndex={basicsSceneIdx}
              direction={basicsSceneDirection}
              languageOptions={LANGUAGE_OPTIONS}
              languageLabel={
                LANGUAGE_OPTIONS.find((o) => o.code === form.experienceLanguage)?.label ?? null
              }
              allowDirectSceneAccess={Boolean(editingId)}
              onSelectScene={(index) => {
                if (
                  !canSelectTourBasicsScene(index, basicsSceneIdx, form, Boolean(editingId))
                ) {
                  return;
                }
                setBasicsSceneIdxPersisted(index, index >= basicsSceneIdx ? 'forward' : 'back');
              }}
              onChange={(patch) =>
                setForm((f) => {
                  const next = { ...f, ...patch };
                  const place = verifiedDestination({
                    placeId: patch.destinationPlaceId,
                    city: patch.city,
                    country: patch.country,
                    countryCode: patch.destinationCountryCode,
                    lat: patch.destinationLat,
                    lng: patch.destinationLng,
                  });
                  if (place && place.placeId !== f.destinationPlaceId) {
                    next.destination = '';
                    if (f.destinationPlaceId) {
                      next.bookingOptions = syncLinkedPickupCenters(
                        f.bookingOptions,
                        f.destinationPlaceId,
                        place
                      );
                    }
                  }
                  return next;
                })
              }
            />
          )}

          {tourScreenId === 'experience' && (
            <div className="listing-creation-section space-y-8">
              <section className="space-y-4" aria-labelledby="tour-details-story">
                <h4 id="tour-details-story" className="sr-only">
                  Description
                </h4>
                <div id="supplier-listing-field-description">
                  <label htmlFor="supplier-listing-description" className="mb-1 block text-[13px] font-semibold text-ink">
                    About this product *
                  </label>
                  <p className="mb-1.5 text-[12px] text-ink-muted">
                    Full description · {MIN_LISTING_DESCRIPTION_LENGTH.toLocaleString('en-US')}–
                    {MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')} characters
                  </p>
                  <textarea
                    id="supplier-listing-description"
                    value={form.description}
                    maxLength={
                      form.description.length > MAX_DESCRIPTION_LENGTH ? undefined : MAX_DESCRIPTION_LENGTH
                    }
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        description: clampListingDescriptionInput(e.target.value, f.description),
                      }))
                    }
                    rows={14}
                    aria-invalid={
                      form.description.trim().length > 0 &&
                      form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH
                    }
                    className={`tv-input min-h-[20rem] break-words text-[15px] leading-relaxed [overflow-wrap:anywhere] ${
                      form.description.trim().length > 0 &&
                      form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH
                        ? 'border-amber-300 focus:border-amber-400 focus:ring-amber-200'
                        : ''
                    }`}
                    placeholder={
                      form.experienceKind === 'ticket'
                        ? 'What guests get access to, opening hours notes, and what to bring…'
                        : form.experienceKind === 'transportation'
                          ? 'Route, vehicle type, luggage notes, and how pickup works…'
                          : 'What guests do, what makes it special, practical notes…'
                    }
                  />
                  <p
                    className={`mt-1 text-[12px] tabular-nums ${
                      form.description.length > MAX_DESCRIPTION_LENGTH
                        ? 'text-red-600'
                        : 'text-ink-faint'
                    }`}
                  >
                    {form.description.trim().length.toLocaleString('en-US')} /{' '}
                    {MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')}
                    {form.description.length > MAX_DESCRIPTION_LENGTH
                      ? ` · shorten to ${MAX_DESCRIPTION_LENGTH.toLocaleString('en-US')} to publish`
                      : null}
                  </p>
                  {(isTourForm
                    ? tourStageAttempted &&
                      form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH
                    : !canContinueStep() &&
                      form.description.trim().length < MIN_LISTING_DESCRIPTION_LENGTH) ? (
                    <p className="mt-1.5 text-[12px] text-ink-muted" role="status">
                      Add at least {MIN_LISTING_DESCRIPTION_LENGTH} characters to continue.
                    </p>
                  ) : null}
                </div>
              </section>
            </div>
          )}

          {tourScreenId === 'highlights' && (
            <div className="listing-creation-section space-y-8">
              <div id="supplier-listing-field-highlights" className="space-y-3">
                <p className="text-[13px] text-ink-muted">Up to {TOUR_HIGHLIGHT_MAX} short selling points</p>
                {form.highlights.map((line, index) => (
                  <div key={`highlight-${index}`}>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <label
                        className="block text-[12px] font-medium text-ink-muted"
                        htmlFor={`supplier-listing-highlight-${index}`}
                      >
                        Highlight {index + 1}
                      </label>
                      {index >= 2 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              highlights: removeTourHighlight(f.highlights, index),
                            }))
                          }
                          className="lux-flat min-h-9 text-[12px] font-medium text-ink-muted hover:text-ink"
                        >
                          Remove
                        </button>
                      ) : null}
                    </div>
                    <input
                      id={`supplier-listing-highlight-${index}`}
                      type="text"
                      value={line}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          highlights: f.highlights.map((h, i) => (i === index ? e.target.value : h)),
                        }))
                      }
                      className="tv-input"
                      placeholder={index === 0 ? 'e.g. Small groups of 8' : `Highlight ${index + 1}`}
                    />
                  </div>
                ))}
                {canAddTourHighlight(form.highlights) ? (
                  <button
                    type="button"
                    onClick={() =>
                      setForm((f) => ({ ...f, highlights: addTourHighlight(f.highlights) }))
                    }
                    className="lux-flat min-h-10 text-[13px] font-semibold text-finland"
                  >
                    + Add highlight
                  </button>
                ) : null}
              </div>
            </div>
          )}

          {tourScreenId === 'included' && (
            <div className="listing-creation-section space-y-8">
              <section className="space-y-5" aria-labelledby="tour-details-guests">
                <h4 id="tour-details-guests" className="sr-only">
                  What guests get
                </h4>
                <ProgressiveLinesEditor
                  fieldId="supplier-listing-field-includes"
                  label="What's included *"
                  variant="include"
                  minRequired={TOUR_INCLUDE_MIN_REQUIRED}
                  hint={`At least ${TOUR_INCLUDE_MIN_REQUIRED} items · up to ${TOUR_INCLUDE_MAX} · ${TOUR_LINE_ITEM_MIN_LENGTH}–${TOUR_LINE_ITEM_MAX_LENGTH} characters each`}
                  values={form.includes}
                  minVisible={TOUR_INCLUDE_MIN_VISIBLE}
                  max={TOUR_INCLUDE_MAX}
                  placeholder={(index) => (index === 0 ? 'e.g. Guide and transfers' : `Included item ${index + 1}`)}
                  onChange={(includes) => setForm((f) => ({ ...f, includes }))}
                  enforceItemLength
                  fieldError={
                    (isTourForm ? tourStageAttempted : !canContinueStep()) &&
                    form.includes.map((s) => s.trim()).filter(Boolean).length < TOUR_INCLUDE_MIN_REQUIRED
                      ? `Add at least ${TOUR_INCLUDE_MIN_REQUIRED} inclusions to continue.`
                      : (isTourForm ? tourStageAttempted : !canContinueStep()) &&
                          !areFilledListingLineItemsValid(form.includes)
                        ? `Each inclusion must be ${TOUR_LINE_ITEM_MIN_LENGTH}–${TOUR_LINE_ITEM_MAX_LENGTH} characters.`
                        : null
                  }
                  addLabel="+ Add inclusion"
                />
                <ProgressiveLinesEditor
                  fieldId="supplier-listing-field-excludes"
                  label="Not included (optional)"
                  variant="exclude"
                  minRequired={TOUR_EXCLUDE_MIN_REQUIRED}
                  hint={`Optional · up to ${TOUR_EXCLUDE_MAX} · ${TOUR_LINE_ITEM_MIN_LENGTH}–${TOUR_LINE_ITEM_MAX_LENGTH} characters each`}
                  values={form.excludes}
                  minVisible={TOUR_EXCLUDE_MIN_VISIBLE}
                  max={TOUR_EXCLUDE_MAX}
                  placeholder={(index) => (index === 0 ? 'e.g. Meals' : `Not included ${index + 1}`)}
                  onChange={(excludes) => setForm((f) => ({ ...f, excludes }))}
                  enforceItemLength
                  addLabel="+ Add exclusion"
                  emptyHint="No exclusions yet — add items guests should not expect, or skip this section."
                  fieldError={
                    (isTourForm ? tourStageAttempted : !canContinueStep()) &&
                    form.excludes.some((s) => s.trim()) &&
                    !areFilledListingLineItemsValid(form.excludes)
                      ? `Each exclusion must be ${TOUR_LINE_ITEM_MIN_LENGTH}–${TOUR_LINE_ITEM_MAX_LENGTH} characters.`
                      : null
                  }
                />
              </section>
            </div>
          )}

          {stepIdx === 0 && form.inventoryFamily === 'stay' && (
            <div className="mx-auto max-w-xl space-y-6">
              <TraverionLocationSelector
                id="supplier-listing-stay-destination"
                selected={verifiedDestination({
                  placeId: form.destinationPlaceId,
                  city: form.city,
                  country: form.country,
                  countryCode: form.destinationCountryCode,
                  lat: form.destinationLat,
                  lng: form.destinationLng,
                  formatted: form.destinationFormatted,
                })}
                savedLabel={
                  verifiedDestination({
                    placeId: form.destinationPlaceId,
                    city: form.city,
                    country: form.country,
                    countryCode: form.destinationCountryCode,
                    lat: form.destinationLat,
                    lng: form.destinationLng,
                    formatted: form.destinationFormatted,
                  })
                    ? travelerDestinationLabel(form.city, form.country)
                    : ''
                }
                legacyHint={
                  form.city.trim() &&
                  form.country.trim() &&
                  !verifiedDestination({
                    placeId: form.destinationPlaceId,
                    city: form.city,
                    country: form.country,
                    countryCode: form.destinationCountryCode,
                    lat: form.destinationLat,
                    lng: form.destinationLng,
                    formatted: form.destinationFormatted,
                  })
                    ? `Previously saved as ${travelerDestinationLabel(form.city, form.country)}. Search and select it to confirm.`
                    : undefined
                }
                onSelect={(place) =>
                  setForm((f) => ({
                    ...f,
                    city: place.city,
                    country: place.country,
                    destinationPlaceId: place.placeId,
                    destinationCountryCode: place.countryCode,
                    destinationLat: place.lat,
                    destinationLng: place.lng,
                    destinationFormatted: place.formatted,
                  }))
                }
                onClear={() =>
                  setForm((f) => ({
                    ...f,
                    city: '',
                    country: '',
                    destinationPlaceId: '',
                    destinationCountryCode: '',
                    destinationLat: null,
                    destinationLng: null,
                    destinationFormatted: '',
                  }))
                }
              />
              <div>
                <label htmlFor="stay-location-display-name" className="mb-1 block text-sm font-semibold text-ink">
                  Display name (optional)
                </label>
                <input
                  id="stay-location-display-name"
                  type="text"
                  value={form.stayLocationDisplayName}
                  onChange={(e) => setForm((f) => ({ ...f, stayLocationDisplayName: e.target.value.slice(0, 80) }))}
                  className="tv-input"
                  placeholder="e.g. Aurora Villa"
                  maxLength={80}
                />
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  Give this location a recognizable name, such as Aurora Villa or Arctic Retreat. Leave blank to use
                  the selected location.
                </p>
              </div>
            </div>
          )}

          {stepIdx === 4 && form.inventoryFamily === 'stay' && (
            <div id="supplier-listing-field-stay-price">
              <StayOptionsStep
                title={form.title}
                currency={listingCurrency}
                propertyType={form.stayPropertyType}
                options={
                  form.stayOptions.length > 0
                    ? form.stayOptions
                    : ensureStayOptions({
                        title: form.title,
                        propertyType: form.stayPropertyType,
                        maxGuests: Number.parseInt(form.stayMaxGuests, 10),
                        bedrooms: Number.parseInt(form.stayBedrooms, 10),
                        bathrooms: Number.parseFloat(form.stayBathrooms),
                        beds: Number.parseInt(form.stayBeds, 10),
                        bedMix: form.stayBedMix,
                        nightlyPrice: Number.parseFloat(form.stayNightly),
                        cleaningFee: Number.parseFloat(form.stayCleaningFee),
                        minNights: Number.parseInt(form.stayMinNights, 10),
                        availabilityMode: form.stayAvailabilityMode,
                        seasons: form.staySeasons,
                        units: form.stayUnits,
                      })
                }
                persistLabel={persistLabel}
                onChange={(stayOptions) =>
                  setForm((f) => {
                    const projected = projectStayOptions(stayOptions, f.stayPropertyType);
                    return {
                      ...f,
                      stayOptions,
                      ...projected,
                      stayCheckIn: projected.stayCheckIn === null ? f.stayCheckIn : projected.stayCheckIn,
                      stayCheckOut: projected.stayCheckOut === null ? f.stayCheckOut : projected.stayCheckOut,
                    };
                  })
                }
              />
            </div>
          )}
          {stepIdx === 3 && form.inventoryFamily === 'stay' && (
            <div className="space-y-8">
              <section id="supplier-listing-field-stay-amenities" className="space-y-4" aria-labelledby="stay-amenities-heading">
                <div>
                  <h4 id="stay-amenities-heading" className="text-lg font-semibold tracking-tight text-[#111827]">Amenities & facilities</h4>
                  <p className="mt-1 max-w-xl text-sm text-ink-muted">Guests see only what you select. House rules stay on Policies.</p>
                </div>
                <StayAmenityPicker
                  selected={stayAmenityDisplayList(stayAmenityTokens(form.stayAmenities))}
                  onChange={(next) => setForm((f) => ({ ...f, stayAmenities: next.join(', ') }))}
                />
              </section>
            </div>
          )}
          {stepIdx === 6 && form.inventoryFamily === 'stay' && (
            <div className="tv-step mx-auto max-w-3xl space-y-6">
              <section className="rounded-xl bg-white p-4 ring-1 ring-[#E6EAF0] sm:p-5">
                <h4 className="text-base font-semibold text-ink">Arrival method</h4>
                <p className="mt-1 text-sm text-ink-muted">Guests see the method. Door codes and the street address stay private.</p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {STAY_ARRIVAL_METHODS.map(([value, label]) => {
                    const on = form.stayArrivalMethod === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setForm((f) => ({ ...f, stayArrivalMethod: value }))}
                        className={`min-h-11 rounded-xl px-3 py-3 text-left text-sm font-semibold transition-colors duration-150 ${
                          on ? 'bg-[#F4F8FC] text-[#0B397E] ring-2 ring-[#0B397E]' : 'text-ink ring-1 ring-[#E6EAF0] hover:bg-[#F7F8FA]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {form.stayArrivalMethod ? (
                  <p className="mt-3 text-sm leading-relaxed text-ink-muted">{stayArrivalMethodHint(form.stayArrivalMethod)}</p>
                ) : null}
              </section>
              <section className="rounded-xl bg-white p-4 ring-1 ring-[#E6EAF0] sm:p-5">
                <h4 className="text-base font-semibold text-ink">What guests can know beforehand</h4>
                <p className="mt-1 text-sm text-ink-muted">
                  A short public note, such as where to park. Put the access code in the private arrival address on Policies. Confirmed guests see that address in My bookings after payment.
                </p>
                <textarea
                  value={form.stayArrivalNote}
                  maxLength={160}
                  onChange={(e) => setForm((f) => ({ ...f, stayArrivalNote: e.target.value.slice(0, 160) }))}
                  className="tv-input mt-3 min-h-[5rem] w-full font-normal"
                  placeholder="Park in the marked bay. The building entrance faces the courtyard."
                />
                <p className="mt-1 text-xs tabular-nums text-ink-muted">{form.stayArrivalNote.length} / 160</p>
              </section>
            </div>
          )}
          {stepIdx === 7 && form.inventoryFamily === 'stay' && (
            <div className="space-y-8">
              <section className="space-y-3" aria-labelledby="stay-cancel-heading">
                <h4 id="stay-cancel-heading" className="text-sm font-semibold text-[#111827]">
                  Cancellation
                </h4>
                <p className="max-w-xl text-sm leading-relaxed text-ink-muted">
                  Guests see this policy before they book. It is frozen on each reservation so later edits do not change existing bookings.
                </p>
                <fieldset className="space-y-2">
                  <legend className="sr-only">Cancellation policy</legend>
                  {STAY_CANCELLATION_PRESETS.map((preset) => (
                    <label
                      key={preset}
                      className="flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 ring-1 ring-[#E6EAF0] has-[:checked]:ring-finland/40 has-[:checked]:bg-finland/[0.04]"
                    >
                      <input
                        type="radio"
                        name="stay-cancellation-preset"
                        className="mt-1"
                        checked={form.stayCancellationPreset === preset}
                        onChange={() =>
                          setForm((f) => ({
                            ...f,
                            stayCancellationPreset: preset,
                          }))
                        }
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-ink">
                          {stayCancellationPresetLabel(preset)}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">
                          {stayGuestCancellationPolicyText(preset)}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              </section>
              <section className="space-y-3 border-t border-[#E6EAF0] pt-6" aria-labelledby="stay-address-heading">
                <div>
                  <h4 id="stay-address-heading" className="text-sm font-semibold text-[#111827]">
                    Arrival address
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    Booked guests see this in My bookings after payment. It is not shown on the public listing.
                  </p>
                </div>
                <label className="block text-sm font-semibold text-ink" htmlFor="stay-check-in-address">
                  Street and arrival notes
                  <textarea
                    id="stay-check-in-address"
                    value={form.stayCheckInAddress}
                    onChange={(e) => {
                      const stayCheckInAddress = e.target.value.slice(0, 400);
                      setForm((f) => ({
                        ...f,
                        stayCheckInAddress,
                      }));
                    }}
                    className="tv-input mt-1 min-h-[4.5rem] w-full resize-y font-normal"
                    placeholder="Street, building, and how to arrive"
                    maxLength={400}
                  />
                </label>
              </section>
              <section className="space-y-5 border-t border-[#E6EAF0] pt-6" aria-labelledby="stay-rules-heading">
                <div>
                  <h4 id="stay-rules-heading" className="text-lg font-semibold tracking-tight text-[#111827]">
                    House rules
                  </h4>
                  <p className="mt-1 max-w-xl text-sm leading-relaxed text-ink-muted">
                    Guests read these before they book. They do not reject a checkout by themselves.
                  </p>
                </div>
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold text-ink">Quiet hours</legend>
                  <p className="mb-2 text-xs text-ink-muted">Optional. A period can cross midnight, such as 22:00 to 08:00.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-semibold text-ink">
                      Starts
                      <select className="tv-input mt-1 w-full font-normal" value={form.stayQuietStart} onChange={(e) => setForm((f) => ({ ...f, stayQuietStart: e.target.value }))}>
                        <option value="">No start</option>
                        {Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 === 0 ? '00' : '30'}`).map((time) => (
                          <option key={time} value={time}>{time}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-semibold text-ink">
                      Ends
                      <select className="tv-input mt-1 w-full font-normal" value={form.stayQuietEnd} onChange={(e) => setForm((f) => ({ ...f, stayQuietEnd: e.target.value }))}>
                        <option value="">No end</option>
                        {Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 === 0 ? '00' : '30'}`).map((time) => (
                          <option key={`end-${time}`} value={time}>{time}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {form.stayQuietStart && form.stayQuietEnd && form.stayQuietStart === form.stayQuietEnd ? (
                    <p className="mt-2 text-[12.5px] font-medium text-red-700">Choose two different times, or leave both empty.</p>
                  ) : null}
                </fieldset>
                {(
                  [
                    {
                      id: 'stay-pets',
                      label: 'Pets',
                      value: form.stayPets,
                      options: [
                        ['allowed', 'Allowed'],
                        ['not_allowed', 'Not allowed'],
                        ['approval', 'Ask first'],
                      ] as const,
                      apply: (stayPets: ListingFormState['stayPets']) => setForm((f) => ({ ...f, stayPets })),
                    },
                    {
                      id: 'stay-smoking',
                      label: 'Smoking',
                      value: form.staySmoking,
                      options: [
                        ['allowed', 'Allowed'],
                        ['not_allowed', 'Not allowed'],
                      ] as const,
                      apply: (staySmoking: ListingFormState['staySmoking']) => setForm((f) => ({ ...f, staySmoking })),
                    },
                    {
                      id: 'stay-parties',
                      label: 'Parties and events',
                      value: form.stayParties,
                      options: [
                        ['allowed', 'Allowed'],
                        ['not_allowed', 'Not allowed'],
                      ] as const,
                      apply: (stayParties: ListingFormState['stayParties']) => setForm((f) => ({ ...f, stayParties })),
                    },
                    {
                      id: 'stay-children',
                      label: 'Children and infants',
                      value: form.stayChildren,
                      options: [
                        ['welcome', 'Welcome'],
                        ['not_suitable', 'Not suitable'],
                      ] as const,
                      apply: (stayChildren: ListingFormState['stayChildren']) => setForm((f) => ({ ...f, stayChildren })),
                    },
                  ] as const
                ).map((row) => (
                  <fieldset key={row.id}>
                    <legend className="mb-2 text-sm font-semibold text-ink">{row.label}</legend>
                    <div className="flex flex-wrap gap-2">
                      {row.options.map(([value, label]) => {
                        const on = row.value === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={on}
                            onClick={() => row.apply(value as never)}
                            className={`lux-flat rounded-full px-3 py-1.5 text-sm transition-colors duration-150 ${
                              on
                                ? 'bg-[#F4F8FC] font-semibold text-[#0B397E] ring-2 ring-[#0B397E]'
                                : 'text-ink-muted ring-1 ring-[#E6EAF0] hover:text-ink'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
                <label id="supplier-listing-field-stay-rules" className="block text-sm font-semibold text-ink">
                  Additional house rules
                  <textarea
                    value={form.stayHouseRules}
                    onChange={(e) =>
                      setForm((f) => {
                        const limit = Math.max(500, f.stayHouseRules.length);
                        return { ...f, stayHouseRules: e.target.value.slice(0, limit) };
                      })
                    }
                    className="tv-input mt-1 w-full min-h-[5rem] font-normal"
                    placeholder="Property-specific instructions guests should know"
                    maxLength={Math.max(500, form.stayHouseRules.length)}
                  />
                  <span className="mt-1 block text-xs font-normal tabular-nums text-ink-muted">
                    {form.stayHouseRules.length} / 500
                    {form.stayHouseRules.length > 500 ? ' · shorten this when you edit' : ''}
                  </span>
                </label>
              </section>
            </div>
          )}

          {false && tourScreenId === 'guest-prep' && (
            <ListingInformationStage
              form={{
                experienceKind: form.experienceKind,
                knowBeforeYouGo: form.knowBeforeYouGo,
                whatToBring: form.whatToBring,
                whatToBringIds: form.whatToBringIds,
                requirementsNotes: form.requirementsNotes,
                notSuitableForIds: form.notSuitableForIds,
                accessibilitySummary: form.accessibilitySummary,
                accessibilityFeatureIds: form.accessibilityFeatureIds,
                additionalInfo: form.additionalInfo,
                additionalLanguages: form.additionalLanguages,
                bookingContactPhoneE164: form.bookingContactPhoneE164,
              }}
              onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
              sceneIndex={infoSceneIdx}
              direction={infoSceneDirection}
              farthestReached={infoFarthest}
              allowDirectSceneAccess={Boolean(editingId)}
              onSelectScene={(index) =>
                setInfoSceneIdxPersisted(index, index >= infoSceneIdx ? 'forward' : 'back')
              }
            />
          )}

          {tourScreenId === 'options' && (() => {
            const optionsList = materializedBookingOptions(form.bookingOptions);
            const hasOptions = optionsList.length > 0;
            return (
            <div id="supplier-listing-field-options" className="space-y-4 transition-all duration-300 ease-out opacity-100 translate-y-0">
              <div>
                <h3 className="text-[1.25rem] font-semibold tracking-tight text-ink sm:text-[1.35rem]">
                  Options
                </h3>
                {hasOptions ? (
                  <p className="mt-0.5 text-[13px] text-ink-muted">
                    Ways travelers can book this experience.
                  </p>
                ) : null}
              </div>

              {hasOptions ? (
                <>
                  <div className="space-y-2">
                    {optionsList.map((opt) => {
                      const messages = optionValidationMessages(
                        opt,
                        undefined,
                        normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart)
                      );
                      const status = tourOptionReadiness(opt, messages);
                      const pendingDelete = optionPendingDeleteId === opt.id;
                      const card = tourOptionCardModel(opt, (n) => formatMoney(n, listingCurrency));
                      const notice =
                        pendingDelete && editingId
                          ? removeBookingOptionOccupancyNotice(
                              occupyingGuestsForBookingOption({
                                bookings: listingOccupancyBookings,
                                listingId: editingId,
                                optionId: opt.id,
                              })
                            )
                          : null;
                      return (
                        <TourOptionCard
                          key={opt.id}
                          name={opt.name.trim()}
                          readiness={status}
                          model={card}
                          pendingDelete={pendingDelete}
                          deleteNotice={
                            notice ? (
                              <p className="text-[12.5px] leading-snug text-ink" role="status">
                                {notice}
                              </p>
                            ) : null
                          }
                          onPrimary={() => {
                            if (card.cta.kind === 'add_schedule') {
                              openOptionModalEdit(opt.id, {
                                sceneIndex: card.cta.sceneIndex,
                                action: { kind: 'add_schedule' },
                              });
                            } else if (card.cta.kind === 'finish_schedule') {
                              openOptionModalEdit(opt.id, {
                                sceneIndex: card.cta.sceneIndex,
                                action: { kind: 'edit_schedule', scheduleId: card.cta.scheduleId },
                              });
                            } else if (card.cta.kind === 'manage_schedules') {
                              openOptionModalEdit(opt.id, { sceneIndex: card.cta.sceneIndex });
                            } else if (card.cta.kind === 'continue_setup') {
                              openOptionModalEdit(opt.id, { sceneIndex: card.cta.sceneIndex });
                            }
                          }}
                          onEdit={() => openOptionModalEdit(opt.id)}
                          onDuplicate={() => duplicateOption(opt.id)}
                          onRequestDelete={() => setOptionPendingDeleteId(opt.id)}
                          onCancelDelete={() => setOptionPendingDeleteId(null)}
                          onConfirmDelete={() => {
                            if (editingId && listingOccupancyReady) {
                              const sold = occupyingGuestsForBookingOption({
                                bookings: listingOccupancyBookings,
                                listingId: editingId,
                                optionId: opt.id,
                              });
                              if (sold >= 1) {
                                feedback.error(
                                  removeBookingOptionOccupancyNotice(sold) ??
                                    'This option still has booked guests and cannot be deleted.'
                                );
                                setOptionPendingDeleteId(null);
                                return;
                              }
                            }
                            removeBookingOption(opt.id);
                          }}
                        />
                      );
                    })}
                  </div>
                  <div
                    {...(!optionModalOpen ? { id: 'supplier-listing-field-price' } : {})}
                    className="pt-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => openOptionModalCreate()}
                      className="lux-flat inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-[13px] font-semibold text-finland hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-finland/30"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Add option
                    </button>
                  </div>
                </>
              ) : (
                <div
                  {...(!optionModalOpen ? { id: 'supplier-listing-field-price' } : {})}
                  className="lc-options-empty relative overflow-hidden rounded-2xl border border-[var(--lc-line,#E5E7EB)] bg-[linear-gradient(165deg,#ffffff_0%,#f7f8fa_55%,#f3f5f8_100%)] px-6 py-14 sm:px-10 sm:py-16"
                >
                  <div
                    className="pointer-events-none absolute inset-0 opacity-[0.45]"
                    aria-hidden
                    style={{
                      backgroundImage:
                        'radial-gradient(circle at 18% 22%, rgba(7,59,131,0.07), transparent 42%), radial-gradient(circle at 82% 78%, rgba(7,59,131,0.05), transparent 40%)',
                    }}
                  />
                  <div className="relative mx-auto flex max-w-sm flex-col items-center text-center">
                    <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--lc-line,#E5E7EB)] bg-white shadow-[0_1px_2px_rgba(23,25,29,0.04)]">
                      <Plus className="h-6 w-6 text-finland" strokeWidth={2.25} aria-hidden />
                    </div>
                    <p className="text-[1.05rem] font-semibold tracking-tight text-ink">
                      Add your first option
                    </p>
                    <button
                      type="button"
                      onClick={() => openOptionModalCreate()}
                      className="tv-btn-primary mt-6 !min-h-11 !px-6"
                    >
                      Add option
                    </button>
                  </div>
                </div>
              )}
            </div>
            );
          })()}

          {tourScreenId === 'photos' && (() => {
            const photoCount = orderedPhotoUrls(normalizePhotoSlots(form.photoSlots)).length;
            const photosPublishReady = listingPhotosReadyToPublish(form);
            return (
                <div id="supplier-listing-field-photos" className="space-y-2.5">
                <div>
                  {isStayForm ? (
                    <div className="mb-3 flex items-center gap-2 text-sm">
                      <button type="button" className={`min-h-11 rounded-full px-3 ${stayPhotoStage === 0 ? 'bg-[#F4F8FC] font-semibold text-[#0B397E] ring-1 ring-[#0B397E]' : 'text-ink-muted'}`} onClick={() => setStayPhotoStage(0)}>1 · Main photos</button>
                      <span className="text-ink-muted" aria-hidden>→</span>
                      <button type="button" className={`min-h-11 rounded-full px-3 ${stayPhotoStage === 1 ? 'bg-[#F4F8FC] font-semibold text-[#0B397E] ring-1 ring-[#0B397E]' : 'text-ink-muted'}`} onClick={() => setStayPhotoStage(1)}>2 · Bedroom photos</button>
                    </div>
                  ) : null}
                  <h3 className="font-sans text-2xl font-bold tracking-tight text-[#111827] sm:text-[1.75rem]">{isStayForm && stayPhotoStage === 1 ? 'Bedroom photos' : 'Photos'}</h3>
                  <p className="mt-1 text-sm text-ink-muted">
                    {isStayForm
                      ? stayPhotoStage === 1
                        ? 'Attach photos to the sleeping areas you already created. The same file is not uploaded twice.'
                        : 'Upload photos, then drag to organize the gallery. The first photo is the cover.'
                      : 'First photo is the cover travelers see in search.'}
                  </p>
                </div>
                {isStayForm && stayPhotoStage === 1 ? (
                  <div className="tv-step">
                    <StayBedroomPhotos
                      options={form.stayOptions}
                      galleryUrls={orderedPhotoUrls(normalizePhotoSlots(form.photoSlots))}
                      userId={user?.id}
                      uploadsEnabled={isSupabaseConfigured() && !!user?.id}
                      onChange={(stayOptions) => setForm((current) => ({ ...current, stayOptions }))}
                    />
                  </div>
                ) : null}
                {!(isStayForm && stayPhotoStage === 1) ? (
                <div className="tv-step">
                <ListingImageFields
                  photoSlots={form.photoSlots}
                  photoSlotLabels={form.photoSlotLabels}
                  photoOriginalUrls={form.photoOriginalUrls}
                  photoCropSettings={form.photoCropSettings}
                  onPhotosChange={({ slots, labels, originals, crops }) =>
                    setForm((f) => ({
                      ...f,
                      photoSlots: slots,
                      photoSlotLabels: labels,
                      photoOriginalUrls: originals,
                      photoCropSettings: crops,
                    }))
                  }
                  userId={user?.id}
                  uploadsEnabled={isSupabaseConfigured() && !!user?.id}
                />
                </div>
                ) : null}
                {!photosPublishReady && photoCount >= 1 ? (
                  <p className="text-[12.5px] text-amber-900">
                    {photoCount < LISTING_PHOTO_MIN
                      ? sessionOpenedAsCreateRef.current
                        ? `Add ${LISTING_PHOTO_MIN - photoCount} more to continue (${LISTING_PHOTO_MIN}–${LISTING_PHOTO_MAX} for publish).`
                        : `Drafts can save with fewer photos. Add ${LISTING_PHOTO_MIN - photoCount} more before publish.`
                      : 'Replace the placeholder cover photo before publishing.'}
                  </p>
                ) : null}
              {form.status === 'published' && editingId && !publishChecklistDismissed && publishChecklistKey && (
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-ink">After publishing — quick checks</p>
                    <button
                      type="button"
                      className="shrink-0 text-xs font-medium text-finland hover:underline"
                      onClick={() => {
                        sessionStorage.setItem(publishChecklistKey, '1');
                        setPublishChecklistDismissed(true);
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                  <ul className="mt-2 list-disc list-inside space-y-1 text-sm text-ink-muted">
                    <li>Open this listing on your phone and scroll the photos and description.</li>
                    {isStayForm ? (
                      <li>Confirm the arrival address is the one booked guests should receive after payment.</li>
                    ) : (
                      <>
                        <li>Confirm meeting or pickup details match what you tell guests in messages.</li>
                        <li>If you use per-date capacity, keep future dates updated so bookings stay accurate.</li>
                      </>
                    )}
                  </ul>
                </div>
              )}
            </div>
            );
          })()}

          {tourScreenId === 'preview' && (() => {
            const listingReady = publishBlockersPreview.length === 0;
            const truth = listingPublishTruth({
              listingReady,
              accountEligible: canPostNewListing,
              listingMissing: publishBlockersPreview[0] ?? null,
              accountReason: publishAccountBlockedReason,
            });
            const previewListing = buildListingFromForm(form, editingId ?? undefined);
            return (
              <ListingPreviewPublishStage
                preview={(viewport) => <TourTravelerPreview listing={previewListing} viewport={viewport} />}
                stages={tourPreviewStageRows(tourOnboardingCheck)}
                truth={truth}
                publishBlockers={publishBlockersPreview}
                listingPublished={form.status === 'published'}
                publishOutcome={publishOutcome}
                settingsHref={`${PARTNER_APP_BASE}/business-profile`}
                liveListingHref={
                  form.status === 'published' && editingId
                    ? publicListingProductUrl(editingId, 'tour')
                    : null
                }
                onEditStage={(stageId) => {
                  setTourReturnStage(tourStage);
                  rememberTourStage(tourScreenIndex(stageId), 'back');
                }}
                onBackToListings={() => finishCloseEditor({ animated: true })}
              />
            );
          })()}
          </div>
            }
          />
          </Suspense>
          )}
        </ListingCreationWorkspace>
        {tourOptionGuided && optionModalDraft ? (
          <TourOptionWorkspace
            modeTitle={
              optionSessionOpenedAsCreateRef.current || !optionModalEditingId
                ? 'Create option'
                : 'Edit option'
            }
            optionName={optionModalDraft.name}
            listingTitle={form.title}
            persistLabel={persistLabel}
            continueHint={optionContinueHint}
            continueLabel={
              optionSceneIdx < TOUR_OPTION_SCENE_COUNT - 1 ? 'Continue' : 'Finish option'
            }
            continueDisabled={
              draftCloseBusy ||
              submitting ||
              (optionSceneIdx === 0 &&
                optionSetupPart === 1 &&
                optionModalDraft.startMode !== 'fixed' &&
                optionModalDraft.startMode !== 'flexible') ||
              (optionSceneIdx === 0 &&
                optionSetupPart === 2 &&
                optionModalDraft.chargeModel !== 'per_person' &&
                optionModalDraft.chargeModel !== 'flat_group') ||
              (optionSceneIdx === 1 &&
                optionMeetingPart === 1 &&
                optionModalDraft.fulfillment === 'pickup' &&
                (!optionModalDraft.pickupPlaceId ||
                  optionModalDraft.pickupCenterLat == null ||
                  optionModalDraft.pickupCenterLng == null ||
                  optionModalDraft.pickupRadiusKm == null ||
                  optionModalDraft.pickupRadiusKm < 1 ||
                  optionModalDraft.pickupRadiusKm > 150)) ||
              (optionSceneIdx === 2 &&
                !canContinueTourOptionScene({
                  sceneIndex: 2,
                  option: optionModalDraft,
                  ending: optionEnding,
                })) ||
              (optionSceneIdx === TOUR_OPTION_SCENE_COUNT - 1 &&
                !canContinueTourOptionScene({
                  sceneIndex: optionSceneIdx,
                  option: optionModalDraft,
                  ending: optionEnding,
                }))
            }
            saveDraftDisabled={draftCloseBusy || submitting}
            navItems={tourOptionContextNavItems(optionSceneIdx, {
              isNewOption: optionSessionOpenedAsCreateRef.current,
              option: optionModalDraft,
              ending: optionEnding,
            })}
            onSelectNavId={(id) => {
              const index = TOUR_OPTION_SCENES.findIndex((s) => s.id === id);
              if (index < 0) return;
              if (index === 0) {
                setOptionSetupPart(0);
                writeOptionSetupPart(0);
              }
              if (index === 1) {
                setOptionMeetingPart(0);
                writeOptionMeetingPart(0);
              }
              if (index === 2) {
                setOptionPricingPart(0);
                writeOptionPricingPart(0);
              }
              setOptionSceneIdxPersisted(index, index >= optionSceneIdx ? 'forward' : 'back');
            }}
            onBackToOptions={saveOptionAsDraft}
            onPreviousScene={
              optionSceneIdx > 0 || optionSetupPart > 0 || optionMeetingPart > 0
                ? () => {
                    if (optionSceneIdx === 0 && optionSetupPart === 2) {
                      setOptionSetupPart(1);
                      writeOptionSetupPart(1);
                      setOptionSceneDirection('back');
                      setOptionAttempted(false);
                      setOptionLockHint(null);
                      return;
                    }
                    if (optionSceneIdx === 0 && optionSetupPart === 1) {
                      setOptionSetupPart(0);
                      writeOptionSetupPart(0);
                      setOptionSceneDirection('back');
                      setOptionAttempted(false);
                      setOptionLockHint(null);
                      return;
                    }
                    if (optionSceneIdx === 1 && optionMeetingPart > 0) {
                      const previousPart = (optionMeetingPart - 1) as 0 | 1 | 2 | 3;
                      setOptionMeetingPart(previousPart);
                      writeOptionMeetingPart(previousPart);
                      setOptionSceneDirection('back');
                      setOptionAttempted(false);
                      setOptionLockHint(null);
                      return;
                    }
                    if (optionSceneIdx === 1) {
                      setOptionSetupPart(2);
                      writeOptionSetupPart(2);
                    }
                    if (optionSceneIdx === 2 && optionModalDraft) {
                      const lastPart = lastTourOptionMeetingPart(optionModalDraft);
                      setOptionMeetingPart(lastPart);
                      writeOptionMeetingPart(lastPart);
                    }
                    setOptionSceneIdxPersisted(previousTourOptionScene(optionSceneIdx), 'back');
                  }
                : null
            }
            onClose={saveOptionAsDraft}
            onSaveDraft={saveOptionAsDraft}
            onContinue={() => {
              if (optionSceneIdx < TOUR_OPTION_SCENE_COUNT - 1) {
                advanceOptionScene();
                return;
              }
              saveOptionModal();
            }}
          >
            {optionLockHint ? (
              <p className="mb-2 text-[12px] leading-snug text-ink-muted" role="status">
                {optionLockHint}
              </p>
            ) : null}
            {optionModalErrors.length > 0 ? (
              <p className="mb-2 text-[12px] leading-snug text-amber-900" role="alert">
                {optionModalErrors[0]}
                {optionModalErrors.length > 1
                  ? ` (+${optionModalErrors.length - 1} more)`
                  : ''}
              </p>
            ) : null}
            <TourOptionGuidedScenes
              option={optionModalDraft}
              sceneIndex={optionSceneIdx}
              setupPart={optionSetupPart}
              meetingPart={optionMeetingPart}
              pricingPart={optionPricingPart}
              direction={optionSceneDirection}
              currencyLabel={listingCurrency}
              hasEndingDate={optionModalHasEndingDate}
              onHasEndingDateChange={setOptionModalHasEndingDate}
              onSelectScene={(index) => {
                setOptionSceneIdxPersisted(index, index >= optionSceneIdx ? 'forward' : 'back');
              }}
              canSelectScene={(index) =>
                canVisitTourOptionScene({
                  targetIndex: index,
                  isNewOption: optionSessionOpenedAsCreateRef.current,
                  option: optionModalDraft,
                  ending: optionEnding,
                })
              }
              onChange={patchOptionDraft}
              onChargeModelRequest={requestChargeModelChange}
              formatAmount={(n) => formatMoney(n, listingCurrency)}
              priceSummary={summarizeOptionPricing(optionModalDraft, (n) =>
                formatMoney(n, listingCurrency)
              )}
              validationMessages={optionValidationMessages(
                optionModalDraft,
                optionModalHasEndingDate,
                normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart)
              )}
              attempted={optionAttempted}
              onAddSchedule={openScheduleCreate}
              onEditSchedule={openScheduleEdit}
              onDuplicateSchedule={duplicateSchedule}
              onDeleteSchedule={deleteSchedule}
              pendingScheduleDeleteId={pendingScheduleDeleteId}
              onCancelScheduleDelete={() => setPendingScheduleDeleteId(null)}
              occupancyNoticeForSchedule={occupancyNoticeForSchedule}
              listingPublished={form.status === 'published'}
              listingDepartureTimezone={form.departureTimezone || TRAVERION_DEPARTURE_TIMEZONE}
              listingCutoffHours={normalizeBookingCutoffHours(form.bookingCutoffHoursBeforeStart)}
              listingDuration={form.duration}
              listingDescription={form.description}
              timezoneAutoDetected={!form.departureTimezoneManual}
              timezoneDetectedLabel={
                form.country.trim() || form.city.trim()
                  ? [form.city.trim(), form.country.trim()].filter(Boolean).join(', ')
                  : null
              }
              tourDestination={verifiedDestination({
                placeId: form.destinationPlaceId,
                city: form.city,
                country: form.country,
                countryCode: form.destinationCountryCode,
                lat: form.destinationLat,
                lng: form.destinationLng,
              })}
              onListingDepartureTimezoneChange={(departureTimezone) => {
                const next = resolveDepartureTimezone(departureTimezone);
                const current = resolveDepartureTimezone(
                  form.departureTimezone || TRAVERION_DEPARTURE_TIMEZONE
                );
                if (next === current) return;
                const hasSchedules = form.bookingOptions.some(
                  (o) => (o.schedules?.length ?? 0) > 0 || listingOptionHasSchedules(o)
                );
                const hasBookings = listingOccupancyBookings.length > 0;
                void (async () => {
                  if (hasSchedules || hasBookings) {
                    const ok = await askConfirm({
                      title: 'Change the listing timezone?',
                      description:
                        'This timezone is shared by all options and schedules. Existing bookings keep the departure date, time, and timezone saved at purchase. Future departures will use the new timezone.',
                      confirmLabel: 'Change timezone',
                      destructive: true,
                    });
                    if (!ok) return;
                  }
                  setForm((f) => ({
                    ...f,
                    departureTimezone: next,
                    departureTimezoneManual: true,
                  }));
                })();
              }}
            />
          </TourOptionWorkspace>
        ) : null}
        {pendingChargeModel && optionModalDraft ? (
          <ChargeModelChangeModal
            open
            title={
              chargeModelChangeBlocked
                ? 'Pricing model cannot change'
                : chargeModelChangeConfirmCopy({
                    from: optionChargeModel(optionModalDraft) ?? 'per_person',
                    to: pendingChargeModel,
                    scheduleCount: optionModalDraft.schedules?.length ?? 0,
                  }).title
            }
            description={
              chargeModelChangeBlocked
                ? CHARGE_MODEL_CHANGE_BLOCKED_COPY
                : chargeModelChangeConfirmCopy({
                    from: optionChargeModel(optionModalDraft) ?? 'per_person',
                    to: pendingChargeModel,
                    scheduleCount: optionModalDraft.schedules?.length ?? 0,
                  }).description
            }
            confirmLabel="Change pricing model"
            busy={chargeModelChangeBusy}
            error={chargeModelChangeBlocked ? null : chargeModelChangeError}
            blocked={chargeModelChangeBlocked}
            onCancel={cancelChargeModelChange}
            onConfirm={confirmChargeModelChange}
            onDuplicate={() => {
              const source = optionModalDraft;
              const nextModel = pendingChargeModel;
              persistOptionDraftToForm(source);
              cancelChargeModelChange();
              if (!nextModel) return;
              setForm((f) => ({
                ...f,
                bookingOptions: [
                  ...f.bookingOptions,
                  duplicateOptionForAlternateChargeModel(source, newBookingOptionId(), nextModel),
                ],
              }));
            }}
          />
        ) : null}
        {scheduleDraft && optionModalDraft ? (
          <>
            <TourScheduleWorkspace
              option={optionModalDraft}
              schedule={scheduleDraft}
              sceneIndex={scheduleSceneIdx}
              whenPart={scheduleWhenPart}
              isNewSchedule={scheduleSessionOpenedAsCreateRef.current}
              listingTitle={form.title}
              leaveOpen={scheduleLeaveOpen}
              onKeepEditing={() => setScheduleLeaveOpen(false)}
              onLeave={() => closeScheduleWorkspace(true)}
              persistLabel={scheduleIsDirty() ? 'Unsaved changes' : schedulePersistLabel}
              currencyLabel={listingCurrency}
              formatAmount={(n) => formatMoney(n, listingCurrency)}
              hasEndingDate={scheduleHasEndingDate}
              saveError={scheduleSaveError}
              attempted={scheduleAttempted}
              continueHint={scheduleContinueHint}
              onHasEndingDateChange={setScheduleHasEndingDate}
              onChange={patchScheduleDraft}
              onSelectScene={setScheduleSceneIdxPersisted}
              onSelectWhenPart={setScheduleWhenPart}
              onBack={() => {
                if (scheduleSceneIdx === 0 && scheduleWhenPart === 1) {
                  setScheduleWhenPart(0);
                  return;
                }
                if (scheduleSceneIdx > 0) {
                  const previous = previousTourScheduleScene(scheduleSceneIdx);
                  setScheduleSceneIdx(previous);
                  if (previous === 0) setScheduleWhenPart(1);
                  return;
                }
                closeScheduleWorkspace();
              }}
              onCancel={() => closeScheduleWorkspace()}
              onSaveDraft={saveScheduleAsDraft}
              onContinue={advanceScheduleScene}
              onSaveReady={saveScheduleReady}
              departureTimezone={form.departureTimezone}
              commissionBps={listingCommissionBps}
            />
          </>
        ) : null}
        {leaveConfirmOpen ? (
          <div className="absolute inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4">
            <div
              ref={leaveDialogRef}
              className="w-full max-w-sm rounded-[var(--partner-radius,0.5rem)] bg-white px-4 py-4 shadow-xl ring-1 ring-black/[0.1]"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="listing-leave-title"
              aria-describedby="listing-leave-desc"
            >
              <p id="listing-leave-title" className="text-[15px] font-semibold tracking-tight text-ink">
                Save changes before leaving?
              </p>
              <p id="listing-leave-desc" className="mt-1.5 text-[13px] text-ink-muted leading-snug">
                You have unsaved changes to this experience.
              </p>
              {draftCloseError ? (
                <p className="mt-3 text-sm text-red-800" role="alert">
                  {draftCloseError}
                </p>
              ) : null}
              <div className="mt-5 flex flex-col gap-2">
                {form.status === 'published' ? (
                  <button
                    type="button"
                    className="tv-btn-primary !min-h-11 w-full"
                    disabled={draftCloseBusy || submitting}
                    onClick={() => void leaveAndSavePublished()}
                  >
                    {draftCloseBusy ? 'Saving…' : 'Save & exit'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="tv-btn-primary !min-h-11 w-full"
                    disabled={draftCloseBusy || submitting}
                    onClick={() => void leaveAndSaveDraft()}
                  >
                    {draftCloseBusy ? 'Saving…' : 'Save & exit'}
                  </button>
                )}
                <button
                  type="button"
                  className="tv-btn-secondary !min-h-11 w-full"
                  disabled={draftCloseBusy || submitting}
                  onClick={leaveWithoutSaving}
                >
                  Leave without saving
                </button>
                <button
                  type="button"
                  className="tv-btn-ghost !min-h-11 w-full"
                  disabled={draftCloseBusy || submitting}
                  onClick={() => {
                    setDraftCloseError(null);
                    setLeaveConfirmOpen(false);
                  }}
                >
                  Keep editing
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </form>
      {confirmDialog}
      </div>
    </div>
  );

  return createPortal(shell, document.body);
}
