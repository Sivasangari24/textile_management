import { AlertBanner, StatusBadge } from './Feedback.jsx';

const CONFIDENCE_BADGE = {
  high: 'badge-success',
  medium: 'badge-warning',
  low: 'badge-neutral',
};

/**
 * Display cautious, advisory-only AI defect analysis returned by the server.
 * Never alters or overrides manual pass/fail inspection decisions.
 */
export function AiAdvisoryCard({
  analysis,
  analyzing = false,
  analysisError = '',
  onClearError,
  onSaveAdvisory,
  savingAdvisory = false,
  onReviewDecision,
}) {
  if (!analyzing && !analysisError && !analysis) {
    return null;
  }

  return (
    <div className="ai-advisory-card" role="region" aria-label="AI Defect Advisory">
      <div className="ai-advisory-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <strong style={{ color: 'var(--text)' }}>AI Defect Detection Advisory</strong>
          <span className="badge badge-warning">Advisory only</span>
          {analysis?.needsHumanReview && (
            <span className="badge badge-warning">Human review recommended</span>
          )}
        </div>
        {analysis?.confidence && (
          <span className={`badge ${CONFIDENCE_BADGE[analysis.confidence] || 'badge-neutral'}`}>
            Confidence: {analysis.confidence}
          </span>
        )}
      </div>

      {analyzing && (
        <div className="ai-advisory-loading" role="status" aria-live="polite">
          <div className="spinner spinner-inline" aria-hidden="true" />
          <span>Analyzing uploaded photo for visible yarn defects...</span>
        </div>
      )}

      {analysisError && (
        <div style={{ marginTop: '0.5rem' }}>
          <AlertBanner
            type="info"
            message={`${analysisError} Inspection results can still be entered and saved manually.`}
            onClose={onClearError}
          />
        </div>
      )}

      {analysis && !analyzing && (
        <div className="ai-advisory-body">
          <div className="ai-advisory-row">
            <div>
              <span className="ai-advisory-label">Suspected defect</span>
              <div className="ai-advisory-value">{analysis.suspectedDefect}</div>
            </div>
            <div>
              <span className="ai-advisory-label">Human verification</span>
              <div className="ai-advisory-value">
                {analysis.needsHumanReview ? 'Required before sign-off' : 'Confirm visually'}
              </div>
            </div>
          </div>

          <div>
            <span className="ai-advisory-label">Explanation</span>
            <p className="ai-advisory-explanation">{analysis.explanation}</p>
          </div>

          <div className="ai-advisory-footer">
            <span className="ai-provider-pill">
              <StatusBadge value={analysis.fallbackUsed ? 'recheck' : 'active'} />
              <span>
                {analysis.providerStatus ||
                  (analysis.providerUsed === 'groq'
                    ? 'Analyzed with Groq fallback provider'
                    : 'Analyzed with Gemini primary provider')}
              </span>
            </span>

            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
              {analysis.reviewStatus && (
                <span
                  className={`badge ${
                    analysis.reviewStatus === 'accepted'
                      ? 'badge-success'
                      : analysis.reviewStatus === 'dismissed'
                        ? 'badge-neutral'
                        : 'badge-warning'
                  }`}
                >
                  {analysis.reviewStatus === 'accepted'
                    ? 'Accepted by Inspector'
                    : analysis.reviewStatus === 'dismissed'
                      ? 'Dismissed'
                      : 'Pending Review'}
                </span>
              )}

              {onReviewDecision && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onReviewDecision('accepted')}
                  >
                    Accept Finding
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onReviewDecision('dismissed')}
                  >
                    Dismiss Finding
                  </button>
                </>
              )}

              {onSaveAdvisory && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={savingAdvisory}
                  onClick={onSaveAdvisory}
                >
                  {savingAdvisory ? 'Saving advisory...' : 'Save Advisory Note'}
                </button>
              )}
            </div>
          </div>

          <p className="ai-disclaimer">
            Advisory note only — does not automatically mark inspections as passed or failed.
          </p>
        </div>
      )}
    </div>
  );
}
