import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiRequest, uploadWithProgress } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateInput } from '../constants/production.js';
import {
  MAX_YARN_IMAGES,
  normalizeRecordImages,
  validateYarnImageFile,
  YARN_RESULT_OPTIONS,
} from '../constants/yarnInspections.js';
import { AlertBanner, EmptyState, LoadingState } from '../components/Feedback.jsx';
import { AiAdvisoryCard } from '../components/AiAdvisoryCard.jsx';
import { CameraPreviewBox, useCameraCapture } from '../components/CameraCaptureControl.jsx';
import { AssignmentAlertsBanner } from '../components/AssignmentAlertsBanner.jsx';

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildInitialForm(batchId = '', inspectionId = '') {
  return {
    productionBatch: batchId,
    inspection: inspectionId,
    inspectionDate: new Date().toISOString().slice(0, 10),
    yarnLot: '',
    yarnCountNe: '',
    tensileStrengthCn: '',
    evennessPercent: '',
    result: 'pending',
    defectCount: '0',
    defectNotes: '',
  };
}

let itemCounter = 0;
function nextItemId() {
  itemCounter += 1;
  return `yarn-img-${Date.now()}-${itemCounter}`;
}

export function YarnInspectionFormPage() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const preselectedBatchId = searchParams.get('batchId') || '';
  const preselectedInspectionId = searchParams.get('inspectionId') || '';

  const [batches, setBatches] = useState([]);
  const [inspections, setInspections] = useState([]);
  const [cloudinaryConfigured, setCloudinaryConfigured] = useState(true);
  const [form, setForm] = useState(() =>
    buildInitialForm(preselectedBatchId, preselectedInspectionId)
  );
  const [imageItems, setImageItems] = useState([]);
  const [replacingId, setReplacingId] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSuccess, setUploadSuccess] = useState('');
  const [fileError, setFileError] = useState('');
  const [formErrors, setFormErrors] = useState({});
  const [aiAnalysis, setAiAnalysis] = useState(null);
  const [analyzingItemId, setAnalyzingItemId] = useState(null);
  const [analysisError, setAnalysisError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const uploadInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const objectUrlsRef = useRef(new Set());
  const appendFilesRef = useRef(null);

  const cameraCapture = useCameraCapture({
    onCaptureFile: (capturedFile) => appendFilesRef.current?.([capturedFile]),
    filenamePrefix: 'yarn-capture',
  });

  useEffect(() => {
    const createdUrls = objectUrlsRef.current;
    return () => {
      for (const url of createdUrls) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
      createdUrls.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      setLoading(true);
      setLoadError('');
      setError('');
      try {
        const [batchRes, inspRes, healthRes] = await Promise.all([
          apiRequest('/api/batches'),
          apiRequest('/api/inspections').catch(() => ({ inspections: [] })),
          apiRequest('/api/health').catch(() => null),
        ]);
        if (!active) return;

        const accessibleBatches = batchRes.batches || [];
        setBatches(accessibleBatches);
        setInspections(inspRes.inspections || []);
        if (healthRes && typeof healthRes.cloudinaryConfigured === 'boolean') {
          setCloudinaryConfigured(healthRes.cloudinaryConfigured);
        }

        if (isEdit) {
          const yarnRes = await apiRequest(`/api/yarn-inspections/${id}`);
          if (!active) return;
          const yarn = yarnRes.yarnInspection;
          if (yarn.inspector?._id && user?._id && yarn.inspector._id !== user._id) {
            setLoadError('You can only edit your own yarn inspection records.');
            return;
          }
          setForm({
            productionBatch: yarn.productionBatch?._id || '',
            inspection: yarn.inspection?._id || '',
            inspectionDate: formatDateInput(yarn.inspectionDate),
            yarnLot: yarn.yarnLot || '',
            yarnCountNe:
              yarn.yarnCountNe !== null && yarn.yarnCountNe !== undefined
                ? String(yarn.yarnCountNe)
                : '',
            tensileStrengthCn:
              yarn.tensileStrengthCn !== null && yarn.tensileStrengthCn !== undefined
                ? String(yarn.tensileStrengthCn)
                : '',
            evennessPercent:
              yarn.evennessPercent !== null && yarn.evennessPercent !== undefined
                ? String(yarn.evennessPercent)
                : '',
            result: yarn.result || 'pending',
            defectCount: String(yarn.defectCount ?? 0),
            defectNotes: yarn.defectNotes || '',
          });

          const existingImages = normalizeRecordImages(yarn).map((img, index) => ({
            id: nextItemId(),
            previewUrl: img.imageUrl,
            file: null,
            imageUrl: img.imageUrl,
            imagePublicId: img.imagePublicId || null,
            name: `Saved image ${index + 1}`,
            sizeBytes: 0,
          }));
          setImageItems(existingImages);
          setAiAnalysis(yarn.aiAnalysis || null);
        } else if (!preselectedBatchId && accessibleBatches.length === 1) {
          setForm((prev) => ({ ...prev, productionBatch: accessibleBatches[0]._id }));
        }
      } catch (err) {
        if (active) setLoadError(err.message || 'Could not load yarn inspection form');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadInitial();
    return () => {
      active = false;
    };
  }, [id, isEdit, preselectedBatchId, user?._id]);

  function createLocalPreview(file) {
    if (typeof URL.createObjectURL !== 'function') return '';
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    return url;
  }

  function revokeIfBlob(url) {
    if (url && url.startsWith('blob:') && objectUrlsRef.current.has(url)) {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      objectUrlsRef.current.delete(url);
    }
  }

  function appendFiles(fileList) {
    setFileError('');
    setUploadSuccess('');
    setFormErrors((prev) => ({ ...prev, images: undefined }));
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    if (imageItems.length + files.length > MAX_YARN_IMAGES) {
      setFileError(`You can attach up to ${MAX_YARN_IMAGES} images per yarn inspection.`);
      return;
    }

    const nextItems = [];
    for (const file of files) {
      const validationError = validateYarnImageFile(file);
      if (validationError) {
        setFileError(validationError);
        return;
      }
      nextItems.push({
        id: nextItemId(),
        previewUrl: createLocalPreview(file),
        file,
        imageUrl: '',
        imagePublicId: null,
        name: file.name || 'Yarn image',
        sizeBytes: file.size || 0,
      });
    }

    setImageItems((prev) => [...prev, ...nextItems]);
  }

  function handleDragOver(event) {
    event.preventDefault();
    event.stopPropagation();
    if (cloudinaryConfigured && imageItems.length < MAX_YARN_IMAGES) {
      setDragging(true);
    }
  }

  function handleDragLeave(event) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
  }

  function handleDrop(event) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (!cloudinaryConfigured) {
      setFileError('Configure Cloudinary credentials in server/.env before uploading photos.');
      return;
    }
    appendFiles(event.dataTransfer?.files);
  }

  function handleUploadInputChange(event) {
    appendFiles(event.target.files);
    event.target.value = '';
  }

  function handleCameraInputChange(event) {
    appendFiles(event.target.files);
    event.target.value = '';
  }

  appendFilesRef.current = appendFiles;

  async function handleStartCamera() {
    setFileError('');
    if (imageItems.length >= MAX_YARN_IMAGES) {
      setFileError(`Maximum ${MAX_YARN_IMAGES} images already selected.`);
      return;
    }
    await cameraCapture.startCamera();
  }

  function handleRequestReplace(itemId) {
    setReplacingId(itemId);
    setFileError('');
    replaceInputRef.current?.click();
  }

  function handleReplaceInputChange(event) {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    if (!file || !replacingId) {
      setReplacingId(null);
      return;
    }

    const validationError = validateYarnImageFile(file);
    if (validationError) {
      setFileError(validationError);
      setReplacingId(null);
      return;
    }

    const newPreviewUrl = createLocalPreview(file);
    setImageItems((prev) =>
      prev.map((item) => {
        if (item.id !== replacingId) return item;
        revokeIfBlob(item.previewUrl);
        return {
          ...item,
          previewUrl: newPreviewUrl,
          file,
          imageUrl: '',
          imagePublicId: null,
          name: file.name || 'Replaced image',
          sizeBytes: file.size || 0,
        };
      })
    );
    setReplacingId(null);
  }

  function handleRemoveImage(itemId) {
    setFileError('');
    setImageItems((prev) => {
      const target = prev.find((item) => item.id === itemId);
      if (target) revokeIfBlob(target.previewUrl);
      return prev.filter((item) => item.id !== itemId);
    });
  }

  function validateForm() {
    const errors = {};
    if (!form.productionBatch) {
      errors.productionBatch = 'Select an assigned production batch.';
    }
    if (form.yarnLot.trim().length < 2) {
      errors.yarnLot = 'Yarn type or lot must be at least 2 characters.';
    }
    if (!form.inspectionDate) {
      errors.inspectionDate = 'Inspection date is required.';
    }
    if (form.yarnCountNe.trim() !== '') {
      const val = Number(form.yarnCountNe);
      if (!Number.isFinite(val) || val < 1 || val > 300) {
        errors.yarnCountNe = 'Yarn count (Ne) must be between 1 and 300.';
      }
    }
    if (form.tensileStrengthCn.trim() !== '') {
      const val = Number(form.tensileStrengthCn);
      if (!Number.isFinite(val) || val < 1 || val > 50000) {
        errors.tensileStrengthCn = 'Tensile strength must be between 1 and 50000 cN.';
      }
    }
    if (form.evennessPercent.trim() !== '') {
      const val = Number(form.evennessPercent);
      if (!Number.isFinite(val) || val < 0 || val > 100) {
        errors.evennessPercent = 'Evenness U% must be between 0 and 100.';
      }
    }
    const defectRaw = String(form.defectCount ?? '').trim();
    const defectNum = defectRaw === '' ? 0 : Number(defectRaw);
    if (!Number.isInteger(defectNum) || defectNum < 0) {
      errors.defectCount = 'Defect count must be a whole number (0 or more).';
    }
    if (imageItems.length === 0) {
      errors.images = 'At least one yarn image is required before submission.';
    }
    return errors;
  }

  async function uploadPendingItems(currentItems) {
    const pendingFiles = currentItems.filter((item) => item.file);
    if (pendingFiles.length === 0) {
      return { updatedItems: currentItems, uploadedCount: 0 };
    }

    if (!cloudinaryConfigured) {
      throw new Error(
        'Cloudinary is not configured in server/.env yet. Add credentials to upload photos.'
      );
    }

    setUploading(true);
    setUploadProgress(10);
    setFileError('');
    setUploadSuccess('');

    try {
      let uploadedList = [];

      if (pendingFiles.length === 1) {
        const uploadBody = new FormData();
        uploadBody.append('image', pendingFiles[0].file);
        const uploadRes = await uploadWithProgress(
          '/api/yarn-inspections/upload-image',
          uploadBody,
          setUploadProgress
        );
        if (!uploadRes?.imageUrl) {
          throw new Error('Upload failed: Cloudinary did not confirm an image URL.');
        }
        uploadedList = [
          {
            imageUrl: uploadRes.imageUrl,
            imagePublicId: uploadRes.imagePublicId || null,
          },
        ];
      } else {
        const uploadBody = new FormData();
        for (const item of pendingFiles) {
          uploadBody.append('images', item.file);
        }
        const uploadRes = await uploadWithProgress(
          '/api/yarn-inspections/upload-images',
          uploadBody,
          setUploadProgress
        );
        const confirmed = Array.isArray(uploadRes?.images) ? uploadRes.images : [];
        if (confirmed.length !== pendingFiles.length || confirmed.some((img) => !img?.imageUrl)) {
          throw new Error('Upload failed: Cloudinary confirmation response was incomplete.');
        }
        uploadedList = confirmed;
      }

      let uploadIdx = 0;
      const updatedItems = currentItems.map((item) => {
        if (!item.file) return item;
        const uploaded = uploadedList[uploadIdx];
        uploadIdx += 1;
        return {
          ...item,
          file: null,
          imageUrl: uploaded.imageUrl,
          imagePublicId: uploaded.imagePublicId || null,
        };
      });

      setImageItems(updatedItems);
      setUploadProgress(100);
      return { updatedItems, uploadedCount: pendingFiles.length };
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadSelected() {
    setError('');
    try {
      const { uploadedCount } = await uploadPendingItems(imageItems);
      if (uploadedCount > 0) {
        setUploadSuccess(
          `Uploaded ${uploadedCount} ${uploadedCount === 1 ? 'photo' : 'photos'} to Cloudinary.`
        );
      }
    } catch (err) {
      setUploadProgress(0);
      setFileError(err.message || 'Cloudinary upload failed. Check your setup and try again.');
    }
  }

  async function handleAnalyzePhoto(item) {
    setAnalysisError('');
    setAnalyzingItemId(item.id);

    try {
      let data;
      if (item.imageUrl) {
        data = await apiRequest('/api/yarn-inspections/analyze-defects', {
          method: 'POST',
          body: {
            imageUrl: item.imageUrl,
            productionBatch: form.productionBatch || undefined,
            yarnInspectionId: isEdit ? id : undefined,
            yarnLot: form.yarnLot.trim(),
            defectNotes: form.defectNotes.trim(),
          },
        });
      } else if (item.file) {
        const body = new FormData();
        body.append('image', item.file);
        if (form.productionBatch) body.append('productionBatch', form.productionBatch);
        if (form.yarnLot.trim()) body.append('yarnLot', form.yarnLot.trim());
        if (form.defectNotes.trim()) body.append('defectNotes', form.defectNotes.trim());
        data = await apiRequest('/api/yarn-inspections/analyze-defects', {
          method: 'POST',
          body,
        });
      } else {
        throw new Error('Select or upload an image before running AI defect analysis.');
      }

      if (!data?.analysis) {
        throw new Error('Defect analysis response was empty.');
      }
      setAiAnalysis(data.analysis);
    } catch (err) {
      setAnalysisError(err.message || 'AI defect analysis is currently unavailable.');
    } finally {
      setAnalyzingItemId(null);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving || uploading) return;
    setError('');
    setFileError('');

    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setSaving(true);

    try {
      const { updatedItems } = await uploadPendingItems(imageItems);
      const finalImages = updatedItems.map((item) => ({
        imageUrl: item.imageUrl,
        imagePublicId: item.imagePublicId || null,
      }));

      const payload = {
        productionBatch: form.productionBatch,
        inspection: form.inspection || null,
        inspectionDate: form.inspectionDate,
        yarnLot: form.yarnLot.trim(),
        yarnCountNe: form.yarnCountNe.trim() === '' ? null : Number(form.yarnCountNe),
        tensileStrengthCn:
          form.tensileStrengthCn.trim() === '' ? null : Number(form.tensileStrengthCn),
        evennessPercent:
          form.evennessPercent.trim() === '' ? null : Number(form.evennessPercent),
        result: form.result,
        defectCount: Number(form.defectCount || 0),
        defectNotes: form.defectNotes.trim(),
        images: finalImages,
        imageUrl: finalImages[0]?.imageUrl || null,
        imagePublicId: finalImages[0]?.imagePublicId || null,
        ...(aiAnalysis ? { aiAnalysis } : {}),
      };

      const data = isEdit
        ? await apiRequest(`/api/yarn-inspections/${id}`, {
            method: 'PATCH',
            body: payload,
          })
        : await apiRequest('/api/yarn-inspections', {
            method: 'POST',
            body: payload,
          });

      navigate(`/yarn-inspections/${data.yarnInspection._id}`, {
        replace: true,
        state: {
          successMessage: isEdit
            ? 'Yarn inspection updated successfully.'
            : 'Yarn inspection recorded successfully.',
        },
      });
    } catch (err) {
      setError(err.message || 'Could not save yarn inspection');
    } finally {
      setSaving(false);
    }
  }

  const batchInspections = inspections.filter(
    (item) => item.productionBatch?._id === form.productionBatch
  );

  if (loading) {
    return <LoadingState message="Loading yarn inspection form..." />;
  }

  if (loadError) {
    return (
      <section>
        <AlertBanner type="error" message={loadError} />
        <Link to="/yarn-inspections" className="btn btn-secondary">
          Back to Yarn Inspections
        </Link>
      </section>
    );
  }

  if (!isEdit && batches.length === 0) {
    return (
      <section>
        <div className="page-header">
          <div>
            <h1 className="page-title">Record Yarn Inspection</h1>
            <p className="page-subtitle">Capture or upload yarn images for verification.</p>
          </div>
          <Link to="/yarn-inspections" className="btn btn-secondary">
            Back to Yarn Inspections
          </Link>
        </div>
        <EmptyState
          title="No assigned batches available"
          description="You need an assigned production batch before recording a yarn inspection."
          action={
            <Link to="/batches" className="btn btn-secondary">
              View Assigned Batches
            </Link>
          }
        />
      </section>
    );
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {isEdit ? 'Edit Yarn Inspection' : 'Record Yarn Inspection'}
          </h1>
          <p className="page-subtitle">
            Log yarn lot measurements and capture or upload at least one image via Cloudinary.
          </p>
        </div>
        <Link to="/yarn-inspections" className="btn btn-secondary">
          Back to Yarn Inspections
        </Link>
      </div>

      {!cloudinaryConfigured && (
        <AlertBanner
          type="info"
          message="Cloudinary API Secret is not configured in server/.env yet. Set CLOUDINARY_API_SECRET to enable image upload and yarn submission."
        />
      )}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      <AssignmentAlertsBanner highlightBatchId={form.productionBatch} />

      <div className="card">
        <form onSubmit={handleSubmit} noValidate>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="yarn-batch">Production Batch</label>
              <select
                id="yarn-batch"
                className="select"
                value={form.productionBatch}
                onChange={(e) =>
                  setForm((f) => ({ ...f, productionBatch: e.target.value, inspection: '' }))
                }
              >
                <option value="">Select an assigned batch</option>
                {batches.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.batchCode} — {b.fabricType}
                  </option>
                ))}
              </select>
              {formErrors.productionBatch && (
                <span className="field-error">{formErrors.productionBatch}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="yarn-parent-inspection">Linked Fabric Inspection (optional)</label>
              <select
                id="yarn-parent-inspection"
                className="select"
                value={form.inspection}
                onChange={(e) => setForm((f) => ({ ...f, inspection: e.target.value }))}
              >
                <option value="">None</option>
                {batchInspections.map((insp) => (
                  <option key={insp._id} value={insp._id}>
                    {formatDateInput(insp.inspectionDate)} — {insp.inspectionType.replace(/_/g, ' ')} (
                    {insp.result})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="yarn-lot">Yarn Type / Lot</label>
              <input
                id="yarn-lot"
                type="text"
                className="input"
                value={form.yarnLot}
                onChange={(e) => setForm((f) => ({ ...f, yarnLot: e.target.value }))}
                placeholder="e.g. Ring Spun 30s Cotton — Lot Y-402"
              />
              {formErrors.yarnLot && <span className="field-error">{formErrors.yarnLot}</span>}
            </div>

            <div className="form-field">
              <label htmlFor="yarn-date">Inspection Date</label>
              <input
                id="yarn-date"
                type="date"
                className="input"
                value={form.inspectionDate}
                onChange={(e) => setForm((f) => ({ ...f, inspectionDate: e.target.value }))}
              />
              {formErrors.inspectionDate && (
                <span className="field-error">{formErrors.inspectionDate}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="yarn-result">Inspection Result</label>
              <select
                id="yarn-result"
                className="select"
                value={form.result}
                onChange={(e) => setForm((f) => ({ ...f, result: e.target.value }))}
              >
                {YARN_RESULT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="yarn-defect-count">Defect Count</label>
              <input
                id="yarn-defect-count"
                type="number"
                min="0"
                step="1"
                className="input"
                value={form.defectCount}
                onChange={(e) => setForm((f) => ({ ...f, defectCount: e.target.value }))}
              />
              {formErrors.defectCount && (
                <span className="field-error">{formErrors.defectCount}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="yarn-count">Yarn Count Ne (optional)</label>
              <input
                id="yarn-count"
                type="number"
                step="any"
                min="1"
                max="300"
                className="input"
                value={form.yarnCountNe}
                onChange={(e) => setForm((f) => ({ ...f, yarnCountNe: e.target.value }))}
                placeholder="e.g. 30"
              />
              {formErrors.yarnCountNe && (
                <span className="field-error">{formErrors.yarnCountNe}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="yarn-strength">Tensile Strength cN (optional)</label>
              <input
                id="yarn-strength"
                type="number"
                step="any"
                min="1"
                max="50000"
                className="input"
                value={form.tensileStrengthCn}
                onChange={(e) => setForm((f) => ({ ...f, tensileStrengthCn: e.target.value }))}
                placeholder="e.g. 420"
              />
              {formErrors.tensileStrengthCn && (
                <span className="field-error">{formErrors.tensileStrengthCn}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="yarn-evenness">Evenness U% (optional)</label>
              <input
                id="yarn-evenness"
                type="number"
                step="any"
                min="0"
                max="100"
                className="input"
                value={form.evennessPercent}
                onChange={(e) => setForm((f) => ({ ...f, evennessPercent: e.target.value }))}
                placeholder="e.g. 11.4"
              />
              {formErrors.evennessPercent && (
                <span className="field-error">{formErrors.evennessPercent}</span>
              )}
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="yarn-defect-notes">Defect Notes (optional)</label>
            <textarea
              id="yarn-defect-notes"
              rows={2}
              className="textarea"
              value={form.defectNotes}
              onChange={(e) => setForm((f) => ({ ...f, defectNotes: e.target.value }))}
              placeholder="e.g. Minimal hairiness, uniform twist..."
            />
          </div>

          <div className="form-field">
            <label>
              Yarn Inspection Photos (Required — JPEG, PNG, WebP up to 5 MB each, max{' '}
              {MAX_YARN_IMAGES})
            </label>

            <div
              className={`upload-dropzone ${dragging ? 'dragging' : ''}`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              data-testid="yarn-photo-dropzone"
            >
              <p className="upload-dropzone-hint">
                Drag and drop JPEG, PNG, or WebP yarn photos here, or select files below.
              </p>

              <div className="yarn-upload-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!cloudinaryConfigured || imageItems.length >= MAX_YARN_IMAGES || uploading}
                  onClick={() => uploadInputRef.current?.click()}
                >
                  Upload photo
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!cloudinaryConfigured || imageItems.length >= MAX_YARN_IMAGES || uploading}
                  onClick={handleStartCamera}
                >
                  Capture photo
                </button>

                {imageItems.some((item) => item.file) && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!cloudinaryConfigured || uploading || saving}
                    onClick={handleUploadSelected}
                  >
                    {uploading ? 'Uploading...' : 'Upload to Cloudinary'}
                  </button>
                )}

                <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  {imageItems.length} / {MAX_YARN_IMAGES} selected
                </span>
              </div>

              {uploading && (
                <div className="upload-progress-wrap">
                  <div className="upload-progress-label">
                    <span>Uploading photos to Cloudinary...</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div
                    className="upload-progress-track"
                    role="progressbar"
                    aria-label="Photo upload progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={uploadProgress}
                  >
                    <div
                      className="upload-progress-fill"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {uploadSuccess && (
              <div style={{ marginTop: '0.65rem' }}>
                <AlertBanner
                  type="success"
                  message={uploadSuccess}
                  onClose={() => setUploadSuccess('')}
                />
              </div>
            )}

            <input
              ref={cameraCapture.fallbackInputRef}
              id="yarn-camera-input"
              aria-label="Capture Yarn Image File"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              style={{ display: 'none' }}
              disabled={!cloudinaryConfigured}
              onChange={handleCameraInputChange}
            />

            <input
              ref={uploadInputRef}
              id="yarn-upload-input"
              aria-label="Upload Yarn Image Files"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              style={{ display: 'none' }}
              disabled={!cloudinaryConfigured}
              onChange={handleUploadInputChange}
            />

            <input
              ref={replaceInputRef}
              id="yarn-replace-input"
              aria-label="Replace Yarn Image File"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              style={{ display: 'none' }}
              disabled={!cloudinaryConfigured}
              onChange={handleReplaceInputChange}
            />

            {cameraCapture.cameraError && (
              <span className="field-error">{cameraCapture.cameraError}</span>
            )}
            {fileError && <span className="field-error">{fileError}</span>}
            {formErrors.images && <span className="field-error">{formErrors.images}</span>}

            <CameraPreviewBox
              cameraOpen={cameraCapture.cameraOpen}
              videoRef={cameraCapture.videoRef}
              onCapture={cameraCapture.captureSnapshot}
              onClose={cameraCapture.stopCamera}
            />

            {imageItems.length > 0 && (
              <div className="yarn-preview-grid">
                {imageItems.map((item, idx) => (
                  <div key={item.id} className="yarn-preview-card">
                    <img
                      src={item.previewUrl || item.imageUrl}
                      alt={`Yarn sample preview ${idx + 1}`}
                      className="yarn-preview-img"
                    />
                    <div className="yarn-preview-meta">
                      <span className="yarn-preview-name" title={item.name}>
                        {item.name}
                      </span>
                      <span className={`badge ${item.imageUrl ? 'badge-success' : 'badge-neutral'}`}>
                        {item.imageUrl ? 'Uploaded' : 'Pending upload'}
                      </span>
                    </div>
                    {item.sizeBytes > 0 && (
                      <div className="yarn-preview-size">{formatFileSize(item.sizeBytes)}</div>
                    )}
                    <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={analyzingItemId === item.id || saving}
                        onClick={() => handleAnalyzePhoto(item)}
                      >
                        {analyzingItemId === item.id ? 'Analyzing...' : 'Analyze defects'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={!cloudinaryConfigured || uploading}
                        onClick={() => handleRequestReplace(item.id)}
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={uploading}
                        onClick={() => handleRemoveImage(item.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <AiAdvisoryCard
              analysis={aiAnalysis}
              analyzing={Boolean(analyzingItemId)}
              analysisError={analysisError}
              onClearError={() => setAnalysisError('')}
              onReviewDecision={(reviewStatus) =>
                setAiAnalysis((prev) => (prev ? { ...prev, reviewStatus } : prev))
              }
            />
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Uploading & Saving...' : isEdit ? 'Save Yarn Changes' : 'Submit Yarn Inspection'}
            </button>
            <Link to="/yarn-inspections" className="btn btn-secondary">
              Cancel
            </Link>
          </div>
        </form>
      </div>
    </section>
  );
}
