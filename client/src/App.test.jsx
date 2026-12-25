import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSessionToken, getSessionToken } from './api/http.js';
import App from './App.jsx';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  };
}

function renderApp(initialEntries = ['/']) {
  return render(
    <MemoryRouter
      initialEntries={initialEntries}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <App />
    </MemoryRouter>
  );
}

describe('Phase 2: Client Auth, Role Navigation, and Logout', () => {
  afterEach(() => {
    clearSessionToken();
    vi.restoreAllMocks();
  });

  it('redirects unauthenticated users to login and logs in with valid credentials', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ message: 'Authentication required' }, 401);
      }
      if (url === '/api/auth/login' && opts.method === 'POST') {
        return jsonResponse({
          user: {
            _id: 'u1',
            name: 'Plant Admin',
            email: 'admin@textile.local',
            role: 'admin',
            isActive: true,
          },
        });
      }
      if (url === '/api/health') {
        return jsonResponse({
          status: 'ok',
          service: 'textile-quality-inspection-api',
          database: 'connected',
        });
      }
      return jsonResponse({}, 404);
    });

    renderApp(['/']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your account/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'admin@textile.local' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'StrongPass!23' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /welcome, plant admin/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /user management/i })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('shows friendly error message on wrong login credentials', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ message: 'Authentication required' }, 401);
      }
      if (url === '/api/auth/login') {
        return jsonResponse({ message: 'Invalid email or password' }, 401);
      }
      return jsonResponse({}, 404);
    });

    renderApp(['/login']);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'admin@textile.local' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'WrongPass!23' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/invalid email or password/i);
    });
  });

  it('shows role-appropriate navigation for manager and blocks /users with friendly unauthorized state', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') {
        return jsonResponse({
          user: {
            _id: 'm1',
            name: 'Meera Manager',
            email: 'meera@textile.local',
            role: 'production_manager',
            isActive: true,
          },
        });
      }
      return jsonResponse({}, 404);
    });

    renderApp(['/users']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /access restricted/i })).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /my production batches/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /user management/i })).not.toBeInTheDocument();
  });

  it('shows inspector navigation and logs out cleanly back to /login', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') {
        return jsonResponse({
          user: {
            _id: 'i1',
            name: 'Ravi Inspector',
            email: 'ravi@textile.local',
            role: 'production_inspector',
            isActive: true,
          },
        });
      }
      if (url === '/api/health') {
        return jsonResponse({
          status: 'ok',
          service: 'textile-quality-inspection-api',
          database: 'connected',
        });
      }
      if (url === '/api/auth/logout' && opts.method === 'POST') {
        return jsonResponse({ message: 'Logged out successfully' });
      }
      return jsonResponse({}, 404);
    });

    renderApp(['/']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /welcome, ravi inspector/i })).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /assigned batches/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /my inspections/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /user management/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /log out/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your account/i })).toBeInTheDocument();
    });
  });

  it('allows admin to view and create users on /users', async () => {
    const initialUsers = [
      {
        _id: 'a1',
        name: 'Plant Admin',
        email: 'admin@textile.local',
        role: 'admin',
        isActive: true,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ user: initialUsers[0] });
      }
      if (url === '/api/users' && (!opts.method || opts.method === 'GET')) {
        return jsonResponse({ users: initialUsers });
      }
      if (url === '/api/users' && opts.method === 'POST') {
        return jsonResponse(
          {
            user: {
              _id: 'i2',
              name: 'Priya Inspector',
              email: 'priya@textile.local',
              role: 'production_inspector',
              isActive: true,
            },
          },
          201
        );
      }
      return jsonResponse({}, 404);
    });

    renderApp(['/users']);

    await waitFor(() => {
      expect(screen.getByText('admin@textile.local')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: 'Priya Inspector' },
    });
    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: 'priya@textile.local' },
    });
    fireEvent.change(screen.getByLabelText(/temporary password/i), {
      target: { value: 'PriyaPass!23' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create user/i }));

    await waitFor(() => {
      expect(screen.getByText('priya@textile.local')).toBeInTheDocument();
    });
  });

  it('stores returned JWT token for cross-origin Bearer fallback and clears it on logout', async () => {
    const authHeadersSeen = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ message: 'Authentication required' }, 401);
      }
      if (url === '/api/auth/login' && opts.method === 'POST') {
        return jsonResponse({
          user: {
            _id: 'u1',
            name: 'Plant Admin',
            email: 'admin@textile.local',
            role: 'admin',
            isActive: true,
          },
          token: 'cross_origin_jwt_sample',
        });
      }
      if (url === '/api/dashboard') {
        authHeadersSeen.push(opts.headers?.Authorization || '');
        return jsonResponse({ counts: null, recentBatches: [], recentInspections: [] });
      }
      if (url === '/api/auth/logout' && opts.method === 'POST') {
        authHeadersSeen.push(opts.headers?.Authorization || '');
        return jsonResponse({ message: 'Logged out successfully' });
      }
      return jsonResponse({}, 404);
    });

    renderApp(['/login']);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'admin@textile.local' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'StrongPass!23' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /welcome, plant admin/i })).toBeInTheDocument();
    });
    expect(getSessionToken()).toBe('cross_origin_jwt_sample');
    expect(authHeadersSeen).toContain('Bearer cross_origin_jwt_sample');

    fireEvent.click(screen.getByRole('button', { name: /log out/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your account/i })).toBeInTheDocument();
    });
    expect(getSessionToken()).toBe('');
  });
});
