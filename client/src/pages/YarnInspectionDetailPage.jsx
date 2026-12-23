import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLES } from '../constants/roles.js';
import { formatDisplayDate } from '../constants/production.js';
import { normalizeRecordImages } from '../constants/yarnInspections.js';
import { computeClientDefectCounts } from '../constants/defects.js';
import {
  AlertBanner,
  LoadingState,
  OfficialStatusBadge,
  StatusBadge,
} from '../components/Feedback.jsx';
import { AiAdvisoryCard } from '../components/AiAdvisoryCard.jsx';

export function YarnInspectionDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [analyzingUrl, setAnalyzingUrl] = useState('');
  const [liveAnalysis, setLiveAnalysis] = useState(null);
  const [analysisError, setAnalysisError] = useState('');
  const [savingAdvisory, setSavingAdvisory] = useState(false);
  const [successMessage, setSuccessMessage] = useState(location.state?.successMessage || '');

  useEffect(() => {
    let active = true;
    async function loadRecord() {
      setLoading(true);
      setError('');
      try {
        const data = await apiRequest(`/api/yarn-inspections/${id}`);
        if (active) setRecord(data.yarnInspection);
      } catch (err) {
        if (active) setError(err.message || 'Could not load yarn inspection record');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadRecord();
    return () => {
      active = false;
    };
  }, [id]);

  async function handleDelete() {
    if (!record) return;
    setError('');
    setDeleting(true);
    try {
      await apiRequest(`/api/yarn-inspections/${record._id}`, { method: 'DELETE' });
      navigate('/yarn-inspections', {
        replace: true,
        state: { successMessage: 'Yarn inspection deleted.' },
      });
    } catch (err) {
      setError(err.message || 'Could not delete yarn inspection');
      setDeleting(false);
    }
  }

  async function handleAnalyzePhoto(imageUrl) {
    if (!record) return;
    setAnalysisError('');
    setAnalyzingUrl(imageUrl);
    try {
      const data = await apiRequest('/api/yarn-inspections/analyze-defects', {
        method: 'POST',
        body: {
          imageUrl,
          yarnInspectionId: record._id,
          yarnLot: record.yarnLot,
          defectNotes: record.defectNotes,
        },
      });
      setLiveAnalysis(data.analysis || null);
    } catch (err) {
      setAnalysisError(err.message || 'AI defect analysis is currently unavailable.');
    } finally {
      setAnalyzingUrl('');
    }
  }

  async function handleSaveAdvisory(overrideAnalysis) {
    const targetAnalysis = overrideAnalysis || liveAnalysis || record?.aiAnalysis;
    if (!record || !targetAnalysis) return;
    setSavingAdvisory(true);
    setError('');
    try {
      const data = await apiRequest(`/api/yarn-inspections/${record._id}`, {
        method: 'PATCH',
        body: { aiAnalysis: targetAnalysis },
      });
      setRecord(data.yarnInspection);
      setLiveAnalysis(null);
      setSuccessMessage('Advisory note attached to yarn inspection record.');
    } catch (err) {
      setAnalysisError(err.message || 'Could not save advisory note.');
    } finally {
      setSavingAdvisory(false);
    }
  }

  async function handleReviewDecision(reviewStatus) {
    if (liveAnalysis) {
      const nextLive = { ...liveAnalysis, reviewStatus };
      setLiveAnalysis(nextLive);
      return;
    }
    if (record?.aiAnalysis && canModify) {
      await handleSaveAdvisory({ ...record.aiAnalysis, reviewStatus });
    }
  }

  if (loading) {
    return <LoadingState message="Loading yarn inspection details..." />;
  }

  if (error && !record) {
    return (
      <section>
        <AlertBanner type="error" message={error} />
        <Link to="/yarn-inspections" className="btn btn-secondary">
          Back to Yarn Inspections
        </Link>
      </section>
    );
  }

  if (!record) return null;

  const canModify =
    user?.role === ROLES.PRODUCTION_INSPECTOR && record.inspector?._id === user?._id;
  const galleryImages = normalizeRecordImages(record);

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">{record.yarnLot}</h1>
          <p className="page-subtitle">
            Yarn inspection for {record.productionBatch?.batchCode || 'Batch'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Link to={`/yarn-inspections/${record._id}/report`} className="btn btn-primary">
            Generate Inspection Report
          </Link>
          {canModify && (
            <>
              <Link to={`/yarn-inspections/${record._id}/edit`} className="btn btn-secondary">
                Edit
              </Link>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleting}
                onClick={handleDelete}
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </>
          )}
          <Link to="/yarn-inspections" className="btn btn-secondary">
            Back to Yarn Inspections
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

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="grid-2">
            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Production Batch
              </div>
              {record.productionBatch ? (
                <Link to={`/batches/${record.productionBatch._id}`}>
                  <strong>
                    {record.productionBatch.batchCode} — {record.productionBatch.fabricType}
                  </strong>
                </Link>
              ) : (
                <strong>—</strong>
              )}
            </div>

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Result</div>
              <div style={{ marginTop: '0.25rem' }}>
                <OfficialStatusBadge value={record.result} />
              </div>
            </div>

            {(() => {
              const defectSummary = computeClientDefectCounts(record, 'yarn');
              return (
                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                    Confirmed Defect Count
                  </div>
                  <strong>{defectSummary.confirmedDefectCount}</strong>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Advisory AI findings (separate): {defectSummary.advisoryFindingsCount}
                  </div>
                </div>
              );
            })()}

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Inspection Date
              </div>
              <strong>{formatDisplayDate(record.inspectionDate)}</strong>
            </div>

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Inspector</div>
              <strong>{record.inspector?.name || '—'}</strong>
            </div>

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Yarn Count (Ne)
              </div>
              <strong>
                {record.yarnCountNe !== null && record.yarnCountNe !== undefined
                  ? `${record.yarnCountNe} Ne`
                  : 'Not recorded'}
              </strong>
            </div>

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Tensile Strength
              </div>
              <strong>
                {record.tensileStrengthCn !== null && record.tensileStrengthCn !== undefined
                  ? `${record.tensileStrengthCn} cN`
                  : 'Not recorded'}
              </strong>
            </div>

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>Evenness U%</div>
              <strong>
                {record.evennessPercent !== null && record.evennessPercent !== undefined
                  ? `${record.evennessPercent}%`
                  : 'Not recorded'}
              </strong>
            </div>

            <div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Linked Fabric Inspection
              </div>
              {record.inspection ? (
                <Link to={`/inspections/${record.inspection._id}`}>
                  View Parent Inspection
                </Link>
              ) : (
                <span>None</span>
              )}
            </div>
          </div>

          <div
            style={{
              marginTop: '1rem',
              paddingTop: '1rem',
              borderTop: '1px solid var(--border)',
            }}
          >
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
              Defect Notes
            </div>
            <p style={{ margin: 0 }}>{record.defectNotes || 'No defect notes recorded.'}</p>
          </div>
        </div>

        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.08rem' }}>
            Yarn Sample Images ({galleryImages.length})
          </h2>
          {galleryImages.length > 0 ? (
            <div className="yarn-gallery-grid">
              {galleryImages.map((img, idx) => (
                <div key={`${img.imageUrl}-${idx}`} className="yarn-preview-card">
                  <img
                    src={img.imageUrl}
                    alt={`Yarn sample ${idx + 1} for ${record.yarnLot}`}
                    className="yarn-preview-img"
                    style={{ width: '100%', maxHeight: 320 }}
                  />
                  <div
                    style={{
                      marginTop: '0.5rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.5rem',
                      flexWrap: 'wrap',
                      fontSize: '0.84rem',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <a href={img.imageUrl} target="_blank" rel="noreferrer">
                      Open image {idx + 1}
                    </a>
                    {canModify && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={analyzingUrl === img.imageUrl}
                        onClick={() => handleAnalyzePhoto(img.imageUrl)}
                      >
                        {analyzingUrl === img.imageUrl ? 'Analyzing...' : 'Analyze defects'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>
              No inspection image uploaded for this yarn record.
            </p>
          )}

          <AiAdvisoryCard
            analysis={liveAnalysis || record.aiAnalysis || null}
            analyzing={Boolean(analyzingUrl)}
            analysisError={analysisError}
            onClearError={() => setAnalysisError('')}
            onSaveAdvisory={canModify && liveAnalysis ? () => handleSaveAdvisory() : undefined}
            savingAdvisory={savingAdvisory}
            onReviewDecision={canModify ? handleReviewDecision : undefined}
          />
        </div>
      </div>
    </section>
  );
}
