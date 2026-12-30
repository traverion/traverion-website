import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { useSupplierPortalAnnouncements } from '../../hooks/useSupplierPortalAnnouncements';
import {
  currentAnnouncements,
  previousAnnouncements,
  SUPPLIER_ANNOUNCEMENT_CENTER_EVENT,
  unreadAnnouncementCount,
} from '../../lib/supplier-portal-announcements';
import { announcementTypeLabel } from '../../lib/admin-supplier-announcements';
import {
  fetchSupplierActivityNotifications,
  markSupplierActivityNotificationRead,
  type SupplierActivityNotificationRow,
} from '../../data/supabase-supplier-activity-notifications';
import { navigateSupplierUrl } from '../../lib/supplierPortalNavigation';
import { PARTNER_APP_BASE } from '../../lib/partnerPortalPaths';

type Props = {
  enabled: boolean;
};

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

export default function PartnerAnnouncementBell({ enabled }: Props) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const { rows, loading, error, load, markRead, markCurrentRead } = useSupplierPortalAnnouncements(enabled);
  const [activity, setActivity] = useState<SupplierActivityNotificationRow[]>([]);
  const unread = unreadAnnouncementCount(rows) + activity.filter((row) => !row.read_at).length;
  const current = currentAnnouncements(rows);
  const previous = previousAnnouncements(rows);

  const loadActivity = useCallback(async () => {
    if (!enabled) return;
    try {
      setActivity(await fetchSupplierActivityNotifications(25));
    } catch {
      setActivity([]);
    }
  }, [enabled]);

  useDialogFocus(open, panelRef, () => setOpen(false));

  useEffect(() => {
    if (!enabled) return;
    const openCenter = () => {
      setOpen(true);
      void load();
    };
    window.addEventListener(SUPPLIER_ANNOUNCEMENT_CENTER_EVENT, openCenter);
    return () => window.removeEventListener(SUPPLIER_ANNOUNCEMENT_CENTER_EVENT, openCenter);
  }, [enabled, load]);

  const markCurrentReadRef = useRef(markCurrentRead);
  markCurrentReadRef.current = markCurrentRead;

  useEffect(() => {
    if (!enabled) return;
    void loadActivity();
    const id = window.setInterval(() => void loadActivity(), 60_000);
    return () => window.clearInterval(id);
  }, [enabled, loadActivity]);

  useEffect(() => {
    if (!open) return;
    void markCurrentReadRef.current();
    void loadActivity();
  }, [open, loadActivity]);

  const openActivity = async (row: SupplierActivityNotificationRow) => {
    if (!row.read_at) {
      await markSupplierActivityNotificationRead(row.id);
      setActivity((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, read_at: new Date().toISOString() } : item))
      );
    }
    setOpen(false);
    const path = (row.href_path ?? '').trim();
    if (path.startsWith('/partner')) {
      navigateSupplierUrl(path);
      return;
    }
    if (row.review_id) {
      navigateSupplierUrl(`${PARTNER_APP_BASE}/reviews?highlight=${encodeURIComponent(row.review_id)}`);
      return;
    }
    navigateSupplierUrl(`${PARTNER_APP_BASE}/reviews`);
  };

  if (!enabled) return null;

  return (
    <div>
      <button
        type="button"
        className="partner-announcement-bell"
        aria-label={unread > 0 ? `Announcements, ${unread} unread` : 'Announcements'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen((value) => !value);
          if (!open) {
            void load();
            void loadActivity();
          }
        }}
      >
        <Bell className="h-4 w-4" aria-hidden />
        {unread > 0 ? (
          <span className="partner-announcement-bell__count">{unread > 9 ? '9+' : unread}</span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Announcement center"
          className="partner-announcement-center"
        >
          <div className="partner-announcement-center__head">
            <p>Announcements</p>
          </div>
          <div className="partner-announcement-center__body">
            {loading && rows.length === 0 ? (
              <p className="partner-announcement-center__empty">Loading…</p>
            ) : error ? (
              <p className="partner-announcement-center__empty">{error}</p>
            ) : current.length === 0 && previous.length === 0 && activity.length === 0 ? (
              <p className="partner-announcement-center__empty">No announcements yet.</p>
            ) : (
              <>
                {activity.length > 0 ? (
                  <section>
                    <p className="partner-announcement-center__label">Updates</p>
                    <ul>
                      {activity.map((row) => (
                        <li key={row.id}>
                          <button
                            type="button"
                            className={`partner-announcement-center__item${row.read_at ? '' : ' is-unread'}`}
                            onClick={() => void openActivity(row)}
                          >
                            <span className="partner-announcement-center__meta">{formatWhen(row.created_at)}</span>
                            <span className="partner-announcement-center__title">{row.title}</span>
                            <span className="partner-announcement-center__message">{row.body}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {current.length > 0 ? (
                  <section>
                    <p className="partner-announcement-center__label">Current</p>
                    <ul>
                      {current.map((row) => (
                        <li key={row.id}>
                          <button
                            type="button"
                            className={`partner-announcement-center__item${row.read_at ? '' : ' is-unread'}`}
                            onClick={() => void markRead(row.id)}
                          >
                            <span className="partner-announcement-center__meta">
                              {announcementTypeLabel(row.variant)} · {formatWhen(row.publish_at || row.created_at)}
                            </span>
                            <span className="partner-announcement-center__title">{row.title}</span>
                            <span className="partner-announcement-center__message">{row.body}</span>
                            {row.action_label && row.action_url ? (
                              <a href={row.action_url} className="partner-announcement__action" onClick={(event) => event.stopPropagation()}>
                                {row.action_label}
                              </a>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {previous.length > 0 ? (
                  <section>
                    <p className="partner-announcement-center__label">Previous</p>
                    <ul>
                      {previous.map((row) => (
                        <li key={row.id} className="partner-announcement-center__item is-previous">
                          <span className="partner-announcement-center__meta">
                            {announcementTypeLabel(row.variant)} · {formatWhen(row.publish_at || row.created_at)}
                          </span>
                          <span className="partner-announcement-center__title">{row.title}</span>
                          <span className="partner-announcement-center__message">{row.body}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
