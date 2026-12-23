import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useNotifications } from '../context/NotificationContext.jsx';
import { getRoleNavItems, ROLE_LABELS } from '../constants/roles.js';

export function AppLayout() {
  const { user, logout } = useAuth();
  const { unreadCount } = useNotifications();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const navItems = getRoleNavItems(user?.role);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-menu-btn"
            aria-label="Toggle navigation"
            aria-expanded={navOpen}
            onClick={() => setNavOpen((prev) => !prev)}
          >
            Menu
          </button>
          <span className="brand">
            <span className="brand-mark" aria-hidden="true">
              TQ
            </span>
            <span>TexQMS</span>
          </span>
        </div>

        <div className="topbar-user">
          {unreadCount > 0 && (
            <Link
              to="/batches"
              className="badge badge-warning"
              aria-label={`${unreadCount} unread assignment alerts`}
              style={{ textDecoration: 'none' }}
            >
              {unreadCount} new alert{unreadCount === 1 ? '' : 's'}
            </Link>
          )}
          <div className="user-meta">
            <span className="user-name">{user?.name}</span>
            <span className="badge badge-info">{ROLE_LABELS[user?.role] || user?.role}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            {loggingOut ? 'Signing out...' : 'Log out'}
          </button>
        </div>
      </header>

      <div className="layout-body">
        <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
          <div className="sidebar-brand-banner">
            <div className="sidebar-brand-title">TexQMS</div>
            <div className="sidebar-brand-sub">Textile Quality Inspection Management</div>
          </div>
          <nav
            aria-label="Main navigation"
            style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}
          >
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                onClick={() => setNavOpen(false)}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>

        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
