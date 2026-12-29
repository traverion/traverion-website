/**
 * Admin inquiries inbox.
 * Lists, assigns, replies, and files spam. Does not delete inquiries.
 * Internal notes stay private to employees with inquiry access.
 */
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { authUserVerifiedEmail } from '../_shared/auth-verified-email.ts';
import { recordAdminAudit } from '../_shared/admin-audit.ts';
import { adminMfaChallengeSatisfied, jwtAssuranceLevel } from '../_shared/admin-mfa.ts';
import {
  defaultPermissions,
  effectivePermissions,
  isStaffRole,
  type AdminRole,
} from '../_shared/admin-permissions.ts';
import { COMM_FROM_DEFAULT, COMM_REPLY_INFO } from '../_shared/communication-email.ts';
import { sendResendEmail } from '../_shared/transactional-email.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const LIST_COLUMNS =
  'id, name, email, phone, subject, message, inquiry_type, status, created_at, read_at, assigned_to, awaiting_response, reference_code, booking_reference';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function preview(message: string | null | undefined): string {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= 120) return text;
  return `${text.slice(0, 119).trimEnd()}…`;
}

function folderOf(value: string): string {
  const folder = value.trim().toLowerCase();
  if (['all', 'unread', 'open', 'awaiting', 'resolved', 'spam'].includes(folder)) return folder;
  return 'open';
}

async function ownerEmail(admin: SupabaseClient): Promise<string | null> {
  const { data } = await admin.from('admin').select('email');
  if (!data || data.length !== 1) return null;
  return String(data[0]?.email ?? '').trim().toLowerCase() || null;
}

async function accessFor(admin: SupabaseClient, email: string, owner: string) {
  if (email === owner) {
    return { role: 'owner' as AdminRole, permissions: defaultPermissions('owner') };
  }
  const staff = await admin
    .from('admin_staff')
    .select('role, status, permissions, use_custom_permissions')
    .eq('email', email)
    .maybeSingle();
  const role = String(staff.data?.role ?? '');
  const status = String(staff.data?.status ?? '');
  if (!staff.data || status !== 'active' || !isStaffRole(role === 'employee' ? 'operations' : role)) {
    return null;
  }
  const normalized = (role === 'employee' ? 'operations' : role) as AdminRole;
  return {
    role: normalized,
    permissions: effectivePermissions({
      role: normalized,
      custom: staff.data.permissions,
      useCustom: Boolean(staff.data.use_custom_permissions),
    }),
  };
}

async function assignees(admin: SupabaseClient, owner: string) {
  const staff = await admin.from('admin_staff').select('email, display_name, status').eq('status', 'active');
  const items = [{ email: owner, name: 'Owner' }];
  for (const row of staff.data ?? []) {
    const email = String(row.email ?? '').trim().toLowerCase();
    if (!email || email === owner) continue;
    items.push({ email, name: String(row.display_name ?? '').trim() || email });
  }
  return items;
}

