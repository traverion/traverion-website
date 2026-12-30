/** Traveler, admin, and supplier support-case email copy. Never include hold details. */

import { escapeHtml, transactionalEmailDocument } from './transactional-html.ts';
import { partnerSiteOrigin, travelerSiteOrigin } from './site-origins.ts';

export const SUPPORT_CASE_REASON_LABELS: Record<string, string> = {
  operator_no_show: 'Operator did not arrive',
  not_provided: 'Activity or accommodation not provided',
  operator_unresponsive: 'Operator unresponsive',
  refund_problem: 'Refund problem',
  pickup_meeting: 'Pickup or meeting point problem',
  not_as_described: 'Service not as described',
  safety: 'Safety concern',
  other: 'Other booking issue',
};

export function supportCaseReasonLabel(code: string): string {
  return SUPPORT_CASE_REASON_LABELS[code] ?? 'Booking issue';
}

export function firstNameFromGuest(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return first || 'there';
}

export function travelerSupportConfirmSubject(caseRef: string): string {
  return `We've received your report – ${caseRef}`;
}

export function travelerSupportConfirmText(params: {
  firstName: string;
  experienceName: string;
  caseRef: string;
  bookingRef: string;
}): string {
  return [
    `Hi ${params.firstName},`,
    '',
    'Thank you for contacting Traverion. We\'ve received your',
    `report regarding ${params.experienceName}.`,
    '',
    'Our support team is reviewing your case and will contact',
    'you if we need any additional information.',
    '',
    `Case reference: ${params.caseRef}`,
    `Booking reference: ${params.bookingRef}`,
    '',
    'You don\'t need to take any further action at this stage.',
    '',
    'Kind regards,',
    'Traverion Support',
  ].join('\n');
}

export function travelerSupportConfirmHtml(params: {
  firstName: string;
  experienceName: string;
  caseRef: string;
  bookingRef: string;
}): string {
  return transactionalEmailDocument({
    headline: "We've received your report",
    preheader: `Case ${params.caseRef}`,
    introHtml: `<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Hi ${escapeHtml(params.firstName)},</p>
<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Thank you for contacting Traverion. We've received your report regarding ${escapeHtml(params.experienceName)}.</p>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Our support team is reviewing your case and will contact you if we need any additional information.</p>`,
    bodyHtml: `<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Case reference: <strong>${escapeHtml(params.caseRef)}</strong></p>
<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Booking reference: <strong>${escapeHtml(params.bookingRef)}</strong></p>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#AEB8C8;">You don't need to take any further action at this stage.</p>
<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Kind regards,<br/>Traverion Support</p>`,
    ctaUrl: `${travelerSiteOrigin()}/bookings`,
    ctaLabel: 'Open My bookings',
    footerNote: 'Traverion Support · info@traverion.com',
  });
}

export function adminSupportNotifySubject(caseRef: string, priority: string): string {
  return `Support case ${caseRef} · ${priority}`;
}

export function adminSupportCaseUrl(caseRef: string): string {
  return `https://admin.traverion.com/admin#support_cases&case=${encodeURIComponent(caseRef)}`;
}

export function adminSupportNotifyText(params: {
  caseRef: string;
  bookingRef: string;
  traveler: string;
  supplier: string;
  departure: string;
  reason: string;
  description: string;
  priority: string;
}): string {
  return [
    `A traveler opened support case ${params.caseRef}.`,
    '',
    `Case reference: ${params.caseRef}`,
    `Booking reference: ${params.bookingRef}`,
    `Traveler: ${params.traveler}`,
    `Supplier: ${params.supplier}`,
    `Departure: ${params.departure}`,
    `Reason: ${params.reason}`,
    `Priority: ${params.priority}`,
    '',
    'Description:',
    params.description,
    '',
    `Open case: ${adminSupportCaseUrl(params.caseRef)}`,
  ].join('\n');
}

