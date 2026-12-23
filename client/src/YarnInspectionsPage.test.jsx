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

function renderYarnRoute(initialEntries = ['/yarn-inspections']) {
  return render(
    <MemoryRouter
      initialEntries={initialEntries}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <App />
    </MemoryRouter>
  );
}

describe('Phase 5 & Cloudinary Multi-Image UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows setup notice when Cloudinary secret is unconfigured while keeping list usable', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
      if (url === '/api/health') return jsonResponse({ status: 'ok', cloudinaryConfigured: false });
      if (url === '/api/batches') return jsonResponse({ batches: [] });
      if (url.startsWith('/api/yarn-inspections')) return jsonResponse({ yarnInspections: [] });
      return jsonResponse({}, 404);
    });

    renderYarnRoute(['/yarn-inspections']);

    await waitFor(() => {
      expect(
        screen.getByText(/cloudinary credentials are not configured/i)
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/no yarn inspections found/i)).toBeInTheDocument();
  });

  it('supports camera capture, gallery upload, previews, replace/remove, mandatory validation, and multi-image gallery', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const assignedBatch = {
      _id: 'b1',
      batchCode: 'BATCH-Y-01',
      fabricType: 'Cotton Twill',
    };
    const uploadedImages = [
      {
        imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-1.png',
        imagePublicId: 'textile-quality/yarn-inspections/yarn-1',
      },
      {
        imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-2.jpg',
        imagePublicId: 'textile-quality/yarn-inspections/yarn-2',
      },
    ];
    const savedYarn = {
      _id: 'y1',
      productionBatch: assignedBatch,
      inspector: inspectorUser,
      inspectionDate: '2026-12-21T00:00:00.000Z',
      yarnLot: 'Combed 40s — Lot Y88',
      yarnCountNe: 40,
      tensileStrengthCn: 430,
      evennessPercent: 10.5,
      result: 'passed',
      defectNotes: 'Clean sample',
      images: uploadedImages,
      imageUrl: uploadedImages[0].imageUrl,
      imagePublicId: uploadedImages[0].imagePublicId,
    };

    let previewCounter = 0;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => {
      previewCounter += 1;
      return `blob:mock-preview-${previewCounter}`;
    });
    URL.revokeObjectURL = vi.fn();

    try {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
        if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
        if (url === '/api/health') return jsonResponse({ status: 'ok', cloudinaryConfigured: true });
        if (url === '/api/batches') return jsonResponse({ batches: [assignedBatch] });
        if (url === '/api/inspections') return jsonResponse({ inspections: [] });
        if (url === '/api/yarn-inspections/upload-images' && opts.method === 'POST') {
          return jsonResponse({ images: uploadedImages }, 201);
        }
        if (url === '/api/yarn-inspections' && opts.method === 'POST') {
          return jsonResponse({ yarnInspection: savedYarn }, 201);
        }
        if (url === '/api/yarn-inspections/y1') {
          return jsonResponse({ yarnInspection: savedYarn });
        }
        return jsonResponse({}, 404);
      });

      renderYarnRoute(['/yarn-inspections/new']);

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { name: /record yarn inspection/i })
        ).toBeInTheDocument();
      });

      // Both Capture photo & Upload photo buttons exist
      expect(screen.getByRole('button', { name: /capture photo/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /upload photo/i })).toBeInTheDocument();

      // Fill text fields and attempt submit without an image -> mandatory image error
      fireEvent.change(screen.getByLabelText(/yarn type \/ lot/i), {
        target: { value: 'Combed 40s — Lot Y88' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit yarn inspection/i }));
      expect(
        screen.getByText(/at least one yarn image is required before submission/i)
      ).toBeInTheDocument();

      // Reject non-image file
      const uploadInput = screen.getByLabelText(/upload yarn image files/i);
      const badFile = new File(['plain text'], 'bad.txt', { type: 'text/plain' });
      fireEvent.change(uploadInput, { target: { files: [badFile] } });
      expect(screen.getByText(/please select a jpeg, png, or webp image/i)).toBeInTheDocument();

      // Upload 2 files from gallery/computer + capture 1 from device camera input
      const galleryFile1 = new File(['png-1'], 'yarn1.png', { type: 'image/png' });
      const galleryFile2 = new File(['png-2'], 'yarn2.png', { type: 'image/png' });
      fireEvent.change(uploadInput, { target: { files: [galleryFile1, galleryFile2] } });

      const cameraInput = screen.getByLabelText(/capture yarn image file/i);
      const cameraFile = new File(['jpg-cam'], 'camera.jpg', { type: 'image/jpeg' });
      fireEvent.change(cameraInput, { target: { files: [cameraFile] } });

      expect(screen.getByText('3 / 5 selected')).toBeInTheDocument();
      expect(screen.getAllByAltText(/yarn sample preview/i)).toHaveLength(3);

      // Remove one image -> 2 remain
      const removeButtons = screen.getAllByRole('button', { name: /^remove$/i });
      fireEvent.click(removeButtons[1]);
      expect(screen.getByText('2 / 5 selected')).toBeInTheDocument();

      // Replace first image
      const replaceButtons = screen.getAllByRole('button', { name: /^replace$/i });
      fireEvent.click(replaceButtons[0]);
      const replaceInput = screen.getByLabelText(/replace yarn image file/i);
      const replacementFile = new File(['png-new'], 'replaced.png', { type: 'image/png' });
      fireEvent.change(replaceInput, { target: { files: [replacementFile] } });
      expect(screen.getByText('replaced.png')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/inspection result/i), {
        target: { value: 'passed' },
      });
      fireEvent.change(screen.getByLabelText(/yarn count ne/i), {
        target: { value: '40' },
      });
      fireEvent.click(screen.getByRole('button', { name: /submit yarn inspection/i }));

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { name: /combed 40s — lot y88/i })
        ).toBeInTheDocument();
      });

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/yarn-inspections/upload-images',
        expect.objectContaining({ method: 'POST' })
      );
      expect(screen.getByText(/yarn sample images \(2\)/i)).toBeInTheDocument();
      expect(screen.getByAltText(/yarn sample 1 for combed 40s/i)).toHaveAttribute(
        'src',
        uploadedImages[0].imageUrl
      );
      expect(screen.getByAltText(/yarn sample 2 for combed 40s/i)).toHaveAttribute(
        'src',
        uploadedImages[1].imageUrl
      );
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('blocks non-inspectors from /yarn-inspections/new and renders multi-image badge in list', async () => {
    const managerUser = {
      _id: 'm1',
      name: 'Meera Manager',
      email: 'meera@textile.local',
      role: 'production_manager',
      isActive: true,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/auth/me') return jsonResponse({ user: managerUser });
      if (url === '/api/health') return jsonResponse({ status: 'ok', cloudinaryConfigured: true });
      if (url === '/api/batches') return jsonResponse({ batches: [] });
      if (url.startsWith('/api/yarn-inspections')) {
        return jsonResponse({
          yarnInspections: [
            {
              _id: 'y1',
              productionBatch: { _id: 'b1', batchCode: 'BATCH-1' },
              inspector: { _id: 'i1', name: 'Ravi Inspector' },
              inspectionDate: '2026-12-21T00:00:00.000Z',
              yarnLot: 'Lot Y-55',
              result: 'passed',
              yarnCountNe: 30,
              imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/y55-1.png',
              images: [
                { imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/y55-1.png' },
                { imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/y55-2.png' },
              ],
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const { unmount } = renderYarnRoute(['/yarn-inspections']);
    await waitFor(() => {
      expect(screen.getByText('Lot Y-55')).toBeInTheDocument();
    });
    expect(screen.getByAltText('Yarn sample Lot Y-55')).toHaveAttribute(
      'src',
      'https://res.cloudinary.com/yveebnu1/image/upload/y55-1.png'
    );
    expect(screen.getByText('+1')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /new yarn inspection/i })).not.toBeInTheDocument();
    unmount();

    renderYarnRoute(['/yarn-inspections/new']);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /access restricted/i })).toBeInTheDocument();
    });
  });

  it('supports drag-and-drop upload with progress, explicit upload confirmation/error, and advisory AI defect detection without altering result', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const assignedBatch = {
      _id: 'b1',
      batchCode: 'BATCH-AI-01',
      fabricType: 'Cotton Jersey',
    };

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-ai-preview');
    URL.revokeObjectURL = vi.fn();

    let shouldFailUpload = true;
    let aiMode = 'fallback';

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts = {}) => {
        if (url === '/api/auth/me') return jsonResponse({ user: inspectorUser });
        if (url === '/api/health') {
          return jsonResponse({
            status: 'ok',
            cloudinaryConfigured: true,
            aiConfigured: { gemini: true, groq: true },
          });
        }
        if (url === '/api/batches') return jsonResponse({ batches: [assignedBatch] });
        if (url === '/api/inspections') return jsonResponse({ inspections: [] });

        if (url === '/api/yarn-inspections/upload-image' && opts.method === 'POST') {
          if (shouldFailUpload) {
            return jsonResponse({ message: 'Cloudinary upload failed. Please try again.' }, 502);
          }
          return jsonResponse(
            {
              imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-drop.png',
              imagePublicId: 'textile-quality/yarn-inspections/yarn-drop',
            },
            201
          );
        }

        if (url === '/api/yarn-inspections/analyze-defects' && opts.method === 'POST') {
          if (aiMode === 'fail') {
            return jsonResponse(
              {
                message:
                  'AI defect detection could not analyze this photo right now. Please inspect the yarn manually and save your record.',
              },
              503
            );
          }
          return jsonResponse({
            analysis: {
              suspectedDefect: 'Uneven thickness (slub)',
              explanation: 'Thicker fiber bundle visible along the upper strand.',
              confidence: 'medium',
              needsHumanReview: true,
              advisoryOnly: true,
              providerUsed: 'groq',
              fallbackUsed: true,
              providerStatus:
                'Primary Gemini provider unavailable; analyzed with Groq fallback (advisory only)',
            },
          });
        }

        return jsonResponse({}, 404);
      });

      renderYarnRoute(['/yarn-inspections/new']);

      await waitFor(() => {
        expect(screen.getByTestId('yarn-photo-dropzone')).toBeInTheDocument();
      });

      const dropzone = screen.getByTestId('yarn-photo-dropzone');
      const droppedFile = new File(['png-bytes'], 'loom-drop.png', { type: 'image/png' });
      fireEvent.drop(dropzone, {
        dataTransfer: { files: [droppedFile] },
      });

      expect(screen.getByText('loom-drop.png')).toBeInTheDocument();
      expect(screen.getByText('Pending upload')).toBeInTheDocument();

      // Failing upload reports error and keeps status as Pending upload
      fireEvent.click(screen.getByRole('button', { name: /upload to cloudinary/i }));
      await waitFor(() => {
        expect(screen.getByText(/cloudinary upload failed/i)).toBeInTheDocument();
      });
      expect(screen.getByText('Pending upload')).toBeInTheDocument();

      // Retrying succeeding upload marks photo Uploaded and shows confirmation message
      shouldFailUpload = false;
      fireEvent.click(screen.getByRole('button', { name: /upload to cloudinary/i }));
      await waitFor(() => {
        expect(screen.getByText(/uploaded 1 photo to cloudinary/i)).toBeInTheDocument();
      });
      expect(screen.getByText('Uploaded')).toBeInTheDocument();

      // Confirm result select defaults to 'pending' and AI analysis does NOT alter it
      const resultSelect = screen.getByLabelText(/inspection result/i);
      expect(resultSelect).toHaveValue('pending');

      fireEvent.click(screen.getByRole('button', { name: /analyze defects/i }));
      await waitFor(() => {
        expect(screen.getByText(/uneven thickness \(slub\)/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/human review recommended/i)).toBeInTheDocument();
      expect(screen.getByText(/analyzed with groq fallback/i)).toBeInTheDocument();
      expect(resultSelect).toHaveValue('pending');

      // If AI fails, manual inspection remains usable
      aiMode = 'fail';
      fireEvent.click(screen.getByRole('button', { name: /analyze defects/i }));
      await waitFor(() => {
        expect(
          screen.getByText(/inspection results can still be entered and saved manually/i)
        ).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /submit yarn inspection/i })).not.toBeDisabled();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('handles denied camera permission gracefully while keeping Upload photo usable and allows Yarn Accept/Dismiss and report link', async () => {
    const inspectorUser = {
      _id: 'i1',
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      role: 'production_inspector',
      isActive: true,
    };
    const assignedBatch = { _id: 'b1', batchCode: 'BATCH-CAM-Y1', fabricType: 'Rayon Spun' };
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
      if (url === '/api/batches') return jsonResponse({ batches: [assignedBatch] });
      if (url === '/api/inspections') return jsonResponse({ inspections: [] });
      if (url === '/api/yarn-inspections/y99') {
        return jsonResponse({
          yarnInspection: {
            _id: 'y99',
            productionBatch: assignedBatch,
            inspector: inspectorUser,
            inspectionDate: '2026-12-22T00:00:00.000Z',
            yarnLot: 'Lot Cam-99',
            result: 'recheck',
            defectCount: 1,
            defectNotes: 'Slub anomaly on cone',
            images: [{ imageUrl: 'https://res.cloudinary.com/demo/image/upload/y99.png' }],
            aiAnalysis: {
              suspectedDefect: 'Uneven thickness (slub)',
              explanation: 'Thick section observed near shoulder',
              confidence: 'medium',
              needsHumanReview: true,
              advisoryOnly: true,
              reviewStatus: 'accepted',
              providerUsed: 'gemini',
            },
          },
        });
      }
      return jsonResponse({}, 404);
    });

    try {
      renderYarnRoute(['/yarn-inspections/new']);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /capture photo/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /capture photo/i }));

      await waitFor(() => {
        expect(screen.getByText(/camera permission was denied/i)).toBeInTheDocument();
      });
      // Upload photo remains enabled and usable
      expect(screen.getByRole('button', { name: /upload photo/i })).not.toBeDisabled();

      // Now check Yarn detail view renders PENDING/REVIEW, non-double-counted defect count (1, not 2!), and Generate Inspection Report link
      renderYarnRoute(['/yarn-inspections/y99']);
      await waitFor(() => {
        expect(screen.getByRole('link', { name: /generate inspection report/i })).toHaveAttribute(
          'href',
          '/yarn-inspections/y99/report'
        );
      });
      expect(screen.getByText('PENDING/REVIEW')).toBeInTheDocument();
      expect(screen.getByText('Confirmed Defect Count').parentElement).toHaveTextContent('1');
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: origMediaDevices,
      });
    }
  });
});
