import { createPortal } from 'react-dom';

type Props = {
  open: boolean;
  onClose: () => void;
};

/** Backdrop for the mobile booking sheet. The booking panel itself stays mounted in the PDP aside. */
export default function TourBookingSheet({ open, onClose }: Props) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <button
      type="button"
      className="tv-tour-booking-sheet__backdrop lg:hidden"
      aria-label="Close booking"
      onClick={onClose}
    />,
    document.body
  );
}