function matchesFolder(row: Record<string, unknown>, folder: string): boolean {
  const status = String(row.status ?? 'new').trim().toLowerCase();
  if (folder === 'spam') return status === 'spam';
  if (status === 'spam') return false;
  if (folder === 'all') return true;
  if (folder === 'unread') return !row.read_at;
  if (folder === 'resolved') return status === 'resolved';
  if (folder === 'awaiting') return status !== 'resolved' && Boolean(row.awaiting_response);
  return status !== 'resolved';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return json({ error: 'Supabase is not configured.' }, 500);
  const authHeader = req.headers.get('Authorization')?.trim() ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return json({ error: 'Missing or invalid Authorization' }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const jwt = authHeader.slice(7).trim();
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) return json({ error: 'Unauthorized' }, 401);
  if (!adminMfaChallengeSatisfied({ enforcement: Deno.env.get('ADMIN_MFA_ENFORCEMENT'), aal: jwtAssuranceLevel(jwt) })) {
    return json({ error: 'Multi-factor authentication is required.' }, 403);
  }
  if (userData.user.app_metadata?.role !== 'admin') return json({ error: 'Forbidden: Traverion admin role required.' }, 403);
  const email = authUserVerifiedEmail(userData.user);
  if (!email) return json({ error: 'Forbidden: confirm your email before using the admin API.' }, 403);
  const owner = await ownerEmail(admin);
  if (!owner) return json({ error: 'Admin API misconfigured.' }, 503);
  const access = await accessFor(admin, email, owner);
  if (!access) return json({ error: 'Forbidden: email not allowed for admin API.' }, 403);
  if (access.role !== 'owner' && !access.permissions.includes('inquiries')) {
    return json({ error: 'Forbidden' }, 403);
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    inquiryId?: string;
    inquiryIds?: unknown;
    folder?: string;
    query?: string;
    category?: string;
    assigned?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
    assignee?: string;
    note?: string;
    reply?: string;
    sendEmail?: boolean;
  };

  const action = String(body.action ?? '').trim();
  const ids = Array.isArray(body.inquiryIds)
    ? body.inquiryIds.map((id) => String(id ?? '').trim()).filter(Boolean)
    : [];
  const inquiryId = String(body.inquiryId ?? '').trim();

  if (action === 'list') {
    const folder = folderOf(String(body.folder ?? 'open'));
    const query = String(body.query ?? '').trim().toLowerCase();
    const category = String(body.category ?? '').trim().toLowerCase();
    const assigned = String(body.assigned ?? '').trim().toLowerCase();
    const sort = String(body.sort ?? 'newest').trim().toLowerCase();
    const page = Math.max(1, Number(body.page ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(10, Number(body.pageSize ?? 25) || 25));
    const loaded = await admin.from('contact_inquiries').select(LIST_COLUMNS).order('created_at', { ascending: false }).limit(500);
    if (loaded.error) return json({ error: 'Could not load inquiries.' }, 500);
    const rows = (loaded.data ?? []) as Array<Record<string, unknown>>;
    const counts = {
      all: rows.filter((row) => matchesFolder(row, 'all')).length,
      unread: rows.filter((row) => matchesFolder(row, 'unread')).length,
      open: rows.filter((row) => matchesFolder(row, 'open')).length,
      awaiting: rows.filter((row) => matchesFolder(row, 'awaiting')).length,
      resolved: rows.filter((row) => matchesFolder(row, 'resolved')).length,
      spam: rows.filter((row) => matchesFolder(row, 'spam')).length,
    };
    let filtered = rows.filter((row) => matchesFolder(row, folder));
    if (category) filtered = filtered.filter((row) => String(row.inquiry_type ?? '').toLowerCase() === category);
    if (assigned === 'unassigned') filtered = filtered.filter((row) => !String(row.assigned_to ?? '').trim());
    if (assigned && assigned !== 'unassigned') {
      filtered = filtered.filter((row) => String(row.assigned_to ?? '').toLowerCase() === assigned);
    }
    if (query) {
      filtered = filtered.filter((row) => {
        const hay = [row.name, row.email, row.phone, row.subject, row.message, row.reference_code, row.booking_reference]
          .map((value) => String(value ?? '').toLowerCase())
          .join(' ');
        return hay.includes(query);
      });
    }
    filtered.sort((a, b) => {
      if (sort === 'oldest') return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
      if (sort === 'sender') return String(a.name ?? '').localeCompare(String(b.name ?? ''));
      return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
    });
    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map((row) => ({
      id: row.id,
      name: row.name,
      subject: row.subject,
      preview: preview(String(row.message ?? '')),
      inquiry_type: row.inquiry_type,
      status: row.status,
      created_at: row.created_at,
      read_at: row.read_at,
      assigned_to: row.assigned_to,
      awaiting_response: Boolean(row.awaiting_response),
      reference_code: row.reference_code,
    }));
    return json({
      items,
      total,
      page,
      pageSize,
      counts,
      assignees: await assignees(admin, owner),
      role: access.role,
    });
  }

  if (action === 'detail') {
    if (!inquiryId) return json({ error: 'Choose an inquiry.' }, 400);
    const loaded = await admin.from('contact_inquiries').select(LIST_COLUMNS).eq('id', inquiryId).maybeSingle();
    if (loaded.error || !loaded.data) return json({ error: 'Inquiry not found.' }, 404);
    const notes = await admin
      .from('contact_inquiry_notes')
      .select('id, author_email, body, created_at')
      .eq('inquiry_id', inquiryId)
      .order('created_at', { ascending: true });
    const replies = await admin
      .from('contact_inquiry_replies')
      .select('id, author_email, body, email_status, created_at')
      .eq('inquiry_id', inquiryId)
      .order('created_at', { ascending: true });
    return json({
      item: loaded.data,
      notes: notes.data ?? [],
      replies: replies.data ?? [],
      assignees: await assignees(admin, owner),
    });
  }

  async function updateIds(patch: Record<string, unknown>, targetIds: string[]) {
    if (targetIds.length === 0) return json({ error: 'Choose at least one inquiry.' }, 400);
    const updated = await admin.from('contact_inquiries').update(patch).in('id', targetIds);
    if (updated.error) return json({ error: 'Could not update inquiries.' }, 500);
    return json({ ok: true, updated: targetIds.length });
  }

  if (action === 'mark_read') {
    const targetIds = ids.length ? ids : inquiryId ? [inquiryId] : [];
    return updateIds({ read_at: new Date().toISOString() }, targetIds);
  }

  if (action === 'resolve') {
    const targetIds = ids.length ? ids : inquiryId ? [inquiryId] : [];
    const response = await updateIds({ status: 'resolved', awaiting_response: false, read_at: new Date().toISOString() }, targetIds);
    if (response.ok) await recordAdminAudit(admin, email, 'resolve_inquiry', targetIds[0] ?? null, { count: targetIds.length });
    return response;
  }

  if (action === 'reopen') {
    if (!inquiryId) return json({ error: 'Choose an inquiry.' }, 400);
    const current = await admin.from('contact_inquiries').select('status, previous_status').eq('id', inquiryId).maybeSingle();
    if (!current.data) return json({ error: 'Inquiry not found.' }, 404);
    const status = String(current.data.status ?? '');
    const restored = status === 'spam' ? String(current.data.previous_status ?? 'new') || 'new' : 'new';
    const next = restored === 'resolved' || restored === 'spam' ? 'new' : restored;
    const updated = await admin
      .from('contact_inquiries')
      .update({ status: next, previous_status: null, spam_reason: null, awaiting_response: false })
      .eq('id', inquiryId);
    if (updated.error) return json({ error: 'Could not reopen this inquiry.' }, 500);
    await recordAdminAudit(admin, email, 'reopen_inquiry', inquiryId, { status: next });
    return json({ ok: true });
  }

  if (action === 'mark_spam') {
    const targetIds = ids.length ? ids : inquiryId ? [inquiryId] : [];
    if (targetIds.length === 0) return json({ error: 'Choose at least one inquiry.' }, 400);
    const current = await admin.from('contact_inquiries').select('id, status').in('id', targetIds);
    if (current.error) return json({ error: 'Could not update inquiries.' }, 500);
    for (const row of current.data ?? []) {
      const status = String(row.status ?? 'new');
      if (status === 'spam') continue;
      const updated = await admin
        .from('contact_inquiries')
        .update({ previous_status: status, status: 'spam', awaiting_response: false, spam_reason: 'employee' })
        .eq('id', row.id);
      if (updated.error) return json({ error: 'Could not move inquiries to spam.' }, 500);
    }
    await recordAdminAudit(admin, email, 'mark_inquiry_spam', targetIds[0] ?? null, { count: targetIds.length });
    return json({ ok: true, updated: targetIds.length });
  }

  if (action === 'assign') {
    const targetIds = ids.length ? ids : inquiryId ? [inquiryId] : [];
    const assignee = String(body.assignee ?? '').trim().toLowerCase();
    const allowed = await assignees(admin, owner);
    if (assignee && !allowed.some((item) => item.email === assignee)) {
      return json({ error: 'Choose a Traverion employee.' }, 400);
    }
    const response = await updateIds({ assigned_to: assignee || null }, targetIds);
    if (response.ok) await recordAdminAudit(admin, email, 'assign_inquiry', targetIds[0] ?? null, { count: targetIds.length });
    return response;
  }

  if (action === 'add_note') {
    if (!inquiryId) return json({ error: 'Choose an inquiry.' }, 400);
    const note = String(body.note ?? '').trim();
    if (note.length < 3) return json({ error: 'A note of at least 3 characters is required.' }, 400);
    const inserted = await admin.from('contact_inquiry_notes').insert({
      inquiry_id: inquiryId,
      author_email: email,
      body: note,
    });
    if (inserted.error) return json({ error: 'Could not save the note.' }, 500);
    return json({ ok: true });
  }

  if (action === 'reply') {
    if (!inquiryId) return json({ error: 'Choose an inquiry.' }, 400);
    const reply = String(body.reply ?? '').trim();
    if (reply.length < 2) return json({ error: 'Write a reply before sending.' }, 400);
    const loaded = await admin
      .from('contact_inquiries')
      .select('id, name, email, subject, reference_code, status')
      .eq('id', inquiryId)
      .maybeSingle();
    if (!loaded.data) return json({ error: 'Inquiry not found.' }, 404);
    if (String(loaded.data.status ?? '') === 'spam') return json({ error: 'Restore this inquiry before replying.' }, 400);

    let emailStatus = 'recorded';
    let providerId: string | null = null;
    if (body.sendEmail === true) {
      const apiKey = Deno.env.get('RESEND_API_KEY') ?? '';
      const fromEmail = Deno.env.get('CONTACT_EMAIL_FROM') ?? Deno.env.get('SUPPLIER_EMAIL_FROM') ?? COMM_FROM_DEFAULT;
      if (!apiKey) return json({ error: 'Email sending is not configured.' }, 500);
      const reference = String(loaded.data.reference_code ?? '').trim();
      const subject = `Re: ${String(loaded.data.subject ?? 'Your Traverion inquiry')}${reference ? ` — ${reference}` : ''}`;
      const sent = await sendResendEmail({
        apiKey,
        from: fromEmail,
        to: [String(loaded.data.email ?? '')],
        replyTo: COMM_REPLY_INFO,
        subject: subject.slice(0, 200),
        text: `${reply}\n\nTraverion Support`,
        html: `<p>${reply.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p><p>Traverion Support</p>`,
      });
      if (!sent.ok) {
        emailStatus = 'failed';
      } else {
        emailStatus = 'sent';
        providerId = sent.id;
      }
    }

    const inserted = await admin.from('contact_inquiry_replies').insert({
      inquiry_id: inquiryId,
      author_email: email,
      body: reply,
      email_status: emailStatus,
      provider_message_id: providerId,
    });
    if (inserted.error) return json({ error: 'Could not record the reply.' }, 500);
    await admin
      .from('contact_inquiries')
      .update({ awaiting_response: true, read_at: new Date().toISOString(), status: 'new' })
      .eq('id', inquiryId);
    if (emailStatus === 'failed') return json({ error: 'The reply was saved, but the email could not be sent.', recorded: true }, 502);
    return json({ ok: true, email_status: emailStatus });
  }

  return json({ error: 'Unknown action.' }, 400);
});
