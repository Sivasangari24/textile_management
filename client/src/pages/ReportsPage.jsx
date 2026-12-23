import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { formatDisplayDate } from '../constants/production.js';
import {
  AlertBanner,
  EmptyState,
  LoadingState,
  OfficialStatusBadge,
} from '../components/Feedback.jsx';

const REPORT_STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'passed', label: 'Passed' },
  { value: 'conditional_pass', label: 'Conditional Pass' },
  { value: 'recheck', label: 'Recheck' },
  { value: 'failed', label: 'Failed' },
];

export function ReportsPage() {
  const [batches, setBatches] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [kind, setKind] = useState('all');
  const [batchId, setBatchId] = useState('');
  const [status, setStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  function buildQueryString(filters) {
    const params = new URLSearchParams();
    if (filters.kind && filters.kind !== 'all') params.set('kind', filters.kind);
    if (filters.batchId) params.set('batchId', filters.batchId);
    if (filters.status) params.set('status', filters.status);
    if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
    if (filters.dateTo) params.set('dateTo', filters.dateTo);
    return params.toString();
  }

  const loadReport = useCallback(async (filters) => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQueryString(filters);
      const data = await apiRequest(`/api/reports/summary${qs ? `?${qs}` : ''}`);
      setReport(data);
    } catch (err) {
      setError(err.message || 'Failed to load inspection report');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport({ kind: 'all', batchId: '', status: '', dateFrom: '', dateTo: '' });
  }, [loadReport]);

  useEffect(() => {
    let active = true;
    async function loadBatches() {
      try {
        const data = await apiRequest('/api/batches');
        if (active) setBatches(data.batches || []);
      } catch {
        // Non-blocking
      }
    }
    loadBatches();
    return () => {
      active = false;
    };
  }, []);

  function handleApply(event) {
    event.preventDefault();
    setSuccess('');
    if (dateFrom && dateTo && dateFrom > dateTo) {
      setError('From Date cannot be after To Date.');
      return;
    }
    loadReport({ kind, batchId, status, dateFrom, dateTo });
  }

  function handleReset() {
    setKind('all');
    setBatchId('');
    setStatus('');
    setDateFrom('');
    setDateTo('');
    setSuccess('');
    loadReport({ kind: 'all', batchId: '', status: '', dateFrom: '', dateTo: '' });
  }

  async function handleDownloadCsv() {
    setError('');
    setSuccess('');
    if (dateFrom && dateTo && dateFrom > dateTo) {
      setError('From Date cannot be after To Date.');
      return;
    }
    setDownloading(true);
    try {
      const qs = buildQueryString({ kind, batchId, status, dateFrom, dateTo });
      const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
      const res = await fetch(`${base}/api/reports/export.csv${qs ? `?${qs}` : ''}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const contentType = res.headers.get('content-type') || '';
        const data = contentType.includes('application/json') ? await res.json() : null;
        throw new Error(data?.message || `CSV download failed (${res.status})`);
      }
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'textile-inspection-report.csv';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setSuccess('CSV report downloaded.');
    } catch (err) {
      setError(err.message || 'Could not export CSV report');
    } finally {
      setDownloading(false);
    }
  }

  const summary = report?.summary;
  const byBatch = report?.byBatch || [];
  const records = report?.records || [];

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Quality Inspection Reports</h1>
          <p className="page-subtitle">
            Summarize fabric and yarn inspection outcomes and export permitted records as CSV.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={downloading || loading}
          onClick={handleDownloadCsv}
        >
          {downloading ? 'Preparing CSV...' : 'Download CSV'}
        </button>
      </div>

      {success && <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <div className="card" style={{ marginBottom: '1rem' }}>
        <form onSubmit={handleApply} className="form-grid" style={{ alignItems: 'end' }}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="report-kind">Record Type</label>
            <select
              id="report-kind"
              className="select"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="all">All (Fabric & Yarn)</option>
              <option value="fabric">Fabric Inspections</option>
              <option value="yarn">Yarn Inspections</option>
            </select>
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="report-batch">Production Batch</label>
            <select
              id="report-batch"
              className="select"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
            >
              <option value="">All Accessible Batches</option>
              {batches.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.batchCode} — {b.fabricType}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="report-status">Result / Status</label>
            <select
              id="report-status"
              className="select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All Results</option>
              {REPORT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="report-from">From Date</label>
            <input
              id="report-from"
              type="date"
              className="input"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="report-to">To Date</label>
            <input
              id="report-to"
              type="date"
              className="input"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-secondary">
              Generate Report
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleReset}>
              Reset
            </button>
          </div>
        </form>
      </div>

      {loading && <LoadingState message="Generating summary report..." />}

      {!loading && summary && (
        <>
          <div className="card-grid">
            <div className="card stat-card">
              <div className="stat-label">Matching Records</div>
              <div className="stat-value">{summary.totalRecords}</div>
              <div className="stat-sub">
                {summary.fabricCount} fabric · {summary.yarnCount} yarn
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-label">Passed</div>
              <div className="stat-value" style={{ color: 'var(--success)' }}>
                {summary.passedCount}
              </div>
              <div className="stat-sub">
                {summary.conditionalOrRecheckCount} conditional / recheck
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-label">Failed</div>
              <div className="stat-value" style={{ color: 'var(--danger)' }}>
                {summary.failedCount}
              </div>
              <div className="stat-sub">{summary.pendingCount} pending</div>
            </div>

            <div className="card stat-card">
              <div className="stat-label">Completed Pass Rate</div>
              <div className="stat-value">{summary.passRatePercent}%</div>
              <div className="stat-sub">Excludes pending checks</div>
            </div>
          </div>

          {records.length === 0 ? (
            <EmptyState
              title="No matching inspection records"
              description="No inspection records fall within the selected date range or filters."
            />
          ) : (
            <>
              <div className="card table-wrap" style={{ marginBottom: '1.25rem' }}>
                <h2 style={{ marginTop: 0, fontSize: '1.08rem' }}>Summary by Production Batch</h2>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Batch Code</th>
                      <th>Fabric Type</th>
                      <th>Total</th>
                      <th>Passed</th>
                      <th>Failed</th>
                      <th>Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byBatch.map((row) => (
                      <tr key={row.batchId || row.batchCode}>
                        <td>
                          {row.batchId ? (
                            <Link to={`/batches/${row.batchId}`}>
                              <strong>{row.batchCode}</strong>
                            </Link>
                          ) : (
                            row.batchCode
                          )}
                        </td>
                        <td>{row.fabricType}</td>
                        <td>{row.total}</td>
                        <td>{row.passed}</td>
                        <td>{row.failed}</td>
                        <td>{row.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card table-wrap">
                <h2 style={{ marginTop: 0, fontSize: '1.08rem' }}>Report Records</h2>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th>Date</th>
                      <th>Batch</th>
                      <th>Detail / Yarn Lot</th>
                      <th>Result</th>
                      <th>Inspector</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((rec) => (
                      <tr key={`${rec.kind}-${rec._id}`}>
                        <td style={{ textTransform: 'capitalize' }}>{rec.kind}</td>
                        <td>{formatDisplayDate(rec.inspectionDate)}</td>
                        <td>{rec.batch?.batchCode || '—'}</td>
                        <td>{rec.summaryLabel}</td>
                        <td>
                          <OfficialStatusBadge value={rec.result} />
                        </td>
                        <td>{rec.inspector?.name || '—'}</td>
                        <td>
                          <Link to={rec.detailPath} className="btn btn-secondary btn-sm">
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
