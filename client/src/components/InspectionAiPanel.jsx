import { AI_CATEGORY_LABELS, AI_CATEGORY_OPTIONS } from '../constants/inspections.js';
import { AlertBanner, StatusBadge } from './Feedback.jsx';

const STATUS_LABEL_MAP = {
  pending: 'Pending',
  complete: 'Complete',
  failed: 'Failed',
};

const CONFIDENCE_BADGE = {
  high: 'badge-success',
  medium: 'badge-warning',
  low: 'badge-neutral',
};

/**
 * Displays automatic AI textile inspection results in either editable review mode (form)
 * or read-only advisory mode (saved inspection detail).
 * Never sets or modifies the inspector's official pass/fail inspection result.
 */
export function InspectionAiPanel({
  aiInspection,
  editable = false,
  onUpdateFinding,
  onSetFindingReviewStatus,
  onRetry,
  retrying = false,
}) {
  if (!aiInspection || aiInspection.status === 'none') {
    return null;
  }

  const status = aiInspection.status || 'pending';
  const findings = Array.isArray(aiInspection.findings) ? aiInspection.findings : [];
  const activeCount = findings.filter((f) => f.reviewStatus !== 'dismissed').length;

  return (
    <div className="ai-advisory-card" role="region" aria-label="AI Textile Inspection Analysis">
      <div className="ai-advisory-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <strong style={{ color: 'var(--text)' }}>Automatic AI Image Inspection</strong>
          <span className="badge badge-warning">Advisory only</span>
          <StatusBadge value={status === 'complete' ? 'passed' : status === 'failed' ? 'failed' : 'pending'} />
          <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Analysis status: <strong>{STATUS_LABEL_MAP[status] || status}</strong>
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          {aiInspection.providerLabel && (
            <span className="badge badge-info">{aiInspection.providerLabel}</span>
          )}
          {aiInspection.reusedExisting && (
            <span className="badge badge-neutral">Reused cached analysis</span>
          )}
        </div>
      </div>

      {status === 'pending' && (
        <div className="ai-advisory-loading" role="status" aria-live="polite">
          <div className="spinner spinner-inline" aria-hidden="true" />
          <span>Running single-pass AI visual check on confirmed Cloudinary image...</span>
        </div>
      )}

      {status === 'failed' && (
        <div style={{ marginTop: '0.65rem' }}>
          <AlertBanner
            type="info"
            message={
              aiInspection.errorMessage ||
              'AI analysis could not be completed. Your entered inspection fields and photo are preserved.'
            }
          />
          {editable && onRetry && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={retrying}
              onClick={onRetry}
            >
              {retrying ? 'Retrying AI Analysis...' : 'Retry AI Analysis'}
            </button>
          )}
        </div>
      )}

      {status === 'complete' && (
        <div className="ai-advisory-body">
          {findings.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.92rem' }}>
              No clear visible defects identified automatically. Confirm physically before
              finalizing your inspection result.
            </p>
          ) : (
            <div className="ai-findings-list">
              {editable && (
                <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  Review, edit, accept, or dismiss AI suggestions below ({activeCount} included in
                  final record):
                </div>
              )}

              {findings.map((finding, idx) => {
                const isDismissed = finding.reviewStatus === 'dismissed';
                const isAccepted = finding.reviewStatus === 'accepted';
                return (
                  <div
                    key={finding.id || `finding-${idx}`}
                    className={`ai-finding-card ${isDismissed ? 'ai-finding-dismissed' : ''}`}
                  >
                    <div className="ai-finding-top">
                      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        {!editable && (
                          <span className="badge badge-info">
                            {AI_CATEGORY_LABELS[finding.category] || finding.category}
                          </span>
                        )}
                        <span
                          className={`badge ${CONFIDENCE_BADGE[finding.confidence] || 'badge-neutral'}`}
                        >
                          Confidence: {finding.confidence}
                        </span>
                        <span
                          className={`badge ${
                            isAccepted
                              ? 'badge-success'
                              : isDismissed
                                ? 'badge-neutral'
                                : 'badge-warning'
                          }`}
                        >
                          {isAccepted ? 'Accepted' : isDismissed ? 'Dismissed' : 'Pending review'}
                        </span>
                      </div>

                      {editable && onSetFindingReviewStatus && (
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                          {!isAccepted && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => onSetFindingReviewStatus(finding.id, 'accepted')}
                            >
                              Accept
                            </button>
                          )}
                          {isDismissed ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => onSetFindingReviewStatus(finding.id, 'pending')}
                            >
                              Restore
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => onSetFindingReviewStatus(finding.id, 'dismissed')}
                            >
                              Dismiss
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {editable && onUpdateFinding && !isDismissed ? (
                      <div className="ai-finding-edit-grid">
                        <div className="form-field" style={{ marginBottom: 0 }}>
                          <label htmlFor={`finding-cat-${finding.id}`}>Category</label>
                          <select
                            id={`finding-cat-${finding.id}`}
                            className="select"
                            value={finding.category}
                            onChange={(e) =>
                              onUpdateFinding(finding.id, { category: e.target.value })
                            }
                          >
                            {AI_CATEGORY_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="form-field" style={{ marginBottom: 0 }}>
                          <label htmlFor={`finding-desc-${finding.id}`}>Finding Description</label>
                          <input
                            id={`finding-desc-${finding.id}`}
                            type="text"
                            className="input"
                            value={finding.description}
                            onChange={(e) =>
                              onUpdateFinding(finding.id, { description: e.target.value })
                            }
                          />
                        </div>

                        <div className="form-field" style={{ marginBottom: 0 }}>
                          <label htmlFor={`finding-evid-${finding.id}`}>Visual Evidence</label>
                          <input
                            id={`finding-evid-${finding.id}`}
                            type="text"
                            className="input"
                            value={finding.evidence}
                            onChange={(e) =>
                              onUpdateFinding(finding.id, { evidence: e.target.value })
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <div style={{ marginTop: '0.45rem' }}>
                        <div style={{ fontWeight: 600, color: 'var(--text)' }}>
                          {finding.description}
                        </div>
                        <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                          Evidence: {finding.evidence}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {aiInspection.limitations && (
            <div className="ai-limitations-box">
              <span className="ai-advisory-label">Image Limitations &amp; Uncertainty</span>
              <p style={{ margin: '0.2rem 0 0', fontSize: '0.88rem', color: 'var(--text)' }}>
                {aiInspection.limitations}
              </p>
            </div>
          )}

          {editable && onRetry && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={retrying}
                onClick={onRetry}
              >
                {retrying ? 'Re-analyzing...' : 'Retry AI Analysis'}
              </button>
            </div>
          )}

          <p className="ai-disclaimer">
            Advisory note only — AI findings never automatically change inspection pass/fail status
            or official batch status.
          </p>
        </div>
      )}
    </div>
  );
}
