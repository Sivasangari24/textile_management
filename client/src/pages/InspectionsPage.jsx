import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLES } from '../constants/roles.js';
import { formatDisplayDate } from '../constants/production.js';
import {
  INSPECTION_RESULT_OPTIONS,
  INSPECTION_TYPE_LABELS,
} from '../constants/inspections.js';
import {
  AlertBanner,
  EmptyState,
  LoadingState,
  OfficialStatusBadge,
} from '../components/Feedback.jsx';

export function InspectionsPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const isInspector = user?.role === ROLES.PRODUCTION_INSPECTOR;
  const isAdmin = user?.role === ROLES.ADMIN;

  const initialBatchId = searchParams.get('batchId') || '';
  const initialResult = searchParams.get('result') || '';
  const initialDateFrom = searchParams.get('dateFrom') || '';
  const initialDateTo = searchParams.get('dateTo') || '';

  const [inspections, setInspections] = useState([]);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [batchId, setBatchId] = useState(initialBatchId);
  const [result, setResult] = useState(initialResult);
  const [dateFrom, setDateFrom] = useState(initialDateFrom);
  const [dateTo, setDateTo] = useState(initialDateTo);

  const loadInspections = useCallback(async (filters) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (filters.batchId) params.set('batchId', filters.batchId);
      if (filters.result) params.set('result', filters.result);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      const qs = params.toString();
      const data = await apiRequest(`/api/inspections${qs ? `?${qs}` : ''}`);
      setInspections(data.inspections || []);
    } catch (err) {
      setError(err.message || 'Failed to load inspection records');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInspections({
      batchId: initialBatchId,
      result: initialResult,
      dateFrom: initialDateFrom,
      dateTo: initialDateTo,
    });
  }, [initialBatchId, initialResult, initialDateFrom, initialDateTo, loadInspections]);

  useEffect(() => {
    let active = true;
    async function loadBatches() {
      try {
        const data = await apiRequest('/api/batches');
        if (active) setBatches(data.batches || []);
      } catch {
        // Non-blocking: inspection list still loads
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
    if (batchId) nextParams.set('batchId', batchId);
    if (result) nextParams.set('result', result);
    if (dateFrom) nextParams.set('dateFrom', dateFrom);
    if (dateTo) nextParams.set('dateTo', dateTo);
    setSearchParams(nextParams);
  }

  function handleClearFilters() {
    setBatchId('');
    setResult('');
    setDateFrom('');
    setDateTo('');
    setSearchParams({});
  }

  const pageTitle = isAdmin
    ? 'All Quality Inspections'
    : isInspector
      ? 'My Quality Inspections'
      : 'Production Quality Inspections';

  const hasFilters = Boolean(batchId || result || dateFrom || dateTo);

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">{pageTitle}</h1>
          <p className="page-subtitle">
            Browse fabric quality inspection history, results, and defect records.
          </p>
        </div>
        {isInspector && (
          <Link to="/inspections/new" className="btn btn-primary">
            New Inspection
          </Link>
        )}
      </div>

      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <div className="card" style={{ marginBottom: '1rem' }}>
        <form
          onSubmit={handleFilterSubmit}
          style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end' }}
        >
          <div className="form-field" style={{ flex: '1 1 210px', marginBottom: 0 }}>
            <label htmlFor="filter-batch">Production Batch</label>
            <select
              id="filter-batch"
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

          <div className="form-field" style={{ minWidth: 170, marginBottom: 0 }}>
            <label htmlFor="filter-result">Result</label>
            <select
              id="filter-result"
              className="select"
              value={result}
              onChange={(e) => setResult(e.target.value)}
            >
              <option value="">All Results</option>
              {INSPECTION_RESULT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ minWidth: 150, marginBottom: 0 }}>
            <label htmlFor="filter-date-from">From Date</label>
            <input
              id="filter-date-from"
              type="date"
              className="input"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>

          <div className="form-field" style={{ minWidth: 150, marginBottom: 0 }}>
            <label htmlFor="filter-date-to">To Date</label>
            <input
              id="filter-date-to"
              type="date"
              className="input"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-secondary">
            Apply Filters
          </button>
          {hasFilters && (
            <button type="button" className="btn btn-secondary" onClick={handleClearFilters}>
              Clear
            </button>
          )}
        </form>
      </div>

      {loading && <LoadingState message="Loading inspection history..." />}

      {!loading && inspections.length === 0 && (
        <EmptyState
          title="No quality inspections found"
          description={
            isInspector
              ? 'No inspections match the selected filters, or you have not logged an inspection yet.'
              : 'No quality inspections match the current filters.'
          }
          action={
            isInspector ? (
              <Link to="/inspections/new" className="btn btn-primary">
                Record First Inspection
              </Link>
            ) : null
          }
        />
      )}

      {!loading && inspections.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Batch</th>
                <th>Type</th>
                <th>Result</th>
                <th>Defects</th>
                <th>GSM</th>
                <th>Photo</th>
                <th>Inspector</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {inspections.map((insp) => {
                const canEdit = isInspector && insp.inspector?._id === user?._id;
                return (
                  <tr key={insp._id}>
                    <td>{formatDisplayDate(insp.inspectionDate)}</td>
                    <td>
                      {insp.productionBatch ? (
                        <Link to={`/batches/${insp.productionBatch._id}`}>
                          <strong>{insp.productionBatch.batchCode}</strong>
                        </Link>
                      ) : (
                        '—'
                      )}
                      {insp.productionBatch?.fabricType && (
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          {insp.productionBatch.fabricType}
                        </div>
                      )}
                    </td>
                    <td>{INSPECTION_TYPE_LABELS[insp.inspectionType] || insp.inspectionType}</td>
                    <td>
                      <OfficialStatusBadge value={insp.result} />
                    </td>
                    <td>{insp.defectCount}</td>
                    <td>{insp.measuredGsm !== null && insp.measuredGsm !== undefined ? insp.measuredGsm : '—'}</td>
                    <td>
                      {insp.imageUrl ? (
                        <img
                          src={insp.imageUrl}
                          alt={`Inspection ${insp.productionBatch?.batchCode || 'sample'}`}
                          className="yarn-thumb"
                        />
                      ) : (
                        <span className="badge badge-neutral">None</span>
                      )}
                    </td>
                    <td>{insp.inspector?.name || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <Link
                          to={`/inspections/${insp._id}`}
                          className="btn btn-secondary btn-sm"
                        >
                          View Details
                        </Link>
                        {canEdit && (
                          <Link
                            to={`/inspections/${insp._id}/edit`}
                            className="btn btn-secondary btn-sm"
                          >
                            Edit
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
