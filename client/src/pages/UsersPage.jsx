import { useEffect, useState } from 'react';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLE_LABELS, ROLES } from '../constants/roles.js';
import { AlertBanner, EmptyState, LoadingState, StatusBadge } from '../components/Feedback.jsx';

const INITIAL_FORM = {
  name: '',
  email: '',
  password: '',
  role: ROLES.PRODUCTION_INSPECTOR,
};

export function UsersPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState(INITIAL_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [creating, setCreating] = useState(false);
  const [updatingId, setUpdatingId] = useState('');

  async function loadUsers() {
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest('/api/users');
      setUsers(data.users || []);
    } catch (err) {
      setError(err.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  async function handleCreateUser(event) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const nextErrors = {};
    if (form.name.trim().length < 2) nextErrors.name = 'Name must be at least 2 characters.';
    if (!form.email.trim().includes('@')) nextErrors.email = 'Enter a valid email address.';
    if (form.password.length < 8) nextErrors.password = 'Password must be at least 8 characters.';
    if (Object.keys(nextErrors).length > 0) {
      setFormErrors(nextErrors);
      return;
    }

    setFormErrors({});
    setCreating(true);
    try {
      const data = await apiRequest('/api/users', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          email: form.email.trim(),
          password: form.password,
          role: form.role,
        },
      });
      setUsers((prev) => [data.user, ...prev]);
      setForm(INITIAL_FORM);
      setSuccess(`Created account for ${data.user.name} (${ROLE_LABELS[data.user.role]}).`);
    } catch (err) {
      setError(err.message || 'Could not create user');
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleActive(target) {
    setError('');
    setSuccess('');
    setUpdatingId(target._id);
    try {
      const data = await apiRequest(`/api/users/${target._id}`, {
        method: 'PATCH',
        body: { isActive: !target.isActive },
      });
      setUsers((prev) => prev.map((u) => (u._id === target._id ? data.user : u)));
      setSuccess(
        `${data.user.name} is now ${data.user.isActive ? 'active' : 'deactivated'}.`
      );
    } catch (err) {
      setError(err.message || 'Could not update user status');
    } finally {
      setUpdatingId('');
    }
  }

  async function handleRoleChange(target, nextRole) {
    if (nextRole === target.role) return;
    setError('');
    setSuccess('');
    setUpdatingId(target._id);
    try {
      const data = await apiRequest(`/api/users/${target._id}`, {
        method: 'PATCH',
        body: { role: nextRole },
      });
      setUsers((prev) => prev.map((u) => (u._id === target._id ? data.user : u)));
      setSuccess(`Updated ${data.user.name} role to ${ROLE_LABELS[data.user.role]}.`);
    } catch (err) {
      setError(err.message || 'Could not update user role');
    } finally {
      setUpdatingId('');
    }
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">User Management</h1>
          <p className="page-subtitle">
            Create plant accounts and manage role assignments (Admin only)
          </p>
        </div>
      </div>

      {success && <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}

      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Create New User</h2>
        <form onSubmit={handleCreateUser} noValidate>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="user-name">Full Name</label>
              <input
                id="user-name"
                type="text"
                className="input"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Priya Sharma"
              />
              {formErrors.name && <span className="field-error">{formErrors.name}</span>}
            </div>

            <div className="form-field">
              <label htmlFor="user-email">Email</label>
              <input
                id="user-email"
                type="email"
                className="input"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="priya@textile.local"
              />
              {formErrors.email && <span className="field-error">{formErrors.email}</span>}
            </div>

            <div className="form-field">
              <label htmlFor="user-password">Temporary Password</label>
              <input
                id="user-password"
                type="password"
                className="input"
                value={form.password}
                onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                placeholder="Minimum 8 characters"
              />
              {formErrors.password && <span className="field-error">{formErrors.password}</span>}
            </div>

            <div className="form-field">
              <label htmlFor="user-role">Role</label>
              <select
                id="user-role"
                className="select"
                value={form.role}
                onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
              >
                <option value={ROLES.PRODUCTION_INSPECTOR}>Production Inspector</option>
                <option value={ROLES.PRODUCTION_MANAGER}>Production Manager</option>
                <option value={ROLES.ADMIN}>Admin</option>
              </select>
            </div>
          </div>

          <button type="submit" className="btn btn-primary" disabled={creating}>
            {creating ? 'Creating user...' : 'Create User'}
          </button>
        </form>
      </div>

      {loading && <LoadingState message="Loading user accounts..." />}
      {!loading && users.length === 0 && (
        <EmptyState title="No users found" description="Create your first plant user above." />
      )}
      {!loading && users.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isSelf = currentUser?._id === u._id;
                const busy = updatingId === u._id;
                return (
                  <tr key={u._id}>
                    <td>
                      <strong>{u.name}</strong>{' '}
                      {isSelf && <span className="badge badge-neutral">You</span>}
                    </td>
                    <td>{u.email}</td>
                    <td>
                      <select
                        aria-label={`Role for ${u.name}`}
                        className="select"
                        style={{ minWidth: 180, padding: '0.35rem 0.55rem' }}
                        value={u.role}
                        disabled={isSelf || busy}
                        onChange={(e) => handleRoleChange(u, e.target.value)}
                      >
                        <option value={ROLES.ADMIN}>Admin</option>
                        <option value={ROLES.PRODUCTION_MANAGER}>Production Manager</option>
                        <option value={ROLES.PRODUCTION_INSPECTOR}>Production Inspector</option>
                      </select>
                    </td>
                    <td>
                      <StatusBadge value={u.isActive ? 'active' : 'inactive'} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isSelf || busy}
                        onClick={() => handleToggleActive(u)}
                      >
                        {busy ? 'Updating...' : u.isActive ? 'Deactivate' : 'Activate'}
                      </button>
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
