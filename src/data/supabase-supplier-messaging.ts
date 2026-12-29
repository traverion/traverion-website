import { supabase } from '../lib/supabase';

export async function sendSupplierEmailViaEdge(params: {
  to: string[];
  subject: string;
  body: string;
}): Promise<{ success: boolean; providerMessageId?: string; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const { data, error } = await supabase.functions.invoke('send-supplier-message', {
    body: {
      to: params.to,
      subject: params.subject,
      body: params.body,
    },
  });
  if (error) return { success: false, error: error.message };
  return {
    success: !!data?.success,
    providerMessageId: data?.providerMessageId,
    error: data?.error,
  };
}

type SupplierEventType =
  | 'new_booking'
  | 'booking_cancelled'
  | 'new_review'
  | 'supplier_welcome'
  | 'verification_submitted'
  | 'guest_message'
  | 'booking_detail_changed'
  | 'host_schedule_updated'
  | 'cancellation_accepted'
  | 'cancellation_declined'
  | 'refund_completed'
  | 'partial_refund_recorded';

export async function notifySupplierEvent(params: {
  supplierId: string;
  eventType: SupplierEventType;
  listingId?: string;
  listingTitle?: string;
  bookingId?: string;
  bookingDate?: string;
  guests?: number;
  guestName?: string;
  reviewRating?: number;
  reviewTitle?: string;
  /** new_review: the real reviews row this notification is about (Phase 579 ownership/content check). */
  reviewId?: string;
  /** Base URL for links in supplier_welcome email (e.g. https://www.traverion.com) */
  portalBaseUrl?: string;
  /** guest_message — short preview of the guest note */
  messagePreview?: string;
  /** booking_detail_changed — human-readable summary */
  changeSummary?: string;
  /** new_booking: paid online vs other */
  bookingPaymentStatus?: 'paid' | 'pending' | 'none';
  /** Structured previous → new (guest updates, etc.) */
  fieldDiffs?: { label: string; before: string; after: string }[];
  /** Global sequential order number; emails show as #N */
  bookingNumber?: number;
  /** booking_cancelled: unpaid checkout — no Refund due copy */
  unpaidCheckout?: boolean;
  /** Explicit idempotency key for Edge Function dedupe */
  idempotencyKey?: string;
}): Promise<{ success: boolean; queued?: boolean; notified?: number; error?: string }> {
  if (!supabase) return { success: false, error: 'Supabase not configured' };
  const { data, error } = await supabase.functions.invoke('notify-supplier-event', {
    body: params,
  });
  if (error) return { success: false, error: error.message };
  return {
    success: !!data?.success && !data?.queued,
    queued: !!data?.queued,
    notified: typeof data?.notified === 'number' ? data.notified : undefined,
    error: data?.error,
  };
}

