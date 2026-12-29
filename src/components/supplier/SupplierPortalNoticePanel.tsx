import { AlertTriangle, CheckCircle, Info, Wrench, X } from 'lucide-react';
import type { SupplierPortalNotificationRow } from '../../data/supabase-supplier-portal-notifications';
import { useSupplierPortalAnnouncements } from '../../hooks/useSupplierPortalAnnouncements';
import ErrorState from '../ErrorState';
import { USER_ERROR, userFacingError } from '../../lib/userFacingError';
import { homeAnnouncements, openSupplierAnnouncementCenter } from '../../lib/supplier-portal-announcements';

function variantStyles(variant: SupplierPortalNotificationRow['variant']) {
  switch (variant) {
    case 'warning':
      return { wrap: 'partner-announcement partner-announcement--warning', icon: AlertTriangle };
    case 'urgent':
      return { wrap: 'partner-announcement partner-announcement--urgent', icon: AlertTriangle };
    case 'success':
      return { wrap: 'partner-announcement partner-announcement--success', icon: CheckCircle };
    case 'maintenance':
      return { wrap: 'partner-announcement partner-announcement--maintenance', icon: Wrench };
    default:
      return { wrap: 'partner-announcement partner-announcement--info', icon: Info };
  }
}

type SupplierPortalNoticePanelProps = {
  userId: string;
};

export default function SupplierPortalNoticePanel({ userId }: SupplierPortalNoticePanelProps) {
  const { rows, loading, error, load, dismiss } = useSupplierPortalAnnouncements(Boolean(userId));
  const { visible, hiddenCount } = homeAnnouncements(rows);

  if (loading && rows.length === 0) return null;

  if (error) {
    return (
      <ErrorState
        className="py-2"
        title="Announcements unavailable"
        body={userFacingError(error, USER_ERROR.generic)}
        retry={{ onClick: () => void load() }}
      />
    );
  }

  if (visible.length === 0) return null;

  return (
    <div className="partner-announcement-stack">
      {visible.map((notice) => {
        const styles = variantStyles(notice.variant);
        const Icon = styles.icon;
        return (
          <article key={notice.id} className={styles.wrap}>
            <Icon className="partner-announcement__icon" aria-hidden />
            <div className="partner-announcement__body">
              <p className="partner-announcement__title">{notice.title}</p>
              <p className="partner-announcement__message">{notice.body}</p>
              {notice.action_label && notice.action_url ? (
                <a href={notice.action_url} className="partner-announcement__action">
                  {notice.action_label}
                </a>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => void dismiss(notice.id)}
              className="partner-announcement__dismiss"
              aria-label="Dismiss this announcement"
            >
              <X className="h-4 w-4" />
            </button>
          </article>
        );
      })}
      {hiddenCount > 0 ? (
        <button type="button" className="partner-announcement-more" onClick={() => openSupplierAnnouncementCenter()}>
          {hiddenCount} more {hiddenCount === 1 ? 'announcement' : 'announcements'}
        </button>
      ) : null}
    </div>
  );
}
