import type { ReactNode } from 'react';

/** Shared listing-creation column. Header, footer, and progress stay full width. */
export const LISTING_CREATION_COLUMN_MAX_PX = 700;
export const LISTING_CREATION_PREVIEW_COLUMN_MAX_PX = 1160;

export function ListingCreationColumn({
  children,
  className = '',
  wide = false,
}: {
  children: ReactNode;
  className?: string;
  wide?: boolean;
}) {
  return (
    <div
      className={`listing-creation-column mx-auto w-full text-left ${
        wide ? 'listing-creation-column--wide max-w-[1160px]' : 'max-w-[700px]'
      } ${className}`.trim()}
      data-listing-creation-column=""
      data-listing-creation-column-wide={wide ? '' : undefined}
    >
      {children}
    </div>
  );
}
