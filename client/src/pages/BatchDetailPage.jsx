import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLES } from '../constants/roles.js';
import { BATCH_STATUS_OPTIONS, formatDisplayDate } from '../constants/production.js';
import { AlertBanner, LoadingState, StatusBadge } from '../components/Feedback.jsx';
import { AssignmentAlertsBanner } from '../components/AssignmentAlertsBanner.jsx';

export function BatchDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const canManage = user?.role === ROLES.ADMIN || user?.role === ROLES.PRODUCTION_MANAGER;
  const isInspector = user?.role === ROLES.PRODUCTION_INSPECTOR;

  const [batch, setBatch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadBatch() {
      setLoading(true);
      setError('');
      try {
        const data = await apiRequest(`/api/batches/${id}`);
        if (active) setBatch(data.batch);
      } catch (err) {
        if (active) setError(err.message || 'Could not load production batch details');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadBatch();
    return () => {
      active = false;
    };
  }, [id]);

  async function handleStatusChange(nextStatus) {
    if (!batch || nextStatus === batch.status) return;
    setError('');
    setSuccess('');
    setUpdatingStatus(true);
    try {
      const data = await apiRequest(`/api/batches/${batch._id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      setBatch(data.batch);
      setSuccess(`Status updated to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      setError(err.message || 'Could not update batch status');
    } finally {
      setUpdatingStatus(false);
    }
  }

  if (loading) {
    return <LoadingState message="Loading production batch details..." />;
  }

  if (error && !batch) {
    return (
      <section>
        <AlertBanner type="error" message={error} />
        <Link to="/batches" className="btn btn-secondary">
          Back to Batches
        </Link>
      </section>
    );
  }

  if (!batch) return null;

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">{batch.batchCode}</h1>
          <p className="page-subtitle">{batch.fabricType}</p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {isInspector && (
            <Link to={`/inspections/new?batchId=${batch._id}`} className="btn btn-primary">
              Record Inspection
            </Link>
          )}
          <Link to={`/batches/${batch._id}/report`} className="btn btn-primary">
            Generate Batch Report
          </Link>
          <Link to={`/inspections?batchId=${batch._id}`} className="btn btn-secondary">
            View Inspections
          </Link>
          <Link to="/batches" className="btn btn-secondary">
            Back to Batches
          </Link>
        </div>
      </div>

      {success && <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      <AssignmentAlertsBanner highlightBatchId={batch._id} />

      <div className="card">
        <div className="grid-2">
          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Quantity</div>
            <strong>
              {batch.quantity} {batch.unit}
            </strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Production Date</div>
            <strong>{formatDisplayDate(batch.productionDate)}</strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Status</div>
            {canManage ? (
              <select
                aria-label="Update production status"
                className="select"
                style={{ maxWidth: 230, marginTop: '0.25rem' }}
                value={batch.status}
                disabled={updatingStatus}
                onChange={(e) => handleStatusChange(e.target.value)}
              >
                {BATCH_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : (
              <div style={{ marginTop: '0.25rem' }}>
                <StatusBadge value={batch.status} />
              </div>
            )}
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Assigned Inspector
            </div>
            <strong>{batch.assignedInspector?.name || 'Unassigned'}</strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Production Manager
            </div>
            <strong>{batch.manager?.name || '—'}</strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Last Updated</div>
            <strong>{formatDisplayDate(batch.updatedAt)}</strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Target GSM / Range
            </div>
            <strong>
              {batch.targetGsmMin !== null &&
              batch.targetGsmMin !== undefined &&
              batch.targetGsmMax !== null &&
              batch.targetGsmMax !== undefined
                ? batch.targetGsm !== null && batch.targetGsm !== undefined
                  ? `${batch.targetGsmMin}-${batch.targetGsmMax} g/m² (Nominal ${batch.targetGsm} g/m²)`
                  : `${batch.targetGsmMin}-${batch.targetGsmMax} g/m²`
                : batch.targetGsm !== null && batch.targetGsm !== undefined
                  ? `Nominal ${batch.targetGsm} g/m² (No target range configured)`
                  : 'No target range configured'}
            </strong>
          </div>
        </div>

        <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
            Notes
          </div>
          <p style={{ margin: 0 }}>{batch.notes || 'No production notes recorded.'}</p>
        </div>
      </div>
    </section>
  );
}
