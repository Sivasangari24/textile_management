import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest, downloadPdfBlob } from '../api/http.js';
import { formatDisplayDate } from '../constants/production.js';
import {
  AlertBanner,
  LoadingState,
  OfficialStatusBadge,
  StatusBadge,
} from '../components/Feedback.jsx';

export function InspectionReportPage({ kind = 'fabric' }) {
  const { id } = useParams();
  const isYarn = kind === 'yarn';
  const apiBasePath = isYarn ? `/api/yarn-inspections/${id}` : `/api/inspections/${id}`;
  const detailBackPath = isYarn ? `/yarn-inspections/${id}` : `/inspections/${id}`;
  const listBackPath = isYarn ? '/yarn-inspections' : '/inspections';
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [pdfSuccess, setPdfSuccess] = useState('');

  useEffect(() => {
    let active = true;
    async function loadReport() {
      setLoading(true);
      setError('');
      try {
        const data = await apiRequest(`${apiBasePath}/report`);
        if (active) setReport(data.report);
      } catch (err) {
        if (active) setError(err.message || 'Could not load inspection report');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadReport();
    return () => {
      active = false;
    };
  }, [apiBasePath]);

  async function handleDownloadPdf() {
    if (!report || downloading) return;
    setPdfError('');
    setPdfSuccess('');
    setDownloading(true);
    try {
      const res = await downloadPdfBlob(
        `${apiBasePath}/report.pdf`,
        report.reportFilename || `inspection-${id}-report.pdf`
      );
      setPdfSuccess(`Downloaded ${res.filename}.`);
    } catch (err) {
      setPdfError(err.message || 'PDF download failed. You can still print or review the preview.');
    } finally {
      setDownloading(false);
    }
  }

  if (loading) {
    return <LoadingState message="Generating inspection report preview..." />;
  }

  if (error || !report) {
    return (
      <section>
        <AlertBanner
          type="error"
          message={error || 'Unable to generate inspection report.'}
        />
        <Link to={listBackPath} className="btn btn-secondary">
          {isYarn ? 'Back to Yarn Inspections' : 'Back to Inspections'}
        </Link>
      </section>
    );
  }

  const { inspection, batch, gsmEvaluation, photos, aiAdvisory, limitations, generatedAt } = report;
  const isYarnReport = isYarn || inspection.recordKind === 'yarn';
  const defectSummary = inspection.defectSummary || {
    confirmedDefectCount: inspection.defectCount ?? 0,
    advisoryFindingsCount: aiAdvisory?.findings?.length ?? 0,
    acceptedAiCount: 0,
    pendingAdvisoryCount: 0,
  };
  const verdictClass =
    inspection.officialResultTone === 'pass'
      ? 'report-verdict-pass'
      : inspection.officialResultTone === 'fail'
        ? 'report-verdict-fail'
        : 'report-verdict-review';

  return (
    <section className="report-sheet">
      <div className="page-header no-print">
        <div>
          <h1 className="page-title">
            {isYarnReport ? 'Yarn Inspection Quality Report' : 'Inspection Quality Report'}
          </h1>
          <p className="page-subtitle">
            Report ID {inspection._id} · Generated {formatDisplayDate(generatedAt)}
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
          <Link to={detailBackPath} className="btn btn-secondary">
            Back to Inspection
          </Link>
        </div>
      </div>

      {pdfError && <AlertBanner type="error" message={pdfError} onClose={() => setPdfError('')} />}
      {pdfSuccess && (
        <AlertBanner type="success" message={pdfSuccess} onClose={() => setPdfSuccess('')} />
      )}

      {/* Print Header & Official Result Callout */}
      <div className="report-banner">
        <div>
          <div style={{ fontSize: '0.82rem', opacity: 0.85, textTransform: 'uppercase' }}>
            {isYarnReport
              ? 'TexQMS Yarn Inspection Quality Report'
              : 'TexQMS Textile Quality Inspection Report'}
          </div>
          <h2 style={{ margin: '0.2rem 0 0', fontSize: '1.3rem', color: '#fffdf8' }}>
            {batch ? `${batch.batchCode} — ${batch.fabricType}` : 'Production Inspection Record'}
          </h2>
        </div>
        <div style={{ textAlign: 'right', fontSize: '0.86rem' }}>
          <div>Inspection ID: {inspection._id}</div>
          <div>Generated: {formatDisplayDate(generatedAt)}</div>
        </div>
      </div>

      <div className={`report-verdict ${verdictClass}`} role="region" aria-label="Official Inspection Result">
        <div>
          <div className="report-verdict-caption">
            Official Inspector Result (Confirmed Human Decision)
          </div>
          <div className="report-verdict-value">{inspection.officialResultLabel}</div>
        </div>
        <OfficialStatusBadge value={inspection.result} />
      </div>

      {/* Batch & Inspection Record Details */}
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h3 style={{ marginTop: 0, fontSize: '1.05rem', color: 'var(--primary)' }}>
          Production &amp; Inspection Metadata
        </h3>
        <div className="grid-2">
          <div>
            <div className="report-label">Batch Code</div>
            <strong>{batch?.batchCode || 'Not recorded'}</strong>
          </div>
          <div>
            <div className="report-label">Fabric / Product Type</div>
            <strong>{batch?.fabricType || 'Not recorded'}</strong>
          </div>
          <div>
            <div className="report-label">Batch Quantity</div>
            <strong>
              {batch ? `${batch.quantity} ${batch.unit}` : 'Not recorded'}
            </strong>
          </div>
          <div>
            <div className="report-label">Production Date</div>
            <strong>{batch ? formatDisplayDate(batch.productionDate) : 'Not recorded'}</strong>
          </div>
          <div>
            <div className="report-label">Inspection Date</div>
            <strong>{formatDisplayDate(inspection.inspectionDate)}</strong>
          </div>
          <div>
            <div className="report-label">Inspection Type</div>
            <strong>{inspection.inspectionTypeLabel}</strong>
          </div>
          <div>
            <div className="report-label">Inspector</div>
            <strong>{inspection.inspector?.name || 'Not recorded'}</strong>
          </div>
          <div>
            <div className="report-label">Production Manager</div>
            <strong>{batch?.manager?.name || 'Not recorded'}</strong>
          </div>
        </div>
      </div>

      {/* GSM & Measurements */}
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h3 style={{ marginTop: 0, fontSize: '1.05rem', color: 'var(--primary)' }}>
          {isYarnReport
            ? 'Yarn Properties, Defects & Inspector Notes'
            : 'GSM Evaluation, Defects & Inspector Notes'}
        </h3>
        <div className="grid-2">
          {isYarnReport ? (
            <>
              <div>
                <div className="report-label">Yarn Type / Lot</div>
                <strong>{inspection.yarnLot || 'Not recorded'}</strong>
              </div>
              <div>
                <div className="report-label">Yarn Count (Ne)</div>
                <strong>
                  {inspection.yarnCountNe !== null && inspection.yarnCountNe !== undefined
                    ? `${inspection.yarnCountNe} Ne`
                    : 'Not recorded'}
                </strong>
              </div>
              <div>
                <div className="report-label">Tensile Strength</div>
                <strong>
                  {inspection.tensileStrengthCn !== null && inspection.tensileStrengthCn !== undefined
                    ? `${inspection.tensileStrengthCn} cN`
                    : 'Not recorded'}
                </strong>
              </div>
              <div>
                <div className="report-label">Evenness (U%)</div>
                <strong>
                  {inspection.evennessPercent !== null && inspection.evennessPercent !== undefined
                    ? `${inspection.evennessPercent}%`
                    : 'Not recorded'}
                </strong>
              </div>
              <div>
                <div className="report-label">Batch Target GSM Range</div>
                <strong>{gsmEvaluation.targetRangeDisplay}</strong>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="report-label">Measured GSM ({gsmEvaluation.gsmUnit})</div>
                <strong>{gsmEvaluation.measuredDisplay}</strong>
              </div>
              <div>
                <div className="report-label">Target GSM Range</div>
                <strong>{gsmEvaluation.targetRangeDisplay}</strong>
              </div>
              <div>
                <div className="report-label">GSM Range Check</div>
                <span
                  className={`badge ${
                    gsmEvaluation.withinRange === true
                      ? 'badge-success'
                      : gsmEvaluation.withinRange === false
                        ? 'badge-danger'
                        : 'badge-neutral'
                  }`}
                >
                  {gsmEvaluation.inRangeLabel}
                </span>
              </div>
              <div>
                <div className="report-label">Shrinkage %</div>
                <strong>
                  {inspection.shrinkagePercent !== null && inspection.shrinkagePercent !== undefined
                    ? `${inspection.shrinkagePercent}%`
                    : 'Not recorded'}
                </strong>
              </div>
            </>
          )}
          <div>
            <div className="report-label">Confirmed Defect Count</div>
            <strong>{defectSummary.confirmedDefectCount}</strong>
          </div>
          <div>
            <div className="report-label">Advisory AI Findings (Separate)</div>
            <strong>{defectSummary.advisoryFindingsCount}</strong>
          </div>
          <div>
            <div className="report-label">Defect Details</div>
            <strong>{inspection.defectDetails || 'None recorded'}</strong>
          </div>
        </div>

        <div style={{ marginTop: '0.85rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
          <div className="report-label">Inspector Notes</div>
          <p style={{ margin: '0.2rem 0 0' }}>{inspection.notes || 'None recorded'}</p>
        </div>
      </div>

      {/* Photo Evidence */}
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h3 style={{ marginTop: 0, fontSize: '1.05rem', color: 'var(--primary)' }}>
          Uploaded Inspection &amp; Linked Yarn Photos
        </h3>
        {photos.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            No inspection or linked yarn photo uploaded for this record.
          </p>
        ) : (
          <div className="yarn-gallery-grid">
            {photos.map((p, idx) => (
              <div key={`${p.imageUrl}-${idx}`} className="yarn-preview-card">
                <img src={p.imageUrl} alt={p.label} className="yarn-preview-img" />
                <div style={{ marginTop: '0.45rem', fontSize: '0.84rem' }}>
                  <div>
                    <strong>{p.label}</strong>
                  </div>
                  <a href={p.imageUrl} target="_blank" rel="noreferrer">
                    Open image
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Advisory AI Findings */}
      <div className="ai-advisory-card" style={{ marginBottom: '1rem' }}>
        <div className="ai-advisory-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>
              Saved AI Advisory Findings
            </h3>
            <span className="badge badge-warning">Advisory Only</span>
          </div>
          {aiAdvisory.providerLabel && (
            <span className="badge badge-info">{aiAdvisory.providerLabel}</span>
          )}
        </div>

        <p className="ai-disclaimer" style={{ marginTop: '0.45rem', marginBottom: '0.65rem' }}>
          {aiAdvisory.note}
        </p>

        {!aiAdvisory.available ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            {aiAdvisory.limitations}
          </p>
        ) : aiAdvisory.findings.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            AI screening saved with no visible defect findings flagged.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Description</th>
                  <th>Evidence</th>
                  <th>Confidence</th>
                  <th>Review Status</th>
                </tr>
              </thead>
              <tbody>
                {aiAdvisory.findings.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <strong>{f.categoryLabel}</strong>
                    </td>
                    <td>{f.description}</td>
                    <td>{f.evidence}</td>
                    <td style={{ textTransform: 'capitalize' }}>{f.confidence}</td>
                    <td>
                      <StatusBadge value={f.reviewStatus === 'accepted' ? 'passed' : 'pending'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {aiAdvisory.available && aiAdvisory.limitations && (
          <div className="ai-limitations-box" style={{ marginTop: '0.75rem' }}>
            <span className="ai-advisory-label">Image Limitations &amp; Uncertainty</span>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.88rem' }}>{aiAdvisory.limitations}</p>
          </div>
        )}
      </div>

      {/* Limitations & Data Availability Notes */}
      {limitations.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0, fontSize: '1.05rem', color: 'var(--primary)' }}>
            Report Limitations &amp; Missing Data Notes
          </h3>
          <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
            {limitations.map((item, idx) => (
              <li key={idx} style={{ marginBottom: '0.25rem' }}>
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
