import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLE_LABELS } from '../constants/roles.js';
import { LoadingState } from './Feedback.jsx';

export function RequireAuth() {
  const { user, authLoading } = useAuth();
  const location = useLocation();

  if (authLoading) {
    return (
      <div className="main-content" style={{ maxWidth: 480, marginTop: '3rem' }}>
        <LoadingState message="Checking session..." />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

export function UnauthorizedState({ role }) {
  return (
    <section className="card" role="alert" aria-labelledby="unauthorized-heading">
      <h1 id="unauthorized-heading" className="page-title" style={{ marginBottom: '0.4rem' }}>
        Access Restricted
      </h1>
      <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
        Your signed-in role (<strong>{ROLE_LABELS[role] || role}</strong>) does not have permission
        to access this module.
      </p>
      <Link to="/" className="btn btn-primary">
        Return to Dashboard
      </Link>
    </section>
  );
}

export function RequireRole({ allowedRoles }) {
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <UnauthorizedState role={user.role} />;
  }

  return <Outlet />;
}