export function adminSupportNotifyHtml(params: {
  caseRef: string;
  bookingRef: string;
  traveler: string;
  supplier: string;
  departure: string;
  reason: string;
  description: string;
  priority: string;
}): string {
  const row = (label: string, value: string) =>
    `<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;"><span style="color:#AEB8C8;">${escapeHtml(label)}:</span> ${escapeHtml(value)}</p>`;
  return transactionalEmailDocument({
    headline: `Support case ${params.caseRef}`,
    preheader: `${params.priority} · ${params.bookingRef}`,
    introHtml: `<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">A traveler opened a confidential support case. Review it in Traverion Admin before contacting the supplier.</p>`,
    bodyHtml: [
      row('Case reference', params.caseRef),
      row('Booking reference', params.bookingRef),
      row('Traveler', params.traveler),
      row('Supplier', params.supplier),
      row('Departure', params.departure),
      row('Reason', params.reason),
      row('Priority', params.priority),
      `<p style="margin:12px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;white-space:pre-wrap;">${escapeHtml(params.description)}</p>`,
    ].join(''),
    ctaUrl: adminSupportCaseUrl(params.caseRef),
    ctaLabel: 'Open authenticated case',
    footerNote: 'Internal Traverion Support notification',
  });
}

export function supplierSupportRequestSubject(caseRef: string): string {
  return `Traverion Support needs information – ${caseRef}`;
}

export function supplierSupportRequestText(params: {
  caseRef: string;
  bookingRef: string;
  request: string;
}): string {
  return [
    'Traverion Support is reviewing a booking case and needs your response.',
    '',
    `Case reference: ${params.caseRef}`,
    `Booking reference: ${params.bookingRef}`,
    '',
    params.request,
    '',
    'Please reply in Partner Bookings. Do not contact the traveler about this case unless Traverion Support asks you to.',
    '',
    'Kind regards,',
    'Traverion Support',
  ].join('\n');
}

export function supplierSupportRequestHtml(params: {
  caseRef: string;
  bookingRef: string;
  request: string;
}): string {
  return transactionalEmailDocument({
    headline: 'Traverion Support needs information',
    preheader: params.caseRef,
    introHtml: `<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Traverion Support is reviewing a booking case and needs your response.</p>`,
    bodyHtml: `<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Case reference: <strong>${escapeHtml(params.caseRef)}</strong></p>
<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Booking reference: <strong>${escapeHtml(params.bookingRef)}</strong></p>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;white-space:pre-wrap;">${escapeHtml(params.request)}</p>
<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#AEB8C8;">Please reply in Partner Bookings. Do not contact the traveler about this case unless Traverion Support asks you to.</p>`,
    ctaUrl: `${partnerSiteOrigin()}/partner/bookings`,
    ctaLabel: 'Open Partner Bookings',
    footerNote: 'Traverion Support · info@traverion.com',
  });
}

export function refundProviderConfirmed(paymentStatus: string | null | undefined): boolean {
  return String(paymentStatus ?? '').trim().toLowerCase() === 'refunded';
}

export function supportCaseOutcomeLabel(
  resolutionCode: string | null | undefined,
  paymentStatus?: string | null
): string {
  const code = String(resolutionCode ?? '').trim().toLowerCase();
  if (code === 'full_refund') {
    return refundProviderConfirmed(paymentStatus)
      ? 'Full refund completed'
      : 'Full refund approved';
  }
  if (code === 'partial_refund') return 'Partial refund approved';
  if (code === 'closed_duplicate') return 'Closed as a duplicate';
  return 'Resolved without a refund';
}

export function supportCaseRefundFollowUp(
  resolutionCode: string | null | undefined,
  paymentStatus?: string | null
): string | null {
  const code = String(resolutionCode ?? '').trim().toLowerCase();
  if (code !== 'full_refund' && code !== 'partial_refund') return null;
  if (code === 'full_refund' && refundProviderConfirmed(paymentStatus)) {
    return 'The payment provider has confirmed the refund.';
  }
  return 'A refund was approved. This email does not mean the refund has already been paid. My bookings will show when the payment provider confirms it.';
}

