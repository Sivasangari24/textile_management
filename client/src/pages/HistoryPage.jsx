import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { formatDisplayDate } from '../constants/production.js';
import {
  AlertBanner,
  EmptyState,
  LoadingState,
  OfficialStatusBadge,
} from '../components/Feedback.jsx';

const COMBINED_STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'passed', label: 'Passed' },
  { value: 'conditional_pass', label: 'Conditional Pass' },
  { value: 'recheck', label: 'Recheck' },
  { value: 'failed', label: 'Failed' },
];

export function HistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const initialKind = searchParams.get('kind') || 'all';
  const initialBatchId = searchParams.get('batchId') || '';
  const initialStatus = searchParams.get('status') || '';
  const initialDateFrom = searchParams.get('dateFrom') || '';
  const initialDateTo = searchParams.get('dateTo') || '';
  const initialSearch = searchParams.get('search') || '';

  const [items, setItems] = useState([]);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [kind, setKind] = useState(initialKind);
  const [batchId, setBatchId] = useState(initialBatchId);
  const [status, setStatus] = useState(initialStatus);
  const [dateFrom, setDateFrom] = useState(initialDateFrom);
  const [dateTo, setDateTo] = useState(initialDateTo);
  const [search, setSearch] = useState(initialSearch);

  const loadHistory = useCallback(async (filters) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (filters.kind && filters.kind !== 'all') params.set('kind', filters.kind);
      if (filters.batchId) params.set('batchId', filters.batchId);
      if (filters.status) params.set('status', filters.status);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      if (filters.search.trim()) params.set('search', filters.search.trim());
      const qs = params.toString();
      const data = await apiRequest(`/api/history${qs ? `?${qs}` : ''}`);
      setItems(data.items || []);
    } catch (err) {
      setError(err.message || 'Failed to load inspection history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHistory({
      kind: initialKind,
      batchId: initialBatchId,
      status: initialStatus,
      dateFrom: initialDateFrom,
      dateTo: initialDateTo,
      search: initialSearch,
    });
  }, [
    initialKind,
    initialBatchId,
    initialStatus,
    initialDateFrom,
    initialDateTo,
    initialSearch,
    loadHistory,
  ]);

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

  function handleFilterSubmit(event) {
    event.preventDefault();
    if (dateFrom && dateTo && dateFrom > dateTo) {
      setError('From Date cannot be after To Date.');
      return;
    }
    const nextParams = new URLSearchParams();
    if (kind && kind !== 'all') nextParams.set('kind', kind);
    if (batchId) nextParams.set('batchId', batchId);
    if (status) nextParams.set('status', status);
    if (dateFrom) nextParams.set('dateFrom', dateFrom);
    if (dateTo) nextParams.set('dateTo', dateTo);
    if (search.trim()) nextParams.set('search', search.trim());
    setSearchParams(nextParams);
  }

  function handleClearFilters() {
    setKind('all');
    setBatchId('');
    setStatus('');
    setDateFrom('');
    setDateTo('');
    setSearch('');
    setError('');
    setSearchParams({});
  }

  const hasFilters = Boolean(
    (kind && kind !== 'all') || batchId || status || dateFrom || dateTo || search.trim()
  );

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Combined Inspection History</h1>
          <p className="page-subtitle">
            Unified log of fabric quality and yarn inspections within your role scope.
          </p>
        </div>
        <Link to="/reports" className="btn btn-secondary">
          Open Reports
        </Link>
      </div>

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <div className="card" style={{ marginBottom: '1rem' }}>
        <form onSubmit={handleFilterSubmit} className="form-grid" style={{ alignItems: 'end' }}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="hist-kind">Inspection Category</label>
            <select
              id="hist-kind"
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
            <label htmlFor="hist-batch">Production Batch</label>
            <select
              id="hist-batch"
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
            <label htmlFor="hist-status">Result / Status</label>
            <select
              id="hist-status"
              className="select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All Results</option>
              {COMBINED_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="hist-from">From Date</label>
            <input
              id="hist-from"
              type="date"
              className="input"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="hist-to">To Date</label>
            <input
              id="hist-to"
              type="date"
              className="input"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>

          <div className="form-field" style={{ marginBottom: 0 }}>
            <label htmlFor="hist-search">Search</label>
            <input
              id="hist-search"
              type="text"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Batch, yarn lot, notes..."
            />
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary">
              Apply Filters
            </button>
            {hasFilters && (
              <button type="button" className="btn btn-secondary" onClick={handleClearFilters}>
                Clear
              </button>
            )}
          </div>
        </form>
      </div>

      {loading && <LoadingState message="Loading combined inspection history..." />}

      {!loading && items.length === 0 && (
        <EmptyState
          title="No inspection history found"
          description="Try clearing filters or logging a new fabric or yarn inspection."
        />
      )}

      {!loading && items.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Date</th>
                <th>Batch</th>
                <th>Type / Yarn Lot</th>
                <th>Result</th>
                <th>Metrics</th>
                <th>Inspector</th>
                <th>Record</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={`${item.kind}-${item._id}`}>
                  <td>
                    <span
                      className={`badge ${item.kind === 'yarn' ? 'badge-info' : 'badge-neutral'}`}
                    >
                      {item.kind === 'yarn' ? 'Yarn' : 'Fabric'}
                    </span>
                  </td>
                  <td>{formatDisplayDate(item.inspectionDate)}</td>
                  <td>
                    {item.batch ? (
                      <Link to={`/batches/${item.batch._id}`}>
                        <strong>{item.batch.batchCode}</strong>
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ textTransform: item.kind === 'fabric' ? 'capitalize' : 'none' }}>
                    {item.summaryLabel}
                  </td>
                  <td>
                    <OfficialStatusBadge value={item.result} />
                  </td>
                  <td>{item.metricsSummary}</td>
                  <td>{item.inspector?.name || '—'}</td>
                  <td>
                    <Link to={item.detailPath} className="btn btn-secondary btn-sm">
                      View Details
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
