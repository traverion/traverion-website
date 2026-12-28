/**
 * Support-case emails.
 * opened: traveler JWT, traveler confirmation + admin notification.
 * supplier_request / traveler_info / resolved: service role only, after an admin action.
 * Never emails the supplier on case creation. Resolution emails the supplier
 * only when they were previously asked to respond. Idempotent per case + kind.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import {
  adminClientFromEnv,
  enqueueTransactionalEmail,
  kickTransactionalDelivery,
} from '../_shared/transactional-email.ts';
import { COMM_FROM_DEFAULT, COMM_INTERNAL_TO_DEFAULT, COMM_REPLY_INFO } from '../_shared/communication-email.ts';
import {
  adminSupportNotifyHtml,
  adminSupportNotifySubject,
  adminSupportNotifyText,
  firstNameFromGuest,
  supplierSupportRequestHtml,
  supplierSupportRequestSubject,
  supplierSupportRequestText,
  supplierSupportResolvedHtml,
  supplierSupportResolvedSubject,
  supplierSupportResolvedText,
  supportCaseOutcomeLabel,
  supportCaseReasonLabel,
  supportCaseRefundFollowUp,
  travelerSupportConfirmHtml,
  travelerSupportConfirmSubject,
  travelerSupportConfirmText,
  travelerSupportResolvedHtml,
  travelerSupportResolvedSubject,
  travelerSupportResolvedText,
} from '../_shared/support-case-email.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function fromEmail(): string {
  return Deno.env.get('CONTACT_EMAIL_FROM') ?? Deno.env.get('SUPPLIER_EMAIL_FROM') ?? COMM_FROM_DEFAULT;
}

function adminSupportEmail(): string {
  return (
    Deno.env.get('ADMIN_SUPPORT_EMAIL') ??
    Deno.env.get('CONTACT_INQUIRY_TO') ??
    COMM_INTERNAL_TO_DEFAULT
  ).trim();
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const admin = adminClientFromEnv();
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!admin || !url || !serviceKey) {
    return json({ success: false, error: 'Support email is not configured.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const kind = String(body.kind ?? 'opened').trim();
  const caseId = String(body.caseId ?? body.case_id ?? '').trim();
  if (!caseId) return json({ success: false, error: 'caseId required' }, 400);

  if (kind === 'opened') {
    if (!token || token === serviceKey) {
      return json({ success: false, error: 'Sign in to continue.' }, 401);
    }
  } else if (token !== serviceKey) {
    return json({ success: false, error: 'unauthorized' }, 401);
  }

  const { data: caseRow, error: caseErr } = await admin
    .from('booking_support_cases')
    .select(
      'id, public_reference, booking_id, listing_id, supplier_id, customer_user_id, customer_email, reason_code, description, priority, status, supplier_request_message, traveler_info_request_message, supplier_involvement_requested_at, resolution_code, customer_resolution_message'
    )
    .eq('id', caseId)
    .maybeSingle();
  if (caseErr || !caseRow) return json({ success: false, error: 'Case not found.' }, 404);

  const { data: booking } = await admin
    .from('bookings')
    .select('id, public_reference, guest_name, guest_email, booking_date, start_time, purchase_snapshot, payment_status')
    .eq('id', caseRow.booking_id)
    .maybeSingle();
  const { data: listing } = await admin
    .from('listings')
    .select('id, title, supplier_id')
    .eq('id', caseRow.listing_id)
    .maybeSingle();
  const { data: supplier } = await admin
    .from('supplier_profiles')
    .select('id, display_name, company_legal_name, contact_email')
    .eq('id', caseRow.supplier_id)
    .maybeSingle();

  const snap =
    booking?.purchase_snapshot && typeof booking.purchase_snapshot === 'object'
      ? (booking.purchase_snapshot as { listingTitle?: unknown })
      : null;
  const experienceName =
    (typeof snap?.listingTitle === 'string' && snap.listingTitle.trim()) ||
    (typeof listing?.title === 'string' && listing.title.trim()) ||
    'your booking';
  const bookingRef =
    (typeof booking?.public_reference === 'string' && booking.public_reference.trim()) ||
    'your booking';
  const caseRef = String(caseRow.public_reference ?? '');
  const travelerEmail = String(caseRow.customer_email || booking?.guest_email || '').trim();
  const from = fromEmail();

  if (kind === 'opened') {
    const authed = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: authData, error: authError } = await authed.auth.getUser();
    if (authError || !authData.user) return json({ success: false, error: 'Sign in to continue.' }, 401);
    const uid = authData.user.id;
    const email = (authData.user.email ?? '').trim().toLowerCase();
    const owns =
      (caseRow.customer_user_id && caseRow.customer_user_id === uid) ||
      (email && String(caseRow.customer_email ?? '').trim().toLowerCase() === email);
    if (!owns) return json({ success: false, error: 'Only the traveler on this case can request this email.' }, 403);

    const firstName = firstNameFromGuest(booking?.guest_name);
    const travelerQueued = travelerEmail
      ? await enqueueTransactionalEmail(admin, {
          idempotencyKey: `support-case-traveler-confirm:${caseId}`,
          channel: 'customer',
          templateKey: 'support_case_traveler_confirm',
          recipientEmail: travelerEmail,
          entityType: 'booking_support_case',
          entityId: caseId,
          payload: {
            from,
            to: [travelerEmail],
            subject: travelerSupportConfirmSubject(caseRef),
            text: travelerSupportConfirmText({
              firstName,
              experienceName,
              caseRef,
              bookingRef,
            }),
            html: travelerSupportConfirmHtml({
              firstName,
              experienceName,
              caseRef,
              bookingRef,
            }),
            replyTo: COMM_REPLY_INFO,
          },
        })
      : { ok: true as const, queued: true as const, alreadySent: false };

    const supplierName =
      (typeof supplier?.display_name === 'string' && supplier.display_name.trim()) ||
      (typeof supplier?.company_legal_name === 'string' && supplier.company_legal_name.trim()) ||
      'Supplier';
    const departure = [booking?.booking_date, booking?.start_time ? String(booking.start_time).slice(0, 5) : '']
      .filter(Boolean)
      .join(' ');
    const adminTo = adminSupportEmail();
    const adminQueued = await enqueueTransactionalEmail(admin, {
      idempotencyKey: `support-case-admin-notify:${caseId}`,
      channel: 'staff',
      templateKey: 'support_case_admin_notify',
      recipientEmail: adminTo,
      entityType: 'booking_support_case',
      entityId: caseId,
      payload: {
        from,
        to: [adminTo],
        subject: adminSupportNotifySubject(caseRef, String(caseRow.priority ?? 'normal')),
        text: adminSupportNotifyText({
          caseRef,
          bookingRef,
          traveler: String(booking?.guest_name || travelerEmail || 'Traveler'),
          supplier: supplierName,
          departure: departure || 'Not recorded',
          reason: supportCaseReasonLabel(String(caseRow.reason_code ?? '')),
          description: String(caseRow.description ?? ''),
          priority: String(caseRow.priority ?? 'normal'),
        }),
        html: adminSupportNotifyHtml({
          caseRef,
          bookingRef,
          traveler: String(booking?.guest_name || travelerEmail || 'Traveler'),
          supplier: supplierName,
          departure: departure || 'Not recorded',
          reason: supportCaseReasonLabel(String(caseRow.reason_code ?? '')),
          description: String(caseRow.description ?? ''),
          priority: String(caseRow.priority ?? 'normal'),
        }),
        replyTo: COMM_REPLY_INFO,
      },
    });

    kickTransactionalDelivery();
    return json({
      success: travelerQueued.ok && adminQueued.ok,
      traveler: travelerQueued,
      admin: adminQueued,
      supplierNotified: false,
    });
  }

  if (kind === 'supplier_request') {
    const supplierEmail = String(supplier?.contact_email ?? '').trim();
    if (!supplierEmail) return json({ success: false, error: 'Supplier email is missing.' }, 400);
    const request = String(caseRow.supplier_request_message ?? '').trim();
    if (request.length < 12) return json({ success: false, error: 'Supplier request is missing.' }, 400);
    const queued = await enqueueTransactionalEmail(admin, {
      idempotencyKey: `support-case-supplier-request:${caseId}`,
      channel: 'supplier',
      templateKey: 'support_case_supplier_request',
      recipientEmail: supplierEmail,
      entityType: 'booking_support_case',
      entityId: caseId,
      payload: {
        from,
        to: [supplierEmail],
        subject: supplierSupportRequestSubject(caseRef),
        text: supplierSupportRequestText({ caseRef, bookingRef, request }),
        html: supplierSupportRequestHtml({ caseRef, bookingRef, request }),
        replyTo: COMM_REPLY_INFO,
      },
    });
    kickTransactionalDelivery();
    return json({ success: queued.ok, supplier: queued });
  }

  if (kind === 'traveler_info') {
    const request = String(caseRow.traveler_info_request_message ?? '').trim();
    if (!travelerEmail || request.length < 12) {
      return json({ success: false, error: 'Traveler request is missing.' }, 400);
    }
    const queued = await enqueueTransactionalEmail(admin, {
      idempotencyKey: `support-case-traveler-info:${caseId}`,
      channel: 'customer',
      templateKey: 'support_case_traveler_info',
      recipientEmail: travelerEmail,
      entityType: 'booking_support_case',
      entityId: caseId,
      payload: {
        from,
        to: [travelerEmail],
        subject: `Traverion Support needs more information – ${caseRef}`,
        text: [
          `Hi ${firstNameFromGuest(booking?.guest_name)},`,
          '',
          'Our support team needs a little more information about your report.',
          '',
          request,
          '',
          `Case reference: ${caseRef}`,
          `Booking reference: ${bookingRef}`,
          '',
          'Kind regards,',
          'Traverion Support',
        ].join('\n'),
        html: `<p>Hi ${firstNameFromGuest(booking?.guest_name)},</p><p>Our support team needs a little more information about your report.</p><p>${request.replace(/</g, '&lt;')}</p><p>Case reference: ${caseRef}<br/>Booking reference: ${bookingRef}</p><p>Kind regards,<br/>Traverion Support</p>`,
        replyTo: COMM_REPLY_INFO,
      },
    });
    kickTransactionalDelivery();
    return json({ success: queued.ok, traveler: queued });
  }

  if (kind === 'resolved') {
    const status = String(caseRow.status ?? '').trim().toLowerCase();
    if (status !== 'resolved' && status !== 'closed') {
      return json({ success: false, error: 'Case is not resolved.' }, 409);
    }
    const customerMessage = String(caseRow.customer_resolution_message ?? '').trim();
    if (customerMessage.length < 12) {
      return json({ success: false, error: 'Customer resolution message is missing.' }, 400);
    }
    const paymentStatus = typeof booking?.payment_status === 'string' ? booking.payment_status : null;
    const outcome = supportCaseOutcomeLabel(caseRow.resolution_code, paymentStatus);
    const refundFollowUp = supportCaseRefundFollowUp(caseRow.resolution_code, paymentStatus);
    const firstName = firstNameFromGuest(booking?.guest_name);
    const travelerQueued = travelerEmail
      ? await enqueueTransactionalEmail(admin, {
          idempotencyKey: `support-case-traveler-resolved:${caseId}`,
          channel: 'customer',
          templateKey: 'support_case_traveler_resolved',
          recipientEmail: travelerEmail,
          entityType: 'booking_support_case',
          entityId: caseId,
          payload: {
            from,
            to: [travelerEmail],
            subject: travelerSupportResolvedSubject(caseRef),
            text: travelerSupportResolvedText({
              firstName,
              caseRef,
              bookingRef,
              outcome,
              customerMessage,
              refundFollowUp,
            }),
            html: travelerSupportResolvedHtml({
              firstName,
              caseRef,
              bookingRef,
              outcome,
              customerMessage,
              refundFollowUp,
            }),
            replyTo: COMM_REPLY_INFO,
          },
        })
      : { ok: false as const, error: 'Traveler email is missing.' };

    const supplierInvolved = Boolean(caseRow.supplier_involvement_requested_at);
    let supplierQueued:
      | { ok: true; queued: true; alreadySent: boolean }
      | { ok: false; error: string }
      | { ok: true; skipped: true } = { ok: true, skipped: true };
    if (supplierInvolved) {
      const supplierEmail = String(supplier?.contact_email ?? '').trim();
      if (!supplierEmail) {
        supplierQueued = { ok: false, error: 'Supplier email is missing.' };
      } else {
        supplierQueued = await enqueueTransactionalEmail(admin, {
          idempotencyKey: `support-case-supplier-resolved:${caseId}`,
          channel: 'supplier',
          templateKey: 'support_case_supplier_resolved',
          recipientEmail: supplierEmail,
          entityType: 'booking_support_case',
          entityId: caseId,
          payload: {
            from,
            to: [supplierEmail],
            subject: supplierSupportResolvedSubject(caseRef),
            text: supplierSupportResolvedText({ caseRef, bookingRef, outcome }),
            html: supplierSupportResolvedHtml({ caseRef, bookingRef, outcome }),
            replyTo: COMM_REPLY_INFO,
          },
        });
      }
    }

    kickTransactionalDelivery();
    const travelerOk = travelerQueued.ok;
    const supplierOk = supplierQueued.ok;
    return json({
      success: travelerOk && supplierOk,
      traveler: travelerQueued,
      supplier: supplierQueued,
      supplierNotified: supplierInvolved && supplierOk,
    });
  }

  return json({ success: false, error: 'Unknown notification kind.' }, 400);
});