export function travelerSupportResolvedSubject(caseRef: string): string {
  return `Your support case has been resolved – ${caseRef}`;
}

export function travelerSupportResolvedText(params: {
  firstName: string;
  caseRef: string;
  bookingRef: string;
  outcome: string;
  customerMessage: string;
  refundFollowUp?: string | null;
}): string {
  return [
    `Hi ${params.firstName},`,
    '',
    'Traverion Support has finished reviewing your report.',
    '',
    `Case reference: ${params.caseRef}`,
    `Booking reference: ${params.bookingRef}`,
    `Outcome: ${params.outcome}`,
    '',
    params.customerMessage,
    params.refundFollowUp ? '' : null,
    params.refundFollowUp ?? null,
    '',
    'Kind regards,',
    'Traverion Support',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function travelerSupportResolvedHtml(params: {
  firstName: string;
  caseRef: string;
  bookingRef: string;
  outcome: string;
  customerMessage: string;
  refundFollowUp?: string | null;
}): string {
  return transactionalEmailDocument({
    headline: 'Your support case has been resolved',
    preheader: `Case ${params.caseRef}`,
    introHtml: `<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Hi ${escapeHtml(params.firstName)},</p>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Traverion Support has finished reviewing your report.</p>`,
    bodyHtml: `<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Case reference: <strong>${escapeHtml(params.caseRef)}</strong></p>
<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Booking reference: <strong>${escapeHtml(params.bookingRef)}</strong></p>
<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Outcome: <strong>${escapeHtml(params.outcome)}</strong></p>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;white-space:pre-wrap;">${escapeHtml(params.customerMessage)}</p>
${
  params.refundFollowUp
    ? `<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#AEB8C8;">${escapeHtml(params.refundFollowUp)}</p>`
    : ''
}
<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Kind regards,<br/>Traverion Support</p>`,
    ctaUrl: `${travelerSiteOrigin()}/bookings`,
    ctaLabel: 'Open My bookings',
    footerNote: 'Traverion Support · info@traverion.com',
  });
}

export function supplierSupportResolvedSubject(caseRef: string): string {
  return `Support case update – ${caseRef}`;
}

export function supplierSupportResolvedText(params: {
  caseRef: string;
  bookingRef: string;
  outcome: string;
}): string {
  return [
    'Traverion Support has resolved a booking case you were asked to help with.',
    '',
    `Case reference: ${params.caseRef}`,
    `Booking reference: ${params.bookingRef}`,
    `Outcome: ${params.outcome}`,
    '',
    'Traveler statements remain confidential. No further response is needed unless Traverion Support contacts you.',
    '',
    'Kind regards,',
    'Traverion Support',
  ].join('\n');
}

export function supplierSupportResolvedHtml(params: {
  caseRef: string;
  bookingRef: string;
  outcome: string;
}): string {
  return transactionalEmailDocument({
    headline: 'Support case update',
    preheader: params.caseRef,
    introHtml: `<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#FFFFFF;">Traverion Support has resolved a booking case you were asked to help with.</p>`,
    bodyHtml: `<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Case reference: <strong>${escapeHtml(params.caseRef)}</strong></p>
<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Booking reference: <strong>${escapeHtml(params.bookingRef)}</strong></p>
<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#FFFFFF;">Outcome: <strong>${escapeHtml(params.outcome)}</strong></p>
<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#AEB8C8;">Traveler statements remain confidential. No further response is needed unless Traverion Support contacts you.</p>`,
    ctaUrl: `${partnerSiteOrigin()}/partner/bookings`,
    ctaLabel: 'Open Partner Bookings',
    footerNote: 'Traverion Support · info@traverion.com',
  });
}
