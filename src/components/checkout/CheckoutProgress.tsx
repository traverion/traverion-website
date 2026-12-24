import { Check } from 'lucide-react';
import type { TourCheckoutVisibleStep } from '../../lib/tour-checkout-journey';

type Props = {
  steps: TourCheckoutVisibleStep[];
  currentId: TourCheckoutVisibleStep['id'];
  onSelectCompleted?: (id: TourCheckoutVisibleStep['id']) => void;
};

export default function CheckoutProgress({ steps, currentId, onSelectCompleted }: Props) {
  const currentIndex = steps.findIndex((step) => step.id === currentId);
  if (steps.length === 0 || currentIndex < 0) return null;

  return (
    <nav className="tv-checkout-progress" aria-label="Checkout steps">
      <ol className="tv-checkout-progress__list">
        {steps.map((step, index) => {
          const done = index < currentIndex;
          const current = index === currentIndex;
          const clickable = done && Boolean(onSelectCompleted);
          const content = (
            <>
              <span className="tv-checkout-progress__marker" aria-hidden>
                {done ? <Check className="h-3.5 w-3.5" strokeWidth={2.75} /> : index + 1}
              </span>
              <span className="tv-checkout-progress__label">
                <span className="tv-checkout-progress__label-full">{step.label}</span>
                {step.compactLabel ? (
                  <span className="tv-checkout-progress__label-compact">{step.compactLabel}</span>
                ) : null}
              </span>
            </>
          );
          return (
            <li key={step.id} className={`tv-checkout-progress__item${done ? ' is-done' : ''}${current ? ' is-current' : ''}`}>
              {clickable ? (
                <button
                  type="button"
                  className="tv-checkout-progress__button"
                  onClick={() => onSelectCompleted?.(step.id)}
                >
                  {content}
                  <span className="sr-only">{step.label}, completed. Go back to this step.</span>
                </button>
              ) : (
                <span className="tv-checkout-progress__button" aria-current={current ? 'step' : undefined}>
                  {content}
                  <span className="sr-only">
                    {step.label}
                    {current ? ', current step' : ', upcoming'}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
