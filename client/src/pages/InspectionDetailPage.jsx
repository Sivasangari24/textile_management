import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLES } from '../constants/roles.js';
import { formatDisplayDate } from '../constants/production.js';
import { INSPECTION_TYPE_LABELS } from '../constants/inspections.js';
import { computeClientDefectCounts, evaluateClientGsm } from '../constants/defects.js';
import {
  AlertBanner,
  LoadingState,
  OfficialStatusBadge,
  StatusBadge,
} from '../components/Feedback.jsx';
import { InspectionAiPanel } from '../components/InspectionAiPanel.jsx';

export function InspectionDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const { user } = useAuth();

  const [inspection, setInspection] = useState(null);
  const [yarnInspections, setYarnInspections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState(location.state?.successMessage || '');

  useEffect(() => {
    let active = true;
    async function loadInspection() {
      setLoading(true);
      setError('');
      try {
        const data = await apiRequest(`/api/inspections/${id}`);
        if (!active) return;
        setInspection(data.inspection);
        const yarnData = await apiRequest(`/api/yarn-inspections?inspectionId=${id}`).catch(
          () => ({ yarnInspections: [] })
        );
        if (active) setYarnInspections(yarnData.yarnInspections || []);
      } catch (err) {
        if (active) setError(err.message || 'Could not load inspection details');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadInspection();
    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return <LoadingState message="Loading inspection record..." />;
  }

  if (error && !inspection) {
    return (
      <section>
        <AlertBanner type="error" message={error} />
        <Link to="/inspections" className="btn btn-secondary">
          Back to Inspections
        </Link>
      </section>
    );
  }

  if (!inspection) return null;

  const canEdit =
    user?.role === ROLES.PRODUCTION_INSPECTOR && inspection.inspector?._id === user?._id;

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            Inspection — {inspection.productionBatch?.batchCode || 'Record'}
          </h1>
          <p className="page-subtitle">
            {INSPECTION_TYPE_LABELS[inspection.inspectionType] || inspection.inspectionType}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Link to={`/inspections/${inspection._id}/report`} className="btn btn-primary">
            Generate Inspection Report
          </Link>
          {canEdit && (
            <Link to={`/inspections/${inspection._id}/edit`} className="btn btn-secondary">
              Edit Inspection
            </Link>
          )}
          <Link to="/inspections" className="btn btn-secondary">
            Back to Inspections
          </Link>
        </div>
      </div>

      {successMessage && (
        <AlertBanner
          type="success"
          message={successMessage}
          onClose={() => setSuccessMessage('')}
        />
      )}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <div className="grid-2">
          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Production Batch</div>
            {inspection.productionBatch ? (
              <Link to={`/batches/${inspection.productionBatch._id}`}>
                <strong>
                  {inspection.productionBatch.batchCode} — {inspection.productionBatch.fabricType}
                </strong>
              </Link>
            ) : (
              <strong>—</strong>
            )}
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Result / Status</div>
            <div style={{ marginTop: '0.25rem' }}>
              <OfficialStatusBadge value={inspection.result} />
            </div>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Inspection Date</div>
            <strong>{formatDisplayDate(inspection.inspectionDate)}</strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Inspector</div>
            <strong>{inspection.inspector?.name || '—'}</strong>
            {inspection.inspector?.email && (
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                {inspection.inspector.email}
              </div>
            )}
          </div>

          {(() => {
            const defectSummary = computeClientDefectCounts(inspection, 'fabric');
            const gsmInfo = evaluateClientGsm({
              measuredGsm: inspection.measuredGsm,
              gsmUnit: inspection.gsmUnit || 'g/m²',
              targetGsm: inspection.productionBatch?.targetGsm ?? null,
              targetGsmMin:
                inspection.targetGsmMin ?? inspection.productionBatch?.targetGsmMin ?? null,
              targetGsmMax:
                inspection.targetGsmMax ?? inspection.productionBatch?.targetGsmMax ?? null,
            });
            return (
              <>
                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                    Confirmed Defect Count
                  </div>
                  <strong>{defectSummary.confirmedDefectCount}</strong>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Advisory AI findings (separate): {defectSummary.advisoryFindingsCount}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                    Measured GSM ({gsmInfo.unit})
                  </div>
                  <strong>{gsmInfo.measuredDisplay}</strong>
                </div>

                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                    Target GSM Range
                  </div>
                  <strong>{gsmInfo.targetRangeDisplay}</strong>
                </div>

                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                    GSM Range Check
                  </div>
                  <span
                    className={`badge ${
                      gsmInfo.withinRange === true
                        ? 'badge-success'
                        : gsmInfo.withinRange === false
                          ? 'badge-danger'
                          : 'badge-neutral'
                    }`}
                  >
                    {gsmInfo.inRangeLabel}
                  </span>
                </div>
              </>
            );
          })()}

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Shrinkage %</div>
            <strong>
              {inspection.shrinkagePercent !== null && inspection.shrinkagePercent !== undefined
                ? `${inspection.shrinkagePercent}%`
                : 'Not recorded'}
            </strong>
          </div>

          <div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Last Updated</div>
            <strong>{formatDisplayDate(inspection.updatedAt)}</strong>
          </div>
        </div>

        <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
            Defect Details
          </div>
          <p style={{ margin: '0 0 0.75rem' }}>
            {inspection.defectDetails || 'No specific defect details noted.'}
          </p>

          <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
            Inspector Notes
          </div>
          <p style={{ margin: 0 }}>{inspection.notes || 'No additional notes recorded.'}</p>
        </div>

        {inspection.imageUrl && (
          <div
            style={{
              marginTop: '1rem',
              paddingTop: '1rem',
              borderTop: '1px solid var(--border)',
            }}
          >
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '0.45rem' }}>
              Inspection Photo
            </div>
            <div className="yarn-preview-card" style={{ maxWidth: 340 }}>
              <img
                src={inspection.imageUrl}
                alt={`Inspection sample for ${inspection.productionBatch?.batchCode || 'batch'}`}
                className="yarn-preview-img"
                style={{ maxHeight: 280 }}
              />
              <div style={{ marginTop: '0.45rem', fontSize: '0.84rem' }}>
                <a href={inspection.imageUrl} target="_blank" rel="noreferrer">
                  Open full photo
                </a>
              </div>
            </div>
          </div>
        )}

        <InspectionAiPanel aiInspection={inspection.aiInspection} editable={false} />
      </div>

      <div className="card">
        <div className="page-header" style={{ marginBottom: '0.75rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Linked Yarn Inspections</h2>
          {canEdit && inspection.productionBatch?._id && (
            <Link
              to={`/yarn-inspections/new?batchId=${inspection.productionBatch._id}&inspectionId=${inspection._id}`}
              className="btn btn-primary btn-sm"
            >
              Add Yarn Inspection
            </Link>
          )}
        </div>
        {yarnInspections.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            No yarn inspection records linked to this inspection yet.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Preview</th>
                  <th>Yarn Lot</th>
                  <th>Result</th>
                  <th>Date</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {yarnInspections.map((yarn) => (
                  <tr key={yarn._id}>
                    <td>
                      {yarn.imageUrl ? (
                        <img
                          src={yarn.imageUrl}
                          alt={`Yarn sample ${yarn.yarnLot}`}
                          className="yarn-thumb"
                        />
                      ) : (
                        <span className="badge badge-neutral">No image</span>
                      )}
                    </td>
                    <td>{yarn.yarnLot}</td>
                    <td>
                      <StatusBadge value={yarn.result} />
                    </td>
                    <td>{formatDisplayDate(yarn.inspectionDate)}</td>
                    <td>
                      <Link
                        to={`/yarn-inspections/${yarn._id}`}
                        className="btn btn-secondary btn-sm"
                      >
                        View
                      </Link>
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
