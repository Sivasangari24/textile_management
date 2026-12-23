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

function renderInspectionsRoute(initialEntries = ['/inspections']) {
  return render(
    <MemoryRouter
      initialEntries={initialEntries}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <App />
    </MemoryRouter>
  );
}

describe('Phase 4: Textile Quality Inspections UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows empty state and error state on inspection history page', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
      if (url === '/api/batches') return jsonResponse({ batches: [] });
      if (url.startsWith('/api/inspections')) return jsonResponse({ inspections: [] });
      return jsonResponse({}, 404);
    });

    renderInspectionsRoute(['/inspections']);

    await waitFor(() => {
      expect(screen.getByText(/no quality inspections found/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: /new inspection/i })).not.toBeInTheDocument();
  });

  it('shows friendly error banner when inspection history or detail request fails', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
      if (url === '/api/inspections/missing-id') {
        return jsonResponse({ message: 'Invalid inspection identifier' }, 400);
      }
      return jsonResponse({}, 404);
    });

    renderInspectionsRoute(['/inspections/missing-id']);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/invalid inspection identifier/i);
    });
    expect(screen.getByRole('link', { name: /back to inspections/i })).toBeInTheDocument();
  });

  it('inspector creates an inspection and views saved record on detail page', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const assignedBatch = {
      _id: 'b1',
      batchCode: 'BATCH-2026-010',
      fabricType: 'Organic Cotton Poplin',
    };
    const createdInspection = {
      _id: 'insp1',
      productionBatch: assignedBatch,
      inspector: inspectorUser,
      inspectionDate: '2026-12-21T00:00:00.000Z',
      inspectionType: 'shrinkage_gsm',
      result: 'passed',
      measuredGsm: 175,
      shrinkagePercent: 1.8,
      defectCount: 1,
      defectDetails: 'Single minor slub',
      notes: 'Approved for dispatch',
      updatedAt: '2026-12-21T12:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
      if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
      if (url === '/api/batches') return jsonResponse({ batches: [assignedBatch] });
      if (url === '/api/inspections' && opts.method === 'POST') {
        return jsonResponse({ inspection: createdInspection }, 201);
      }
      if (url === '/api/inspections/insp1') {
        return jsonResponse({ inspection: createdInspection });
      }
      return jsonResponse({}, 404);
    });

    renderInspectionsRoute(['/inspections/new']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /record quality inspection/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/inspection type/i), {
      target: { value: 'shrinkage_gsm' },
    });
    fireEvent.change(screen.getByLabelText(/inspection result/i), {
      target: { value: 'passed' },
    });
    fireEvent.change(screen.getByLabelText(/defect count/i), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText(/measured gsm/i), {
      target: { value: '175' },
    });
    fireEvent.change(screen.getByLabelText(/shrinkage %/i), {
      target: { value: '1.8' },
    });
    fireEvent.change(screen.getByLabelText(/defect details/i), {
      target: { value: 'Single minor slub' },
    });
    fireEvent.change(screen.getByLabelText(/inspector notes/i), {
      target: { value: 'Approved for dispatch' },
    });

    fireEvent.click(screen.getByRole('button', { name: /submit inspection/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /inspection — batch-2026-010/i })
      ).toBeInTheDocument();
    });

    expect(screen.getByRole('alert')).toHaveTextContent(/quality inspection recorded successfully/i);
    expect(screen.getByText('175 g/m²')).toBeInTheDocument();
    expect(screen.getByText('1.8%')).toBeInTheDocument();
    expect(screen.getByText('Single minor slub')).toBeInTheDocument();
    expect(screen.getByText('Approved for dispatch')).toBeInTheDocument();
  });

  it('blocks non-inspectors from /inspections/new and renders filtered history for admin', async () => {
    const adminUser = {
      _id: 'a1',
      name: 'Plant Admin',
      email: 'admin@textile.local',
      role: 'admin',
      isActive: true,
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: adminUser });
      if (url === '/api/batches') {
        return jsonResponse({
          batches: [{ _id: 'b1', batchCode: 'BATCH-1', fabricType: 'Denim' }],
        });
      }
      if (url.startsWith('/api/inspections')) {
        return jsonResponse({
          inspections: [
            {
              _id: 'insp1',
              productionBatch: { _id: 'b1', batchCode: 'BATCH-1', fabricType: 'Denim' },
              inspector: { _id: 'i1', name: 'Ravi Inspector' },
              inspectionDate: '2026-12-21T00:00:00.000Z',
              inspectionType: 'final_fabric',
              result: 'failed',
              defectCount: 5,
              measuredGsm: 240,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    renderInspectionsRoute(['/inspections']);

    await waitFor(() => {
      expect(screen.getByText('BATCH-1')).toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: /^edit$/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^result$/i), { target: { value: 'failed' } });
    fireEvent.click(screen.getByRole('button', { name: /apply filters/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/inspections?result=failed',
        expect.anything()
      );
    });
  });

  it('shows Access Restricted when non-inspector navigates to /inspections/new', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
      return jsonResponse({}, 404);
    });

    renderInspectionsRoute(['/inspections/new']);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /access restricted/i })).toBeInTheDocument();
    });
  });

  it('hides form and shows error when editing another inspector’s record', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
      if (url === '/api/batches') return jsonResponse({ batches: [] });
      if (url === '/api/inspections/insp-other') {
        return jsonResponse({
          inspection: {
            _id: 'insp-other',
            inspector: { _id: 'i2', name: 'Other Inspector' },
            productionBatch: { _id: 'b1', batchCode: 'BATCH-1' },
          },
        });
      }
      return jsonResponse({}, 404);
    });

    renderInspectionsRoute(['/inspections/insp-other/edit']);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /you can only edit your own inspection records/i
      );
    });
    expect(screen.queryByRole('button', { name: /save inspection changes/i })).not.toBeInTheDocument();
  });

  it('automatically uploads and runs single-pass AI inspection once, prevents duplicate analysis on re-upload, handles failures/retry cleanly, allows review before saving, and renders Batch Report', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const assignedBatch = {
      _id: 'b1',
      batchCode: 'BATCH-PHOTO-99',
      fabricType: 'Combed Linen',
      quantity: 300,
      unit: 'meters',
      productionDate: '2026-12-22T00:00:00.000Z',
      status: 'ready_for_inspection',
      manager: { _id: 'm1', name: 'Meera Manager' },
      assignedInspector: inspectorUser,
    };
    const uploadedPhotoA = {
      imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/insp-99.png',
      imagePublicId: 'textile-quality/inspections/insp-99',
    };
    const uploadedPhotoB = {
      imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/insp-100.png',
      imagePublicId: 'textile-quality/inspections/insp-100',
    };
    const analysisForA = {
      status: 'complete',
      advisoryOnly: true,
      providerUsed: 'gemini',
      providerLabel: 'Gemini Vision (Primary)',
      providerStatus: 'Analyzed with Gemini Vision (Primary · advisory only)',
      fallbackUsed: false,
      needsHumanReview: true,
      limitations: 'No calibrated measuring reference present.',
      imageUrl: uploadedPhotoA.imageUrl,
      imagePublicId: uploadedPhotoA.imagePublicId,
      findings: [
        {
          id: 'ai-finding-1',
          category: 'damage',
          description: 'Visible torn warp thread',
          evidence: 'Small fray near bottom selvedge',
          confidence: 'medium',
          reviewStatus: 'pending',
        },
        {
          id: 'ai-finding-2',
          category: 'foreign_material',
          description: 'Small dark speck near edge',
          evidence: 'Dark spot near upper fold',
          confidence: 'low',
          reviewStatus: 'pending',
        },
      ],
    };
    const analysisForB = {
      status: 'complete',
      advisoryOnly: true,
      providerUsed: 'groq',
      providerLabel: 'Groq Vision (Fallback)',
      providerStatus: 'Primary Gemini provider unavailable; analyzed with Groq Vision fallback',
      fallbackUsed: true,
      needsHumanReview: true,
      limitations: 'Check tension physically.',
      imageUrl: uploadedPhotoB.imageUrl,
      imagePublicId: uploadedPhotoB.imagePublicId,
      findings: [
        {
          id: 'ai-finding-1',
          category: 'strain_deformation',
          description: 'Stretched weft curve',
          evidence: 'Diagonal pull across middle section',
          confidence: 'high',
          reviewStatus: 'pending',
        },
      ],
    };
    const savedInspection = {
      _id: 'insp-photo-1',
      productionBatch: assignedBatch,
      inspector: inspectorUser,
      inspectionDate: '2026-12-22T00:00:00.000Z',
      inspectionType: 'visual_defect',
      result: 'pending',
      measuredGsm: 190,
      shrinkagePercent: 2.1,
      defectCount: 2,
      defectDetails: 'Minor broken pick',
      notes: 'Preserve on retry check',
      imageUrl: uploadedPhotoB.imageUrl,
      imagePublicId: uploadedPhotoB.imagePublicId,
      aiInspection: {
        ...analysisForB,
        findings: [{ ...analysisForB.findings[0], reviewStatus: 'accepted' }],
      },
      updatedAt: '2026-12-22T12:00:00.000Z',
    };

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    let previewIdx = 0;
    URL.createObjectURL = vi.fn(() => {
      previewIdx += 1;
      return `blob:mock-insp-preview-${previewIdx}`;
    });
    URL.revokeObjectURL = vi.fn();

    let shouldFailUpload = true;
    let analyzeCalls = 0;
    let aiMode = 'okA';
    let uploadCalls = 0;

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
        if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
        if (url === '/api/health') return jsonResponse({ status: 'ok', cloudinaryConfigured: true });
        if (url === '/api/batches') return jsonResponse({ batches: [assignedBatch] });
        if (url === '/api/batches/b1') return jsonResponse({ batch: assignedBatch });
        if (url === '/api/batches/b1/report') {
          return jsonResponse({
            report: {
              batch: assignedBatch,
              officialSummary: {
                officialStatus: 'ready_for_inspection',
                inspectionCount: 1,
                passedCount: 0,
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
                    category: 'strain_deformation',
                    label: 'Strain / Stretching / Deformation',
                    count: 1,
                    acceptedCount: 1,
                    pendingCount: 0,
                  },
                ],
                limitations: ['Check tension physically.'],
              },
              commonDefects: [{ label: 'Minor broken pick', occurrences: 1 }],
              notesSummary: { text: 'Ravi Inspector: "Preserve on retry check"', entries: [] },
              inspections: [
                {
                  ...savedInspection,
                  detailPath: '/inspections/insp-photo-1',
                  aiInspection: { status: 'complete', findingsCount: 1, advisoryOnly: true },
                },
              ],
            },
          });
        }
        if (url === '/api/inspections/upload-image' && opts.method === 'POST') {
          if (shouldFailUpload) {
            return jsonResponse({ message: 'Cloudinary upload failed. Please try again.' }, 502);
          }
          uploadCalls += 1;
          return jsonResponse(aiMode === 'okA' ? uploadedPhotoA : uploadedPhotoB, 201);
        }
        if (url === '/api/inspections/analyze-image' && opts.method === 'POST') {
          analyzeCalls += 1;
          if (aiMode === 'failBoth') {
            return jsonResponse(
              {
                message:
                  'Free-tier AI quota or rate limit was reached. Your inspection details and uploaded photo are preserved.',
              },
              429
            );
          }
          return jsonResponse({ analysis: aiMode === 'okA' ? analysisForA : analysisForB }, 200);
        }
        if (url === '/api/inspections' && opts.method === 'POST') {
          const parsedBody = JSON.parse(opts.body);
          expect(parsedBody.result).toBe('pending');
          expect(parsedBody.aiInspection.findings).toHaveLength(1);
          expect(parsedBody.aiInspection.findings[0].reviewStatus).toBe('accepted');
          return jsonResponse({ inspection: savedInspection }, 201);
        }
        if (url === '/api/inspections/insp-photo-1') {
          return jsonResponse({ inspection: savedInspection });
        }
        if (url.startsWith('/api/yarn-inspections')) {
          return jsonResponse({ yarnInspections: [] });
        }
        return jsonResponse({}, 404);
      });

      renderInspectionsRoute(['/inspections/new']);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload photo/i })).toBeInTheDocument();
      });

      // Reject invalid image type and oversized image
      const photoInput = screen.getByLabelText(/upload inspection photo/i);
      fireEvent.change(photoInput, {
        target: { files: [new File(['bad'], 'report.txt', { type: 'text/plain' })] },
      });
      expect(screen.getByText(/please select a jpeg, png, or webp image/i)).toBeInTheDocument();

      const oversizedFile = new File(['x'], 'huge.png', { type: 'image/png' });
      Object.defineProperty(oversizedFile, 'size', { value: 6 * 1024 * 1024 });
      fireEvent.change(photoInput, { target: { files: [oversizedFile] } });
      expect(screen.getByText(/5 mb or smaller/i)).toBeInTheDocument();

      // Enter inspection fields before upload
      fireEvent.change(screen.getByLabelText(/defect details/i), {
        target: { value: 'Minor broken pick' },
      });
      fireEvent.change(screen.getByLabelText(/inspector notes/i), {
        target: { value: 'Preserve on retry check' },
      });
      fireEvent.change(screen.getByLabelText(/defect count/i), { target: { value: '2' } });

      // Upload image A -> fails at Cloudinary -> preserves fields, does NOT run AI
      const fileA = new File(['png-a'], 'fabric-a.png', { type: 'image/png', lastModified: 1111 });
      fireEvent.change(photoInput, { target: { files: [fileA] } });

      await waitFor(() => {
        expect(screen.getAllByText(/cloudinary upload failed/i).length).toBeGreaterThan(0);
      });
      expect(analyzeCalls).toBe(0);
      expect(screen.getByLabelText(/defect details/i)).toHaveValue('Minor broken pick');

      // Retry Upload succeeds -> automatic single-pass AI analysis runs ONCE without extra button click
      shouldFailUpload = false;
      fireEvent.click(screen.getByRole('button', { name: /retry upload/i }));

      await waitFor(() => {
        expect(screen.getByDisplayValue('Visible torn warp thread')).toBeInTheDocument();
      });
      expect(uploadCalls).toBe(1);
      expect(analyzeCalls).toBe(1);
      expect(screen.getByText('Gemini Vision (Primary)')).toBeInTheDocument();
      expect(screen.getByText(/no calibrated measuring reference present/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/inspection result/i)).toHaveValue('pending');

      // Re-selecting same file A (remove & re-upload) does NOT run duplicate AI analysis
      fireEvent.click(screen.getByRole('button', { name: /remove photo/i }));
      fireEvent.change(photoInput, { target: { files: [fileA] } });
      await waitFor(() => {
        expect(screen.getByText(/reused cached analysis/i)).toBeInTheDocument();
      });
      expect(analyzeCalls).toBe(1);

      // Replacing with different image B fails AI quota first -> preserves form, offers manual Retry AI Analysis
      aiMode = 'failBoth';
      const fileB = new File(['png-b-longer'], 'fabric-b.png', {
        type: 'image/png',
        lastModified: 2222,
      });
      fireEvent.change(photoInput, { target: { files: [fileB] } });

      await waitFor(() => {
        expect(screen.getByText(/free-tier ai quota or rate limit was reached/i)).toBeInTheDocument();
      });
      expect(analyzeCalls).toBe(2);
      expect(screen.getByLabelText(/defect details/i)).toHaveValue('Minor broken pick');

      // Manual Retry AI Analysis succeeds via Groq fallback
      aiMode = 'okB';
      fireEvent.click(screen.getByRole('button', { name: /retry ai analysis/i }));
      await waitFor(() => {
        expect(screen.getByDisplayValue('Stretched weft curve')).toBeInTheDocument();
      });
      expect(analyzeCalls).toBe(3);
      expect(screen.getByText('Groq Vision (Fallback)')).toBeInTheDocument();

      // Accept finding (keeping official result 'pending') and submit
      fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
      expect(screen.getByLabelText(/inspection result/i)).toHaveValue('pending');
      fireEvent.click(screen.getByRole('button', { name: /submit inspection/i }));

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { name: /inspection — batch-photo-99/i })
        ).toBeInTheDocument();
      });
      expect(screen.getByText('Stretched weft curve')).toBeInTheDocument();

      // Navigate via batch link to Batch Quality Report
      fireEvent.click(screen.getByRole('link', { name: /batch-photo-99 — combed linen/i }));
      await waitFor(() => {
        expect(screen.getByRole('link', { name: /batch report/i })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('link', { name: /batch report/i }));

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { name: /batch quality report — batch-photo-99/i })
        ).toBeInTheDocument();
      });
      expect(screen.getByText(/ai advisory findings summary/i)).toBeInTheDocument();
      expect(screen.getByText('Strain / Stretching / Deformation')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /view inspection/i })).toBeInTheDocument();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('supports cloth camera permission fallback, GSM oz/yd² preview, PENDING/REVIEW badge, and non-double-counted defect calculation', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const gsmBatch = {
      _id: 'b-gsm',
      batchCode: 'BATCH-OZ-55',
      fabricType: 'Denim Twill',
      targetGsm: 180,
      targetGsmMin: 170,
      targetGsmMax: 190,
      unit: 'meters',
      productionDate: '2026-12-20T00:00:00.000Z',
    };
    const origMediaDevices = navigator.mediaDevices;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })),
      },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
      if (url === '/api/health') return jsonResponse({ status: 'ok', cloudinaryConfigured: true });
      if (url === '/api/batches') return jsonResponse({ batches: [gsmBatch] });
      if (url === '/api/inspections/insp-dedup') {
        return jsonResponse({
          inspection: {
            _id: 'insp-dedup',
            productionBatch: gsmBatch,
            inspector: inspectorUser,
            inspectionDate: '2026-12-22T00:00:00.000Z',
            inspectionType: 'shrinkage_gsm',
            result: 'conditional_pass',
            measuredGsm: 5.31,
            gsmUnit: 'oz/yd²',
            defectCount: 1,
            defectDetails: 'Warp tear near selvage',
            aiInspection: {
              status: 'complete',
              providerLabel: 'Gemini Vision (Primary)',
              findings: [
                {
                  id: 'f1',
                  category: 'damage',
                  description: 'Warp tear',
                  evidence: 'Open split along warp',
                  confidence: 'high',
                  reviewStatus: 'accepted',
                },
                {
                  id: 'f2',
                  category: 'other_irregularity',
                  description: 'Lint fuzz',
                  evidence: 'Minor shadow',
                  confidence: 'low',
                  reviewStatus: 'pending',
                },
              ],
            },
            updatedAt: '2026-12-22T12:00:00.000Z',
          },
        });
      }
      if (url === '/api/yarn-inspections?inspectionId=insp-dedup') {
        return jsonResponse({ yarnInspections: [] });
      }
      return jsonResponse({}, 404);
    });

    try {
      const formRender = renderInspectionsRoute(['/inspections/new']);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /capture photo/i })).toBeInTheDocument();
      });

      // Denied camera shows message and leaves Upload photo enabled
      fireEvent.click(screen.getByRole('button', { name: /capture photo/i }));
      await waitFor(() => {
        expect(screen.getByText(/camera permission was denied/i)).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /upload photo/i })).not.toBeDisabled();

      // GSM unit switch oz/yd² live evaluates 5.31 oz/yd² (~180.04 g/m²) within 170-190 g/m²
      fireEvent.change(screen.getByLabelText(/gsm unit/i), { target: { value: 'oz/yd²' } });
      fireEvent.change(screen.getByLabelText(/measured gsm/i), { target: { value: '5.31' } });
      expect(screen.getByText('Within Range')).toBeInTheDocument();

      formRender.unmount();

      // Check InspectionDetailPage deduplication & PENDING/REVIEW status badge
      renderInspectionsRoute(['/inspections/insp-dedup']);
      await waitFor(() => {
        expect(screen.getByText('PENDING/REVIEW')).toBeInTheDocument();
      });
      // Overlapping manual defect 'Warp tear near selvage' + accepted AI 'Warp tear' = 1 confirmed (NOT 2), 2 advisory (1 accepted + 1 pending)
      expect(screen.getByText('Confirmed Defect Count').parentElement).toHaveTextContent('1');
      expect(screen.getByText(/advisory ai findings \(separate\): 2/i)).toBeInTheDocument();
      expect(screen.getByText(/5\.31 oz\/yd² \(180\.04 g\/m²\)/i)).toBeInTheDocument();
      expect(screen.getByText('Within Range')).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: origMediaDevices,
      });
    }
  });
});
