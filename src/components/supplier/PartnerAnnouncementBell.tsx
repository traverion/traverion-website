import { useEffect, useRef, useState } from 'react';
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
  const unread = unreadAnnouncementCount(rows);
  const current = currentAnnouncements(rows);
  const previous = previousAnnouncements(rows);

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
    if (!open) return;
    void markCurrentReadRef.current();
  }, [open]);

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
          if (!open) void load();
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
            ) : current.length === 0 && previous.length === 0 ? (
              <p className="partner-announcement-center__empty">No announcements yet.</p>
            ) : (
              <>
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
