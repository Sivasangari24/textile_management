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

function renderAt(route) {
  return render(
    <MemoryRouter
      initialEntries={[route]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <App />
    </MemoryRouter>
  );
}

describe('Phase 6: Dashboard, Combined History, and Reports UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders role-scoped dashboard summary counts and recent activity', async () => {
    const adminUser = {
      _id: 'a1',
      name: 'Plant Admin',
      email: 'admin@textile.local',
      role: 'admin',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: adminUser });
      if (url === '/api/health') {
        return jsonResponse({ status: 'ok', database: 'connected', cloudinaryConfigured: true });
      }
      if (url === '/api/dashboard') {
        return jsonResponse({
          role: 'admin',
          counts: {
            batches: { total: 4, readyForInspection: 2 },
            inspections: {
              total: 7,
              fabricTotal: 5,
              yarnTotal: 2,
              passed: 4,
              failed: 2,
              pending: 1,
              conditionalOrRecheck: 0,
            },
            users: { total: 6, active: 6, managers: 2, inspectors: 3 },
          },
          recentBatches: [
            {
              _id: 'b1',
              batchCode: 'BATCH-900',
              fabricType: 'Combed Cotton',
              status: 'ready_for_inspection',
            },
          ],
          recentInspections: [
            {
              _id: 'i1',
              kind: 'fabric',
              detailPath: '/inspections/i1',
              inspectionDate: '2026-12-21T00:00:00.000Z',
              batch: { _id: 'b1', batchCode: 'BATCH-900' },
              result: 'passed',
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    renderAt('/');

    await waitFor(() => {
      expect(screen.getAllByText('BATCH-900')).toHaveLength(2);
    });
    expect(screen.getByText('5 fabric · 2 yarn')).toBeInTheDocument();
    expect(screen.getByText('2 managers · 3 inspectors')).toBeInTheDocument();
    expect(screen.getByText('2 ready for inspection')).toBeInTheDocument();
  });

  it('filters combined history and displays records with links', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
      if (url === '/api/batches') {
        return jsonResponse({
          batches: [{ _id: 'b1', batchCode: 'BATCH-1', fabricType: 'Denim' }],
        });
      }
      if (url.startsWith('/api/history')) {
        return jsonResponse({
          items: [
            {
              _id: 'y1',
              kind: 'yarn',
              detailPath: '/yarn-inspections/y1',
              inspectionDate: '2026-12-21T00:00:00.000Z',
              batch: { _id: 'b1', batchCode: 'BATCH-1', fabricType: 'Denim' },
              inspector: { _id: 'i1', name: 'Ravi Inspector' },
              summaryLabel: 'Cotton 30s',
              result: 'failed',
              metricsSummary: '30 Ne',
            },
          ],
          total: 1,
        });
      }
      return jsonResponse({}, 404);
    });

    renderAt('/history');

    await waitFor(() => {
      expect(screen.getByText('Cotton 30s')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /view details/i })).toHaveAttribute(
      'href',
      '/yarn-inspections/y1'
    );

    fireEvent.change(screen.getByLabelText(/inspection category/i), {
      target: { value: 'yarn' },
    });
    fireEvent.change(screen.getByLabelText(/result \/ status/i), {
      target: { value: 'failed' },
    });
    fireEvent.click(screen.getByRole('button', { name: /apply filters/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/history?kind=yarn&status=failed',
        expect.anything()
      );
    });
  });

  it('validates invalid date ranges, handles empty report results, and triggers CSV export', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:csv-url');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
        if (url === '/api/batches') return jsonResponse({ batches: [] });
        if (url.startsWith('/api/reports/summary')) {
          return jsonResponse({
            summary: {
              totalRecords: 0,
              fabricCount: 0,
              yarnCount: 0,
              passedCount: 0,
              failedCount: 0,
              pendingCount: 0,
              conditionalOrRecheckCount: 0,
              passRatePercent: 0,
            },
            byStatus: [],
            byBatch: [],
            records: [],
          });
        }
        if (url.startsWith('/api/reports/export.csv')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'text/csv' }),
            text: async () => '"Kind","Inspection Date","Batch Code"\n',
          };
        }
        return jsonResponse({}, 404);
      });

      renderAt('/reports');

      await waitFor(() => {
        expect(screen.getByText(/no matching inspection records/i)).toBeInTheDocument();
      });

      // Inverted date range shows clear error message
      fireEvent.change(screen.getByLabelText(/from date/i), {
        target: { value: '2026-12-25' },
      });
      fireEvent.change(screen.getByLabelText(/to date/i), {
        target: { value: '2026-12-20' },
      });
      fireEvent.click(screen.getByRole('button', { name: /generate report/i }));
      expect(screen.getByRole('alert')).toHaveTextContent(/from date cannot be after to date/i);

      // Valid date range allows CSV download
      fireEvent.change(screen.getByLabelText(/from date/i), {
        target: { value: '2026-12-01' },
      });
      fireEvent.click(screen.getByRole('button', { name: /download csv/i }));

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/reports/export.csv?dateFrom=2026-12-01&dateTo=2026-12-20',
          expect.objectContaining({ credentials: 'include' })
        );
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/csv report downloaded/i);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
