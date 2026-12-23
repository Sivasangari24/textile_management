import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLE_LABELS, ROLES } from '../constants/roles.js';
import { formatDisplayDate } from '../constants/production.js';
import {
  AlertBanner,
  LoadingState,
  OfficialStatusBadge,
  StatusBadge,
} from '../components/Feedback.jsx';
import { AssignmentAlertsBanner } from '../components/AssignmentAlertsBanner.jsx';

export function DashboardPage() {
  const { user } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadDashboard() {
      setLoading(true);
      setError('');
      try {
        const [dashData, healthData] = await Promise.all([
          apiRequest('/api/dashboard'),
          apiRequest('/api/health').catch(() => null),
        ]);
        if (!active) return;
        setDashboard(dashData);
        if (healthData) setHealth(healthData);
      } catch (err) {
        if (active) setError(err.message || 'Unable to load dashboard summary');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadDashboard();
    return () => {
      active = false;
    };
  }, []);

  const counts = dashboard?.counts;
  const recentBatches = dashboard?.recentBatches || [];
  const recentInspections = dashboard?.recentInspections || [];

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Welcome, {user?.name}</h1>
          <p className="page-subtitle">
            TexQMS Quality Dashboard · Signed in as{' '}
            <strong>{ROLE_LABELS[user?.role] || user?.role}</strong>
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Link to="/history" className="btn btn-secondary">
            Inspection History
          </Link>
          <Link to="/reports" className="btn btn-primary">
            View Reports
          </Link>
        </div>
      </div>

      {loading && <LoadingState message="Loading dashboard summary..." />}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      <AssignmentAlertsBanner />

      {!loading && counts && (
        <>
          <div className="card-grid">
            <div className="card stat-card">
              <div className="stat-label">Production Batches</div>
              <div className="stat-value">{counts.batches.total}</div>
              <div className="stat-sub">
                {counts.batches.readyForInspection} ready for inspection
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-label">Total Inspections</div>
              <div className="stat-value">{counts.inspections.total}</div>
              <div className="stat-sub">
                {counts.inspections.fabricTotal} fabric · {counts.inspections.yarnTotal} yarn
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-label">Passed Inspections</div>
              <div className="stat-value" style={{ color: 'var(--success)' }}>
                {counts.inspections.passed}
              </div>
              <div className="stat-sub">
                {counts.inspections.conditionalOrRecheck} conditional / recheck
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-label">Failed Inspections</div>
              <div className="stat-value" style={{ color: 'var(--danger)' }}>
                {counts.inspections.failed}
              </div>
              <div className="stat-sub">{counts.inspections.pending} pending</div>
            </div>

            {user?.role === ROLES.ADMIN && counts.users && (
              <div className="card stat-card">
                <div className="stat-label">Plant Users</div>
                <div className="stat-value">{counts.users.total}</div>
                <div className="stat-sub">
                  {counts.users.managers} managers · {counts.users.inspectors} inspectors
                </div>
              </div>
            )}
          </div>

          <div className="grid-2" style={{ alignItems: 'start', marginBottom: '1.25rem' }}>
            <div className="card">
              <div className="page-header" style={{ marginBottom: '0.75rem' }}>
                <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Recent Production Batches</h2>
                <Link to="/batches" style={{ fontSize: '0.88rem' }}>
                  View all
                </Link>
              </div>
              {recentBatches.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                  No production batches in your scope yet.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Batch</th>
                        <th>Fabric</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentBatches.map((b) => (
                        <tr key={b._id}>
                          <td>
                            <Link to={`/batches/${b._id}`}>
                              <strong>{b.batchCode}</strong>
                            </Link>
                          </td>
                          <td>{b.fabricType}</td>
                          <td>
                            <StatusBadge value={b.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card">
              <div className="page-header" style={{ marginBottom: '0.75rem' }}>
                <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Recent Inspections</h2>
                <Link to="/history" style={{ fontSize: '0.88rem' }}>
                  Full history
                </Link>
              </div>
              {recentInspections.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                  No inspection records in your scope yet.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Batch</th>
                        <th>Kind</th>
                        <th>Result</th>
                        <th>Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentInspections.map((item) => (
                        <tr key={`${item.kind}-${item._id}`}>
                          <td>
                            <Link to={item.detailPath}>
                              <strong>{item.batch?.batchCode || 'Record'}</strong>
                            </Link>
                          </td>
                          <td style={{ textTransform: 'capitalize' }}>{item.kind}</td>
                          <td>
                            <OfficialStatusBadge value={item.result} />
                          </td>
                          <td>{formatDisplayDate(item.inspectionDate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {health && (
        <div className="card">
          <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
              System Status:{' '}
              <StatusBadge value={health.status === 'ok' ? 'active' : 'failed'} />
            </span>
            <span style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
              Database: <strong>{health.database}</strong>
            </span>
            <span style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
              Cloudinary:{' '}
              <strong>{health.cloudinaryConfigured ? 'configured' : 'not configured'}</strong>
            </span>
            {health.aiConfigured && (
              <span style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
                AI Advisory:{' '}
                <strong>
                  {health.aiConfigured.gemini
                    ? 'Gemini ready'
                    : health.aiConfigured.groq
                      ? 'Groq fallback ready'
                      : 'not configured'}
                </strong>
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
