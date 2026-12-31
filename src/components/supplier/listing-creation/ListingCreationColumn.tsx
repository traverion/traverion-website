import type { ReactNode } from 'react';

/** Shared listing-creation column. Header, footer, and progress stay full width. */
export const LISTING_CREATION_COLUMN_MAX_PX = 700;
export const LISTING_CREATION_PREVIEW_COLUMN_MAX_PX = 1160;
export const LISTING_CREATION_ONBOARDING_COLUMN_MAX_PX = 1060;

export function ListingCreationColumn({
  children,
  className = '',
  wide = false,
  onboarding = false,
}: {
  children: ReactNode;
  className?: string;
  wide?: boolean;
  onboarding?: boolean;
}) {
  const widthClass = onboarding
    ? 'listing-creation-column--onboarding max-w-[1060px]'
    : wide
      ? 'listing-creation-column--wide max-w-[1160px]'
      : 'max-w-[700px]';
  return (
    <div
      className={`listing-creation-column mx-auto w-full text-left ${widthClass} ${className}`.trim()}
      data-listing-creation-column=""
      data-listing-creation-column-wide={wide && !onboarding ? '' : undefined}
      data-listing-creation-column-onboarding={onboarding ? '' : undefined}
    >
      {children}
    </div>
  );
}
