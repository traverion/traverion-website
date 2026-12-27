import { supabase } from '../lib/supabase';
import {
  travelerCheckoutAllowsPayment,
  travelerCheckoutModeFromInt,
  type TravelerCheckoutMode,
} from '../lib/traveler-checkout-access';

export type TravelerCheckoutCapability = {
  mode: TravelerCheckoutMode;
  allowed: boolean;
};

const CLOSED: TravelerCheckoutCapability = { mode: 'closed', allowed: false };

/**
 * Server reads traveler_checkout_mode. A client flag must not enable payment.
 * Any error stays closed.
 */
export async function fetchTravelerCheckoutCapability(): Promise<TravelerCheckoutCapability> {
  if (!supabase) return CLOSED;
  try {
    const { data, error } = await supabase.functions.invoke('create-booking-checkout-session', {
      body: { intent: 'traveler_checkout_capability' },
    });
    if (error || !data || typeof data !== 'object') return CLOSED;
    const row = data as {
      success?: unknown;
      travelerCheckoutMode?: unknown;
      travelerCheckoutAllowed?: unknown;
    };
    if (row.success !== true) return CLOSED;
    const mode = travelerCheckoutModeFromInt(
      row.travelerCheckoutMode === 'public' ? 2 : row.travelerCheckoutMode === 'restricted' ? 1 : 0
    );
    const allowed = travelerCheckoutAllowsPayment({
      mode,
      allowed: row.travelerCheckoutAllowed === true,
    });
    return { mode, allowed };
  } catch {
    return CLOSED;
  }
}
