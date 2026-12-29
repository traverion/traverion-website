import { supabase } from '../lib/supabase';

export type SupplierPortalNotificationVariant = 'info' | 'warning' | 'success' | 'urgent' | 'maintenance';
export type SupplierPortalNotificationAudience = 'all' | 'supplier' | 'suppliers' | 'country' | 'destination' | 'verification' | 'product_type';

export type SupplierPortalNotificationRow = {
  id: string;
  title: string;
  body: string;
  variant: SupplierPortalNotificationVariant;
  audience?: SupplierPortalNotificationAudience;
  supplier_user_id?: string | null;
  created_at: string;
  action_label?: string | null;
  action_url?: string | null;
  publish_at?: string | null;
  expires_at?: string | null;
  read_at?: string | null;
  dismissed_at?: string | null;
  status?: string | null;
};

export async function fetchSupplierPortalNotifications(): Promise<SupplierPortalNotificationRow[]> {
  if (!supabase) return [];
  const rpc = await supabase.rpc('supplier_list_portal_announcements');
  if (!rpc.error) {
    const now = Date.now();
    return ((rpc.data ?? []) as SupplierPortalNotificationRow[]).filter((row) => {
      if (row.status && row.status !== 'published') return false;
      if (row.publish_at && new Date(row.publish_at).getTime() > now) return false;
      if (row.expires_at && new Date(row.expires_at).getTime() <= now) return false;
      return true;
    });
  }
  const { data, error } = await supabase
    .from('supplier_portal_notifications')
    .select('id, title, body, variant, audience, supplier_user_id, created_at, status, publish_at, expires_at, action_label, action_url')
    .eq('status', 'published')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  const now = Date.now();
  return ((data ?? []) as SupplierPortalNotificationRow[]).filter((row) => {
    if (row.publish_at && new Date(row.publish_at).getTime() > now) return false;
    if (row.expires_at && new Date(row.expires_at).getTime() <= now) return false;
    return true;
  });
}

export async function markSupplierPortalAnnouncement(id: string, dismiss: boolean): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('supplier_mark_portal_announcement', {
    p_notification_id: id,
    p_dismiss: dismiss,
  });
  if (error) throw new Error(error.message);
}
