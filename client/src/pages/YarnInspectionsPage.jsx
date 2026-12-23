import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLES } from '../constants/roles.js';
import { formatDisplayDate } from '../constants/production.js';
import { normalizeRecordImages, YARN_RESULT_OPTIONS } from '../constants/yarnInspections.js';
import {
  AlertBanner,
  EmptyState,
  LoadingState,
  OfficialStatusBadge,
} from '../components/Feedback.jsx';

export function YarnInspectionsPage() {
  const { user } = useAuth();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isInspector = user?.role === ROLES.PRODUCTION_INSPECTOR;
  const isAdmin = user?.role === ROLES.ADMIN;

  const initialBatchId = searchParams.get('batchId') || '';
  const initialResult = searchParams.get('result') || '';
  const initialDateFrom = searchParams.get('dateFrom') || '';
  const initialDateTo = searchParams.get('dateTo') || '';

  const [records, setRecords] = useState([]);
  const [batches, setBatches] = useState([]);
  const [cloudinaryConfigured, setCloudinaryConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState(location.state?.successMessage || '');

  const [batchId, setBatchId] = useState(initialBatchId);
  const [result, setResult] = useState(initialResult);
  const [dateFrom, setDateFrom] = useState(initialDateFrom);
  const [dateTo, setDateTo] = useState(initialDateTo);

  const loadYarnInspections = useCallback(async (filters) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (filters.batchId) params.set('batchId', filters.batchId);
      if (filters.result) params.set('result', filters.result);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      const qs = params.toString();
      const data = await apiRequest(`/api/yarn-inspections${qs ? `?${qs}` : ''}`);
      setRecords(data.yarnInspections || []);
    } catch (err) {
      setError(err.message || 'Failed to load yarn inspections');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadYarnInspections({
      batchId: initialBatchId,
      result: initialResult,
      dateFrom: initialDateFrom,
      dateTo: initialDateTo,
    });
  }, [initialBatchId, initialResult, initialDateFrom, initialDateTo, loadYarnInspections]);

  useEffect(() => {
    let active = true;
    async function loadMeta() {
      try {
        const [batchRes, healthRes] = await Promise.all([
          apiRequest('/api/batches'),
          apiRequest('/api/health').catch(() => null),
        ]);
        if (!active) return;
        setBatches(batchRes.batches || []);
        if (healthRes && typeof healthRes.cloudinaryConfigured === 'boolean') {
          setCloudinaryConfigured(healthRes.cloudinaryConfigured);
        }
      } catch {
        // Non-blocking metadata fetch
      }
    }
    loadMeta();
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

  const hasFilters = Boolean(batchId || result || dateFrom || dateTo);

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {isAdmin ? 'All Yarn Inspections' : 'Yarn Inspections'}
          </h1>
          <p className="page-subtitle">
            Track yarn lot tests, strength metrics, and Cloudinary inspection photos.
          </p>
        </div>
        {isInspector && (
          <Link to="/yarn-inspections/new" className="btn btn-primary">
            New Yarn Inspection
          </Link>
        )}
      </div>

      {!cloudinaryConfigured && (
        <AlertBanner
          type="info"
          message="Cloudinary credentials are not configured in server/.env. You can still create and view yarn inspection records without uploading images."
        />
      )}
      {successMessage && (
        <AlertBanner
          type="success"
          message={successMessage}
          onClose={() => setSuccessMessage('')}
        />
      )}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <div className="card" style={{ marginBottom: '1rem' }}>
        <form
          onSubmit={handleFilterSubmit}
          style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end' }}
        >
          <div className="form-field" style={{ flex: '1 1 210px', marginBottom: 0 }}>
            <label htmlFor="yarn-filter-batch">Production Batch</label>
            <select
              id="yarn-filter-batch"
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

          <div className="form-field" style={{ minWidth: 165, marginBottom: 0 }}>
            <label htmlFor="yarn-filter-result">Result</label>
            <select
              id="yarn-filter-result"
              className="select"
              value={result}
              onChange={(e) => setResult(e.target.value)}
            >
              <option value="">All Results</option>
              {YARN_RESULT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ minWidth: 150, marginBottom: 0 }}>
            <label htmlFor="yarn-filter-from">From Date</label>
            <input
              id="yarn-filter-from"
              type="date"
              className="input"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>

          <div className="form-field" style={{ minWidth: 150, marginBottom: 0 }}>
            <label htmlFor="yarn-filter-to">To Date</label>
            <input
              id="yarn-filter-to"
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

      {loading && <LoadingState message="Loading yarn inspections..." />}

      {!loading && records.length === 0 && (
        <EmptyState
          title="No yarn inspections found"
          description={
            isInspector
              ? 'Log a yarn inspection for one of your assigned production batches.'
              : 'No yarn inspection records match the selected filters.'
          }
          action={
            isInspector ? (
              <Link to="/yarn-inspections/new" className="btn btn-primary">
                Record First Yarn Inspection
              </Link>
            ) : null
          }
        />
      )}

      {!loading && records.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Preview</th>
                <th>Date</th>
                <th>Batch</th>
                <th>Yarn Type / Lot</th>
                <th>Result</th>
                <th>Metrics</th>
                <th>Inspector</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {records.map((rec) => {
                const canEdit = isInspector && rec.inspector?._id === user?._id;
                const recImages = normalizeRecordImages(rec);
                const metrics = [
                  rec.yarnCountNe ? `${rec.yarnCountNe} Ne` : null,
                  rec.tensileStrengthCn ? `${rec.tensileStrengthCn} cN` : null,
                  rec.evennessPercent !== null && rec.evennessPercent !== undefined
                    ? `${rec.evennessPercent}% U`
                    : null,
                ].filter(Boolean);

                return (
                  <tr key={rec._id}>
                    <td>
                      {recImages.length > 0 ? (
                        <Link
                          to={`/yarn-inspections/${rec._id}`}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                        >
                          <img
                            src={recImages[0].imageUrl}
                            alt={`Yarn sample ${rec.yarnLot}`}
                            className="yarn-thumb"
                          />
                          {recImages.length > 1 && (
                            <span className="badge badge-info">+{recImages.length - 1}</span>
                          )}
                        </Link>
                      ) : (
                        <span className="badge badge-neutral">No image</span>
                      )}
                    </td>
                    <td>{formatDisplayDate(rec.inspectionDate)}</td>
                    <td>
                      {rec.productionBatch ? (
                        <Link to={`/batches/${rec.productionBatch._id}`}>
                          <strong>{rec.productionBatch.batchCode}</strong>
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{rec.yarnLot}</td>
                    <td>
                      <OfficialStatusBadge value={rec.result} />
                    </td>
                    <td>{metrics.length > 0 ? metrics.join(' · ') : '—'}</td>
                    <td>{rec.inspector?.name || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <Link
                          to={`/yarn-inspections/${rec._id}`}
                          className="btn btn-secondary btn-sm"
                        >
                          View Details
                        </Link>
                        {canEdit && (
                          <Link
                            to={`/yarn-inspections/${rec._id}/edit`}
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
