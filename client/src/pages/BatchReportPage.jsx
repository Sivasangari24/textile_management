import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest, downloadPdfBlob } from '../api/http.js';
import { formatDisplayDate } from '../constants/production.js';
import {
  AlertBanner,
  EmptyState,
  LoadingState,
  OfficialStatusBadge,
  StatusBadge,
} from '../components/Feedback.jsx';

export function BatchReportPage() {
  const { id } = useParams();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [pdfSuccess, setPdfSuccess] = useState('');

  useEffect(() => {
    let active = true;
    async function loadBatchReport() {
      setLoading(true);
      setError('');
      try {
        const data = await apiRequest(`/api/batches/${id}/report`);
        if (active) setReport(data.report);
      } catch (err) {
        if (active) setError(err.message || 'Could not load batch quality report');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadBatchReport();
    return () => {
      active = false;
    };
  }, [id]);

  async function handleDownloadPdf() {
    if (!report || downloading) return;
    setPdfError('');
    setPdfSuccess('');
    setDownloading(true);
    try {
      const res = await downloadPdfBlob(
        `/api/batches/${id}/report.pdf`,
        report.reportFilename || `batch-${report.batch?.batchCode || id}-quality-report.pdf`
      );
      setPdfSuccess(`Downloaded ${res.filename}.`);
    } catch (err) {
      setPdfError(err.message || 'PDF download failed. You can still review or print the preview.');
    } finally {
      setDownloading(false);
    }
  }

  if (loading) {
    return <LoadingState message="Generating batch quality report..." />;
  }

  if (error || !report) {
    return (
      <section>
        <AlertBanner
          type="error"
          message={error || 'Unable to display report for this production batch.'}
        />
        <Link to="/batches" className="btn btn-secondary">
          Back to Batches
        </Link>
      </section>
    );
  }

  const {
    batch,
    batchTargetGsmDisplay,
    officialSummary,
    aiAdvisorySummary,
    commonDefects,
    availabilityNotes,
    notesSummary,
    inspections,
    generatedAt,
  } = report;

  return (
    <section className="report-sheet">
      <div className="page-header no-print">
        <div>
          <h1 className="page-title">Batch Quality Report — {batch.batchCode}</h1>
          <p className="page-subtitle">
            {batch.fabricType} · {batch.quantity} {batch.unit} · Production Date{' '}
            {formatDisplayDate(batch.productionDate)}
            {generatedAt ? ` · Generated ${formatDisplayDate(generatedAt)}` : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={downloading}
            onClick={handleDownloadPdf}
          >
            {downloading ? 'Preparing PDF...' : 'Download PDF'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => typeof window.print === 'function' && window.print()}
          >
            Print Report
          </button>
          <Link to={`/batches/${batch._id}`} className="btn btn-secondary">
            Back to Batch
          </Link>
          <Link to="/reports" className="btn btn-secondary">
            All Reports
          </Link>
        </div>
      </div>

      {pdfError && <AlertBanner type="error" message={pdfError} onClose={() => setPdfError('')} />}
      {pdfSuccess && (
        <AlertBanner type="success" message={pdfSuccess} onClose={() => setPdfSuccess('')} />
      )}

      <div className="report-banner" style={{ marginBottom: '1rem' }}>
        <div>
          <div style={{ fontSize: '0.82rem', opacity: 0.85, textTransform: 'uppercase' }}>
            TexQMS Production Batch Quality Report
          </div>
          <h2 style={{ margin: '0.2rem 0 0', fontSize: '1.25rem', color: '#fffdf8' }}>
            {batch.batchCode} — {batch.fabricType}
          </h2>
        </div>
        <div style={{ textAlign: 'right', fontSize: '0.86rem' }}>
          <div>Quantity: {batch.quantity} {batch.unit}</div>
          <div>Generated: {formatDisplayDate(generatedAt)}</div>
        </div>
      </div>

      {/* Confirmed Batch & Inspector Summary */}
      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <div className="page-header" style={{ marginBottom: '0.85rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
              Confirmed Inspector Inspection Summary
            </h2>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Calculated strictly from saved, inspector-approved inspection records.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Official Batch Status:
            </span>
            <StatusBadge value={officialSummary.officialStatus} />
          </div>
        </div>

        <div className="card-grid" style={{ marginBottom: '0.9rem' }}>
          <div className="card stat-card">
            <div className="stat-label">Total Inspections</div>
            <div className="stat-value">{officialSummary.inspectionCount}</div>
            <div className="stat-sub">
              {officialSummary.clothCount ?? officialSummary.inspectionCount} cloth ·{' '}
              {officialSummary.yarnCount ?? 0} yarn ·{' '}
              {officialSummary.totalConfirmedDefects ?? officialSummary.totalDefectsReported} confirmed
              defects
            </div>
          </div>

          <div className="card stat-card">
            <div className="stat-label">PASS Count</div>
            <div className="stat-value" style={{ color: 'var(--success)' }}>
              {officialSummary.passedCount}
            </div>
            <div className="stat-sub">Official PASS (Cloth &amp; Yarn)</div>
          </div>

          <div className="card stat-card">
            <div className="stat-label">FAIL Count</div>
            <div className="stat-value" style={{ color: 'var(--danger)' }}>
              {officialSummary.failedCount}
            </div>
            <div className="stat-sub">Official FAIL (Cloth &amp; Yarn)</div>
          </div>

          <div className="card stat-card">
            <div className="stat-label">PENDING/REVIEW Count</div>
            <div className="stat-value" style={{ color: 'var(--warning)' }}>
              {officialSummary.needsReviewCount}
            </div>
            <div className="stat-sub">
              {officialSummary.pendingCount} pending · {officialSummary.conditionalPassCount}{' '}
              conditional · {officialSummary.recheckCount ?? 0} recheck
            </div>
          </div>
        </div>

        <div className="grid-2" style={{ fontSize: '0.9rem' }}>
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Production Manager:</span>{' '}
            <strong>{batch.manager?.name || '—'}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Assigned Inspector:</span>{' '}
            <strong>{batch.assignedInspector?.name || 'Unassigned'}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Batch Target GSM Range:</span>{' '}
            <strong>{batchTargetGsmDisplay || 'No target range configured'}</strong>
          </div>
        </div>
      </div>

      {/* Separated AI Advisory Findings Summary */}
      <div className="ai-advisory-card" style={{ marginBottom: '1.25rem' }}>
        <div className="ai-advisory-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: '1.08rem', color: 'var(--text)' }}>
              AI Advisory Findings Summary
            </h2>
            <span className="badge badge-warning">Advisory Only</span>
          </div>
          <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
            {aiAdvisorySummary.analyzedInspectionsCount} analyzed photos ·{' '}
            {aiAdvisorySummary.totalFindings} total findings ({aiAdvisorySummary.acceptedCount}{' '}
            accepted by inspector)
          </span>
        </div>

        <p className="ai-disclaimer" style={{ marginTop: '0.45rem', marginBottom: '0.75rem' }}>
          {aiAdvisorySummary.note}
        </p>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Defect Category</th>
                <th>AI Findings</th>
                <th>Accepted by Inspector</th>
                <th>Pending Review</th>
              </tr>
            </thead>
            <tbody>
              {aiAdvisorySummary.byCategory.map((row) => (
                <tr key={row.category}>
                  <td>
                    <strong>{row.label}</strong>
                  </td>
                  <td>{row.count}</td>
                  <td>{row.acceptedCount}</td>
                  <td>{row.pendingCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {aiAdvisorySummary.recurringIssuesSummary && (
          <div className="ai-limitations-box" style={{ marginTop: '0.75rem' }}>
            <span className="ai-advisory-label">Recurring AI Issues (Saved Advisory Only)</span>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.88rem' }}>
              {aiAdvisorySummary.recurringIssuesSummary}
            </p>
          </div>
        )}

        {aiAdvisorySummary.limitations?.length > 0 && (
          <div className="ai-limitations-box" style={{ marginTop: '0.75rem' }}>
            <span className="ai-advisory-label">Recorded AI Limitations / Uncertainty</span>
            <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.2rem', fontSize: '0.86rem' }}>
              {aiAdvisorySummary.limitations.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Common Defects, Notes Summary & Missing Data Availability */}
      <div className="grid-2" style={{ marginBottom: '1.25rem', alignItems: 'start' }}>
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Common Reported Defects</h2>
          {commonDefects.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>
              No recurring defect descriptions recorded across saved inspections.
            </p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
              {commonDefects.map((defect) => (
                <li key={defect.label} style={{ marginBottom: '0.35rem' }}>
                  <strong>{defect.label}</strong> ({defect.occurrences}{' '}
                  {defect.occurrences === 1 ? 'record' : 'records'})
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Inspection Notes Summary</h2>
          <p style={{ margin: 0, color: 'var(--text)' }}>{notesSummary.text}</p>
        </div>
      </div>

      {availabilityNotes?.length > 0 && (
        <div className="card" style={{ marginBottom: '1.25rem' }}>
          <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Data Availability Notes</h2>
          <ul style={{ margin: 0, paddingLeft: '1.2rem', color: 'var(--text-muted)' }}>
            {availabilityNotes.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Linked Inspection History */}
      <div className="card">
        <div className="page-header" style={{ marginBottom: '0.75rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.08rem' }}>
            Batch Inspection History ({inspections.length})
          </h2>
        </div>

        {inspections.length === 0 ? (
          <EmptyState
            title="No inspections recorded for this batch"
            description="Saved inspections linked to this batch will appear here once recorded."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Date</th>
                  <th>Inspector</th>
                  <th>Official Result</th>
                  <th>Confirmed Defects</th>
                  <th>GSM</th>
                  <th>Target Range</th>
                  <th>In-Range</th>
                  <th>Photo</th>
                  <th>Links</th>
                </tr>
              </thead>
              <tbody>
                {inspections.map((insp) => (
                  <tr key={insp._id}>
                    <td>
                      <span
                        className={`badge ${insp.kind === 'yarn' ? 'badge-info' : 'badge-neutral'}`}
                      >
                        {insp.kind === 'yarn' ? 'Yarn' : 'Cloth'}
                      </span>
                    </td>
                    <td>{formatDisplayDate(insp.inspectionDate)}</td>
                    <td>{insp.inspector?.name || '—'}</td>
                    <td>
                      <OfficialStatusBadge value={insp.result} />
                    </td>
                    <td>{insp.defectCount ?? 0}</td>
                    <td>{insp.measuredGsmDisplay || 'Not recorded'}</td>
                    <td>{insp.targetRangeDisplay || 'No target range configured'}</td>
                    <td>
                      <span
                        className={`badge ${
                          insp.withinRange === true
                            ? 'badge-success'
                            : insp.withinRange === false
                              ? 'badge-danger'
                              : 'badge-neutral'
                        }`}
                      >
                        {insp.inRangeLabel || 'Not evaluated'}
                      </span>
                    </td>
                    <td>
                      {insp.imageUrl ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <img
                            src={insp.imageUrl}
                            alt={`Inspection sample ${formatDisplayDate(insp.inspectionDate)}`}
                            className="yarn-thumb"
                          />
                          <a href={insp.imageUrl} target="_blank" rel="noreferrer">
                            Image
                          </a>
                        </div>
                      ) : (
                        <span className="badge badge-neutral">None</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <Link to={insp.detailPath} className="btn btn-secondary btn-sm">
                          View Inspection
                        </Link>
                        {insp.reportPath && (
                          <Link to={insp.reportPath} className="btn btn-secondary btn-sm">
                            Inspection Report
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
