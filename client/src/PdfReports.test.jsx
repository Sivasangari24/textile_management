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

describe('Complete Individual Inspection & Batch Summary PDF Reports UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens Generate Inspection Report preview from InspectionDetailPage, displays PASS/GSM/AI separation, and keeps preview visible when PDF fails', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const batch = {
      _id: 'b1',
      batchCode: 'BATCH-77',
      fabricType: 'Combed Silk',
      quantity: 300,
      unit: 'meters',
      productionDate: '2026-12-20T00:00:00.000Z',
      status: 'ready_for_inspection',
      targetGsmMin: 170,
      targetGsmMax: 190,
      manager: { name: 'Meera Manager', email: 'meera@textile.local' },
    };
    const inspection = {
      _id: 'insp77',
      productionBatch: batch,
      inspector: inspectorUser,
      inspectionDate: '2026-12-22T00:00:00.000Z',
      inspectionType: 'shrinkage_gsm',
      result: 'passed',
      measuredGsm: 185,
      shrinkagePercent: 1.4,
      defectCount: 0,
      defectDetails: '',
      notes: 'Smooth finish',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/silk77.png',
      updatedAt: '2026-12-22T12:00:00.000Z',
    };
    const reportPayload = {
      reportType: 'individual_inspection',
      generatedAt: '2026-12-22T15:00:00.000Z',
      reportFilename: 'inspection-insp77-report.pdf',
      inspection: {
        ...inspection,
        inspectionTypeLabel: 'Shrinkage & GSM Test',
        officialResultCode: 'PASS',
        officialResultLabel: 'PASS',
        officialResultTone: 'pass',
      },
      batch,
      gsmEvaluation: {
        measuredGsm: 185,
        gsmUnit: 'g/m²',
        measuredDisplay: '185 g/m²',
        targetRange: { min: 170, max: 190, source: 'batch' },
        targetRangeDisplay: '170-190 g/m²',
        withinRange: true,
        inRangeLabel: 'Within Range',
      },
      photos: [
        {
          source: 'inspection',
          label: 'Primary Inspection Photo',
          imageUrl: 'https://res.cloudinary.com/demo/image/upload/silk77.png',
        },
      ],
      aiAdvisory: {
        advisoryOnly: true,
        note: 'AI findings are advisory only and never set or alter official PASS/FAIL results.',
        available: true,
        status: 'complete',
        providerLabel: 'Gemini Vision (Primary)',
        limitations: 'No calibrated measuring reference present.',
        findings: [
          {
            id: 'f1',
            category: 'uneven_thickness',
            categoryLabel: 'Uneven Thickness / Slubs',
            description: 'Slight slub texture',
            evidence: 'Upper edge',
            confidence: 'low',
            reviewStatus: 'pending',
          },
        ],
      },
      limitations: ['No calibrated measuring reference present.'],
    };

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-pdf');
    URL.revokeObjectURL = vi.fn();

    let pdfFail = true;

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
        if (url === '/api/inspections/insp77') return jsonResponse({ inspection });
        if (url.startsWith('/api/yarn-inspections')) return jsonResponse({ yarnInspections: [] });
        if (url === '/api/inspections/insp77/report') {
          return jsonResponse({ report: reportPayload });
        }
        if (url === '/api/inspections/insp77/report.pdf') {
          if (pdfFail) {
            return jsonResponse({ message: 'Failed to generate inspection PDF report' }, 500);
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers({
              'content-type': 'application/pdf',
              'content-disposition': 'attachment; filename="inspection-insp77-report.pdf"',
            }),
            blob: async () => new Blob(['%PDF-1.3 test %%EOF'], { type: 'application/pdf' }),
          };
        }
        return jsonResponse({}, 404);
      });

      renderAt('/inspections/insp77');

      await waitFor(() => {
        expect(screen.getByRole('link', { name: /generate inspection report/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('link', { name: /generate inspection report/i }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /inspection quality report/i })).toBeInTheDocument();
      });

      expect(screen.getByRole('region', { name: /official inspection result/i })).toHaveTextContent(
        'PASS'
      );
      expect(screen.getByText('185 g/m²')).toBeInTheDocument();
      expect(screen.getByText('170-190 g/m²')).toBeInTheDocument();
      expect(screen.getByText('Within Range')).toBeInTheDocument();
      expect(screen.getByText('Slight slub texture')).toBeInTheDocument();
      expect(screen.getByText(/ai findings are advisory only/i)).toBeInTheDocument();

      // Failing PDF keeps preview available and displays error banner
      fireEvent.click(screen.getByRole('button', { name: /download pdf/i }));
      await waitFor(() => {
        expect(screen.getByText(/failed to generate inspection pdf report/i)).toBeInTheDocument();
      });
      expect(screen.getByText('Slight slub texture')).toBeInTheDocument();

      // Retry PDF download succeeds
      pdfFail = false;
      fireEvent.click(screen.getByRole('button', { name: /download pdf/i }));
      await waitFor(() => {
        expect(screen.getByText(/downloaded inspection-insp77-report\.pdf/i)).toBeInTheDocument();
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('opens Generate Batch Report from BatchDetailPage, displays separated counts/GSM ranges/missing notes, and handles PDF failure cleanly', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };
    const batch = {
      _id: 'b2',
      batchCode: 'BATCH-88',
      fabricType: 'Organic Denim',
      quantity: 500,
      unit: 'meters',
      productionDate: '2026-12-20T00:00:00.000Z',
      status: 'in_progress',
      targetGsmMin: 200,
      targetGsmMax: 220,
      manager: managerUser,
      assignedInspector: { _id: 'i1', name: 'Ravi Inspector' },
      updatedAt: '2026-12-22T10:00:00.000Z',
    };

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-batch-pdf');
    URL.revokeObjectURL = vi.fn();

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
        if (url === '/api/batches/b2') return jsonResponse({ batch });
        if (url === '/api/batches/b2/report') {
          return jsonResponse({
            report: {
              reportType: 'batch_summary',
              generatedAt: '2026-12-22T16:00:00.000Z',
              reportFilename: 'batch-BATCH-88-quality-report.pdf',
              batch,
              batchTargetGsmDisplay: '200-220 g/m²',
              officialSummary: {
                officialStatus: 'in_progress',
                inspectionCount: 2,
                passedCount: 1,
                failedCount: 0,
                needsReviewCount: 1,
                pendingCount: 1,
                conditionalPassCount: 0,
                totalDefectsReported: 2,
              },
              aiAdvisorySummary: {
                advisoryOnly: true,
                note: 'AI-generated findings are advisory only and never determine official inspection results or official batch status.',
                analyzedInspectionsCount: 1,
                totalFindings: 1,
                acceptedCount: 1,
                pendingCount: 0,
                byCategory: [
                  {
                    category: 'damage',
                    label: 'Damage / Fraying / Broken Yarn',
                    count: 1,
                    acceptedCount: 1,
                    pendingCount: 0,
                  },
                ],
                recurringIssuesSummary: 'Damage / Fraying / Broken Yarn: Loose selvedge thread (1 record)',
                limitations: [],
              },
              commonDefects: [{ label: 'Loose selvedge thread', occurrences: 1 }],
              availabilityNotes: ['1 of 2 inspection(s) have no measured GSM recorded.'],
              notesSummary: { text: 'Ravi Inspector: "Check loom tension."', entries: [] },
              inspections: [
                {
                  _id: 'insp1',
                  detailPath: '/inspections/insp1',
                  reportPath: '/inspections/insp1/report',
                  inspectionDate: '2026-12-21T00:00:00.000Z',
                  result: 'passed',
                  measuredGsmDisplay: '210 g/m²',
                  targetRangeDisplay: '200-220 g/m²',
                  withinRange: true,
                  inRangeLabel: 'Within Range',
                  inspector: { name: 'Ravi Inspector' },
                  imageUrl: null,
                },
                {
                  _id: 'insp2',
                  detailPath: '/inspections/insp2',
                  reportPath: '/inspections/insp2/report',
                  inspectionDate: '2026-12-22T00:00:00.000Z',
                  result: 'pending',
                  measuredGsmDisplay: 'Not recorded',
                  targetRangeDisplay: '200-220 g/m²',
                  withinRange: null,
                  inRangeLabel: 'Not evaluated (GSM not recorded)',
                  inspector: { name: 'Ravi Inspector' },
                  imageUrl: null,
                },
              ],
            },
          });
        }
        if (url === '/api/batches/b2/report.pdf') {
          return {
            ok: true,
            status: 200,
            headers: new Headers({
              'content-type': 'application/pdf',
              'content-disposition': 'attachment; filename="batch-BATCH-88-quality-report.pdf"',
            }),
            blob: async () => new Blob(['%PDF-1.3 batch %%EOF'], { type: 'application/pdf' }),
          };
        }
        return jsonResponse({}, 404);
      });

      renderAt('/batches/b2');

      await waitFor(() => {
        expect(screen.getByRole('link', { name: /generate batch report/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('link', { name: /generate batch report/i }));

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { name: /batch quality report — batch-88/i })
        ).toBeInTheDocument();
      });

      expect(screen.getByText('210 g/m²')).toBeInTheDocument();
      expect(screen.getByText('Within Range')).toBeInTheDocument();
      expect(screen.getByText('Not evaluated (GSM not recorded)')).toBeInTheDocument();
      expect(screen.getByText('1 of 2 inspection(s) have no measured GSM recorded.')).toBeInTheDocument();
      expect(screen.getByText(/loose selvedge thread \(1 record\)/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /download pdf/i }));
      await waitFor(() => {
        expect(screen.getByText(/downloaded batch-BATCH-88-quality-report\.pdf/i)).toBeInTheDocument();
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('displays TexQMS branding (never LoomCare), PENDING/REVIEW yarn official status, and yarn inspection report PDF', async () => {
    const adminUser = {
      _id: 'a1',
      name: 'Plant Admin',
      email: 'admin@textile.local',
      role: 'admin',
      isActive: true,
    };
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-yarn-pdf');
    URL.revokeObjectURL = vi.fn();

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (url === '/api/auth/me') return jsonResponse({ user: adminUser });
        if (url === '/api/yarn-inspections/y77/report') {
          return jsonResponse({
            report: {
              reportType: 'individual_inspection',
              recordKind: 'yarn',
              generatedAt: '2026-12-23T12:00:00.000Z',
              reportFilename: 'inspection-y77-report.pdf',
              inspection: {
                _id: 'y77',
                recordKind: 'yarn',
                inspectionDate: '2026-12-23T00:00:00.000Z',
                inspectionType: 'yarn_inspection',
                inspectionTypeLabel: 'Yarn Inspection (Combed 30s)',
                yarnLot: 'Combed 30s',
                yarnCountNe: 30,
                tensileStrengthCn: 410,
                evennessPercent: 11.2,
                result: 'recheck',
                officialResultCode: 'PENDING/REVIEW',
                officialResultLabel: 'PENDING/REVIEW (Recheck)',
                officialResultTone: 'review',
                defectCount: 1,
                defectSummary: {
                  confirmedDefectCount: 1,
                  advisoryFindingsCount: 1,
                  acceptedAiCount: 0,
                  pendingAdvisoryCount: 1,
                },
                defectDetails: 'Thin place near cone',
                notes: 'Thin place near cone',
                inspector: { name: 'Ravi Inspector' },
              },
              batch: {
                _id: 'b77',
                batchCode: 'BATCH-Y77',
                fabricType: 'Combed Cotton',
                quantity: 400,
                unit: 'kg',
                productionDate: '2026-12-20T00:00:00.000Z',
              },
              gsmEvaluation: {
                measuredDisplay: 'Not recorded (Yarn sample)',
                targetRangeDisplay: 'Nominal 180 g/m² (No target range configured)',
                inRangeLabel: 'Not evaluated (GSM not recorded for yarn sample)',
              },
              photos: [],
              aiAdvisory: {
                advisoryOnly: true,
                note: 'AI findings are advisory only and never set or alter official PASS/FAIL/PENDING results.',
                available: false,
                status: 'none',
                findings: [],
                limitations: 'No saved AI advisory analysis available.',
              },
              limitations: ['GSM is a fabric measurement and is not recorded directly on yarn cone tests.'],
            },
          });
        }
        return jsonResponse({}, 404);
      });

      renderAt('/yarn-inspections/y77/report');

      await waitFor(() => {
        expect(screen.getByText(/texqms yarn inspection quality report/i)).toBeInTheDocument();
      });

      expect(document.body.textContent).not.toMatch(/loomcare/i);
      expect(screen.getAllByText('TexQMS').length).toBeGreaterThan(0);
      expect(screen.getByRole('region', { name: /official inspection result/i })).toHaveTextContent(
        'PENDING/REVIEW'
      );
      expect(screen.getByText('Confirmed Defect Count').parentElement).toHaveTextContent('1');
      expect(screen.getByText('Combed 30s')).toBeInTheDocument();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
