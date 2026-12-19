import type { ReactNode } from 'react';

/** Shared listing-creation column. Header, footer, and progress stay full width. */
export const LISTING_CREATION_COLUMN_MAX_PX = 700;

export function ListingCreationColumn({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`listing-creation-column mx-auto w-full max-w-[700px] text-left ${className}`.trim()}
      data-listing-creation-column=""
    >
      {children}
    </div>
  );
}
