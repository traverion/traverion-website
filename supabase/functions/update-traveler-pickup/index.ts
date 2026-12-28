/**
 * Traveler adds or changes a verified pickup location after booking.
 * Does not change prices, payments, inventory, commissions, or cancellation terms.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { travelerOwnsCheckoutBooking } from '../_shared/booking-traveler-ownership.ts';
import { serviceRoleEdgeInvokeHeaders } from '../_shared/promote-paid-from-checkout.ts';
import {
  pickupAreaFromOption,
  travelerPickupAddressFromRecord,
  travelerPickupAllowed,
  travelerPickupNameFromRecord,
  notesWithVerifiedPickup,
  TRAVELER_PICKUP_EDIT_CLOSED,
} from '../_shared/pickup-area.ts';
import { pickupPlaceIdFromClient, verifyPickupPlace } from '../_shared/verify-traveler-pickup.ts';
import { resolveOptionFieldsForSnapshot } from '../_shared/purchase-snapshot.ts';
import { ymdInTimeZone } from '../_shared/booking-lifecycle-calendar.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function localHm(nowMs: number, timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(nowMs));
    const hour = parts.find((part) => part.type === 'hour')?.value;
    const minute = parts.find((part) => part.type === 'minute')?.value;
    if (!hour || !minute) return null;
    return `${hour}:${minute}`;
  } catch {
    return null;
  }
}

function pickupEditingClosed(input: {
  status?: string | null;
  paymentStatus?: string | null;
  bookingDate?: string | null;
  startTimeHm?: string | null;
  departureTimezone?: string | null;
  fulfillment?: string | null;
}): boolean {
  if (input.fulfillment !== 'pickup') return true;
  const status = (input.status ?? '').trim().toLowerCase();
  const pay = (input.paymentStatus ?? '').trim().toLowerCase();
  if (status !== 'confirmed' || (pay !== 'paid' && pay !== 'complete' && pay !== 'succeeded')) return true;
  const date = (input.bookingDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return true;
  const tz = (input.departureTimezone ?? '').trim() || 'Europe/Helsinki';
  const nowMs = Date.now();
  const today = ymdInTimeZone(nowMs, tz);
  if (!today || today > date) return true;
  if (today === date) {
    const start = (input.startTimeHm ?? '').trim();
    const nowHm = localHm(nowMs, tz);
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(start) && nowHm && nowHm >= start) return true;
  }
  return false;
}

function snapshotRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {};
}

async function notifyPickupChange(params: {
  supabaseUrl: string;
  serviceRoleKey: string;
  booking: Record<string, unknown>;
  listing: { id: string; supplier_id: string | null; title: string | null };
  changeId: string;
  previousAddress: string;
  newName: string;
  newAddress: string;
  newLat: number;
  newLng: number;
}): Promise<{ traveler: boolean; supplier: boolean }> {
  const headers = serviceRoleEdgeInvokeHeaders(params.serviceRoleKey);
  const publicSite = (Deno.env.get('PUBLIC_SITE_URL') ?? 'https://www.traverion.com').replace(/\/$/, '');
  const bookingId = String(params.booking.id ?? '');
  const guestEmail = String(params.booking.guest_email ?? '').trim().toLowerCase();
  let traveler = false;
  let supplier = false;
  try {
    const res = await fetch(`${params.supabaseUrl}/functions/v1/notify-customer-booking`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerEmail: guestEmail || 'resolve@guest.local',
        customerName: params.booking.guest_name ?? undefined,
        listingTitle: params.listing.title ?? undefined,
        bookingId,
        bookingNumber:
          typeof params.booking.booking_number === 'number' ? params.booking.booking_number : undefined,
        bookingDate: params.booking.booking_date ?? undefined,
        guests: params.booking.guests ?? undefined,
        emailKind: 'pickup_location_updated',
        meetingPoint: params.newAddress,
        publicSiteUrl: publicSite,
        idempotencyKey: `customer:pickup_location_updated:${params.changeId}`,
      }),
    });
    const body = await res.json().catch(() => ({}));
    traveler = res.ok && (body?.success === true || body?.skipped === true);
  } catch {
    traveler = false;
  }
  if (params.listing.supplier_id) {
    try {
      const res = await fetch(`${params.supabaseUrl}/functions/v1/notify-supplier-event`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          supplierId: params.listing.supplier_id,
          eventType: 'pickup_location_updated',
          listingId: params.listing.id,
          listingTitle: params.listing.title ?? undefined,
          bookingId,
          bookingDate: params.booking.booking_date ?? undefined,
          guests: params.booking.guests ?? undefined,
          guestName: params.booking.guest_name ?? undefined,
          listingKind: 'tour',
          fieldDiffs: [
            {
              label: 'Pickup location',
              before: params.previousAddress || 'Not provided',
              after: [params.newName, params.newAddress].filter(Boolean).join('\n'),
            },
          ],
          arrivalPlace: params.newAddress,
          arrivalLabel: 'New pickup location',
          mapsQuery: `${params.newLat},${params.newLng}`,
          idempotencyKey: `supplier:pickup_location_updated:${params.changeId}`,
        }),
      });
      const body = await res.json().catch(() => ({}));
      supplier = res.ok && (body?.success === true || body?.skipped === true);
    } catch {
      supplier = false;
    }
  } else {
    supplier = true;
  }
  return { traveler, supplier };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    });
  }
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return json({ success: false, error: 'Supabase env missing' }, 500);
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader) return json({ success: false, error: 'Missing Authorization header' }, 401);
    const authedClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authError } = await authedClient.auth.getUser();
    if (authError || !authData?.user) return json({ success: false, error: 'Unauthorized' }, 401);
    const user = authData.user;
    const verifiedEmail = authUserVerifiedEmail(user) ?? '';

    const body = (await req.json()) as { bookingId?: string; travelerPickup?: unknown };
    const bookingId = String(body.bookingId ?? '').trim();
    if (!bookingId) return json({ success: false, error: 'bookingId is required' }, 400);
    const placeId = pickupPlaceIdFromClient(body.travelerPickup);
    if (!placeId) {
      return json({ success: false, error: 'Choose a pickup location from the suggestions.' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: booking, error: bookingErr } = await admin
      .from('bookings')
      .select(
        'id, status, payment_status, listing_id, guest_user_id, guest_email, guest_name, booking_date, guests, booking_number, booking_option_id, start_time, special_requests, purchase_snapshot, public_reference'
      )
      .eq('id', bookingId)
      .maybeSingle();
    if (bookingErr) return json({ success: false, error: bookingErr.message }, 500);
    if (!booking) return json({ success: false, error: 'Booking not found' }, 404);

    if (
      !travelerOwnsCheckoutBooking({
        authUserId: user.id,
        verifiedEmail,
        guestUserId: booking.guest_user_id,
        guestEmail: booking.guest_email,
      })
    ) {
      return json({ success: false, error: 'You can only update pickup on your own booking.' }, 403);
    }

    const snap = snapshotRecord(booking.purchase_snapshot);
    const fulfillment = snap.fulfillment === 'pickup' || snap.fulfillment === 'meeting_point' ? snap.fulfillment : null;
    const startHm =
      (typeof snap.startTimeHm === 'string' && snap.startTimeHm.trim()) ||
      (typeof booking.start_time === 'string' ? String(booking.start_time).slice(0, 5) : '');
    const tz = typeof snap.departureTimezone === 'string' ? snap.departureTimezone : null;
    if (
      pickupEditingClosed({
        status: booking.status,
        paymentStatus: booking.payment_status,
        bookingDate: booking.booking_date,
        startTimeHm: startHm,
        departureTimezone: tz,
        fulfillment,
      })
    ) {
      return json({ success: false, error: TRAVELER_PICKUP_EDIT_CLOSED, code: 'pickup_edit_closed' }, 409);
    }

    const supplierOverride = (booking.special_requests ?? '')
      .split(/\n+/)
      .map((part: string) => part.trim())
      .find((part: string) => /^supplier_pickup_address\s*:/i.test(part));
    if (supplierOverride) {
      return json({ success: false, error: TRAVELER_PICKUP_EDIT_CLOSED, code: 'pickup_edit_closed' }, 409);
    }

    const { data: listing, error: listingErr } = await admin
      .from('listings')
      .select('id, supplier_id, title, listing_extras')
      .eq('id', booking.listing_id)
      .maybeSingle();
    if (listingErr) return json({ success: false, error: listingErr.message }, 500);
    if (!listing) return json({ success: false, error: 'Listing not found' }, 404);

    const optionId =
      (typeof snap.optionId === 'string' && snap.optionId.trim()) ||
      (typeof booking.booking_option_id === 'string' ? booking.booking_option_id : '');
    const optionFields = resolveOptionFieldsForSnapshot({
      listingExtras: listing.listing_extras,
      optionId,
      bookingDate: booking.booking_date,
      startTimeHm: startHm || null,
    });
    const pickupArea = pickupAreaFromOption({
      fulfillment: optionFields.fulfillment ?? fulfillment,
      pickupPlace: optionFields.pickupPlace,
      pickupCenterLat: optionFields.pickupCenterLat,
      pickupCenterLng: optionFields.pickupCenterLng,
      pickupRadiusKm: optionFields.pickupRadiusKm,
      pickupPlaceId: optionFields.pickupPlaceId,
    });

    const verified = await verifyPickupPlace(placeId);
    if (!verified.ok) {
      return json(
        {
          success: false,
          error: verified.error,
          code: verified.unavailable ? 'pickup_verification_unavailable' : 'pickup_rejected',
        },
        verified.unavailable ? 503 : 400
      );
    }
    const decision = travelerPickupAllowed({
      fulfillment: 'pickup',
      area: pickupArea,
      point: verified.place,
      deferLocation: false,
    });
    if (!decision.ok) return json({ success: false, error: decision.error, code: 'pickup_rejected' }, 400);

    const previousAddress = travelerPickupAddressFromRecord({
      snapshot: snap,
      specialRequests: booking.special_requests,
    });
    const previousName = travelerPickupNameFromRecord({
      snapshot: snap,
      specialRequests: booking.special_requests,
    });
    const previousPlaceId = typeof snap.travelerPickupPlaceId === 'string' ? snap.travelerPickupPlaceId.trim() : '';
    const unchanged =
      previousPlaceId === verified.place.placeId &&
      previousAddress === verified.place.formattedAddress;
    if (unchanged) {
      return json({
        success: true,
        unchanged: true,
        notified: true,
        pickup: {
          name: verified.place.name,
          address: verified.place.formattedAddress,
          placeId: verified.place.placeId,
          lat: verified.place.lat,
          lng: verified.place.lng,
        },
      });
    }

    const nextSnap = {
      ...snap,
      travelerPickupAddress: verified.place.formattedAddress,
      travelerPickupName: verified.place.name,
      travelerPickupPlaceId: verified.place.placeId,
      travelerPickupLat: verified.place.lat,
      travelerPickupLng: verified.place.lng,
      travelerPickupDeferred: false,
    };
    const nextNotes = notesWithVerifiedPickup(booking.special_requests ?? '', verified.place.formattedAddress);

    const { error: updateErr } = await admin
      .from('bookings')
      .update({
        purchase_snapshot: nextSnap,
        special_requests: nextNotes,
      })
      .eq('id', bookingId);
    if (updateErr) {
      return json({ success: false, error: 'Could not save this pickup location. Your previous pickup is unchanged.' }, 500);
    }

    const { data: changeRow, error: historyErr } = await admin
      .from('booking_pickup_changes')
      .insert({
        booking_id: bookingId,
        actor_user_id: user.id,
        previous_name: previousName || null,
        previous_address: previousAddress || null,
        previous_place_id: previousPlaceId || null,
        new_name: verified.place.name,
        new_address: verified.place.formattedAddress,
        new_place_id: verified.place.placeId,
        new_lat: verified.place.lat,
        new_lng: verified.place.lng,
      })
      .select('id')
      .maybeSingle();
    if (historyErr || !changeRow?.id) {
      return json({
        success: true,
        notified: false,
        pickup: {
          name: verified.place.name,
          address: verified.place.formattedAddress,
          placeId: verified.place.placeId,
          lat: verified.place.lat,
          lng: verified.place.lng,
        },
      });
    }

    const notify = await notifyPickupChange({
      supabaseUrl,
      serviceRoleKey,
      booking: booking as Record<string, unknown>,
      listing: {
        id: listing.id,
        supplier_id: listing.supplier_id,
        title: listing.title,
      },
      changeId: changeRow.id,
      previousAddress,
      newName: verified.place.name,
      newAddress: verified.place.formattedAddress,
      newLat: verified.place.lat,
      newLng: verified.place.lng,
    });
    const stamp: Record<string, string> = {};
    if (notify.traveler) stamp.traveler_notified_at = new Date().toISOString();
    if (notify.supplier) stamp.supplier_notified_at = new Date().toISOString();
    if (Object.keys(stamp).length) {
      await admin.from('booking_pickup_changes').update(stamp).eq('id', changeRow.id);
    }

    return json({
      success: true,
      notified: notify.traveler && notify.supplier,
      pickup: {
        name: verified.place.name,
        address: verified.place.formattedAddress,
        placeId: verified.place.placeId,
        lat: verified.place.lat,
        lng: verified.place.lng,
      },
    });
  } catch (error) {
    return json(
      { success: false, error: error instanceof Error ? error.message : 'Could not save pickup location.' },
      500
    );
  }
});
