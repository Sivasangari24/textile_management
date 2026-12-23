import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  };
}

function renderBatchesRoute() {
  return render(
    <MemoryRouter
      initialEntries={['/batches']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <App />
    </MemoryRouter>
  );
}

describe('Phase 3: Production Batches UI States and Interactions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows loading state, empty state, client validation error, and success on batch creation', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') {
        return jsonResponse({ user: managerUser });
      }
      if (url === '/api/users/inspectors') {
        return jsonResponse({
          inspectors: [{ _id: 'i1', name: 'Ravi Inspector', email: 'ravi@textile.local' }],
        });
      }
      if (url.startsWith('/api/batches') && (!opts.method || opts.method === 'GET')) {
        return jsonResponse({ batches: [] });
      }
      if (url === '/api/batches' && opts.method === 'POST') {
        return jsonResponse(
          {
            batch: {
              _id: 'b1',
              batchCode: 'BATCH-2026-101',
              fabricType: 'Cotton Twill',
              quantity: 900,
              unit: 'meters',
              productionDate: '2026-12-21T00:00:00.000Z',
              status: 'planned',
              notes: '',
              manager: managerUser,
              assignedInspector: { _id: 'i1', name: 'Ravi Inspector' },
            },
          },
          201
        );
      }
      return jsonResponse({}, 404);
    });

    renderBatchesRoute();

    await waitFor(() => {
      expect(screen.getByText(/no production batches found/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /new production batch/i }));

    // Trigger client validation error on empty submission
    fireEvent.click(screen.getByRole('button', { name: /create batch/i }));
    expect(screen.getByText(/batch code must be at least 3 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/fabric or product type must be at least 2 characters/i)).toBeInTheDocument();

    // Fill valid fields and submit
    fireEvent.change(screen.getByLabelText(/batch code/i), {
      target: { value: 'batch-2026-101' },
    });
    fireEvent.change(screen.getByLabelText(/fabric \/ product type/i), {
      target: { value: 'Cotton Twill' },
    });
    fireEvent.change(screen.getByLabelText(/quantity/i), {
      target: { value: '900' },
    });
    fireEvent.change(screen.getByLabelText(/assigned inspector/i), {
      target: { value: 'i1' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create batch/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/created production batch batch-2026-101/i);
    });
    expect(screen.getByText('BATCH-2026-101')).toBeInTheDocument();
  });

  it('displays server duplicate batch code error cleanly', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
      if (url === '/api/users/inspectors') return jsonResponse({ inspectors: [] });
      if (url.startsWith('/api/batches') && (!opts.method || opts.method === 'GET')) {
        return jsonResponse({ batches: [] });
      }
      if (url === '/api/batches' && opts.method === 'POST') {
        return jsonResponse(
          { message: 'A production batch with this batch code already exists' },
          409
        );
      }
      return jsonResponse({}, 404);
    });

    renderBatchesRoute();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new production batch/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /new production batch/i }));
    fireEvent.change(screen.getByLabelText(/batch code/i), {
      target: { value: 'BATCH-DUP' },
    });
    fireEvent.change(screen.getByLabelText(/fabric \/ product type/i), {
      target: { value: 'Denim' },
    });
    fireEvent.change(screen.getByLabelText(/quantity/i), {
      target: { value: '450' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create batch/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/batch code already exists/i);
    });
  });

  it('renders read-only assigned batches view for production inspector', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
      if (url.startsWith('/api/batches')) {
        return jsonResponse({
          batches: [
            {
              _id: 'b2',
              batchCode: 'BATCH-ASSIGNED-1',
              fabricType: 'Organic Linen',
              quantity: 500,
              unit: 'meters',
              productionDate: '2026-12-21T00:00:00.000Z',
              status: 'ready_for_inspection',
              manager: { _id: 'm1', name: 'Meera Manager' },
              assignedInspector: inspectorUser,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    renderBatchesRoute();

    await waitFor(() => {
      expect(screen.getByText('BATCH-ASSIGNED-1')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /new production batch/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/status for batch-assigned-1/i)).not.toBeInTheDocument();
  });

  it('loads only active Production Inspectors with retry/empty states, displays unread assignment alerts, and marks alerts read', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };

    let currentRole = 'manager';
    let inspectorsFailOnce = true;
    let alertRead = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      const userObj = currentRole === 'manager' ? managerUser : inspectorUser;
      if (url === '/api/auth/me') return jsonResponse({ user: userObj });
      if (url === '/api/users/inspectors') {
        if (inspectorsFailOnce) {
          inspectorsFailOnce = false;
          return jsonResponse({ message: 'Inspector lookup failed' }, 500);
        }
        return jsonResponse({
          inspectors: [
            {
              _id: 'i1',
              name: 'Active Ravi',
              email: 'ravi@textile.local',
              role: 'production_inspector',
              isActive: true,
            },
            {
              _id: 'i2',
              name: 'Inactive Sam',
              email: 'sam@textile.local',
              role: 'production_inspector',
              isActive: false,
            },
          ],
        });
      }
      if (url.startsWith('/api/batches') && (!opts.method || opts.method === 'GET')) {
        return jsonResponse({ batches: [] });
      }
      if (url === '/api/notifications') {
        return jsonResponse({
          notifications:
            currentRole === 'inspector'
              ? [
                  {
                    _id: 'n1',
                    batch: 'b55',
                    batchCode: 'BATCH-ALERT-55',
                    productType: 'Brushed Fleece',
                    assignedByName: 'Meera Manager',
                    assignedAt: '2026-12-23T08:00:00.000Z',
                    isRead: alertRead,
                  },
                ]
              : [],
          unreadCount: currentRole === 'inspector' && !alertRead ? 1 : 0,
        });
      }
      if (url === '/api/notifications/n1/read' && opts.method === 'PATCH') {
        alertRead = true;
        return jsonResponse({
          notification: { _id: 'n1', isRead: true },
          unreadCount: 0,
        });
      }
      return jsonResponse({}, 404);
    });

    const firstRender = renderBatchesRoute();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new production batch/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /new production batch/i }));

    await waitFor(() => {
      expect(screen.getByText(/inspector lookup failed/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));

    await waitFor(() => {
      expect(screen.getByText(/active ravi \(ravi@textile\.local\)/i)).toBeInTheDocument();
    });
    // Inactive inspector must not appear in selector options
    expect(screen.queryByText(/inactive sam/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/target gsm nominal/i)).toBeInTheDocument();

    firstRender.unmount();

    // Now log in as assigned Production Inspector and inspect assignment alert + Mark as read
    currentRole = 'inspector';
    renderBatchesRoute();

    await waitFor(() => {
      expect(screen.getByText('BATCH-ALERT-55')).toBeInTheDocument();
    });
    expect(screen.getByText(/1 new alert/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open assigned batch/i })).toHaveAttribute(
      'href',
      '/batches/b55'
    );

    fireEvent.click(screen.getByRole('button', { name: /mark as read/i }));

    await waitFor(() => {
      expect(screen.queryByText(/1 new alert/i)).not.toBeInTheDocument();
    });
  });
});
