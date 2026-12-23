import { Link } from 'react-router-dom';
import { formatDisplayDate } from '../constants/production.js';
import { useNotifications } from '../context/NotificationContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLES } from '../constants/roles.js';

/**
 * Displays unread production/inspection assignment alerts before an inspector starts work,
 * with batch details, assignment date, quick links, and Mark as Read actions.
 */
export function AssignmentAlertsBanner({ highlightBatchId = '' }) {
  const { user } = useAuth();
  const { notifications, unreadCount, error, refreshNotifications, markAsRead, markAllAsRead } =
    useNotifications();

  const unreadAlerts = notifications.filter((item) => !item.isRead);
  if (unreadAlerts.length === 0 && !error) {
    return null;
  }

  const isInspector = user?.role === ROLES.PRODUCTION_INSPECTOR;

  return (
    <div
      className="card"
      role="region"
      aria-label="Assignment Alerts"
      style={{
        marginBottom: '1.15rem',
        background: 'var(--warning-soft, #fbf2de)',
        borderColor: '#e3c894',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.6rem',
          flexWrap: 'wrap',
          marginBottom: unreadAlerts.length > 0 ? '0.65rem' : 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <strong style={{ color: 'var(--text)' }}>New Batch Assignment Alerts</strong>
          {unreadCount > 0 && (
            <span className="badge badge-warning">{unreadCount} unread</span>
          )}
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {error && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={refreshNotifications}
            >
              Retry Alerts
            </button>
          )}
          {unreadAlerts.length > 1 && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={markAllAsRead}>
              Mark all read
            </button>
          )}
        </div>
      </div>

      {error && (
        <p style={{ margin: '0.25rem 0', fontSize: '0.86rem', color: 'var(--danger)' }}>{error}</p>
      )}

      {unreadAlerts.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          {unreadAlerts.map((alert) => {
            const isHighlighted = highlightBatchId && alert.batch === highlightBatchId;
            return (
              <div
                key={alert._id}
                style={{
                  background: '#fffdf8',
                  border: isHighlighted
                    ? '1.5px solid var(--primary)'
                    : '1px solid var(--border)',
                  borderRadius: 6,
                  padding: '0.65rem 0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <span className="badge badge-warning">Unread</span>
                    <strong>{alert.batchCode}</strong>
                    <span>— {alert.productType}</span>
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                    Assigned on {formatDisplayDate(alert.assignedAt)}
                    {alert.assignedByName ? ` by ${alert.assignedByName}` : ''}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <Link to={`/batches/${alert.batch}`} className="btn btn-secondary btn-sm">
                    Open Assigned Batch
                  </Link>
                  {isInspector && (
                    <Link
                      to={`/inspections/new?batchId=${alert.batch}`}
                      className="btn btn-primary btn-sm"
                    >
                      Inspect Batch
                    </Link>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => markAsRead(alert._id)}
                  >
                    Mark as read
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
