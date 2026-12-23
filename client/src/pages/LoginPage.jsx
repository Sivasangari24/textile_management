import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { AlertBanner, LoadingState } from '../components/Feedback.jsx';

export function LoginPage() {
  const { user, authLoading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (authLoading) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <LoadingState message="Checking session..." />
        </div>
      </div>
    );
  }

  if (user) {
    const redirectTo = location.state?.from?.pathname || '/';
    return <Navigate to={redirectTo} replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login(trimmedEmail, password);
      const redirectTo = location.state?.from?.pathname || '/';
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="card auth-card">
        <div style={{ marginBottom: '1.25rem' }}>
          <div className="brand" style={{ marginBottom: '0.4rem' }}>
            <span className="brand-mark" aria-hidden="true">
              TQ
            </span>
            <span>TexQMS — Textile Quality Inspection Management</span>
          </div>
          <h1 className="page-title" style={{ fontSize: '1.3rem' }}>
            Sign in to your account
          </h1>
          <p className="page-subtitle">
            Role-based plant quality portal for Admins, Production Managers, and Inspectors.
          </p>
        </div>

        {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="login-email">Email Address</label>
            <input
              id="login-email"
              type="email"
              className="input"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@textile.local"
              required
            />
          </div>

          <div className="form-field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              className="input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '0.4rem' }}
            disabled={submitting}
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <p
          style={{
            marginTop: '1rem',
            marginBottom: 0,
            fontSize: '0.84rem',
            color: 'var(--text-muted)',
          }}
        >
          Accounts are provisioned by the Plant Administrator.
        </p>
      </div>
    </div>
  );
}
