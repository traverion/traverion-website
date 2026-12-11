import type { ReactNode } from 'react';

/** Small circular spinner. Motion stops when the user prefers reduced motion. */
export function Spinner() {
  return <span className="tv-spinner" aria-hidden />;
}

/**
 * Keeps the button label’s width while a request runs, and draws the spinner
 * in that same box so the button does not change size.
 */
export function ButtonBusy({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <span className={`tv-btn-busy${busy ? ' is-busy' : ''}`}>
      <span className="tv-btn-busy__text">{children}</span>
      {busy ? <Spinner /> : null}
    </span>
  );
}
