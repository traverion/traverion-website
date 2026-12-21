import { useEffect, useRef } from 'react';
import { isTourOptionSceneSatisfied } from '../../../lib/listing-option-progression';
import { ListingCreationSceneFrame } from './ListingCreationSceneFrame';
import { TourOptionScheduleList } from './TourOptionScheduleList';
import BookingOptionEditor from '../BookingOptionEditor';
import {
  TOUR_OPTION_SCENE_COUNT,
  TOUR_OPTION_SCENES,
  type TourOptionSceneId,
} from '../../../lib/listing-option-scenes';
import type { ListingCreationSceneDirection } from '../../../lib/listing-creation-scenes';
import type { ListingBookingOption, ListingOptionSchedule } from '../../../types/listingExtras';
import type { VerifiedDestination } from '../../../lib/destination-place';

/** Short support under the scene question — keep empty when fields are self-explanatory. */
const SUPPORT: Record<TourOptionSceneId, string> = {
  setup: 'Setup · 1 of 2',
  meeting: '',
  pricing: '',
  availability: '',
  booking_settings: 'Shared across every option on this listing for timezone.',
};

export function TourOptionGuidedScenes({
  option,
  sceneIndex,
  setupPart = 0,
  meetingPart = 0,
  pricingPart = 0,
  direction,
  currencyLabel,
  hasEndingDate,
  onHasEndingDateChange,
  onSelectScene,
  canSelectScene,
  onChange,
  formatAmount,
  priceSummary: _priceSummary,
  validationMessages: _validationMessages,
  attempted,
  onAddSchedule,
  onEditSchedule,
  onDuplicateSchedule,
  onDeleteSchedule,
  pendingScheduleDeleteId,
  onCancelScheduleDelete,
  occupancyNoticeForSchedule,
  listingDepartureTimezone,
  onListingDepartureTimezoneChange,
  listingCutoffHours,
  listingDuration,
  listingDescription,
  timezoneAutoDetected,
  timezoneDetectedLabel,
  tourDestination = null,
}: {
  option: ListingBookingOption;
  sceneIndex: number;
  /** Setup only: 0 offering fields, 1 start time style. Sidebar stays on Setup. */
  setupPart?: 0 | 1;
  /** Meeting & Pickups only. Pickup uses 0–3; meeting point uses 0–2. */
  meetingPart?: 0 | 1 | 2 | 3;
  /** Pricing only: 0 charge method, 1 booking size, 2 departure capacity. Sidebar stays on Pricing. */
  pricingPart?: 0 | 1 | 2;
  direction: ListingCreationSceneDirection;
  currencyLabel: string;
  hasEndingDate: boolean;
  onHasEndingDateChange: (on: boolean) => void;
  onSelectScene: (index: number) => void;
  canSelectScene?: (index: number) => boolean;
  onChange: (patch: Partial<ListingBookingOption>) => void;
  formatAmount: (n: number) => string;
  priceSummary: string;
  validationMessages: string[];
  attempted?: boolean;
  onAddSchedule: () => void;
  onEditSchedule: (scheduleId: string) => void;
  onDuplicateSchedule: (scheduleId: string) => void;
  onDeleteSchedule: (scheduleId: string) => void;
  pendingScheduleDeleteId: string | null;
  onCancelScheduleDelete: () => void;
  occupancyNoticeForSchedule?: (schedule: ListingOptionSchedule) => string | null;
  listingDepartureTimezone?: string;
  onListingDepartureTimezoneChange?: (timezone: string) => void;
  /** Listing-level default cutoff hours (0 = book until departure). */
  listingCutoffHours?: number;
  listingDuration?: string;
  listingDescription?: string;
  timezoneAutoDetected?: boolean;
  timezoneDetectedLabel?: string | null;
  tourDestination?: VerifiedDestination | null;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const scene = TOUR_OPTION_SCENES[sceneIndex] ?? TOUR_OPTION_SCENES[0];
  const headingId = 'tour-option-scene-heading';

  const onStartStyle = scene.id === 'setup' && setupPart === 1;
  const pickupFlow = option.fulfillment === 'pickup';
  const meetingTotal = pickupFlow ? 4 : 3;
  const meetingQuestion =
    meetingPart === 1 && pickupFlow
      ? 'Where do you offer pickup?'
      : meetingPart === 1
        ? 'Where should guests meet you?'
        : meetingPart === 2 && pickupFlow
          ? 'When are guests picked up?'
          : meetingPart >= 2
            ? 'How do guests finish this option?'
            : scene.question;
  const meetingSupport =
    meetingPart === 1 && pickupFlow
      ? 'Choose a central location and define your pickup area.'
      : `Meeting & Pickups · ${meetingPart + 1} of ${meetingTotal}`;
  const onPricingBookingSize = scene.id === 'pricing' && pricingPart === 1;
  const onPricingDeparture = scene.id === 'pricing' && pricingPart === 2;
  const question = onStartStyle
    ? 'When does your experience start?'
    : scene.id === 'meeting'
      ? meetingQuestion
      : onPricingBookingSize
        ? 'How many guests can book together?'
        : onPricingDeparture
          ? 'How many guests can join each departure?'
          : scene.question;
  const support =
    scene.id === 'setup'
      ? onStartStyle
        ? 'Setup · 2 of 2'
        : 'Setup · 1 of 2'
      : scene.id === 'meeting'
        ? meetingSupport
        : scene.id === 'pricing'
          ? `Pricing · ${pricingPart + 1} of 3`
          : SUPPORT[scene.id];

  useEffect(() => {
    headingRef.current?.focus();
  }, [sceneIndex, setupPart, meetingPart, pricingPart]);

  return (
    <ListingCreationSceneFrame
      key={`${scene.id}-${setupPart}-${meetingPart}-${pricingPart}`}
      question={question}
      support={support}
      sceneIndex={sceneIndex}
      sceneTotal={TOUR_OPTION_SCENE_COUNT}
      sceneLabels={TOUR_OPTION_SCENES.map((item) => item.label)}
      sceneProgressAriaLabel="Option setup scenes"
      canSelectScene={canSelectScene}
      isSceneComplete={(index) =>
        isTourOptionSceneSatisfied(index, option, { hasEndingDate })
      }
      onSelectScene={onSelectScene}
      direction={direction}
      headingRef={headingRef}
      headingId={headingId}
      density="compact"
      hideProgress
    >
      {scene.id === 'availability' ? (
        <TourOptionScheduleList
          option={option}
          formatAmount={formatAmount}
          onAdd={onAddSchedule}
          onEdit={onEditSchedule}
          onDuplicate={onDuplicateSchedule}
          onDelete={onDeleteSchedule}
          pendingDeleteId={pendingScheduleDeleteId}
          onCancelDelete={onCancelScheduleDelete}
          occupancyNoticeForSchedule={occupancyNoticeForSchedule}
        />
      ) : scene.id === 'booking_settings' ? (
        <BookingOptionEditor
          option={option}
          currencyLabel={currencyLabel}
          hasEndingDate={hasEndingDate}
          onHasEndingDateChange={onHasEndingDateChange}
          onChange={onChange}
          activeSection="booking_window"
          attempted={attempted}
          listingDepartureTimezone={listingDepartureTimezone}
          onListingDepartureTimezoneChange={onListingDepartureTimezoneChange}
          listingCutoffHours={listingCutoffHours}
          listingDuration={listingDuration}
          listingDescription={listingDescription}
          timezoneAutoDetected={timezoneAutoDetected}
          timezoneDetectedLabel={timezoneDetectedLabel}
        />
      ) : (
        <BookingOptionEditor
          option={option}
          currencyLabel={currencyLabel}
          hasEndingDate={hasEndingDate}
          onHasEndingDateChange={onHasEndingDateChange}
          onChange={onChange}
          activeSection={
            onStartStyle
              ? 'start_style'
              : scene.id === 'setup' || scene.id === 'meeting' || scene.id === 'pricing'
                ? scene.id
                : 'setup'
          }
          attempted={attempted}
          listingDuration={listingDuration}
          listingDescription={listingDescription}
          tourDestination={tourDestination}
          meetingPart={scene.id === 'meeting' ? meetingPart : undefined}
          pricingPart={scene.id === 'pricing' ? pricingPart : undefined}
        />
      )}
    </ListingCreationSceneFrame>
  );
}
