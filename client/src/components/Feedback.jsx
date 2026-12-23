export function LoadingState({ message = 'Loading...' }) {
  return (
    <div className="card state-box" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <p style={{ margin: 0 }}>{message}</p>
    </div>
  );
}

export function EmptyState({ title = 'No records found', description, action }) {
  return (
    <div className="card state-box">
      <h3 style={{ margin: '0 0 0.35rem', color: 'var(--text)' }}>{title}</h3>
      {description && <p style={{ margin: '0 0 1rem' }}>{description}</p>}
      {action}
    </div>
  );
}

export function AlertBanner({ type = 'info', message, onClose }) {
  if (!message) return null;
  const cls =
    type === 'success' ? 'alert-success' : type === 'error' ? 'alert-error' : 'alert-info';

  return (
    <div className={`alert ${cls}`} role="alert">
      <span>{message}</span>
      {onClose && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onClose}
          aria-label="Dismiss message"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

const BADGE_VARIANT_MAP = {
  passed: 'badge-success',
  inspected: 'badge-success',
  active: 'badge-success',
  excellent: 'badge-success',
  good: 'badge-info',
  in_progress: 'badge-info',
  ready_for_inspection: 'badge-warning',
  conditional_pass: 'badge-warning',
  acceptable: 'badge-warning',
  recheck: 'badge-warning',
  minor: 'badge-warning',
  pending: 'badge-neutral',
  planned: 'badge-neutral',
  none: 'badge-neutral',
  failed: 'badge-danger',
  inactive: 'badge-danger',
  on_hold: 'badge-danger',
  major: 'badge-danger',
  critical: 'badge-danger',
  poor: 'badge-danger',
};

export function StatusBadge({ value }) {
  const normalized = String(value || 'unknown').toLowerCase();
  const variant = BADGE_VARIANT_MAP[normalized] || 'badge-neutral';
  const label = normalized.replace(/_/g, ' ');
  return <span className={`badge ${variant}`}>{label}</span>;
}

/**
 * Format official inspector-saved inspection result consistently as
 * PASS, FAIL, or PENDING/REVIEW without ever treating pending/recheck as pass/fail.
 */
export function formatOfficialInspectionStatus(result) {
  const normalized = String(result || 'pending').toLowerCase();
  if (normalized === 'passed') {
    return { code: 'PASS', label: 'PASS', variant: 'badge-success' };
  }
  if (normalized === 'failed') {
    return { code: 'FAIL', label: 'FAIL', variant: 'badge-danger' };
  }
  if (normalized === 'conditional_pass' || normalized === 'recheck') {
    return { code: 'PENDING/REVIEW', label: 'PENDING/REVIEW', variant: 'badge-warning' };
  }
  return { code: 'PENDING/REVIEW', label: 'PENDING/REVIEW', variant: 'badge-neutral' };
}

export function OfficialStatusBadge({ value }) {
  const info = formatOfficialInspectionStatus(value);
  return <span className={`badge ${info.variant}`}>{info.label}</span>;
}
