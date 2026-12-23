import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiRequest, uploadWithProgress } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateInput } from '../constants/production.js';
import {
  INSPECTION_RESULT_OPTIONS,
  INSPECTION_TYPE_OPTIONS,
} from '../constants/inspections.js';
import { formatImageFileSize, validateYarnImageFile } from '../constants/yarnInspections.js';
import { evaluateClientGsm, GSM_UNIT_OPTIONS } from '../constants/defects.js';
import { AlertBanner, EmptyState, LoadingState } from '../components/Feedback.jsx';
import { InspectionAiPanel } from '../components/InspectionAiPanel.jsx';
import { CameraPreviewBox, useCameraCapture } from '../components/CameraCaptureControl.jsx';
import { AssignmentAlertsBanner } from '../components/AssignmentAlertsBanner.jsx';

function buildInitialForm(batchId = '') {
  return {
    productionBatch: batchId,
    inspectionDate: new Date().toISOString().slice(0, 10),
    inspectionType: 'final_fabric',
    result: 'pending',
    defectCount: '0',
    measuredGsm: '',
    gsmUnit: 'g/m²',
    targetGsmMin: '',
    targetGsmMax: '',
    shrinkagePercent: '',
    defectDetails: '',
    notes: '',
  };
}

function getFileFingerprint(file) {
  if (!file) return '';
  return `${file.name || 'photo'}:${file.size || 0}:${file.lastModified || 0}`;
}

export function InspectionFormPage() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const preselectedBatchId = searchParams.get('batchId') || '';

  const [batches, setBatches] = useState([]);
  const [cloudinaryConfigured, setCloudinaryConfigured] = useState(true);
  const [form, setForm] = useState(() => buildInitialForm(preselectedBatchId));
  const [photo, setPhoto] = useState(null);
  const [aiInspection, setAiInspection] = useState(null);
  const [retryingAi, setRetryingAi] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSuccess, setUploadSuccess] = useState('');
  const [fileError, setFileError] = useState('');
  const [formErrors, setFormErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const photoInputRef = useRef(null);
  const objectUrlsRef = useRef(new Set());
  const mountedRef = useRef(true);
  const activeOpRef = useRef(0);
  const analysisCacheRef = useRef(new Map());
  const selectFileRef = useRef(null);

  const cameraCapture = useCameraCapture({
    onCaptureFile: (capturedFile) => selectFileRef.current?.(capturedFile),
    filenamePrefix: 'inspection-capture',
  });

  function revokeBlobUrl(url) {
    if (url && url.startsWith('blob:') && objectUrlsRef.current.has(url)) {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      objectUrlsRef.current.delete(url);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    const created = objectUrlsRef.current;
    return () => {
      mountedRef.current = false;
      for (const url of created) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
      created.clear();
    };
  }, []);

  function cacheAnalysisResult({ fingerprint, imageUrl, imagePublicId, analysis }) {
    if (!analysis || analysis.status !== 'complete') return;
    if (fingerprint) analysisCacheRef.current.set(`fp:${fingerprint}`, analysis);
    if (imageUrl) analysisCacheRef.current.set(`url:${imageUrl}`, analysis);
    if (imagePublicId) analysisCacheRef.current.set(`pid:${imagePublicId}`, analysis);
  }

  function findCachedAnalysis({ fingerprint, imageUrl, imagePublicId }) {
    if (fingerprint && analysisCacheRef.current.has(`fp:${fingerprint}`)) {
      return analysisCacheRef.current.get(`fp:${fingerprint}`);
    }
    if (imageUrl && analysisCacheRef.current.has(`url:${imageUrl}`)) {
      return analysisCacheRef.current.get(`url:${imageUrl}`);
    }
    if (imagePublicId && analysisCacheRef.current.has(`pid:${imagePublicId}`)) {
      return analysisCacheRef.current.get(`pid:${imagePublicId}`);
    }
    return null;
  }

  useEffect(() => {
    let active = true;
    async function loadInitialData() {
      setLoading(true);
      setLoadError('');
      setError('');
      try {
        const [batchData, healthData] = await Promise.all([
          apiRequest('/api/batches'),
          apiRequest('/api/health').catch(() => null),
        ]);
        if (!active) return;
        const accessibleBatches = batchData.batches || [];
        setBatches(accessibleBatches);
        if (healthData && typeof healthData.cloudinaryConfigured === 'boolean') {
          setCloudinaryConfigured(healthData.cloudinaryConfigured);
        }

        if (isEdit) {
          const inspData = await apiRequest(`/api/inspections/${id}`);
          if (!active) return;
          const insp = inspData.inspection;
          if (insp.inspector?._id && user?._id && insp.inspector._id !== user._id) {
            setLoadError('You can only edit your own inspection records.');
            return;
          }
          setForm({
            productionBatch: insp.productionBatch?._id || '',
            inspectionDate: formatDateInput(insp.inspectionDate),
            inspectionType: insp.inspectionType || 'final_fabric',
            result: insp.result || 'pending',
            defectCount: String(insp.defectCount ?? 0),
            measuredGsm:
              insp.measuredGsm !== null && insp.measuredGsm !== undefined
                ? String(insp.measuredGsm)
                : '',
            gsmUnit: insp.gsmUnit === 'oz/yd²' ? 'oz/yd²' : 'g/m²',
            targetGsmMin:
              insp.targetGsmMin !== null && insp.targetGsmMin !== undefined
                ? String(insp.targetGsmMin)
                : '',
            targetGsmMax:
              insp.targetGsmMax !== null && insp.targetGsmMax !== undefined
                ? String(insp.targetGsmMax)
                : '',
            shrinkagePercent:
              insp.shrinkagePercent !== null && insp.shrinkagePercent !== undefined
                ? String(insp.shrinkagePercent)
                : '',
            defectDetails: insp.defectDetails || '',
            notes: insp.notes || '',
          });
          setPhoto(
            insp.imageUrl
              ? {
                  file: null,
                  previewUrl: insp.imageUrl,
                  imageUrl: insp.imageUrl,
                  imagePublicId: insp.imagePublicId || null,
                  name: 'Saved inspection photo',
                  sizeBytes: 0,
                  fileFingerprint: '',
                }
              : null
          );
          if (insp.aiInspection && insp.aiInspection.status !== 'none') {
            setAiInspection(insp.aiInspection);
            cacheAnalysisResult({
              imageUrl: insp.imageUrl,
              imagePublicId: insp.imagePublicId,
              analysis: insp.aiInspection,
            });
          }
        } else if (preselectedBatchId) {
          const match = accessibleBatches.some((b) => b._id === preselectedBatchId);
          if (!match && accessibleBatches.length > 0) {
            setForm((prev) => ({ ...prev, productionBatch: '' }));
            setError(
              'The requested production batch is unavailable or not assigned to you. Select an accessible batch below.'
            );
          }
        } else if (accessibleBatches.length === 1) {
          setForm((prev) => ({ ...prev, productionBatch: accessibleBatches[0]._id }));
        }
      } catch (err) {
        if (active) setLoadError(err.message || 'Could not load inspection form data');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadInitialData();
    return () => {
      active = false;
    };
  }, [id, isEdit, preselectedBatchId, user?._id]);

  async function runAutoAiAnalysis({
    imageUrl,
    imagePublicId,
    fileFingerprint = '',
    retry = false,
    opId,
  }) {
    if (!imageUrl) return null;

    if (!retry) {
      const cached = findCachedAnalysis({
        fingerprint: fileFingerprint,
        imageUrl,
        imagePublicId,
      });
      if (cached) {
        const reused = { ...cached, imageUrl, imagePublicId, reusedExisting: true };
        if (mountedRef.current && opId === activeOpRef.current) {
          setAiInspection(reused);
        }
        return reused;
      }
    }

    if (mountedRef.current && opId === activeOpRef.current) {
      setAiInspection({
        status: 'pending',
        findings: [],
        limitations: '',
        imageUrl,
        imagePublicId,
        advisoryOnly: true,
      });
    }

    try {
      const data = await apiRequest('/api/inspections/analyze-image', {
        method: 'POST',
        body: {
          imageUrl,
          imagePublicId: imagePublicId || null,
          productionBatch: form.productionBatch || undefined,
          inspectionId: isEdit ? id : undefined,
          inspectionType: form.inspectionType,
          defectDetails: form.defectDetails.trim(),
          notes: form.notes.trim(),
          retry,
        },
      });

      const analysis = data?.analysis;
      if (!analysis || analysis.status !== 'complete') {
        throw new Error('AI analysis returned an incomplete response.');
      }

      cacheAnalysisResult({
        fingerprint: fileFingerprint,
        imageUrl,
        imagePublicId,
        analysis,
      });

      if (mountedRef.current && opId === activeOpRef.current) {
        setAiInspection(analysis);
      }
      return analysis;
    } catch (err) {
      const failedState = {
        status: 'failed',
        findings: [],
        limitations: '',
        providerUsed: null,
        providerLabel: '',
        providerStatus: '',
        errorMessage:
          err.message ||
          'AI inspection failed. Your entered details and uploaded photo are preserved.',
        imageUrl,
        imagePublicId,
        advisoryOnly: true,
      };
      if (mountedRef.current && opId === activeOpRef.current) {
        setAiInspection(failedState);
      }
      return failedState;
    }
  }

  async function uploadPhotoToCloudinary(currentPhoto, opId, { triggerAi = true } = {}) {
    if (!currentPhoto?.file) {
      return currentPhoto;
    }

    if (!cloudinaryConfigured) {
      throw new Error(
        'Cloudinary is not configured in server/.env yet. Remove the photo to save without an image, or configure Cloudinary.'
      );
    }

    setUploading(true);
    setUploadProgress(10);
    setFileError('');
    setUploadSuccess('');

    try {
      const formData = new FormData();
      formData.append('image', currentPhoto.file);

      const uploadRes = await uploadWithProgress(
        '/api/inspections/upload-image',
        formData,
        (pct) => {
          if (mountedRef.current && opId === activeOpRef.current) {
            setUploadProgress(pct);
          }
        }
      );

      if (!uploadRes?.imageUrl) {
        throw new Error('Photo upload did not return a confirmed Cloudinary URL.');
      }

      const confirmedPhoto = {
        ...currentPhoto,
        file: null,
        imageUrl: uploadRes.imageUrl,
        imagePublicId: uploadRes.imagePublicId || null,
      };

      if (!mountedRef.current || opId !== activeOpRef.current) {
        return confirmedPhoto;
      }

      setPhoto(confirmedPhoto);
      setUploadProgress(100);
      setUploadSuccess('Inspection photo uploaded to Cloudinary.');

      if (triggerAi) {
        await runAutoAiAnalysis({
          imageUrl: confirmedPhoto.imageUrl,
          imagePublicId: confirmedPhoto.imagePublicId,
          fileFingerprint: confirmedPhoto.fileFingerprint,
          retry: false,
          opId,
        });
      }

      return confirmedPhoto;
    } finally {
      if (mountedRef.current && opId === activeOpRef.current) {
        setUploading(false);
      }
    }
  }

  async function selectAndAutoUploadFile(file) {
    setFileError('');
    setUploadSuccess('');
    setError('');
    if (!file) return;

    const validationError = validateYarnImageFile(file);
    if (validationError) {
      setFileError(validationError);
      return;
    }

    const fingerprint = getFileFingerprint(file);

    // If the exact same image is already uploaded in this session, reuse it without re-uploading or re-analyzing
    if (photo?.imageUrl && photo.fileFingerprint && photo.fileFingerprint === fingerprint) {
      const cached = findCachedAnalysis({
        fingerprint,
        imageUrl: photo.imageUrl,
        imagePublicId: photo.imagePublicId,
      });
      if (cached) {
        setAiInspection({
          ...cached,
          imageUrl: photo.imageUrl,
          imagePublicId: photo.imagePublicId,
          reusedExisting: true,
        });
      }
      return;
    }

    activeOpRef.current += 1;
    const opId = activeOpRef.current;

    const previewUrl =
      typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
    if (previewUrl) objectUrlsRef.current.add(previewUrl);

    const nextPhoto = {
      file,
      previewUrl,
      imageUrl: '',
      imagePublicId: null,
      name: file.name || 'Inspection photo',
      sizeBytes: file.size || 0,
      fileFingerprint: fingerprint,
    };

    setPhoto((prev) => {
      if (prev?.previewUrl) revokeBlobUrl(prev.previewUrl);
      return nextPhoto;
    });
    setAiInspection(null);

    try {
      await uploadPhotoToCloudinary(nextPhoto, opId, { triggerAi: true });
    } catch (err) {
      if (!mountedRef.current || opId !== activeOpRef.current) return;
      setUploadProgress(0);
      const msg =
        err.message ||
        'Photo upload failed. Your form entries were preserved—retry upload or remove the photo.';
      setFileError(msg);
      setError(msg);
    }
  }

  function handlePhotoInputChange(event) {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    selectAndAutoUploadFile(file);
  }

  selectFileRef.current = selectAndAutoUploadFile;

  function handleDragOver(event) {
    event.preventDefault();
    event.stopPropagation();
    if (cloudinaryConfigured && !uploading && !saving) {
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
      setFileError('Configure Cloudinary credentials in server/.env before uploading a photo.');
      return;
    }
    const file = event.dataTransfer?.files?.[0] || null;
    selectAndAutoUploadFile(file);
  }

  function handleRemovePhoto() {
    activeOpRef.current += 1;
    setUploading(false);
    setFileError('');
    setUploadSuccess('');
    setUploadProgress(0);
    setAiInspection(null);
    setPhoto((prev) => {
      if (prev?.previewUrl) revokeBlobUrl(prev.previewUrl);
      return null;
    });
  }

  async function handleRetryUpload() {
    if (!photo?.file || uploading || saving) return;
    activeOpRef.current += 1;
    const opId = activeOpRef.current;
    setError('');
    try {
      await uploadPhotoToCloudinary(photo, opId, { triggerAi: true });
    } catch (err) {
      if (!mountedRef.current || opId !== activeOpRef.current) return;
      setUploadProgress(0);
      const message = err.message || 'Photo upload failed. Please retry or remove the photo.';
      setFileError(message);
      setError(message);
    }
  }

  async function handleRetryAi() {
    if (!photo?.imageUrl || retryingAi || uploading) return;
    setRetryingAi(true);
    const opId = activeOpRef.current;
    try {
      await runAutoAiAnalysis({
        imageUrl: photo.imageUrl,
        imagePublicId: photo.imagePublicId,
        fileFingerprint: photo.fileFingerprint,
        retry: true,
        opId,
      });
    } finally {
      if (mountedRef.current) setRetryingAi(false);
    }
  }

  function handleUpdateFinding(findingId, patch) {
    setAiInspection((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        findings: (prev.findings || []).map((item) =>
          item.id === findingId ? { ...item, ...patch } : item
        ),
      };
    });
  }

  function handleSetFindingReviewStatus(findingId, reviewStatus) {
    setAiInspection((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        findings: (prev.findings || []).map((item) =>
          item.id === findingId ? { ...item, reviewStatus } : item
        ),
      };
    });
  }

  function validateForm() {
    const errors = {};
    if (!form.productionBatch) {
      errors.productionBatch = 'Select an assigned production batch.';
    }
    if (!form.inspectionDate) {
      errors.inspectionDate = 'Inspection date is required.';
    }
    const defectRaw = String(form.defectCount ?? '').trim();
    const defectNum = Number(defectRaw);
    if (defectRaw === '' || !Number.isInteger(defectNum) || defectNum < 0) {
      errors.defectCount = 'Defect count must be a whole number (0 or more).';
    }
    if (form.measuredGsm.trim() !== '') {
      const gsm = Number(form.measuredGsm);
      const minGsm = form.gsmUnit === 'oz/yd²' ? 0.1 : 1;
      if (!Number.isFinite(gsm) || gsm < minGsm || gsm > 2000) {
        errors.measuredGsm = `Measured GSM must be between ${minGsm} and 2000.`;
      }
    }
    const targetMinRaw = String(form.targetGsmMin ?? '').trim();
    const targetMaxRaw = String(form.targetGsmMax ?? '').trim();
    if ((targetMinRaw !== '') !== (targetMaxRaw !== '')) {
      errors.targetGsmMin = 'Enter both target GSM min and max, or leave both blank.';
    } else if (targetMinRaw !== '' && targetMaxRaw !== '') {
      const minGsm = Number(targetMinRaw);
      const maxGsm = Number(targetMaxRaw);
      if (!Number.isFinite(minGsm) || minGsm < 1 || minGsm > 2000) {
        errors.targetGsmMin = 'Target GSM minimum must be between 1 and 2000.';
      } else if (!Number.isFinite(maxGsm) || maxGsm < 1 || maxGsm > 2000) {
        errors.targetGsmMax = 'Target GSM maximum must be between 1 and 2000.';
      } else if (minGsm > maxGsm) {
        errors.targetGsmMin = 'Target GSM minimum cannot exceed maximum.';
      }
    }
    if (form.shrinkagePercent.trim() !== '') {
      const shrinkage = Number(form.shrinkagePercent);
      if (!Number.isFinite(shrinkage) || shrinkage < 0 || shrinkage > 100) {
        errors.shrinkagePercent = 'Shrinkage percent must be between 0 and 100.';
      }
    }
    if (form.defectDetails.trim().length > 400) {
      errors.defectDetails = 'Defect details cannot exceed 400 characters.';
    }
    if (form.notes.trim().length > 600) {
      errors.notes = 'Notes cannot exceed 600 characters.';
    }
    return errors;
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
      let resolvedPhoto = photo;
      let resolvedAi = aiInspection;

      if (photo?.file) {
        activeOpRef.current += 1;
        const opId = activeOpRef.current;
        try {
          resolvedPhoto = await uploadPhotoToCloudinary(photo, opId, { triggerAi: false });
        } catch (uploadErr) {
          setUploadProgress(0);
          const msg =
            uploadErr.message ||
            'Photo upload failed. Your form entries were preserved—retry or remove the photo.';
          setFileError(msg);
          setError(msg);
          return;
        }
      }

      let aiPayload = null;
      if (resolvedAi && (resolvedAi.status === 'complete' || resolvedAi.status === 'failed')) {
        const keptFindings = (resolvedAi.findings || [])
          .filter((item) => item.reviewStatus !== 'dismissed')
          .map((item) => ({
            id: item.id,
            category: item.category,
            description: String(item.description || '').trim(),
            evidence: String(item.evidence || '').trim(),
            confidence: item.confidence,
            reviewStatus: item.reviewStatus || 'pending',
          }))
          .filter((item) => item.description.length >= 2 && item.evidence.length >= 2);

        aiPayload = {
          status: resolvedAi.status,
          findings: keptFindings,
          limitations: resolvedAi.limitations || '',
          providerUsed: resolvedAi.providerUsed || null,
          providerLabel: resolvedAi.providerLabel || '',
          providerStatus: resolvedAi.providerStatus || '',
          fallbackUsed: Boolean(resolvedAi.fallbackUsed),
          needsHumanReview: resolvedAi.needsHumanReview ?? true,
          advisoryOnly: true,
          imageUrl: resolvedPhoto?.imageUrl || null,
          imagePublicId: resolvedPhoto?.imagePublicId || null,
          imageHash: resolvedAi.imageHash || null,
          errorMessage: resolvedAi.errorMessage || '',
          analyzedAt: resolvedAi.analyzedAt || null,
          reviewedAt: new Date().toISOString(),
        };
      }

      const payload = {
        productionBatch: form.productionBatch,
        inspectionDate: form.inspectionDate,
        inspectionType: form.inspectionType,
        result: form.result,
        defectCount: Number(form.defectCount),
        measuredGsm: form.measuredGsm.trim() === '' ? null : Number(form.measuredGsm),
        gsmUnit: form.gsmUnit || 'g/m²',
        targetGsmMin:
          String(form.targetGsmMin ?? '').trim() === '' ? null : Number(form.targetGsmMin),
        targetGsmMax:
          String(form.targetGsmMax ?? '').trim() === '' ? null : Number(form.targetGsmMax),
        shrinkagePercent:
          form.shrinkagePercent.trim() === '' ? null : Number(form.shrinkagePercent),
        defectDetails: form.defectDetails.trim(),
        notes: form.notes.trim(),
        imageUrl: resolvedPhoto?.imageUrl || null,
        imagePublicId: resolvedPhoto?.imagePublicId || null,
        aiInspection: aiPayload,
      };

      const data = isEdit
        ? await apiRequest(`/api/inspections/${id}`, {
            method: 'PATCH',
            body: payload,
          })
        : await apiRequest('/api/inspections', {
            method: 'POST',
            body: payload,
          });

      navigate(`/inspections/${data.inspection._id}`, {
        replace: true,
        state: {
          successMessage: isEdit
            ? 'Quality inspection updated successfully.'
            : 'Quality inspection recorded successfully.',
        },
      });
    } catch (err) {
      if (Array.isArray(err.errors) && err.errors.length > 0) {
        const mappedErrors = {};
        for (const issue of err.errors) {
          if (issue?.field && issue?.message && !mappedErrors[issue.field]) {
            mappedErrors[issue.field] = issue.message;
          }
        }
        setFormErrors((prev) => ({ ...prev, ...mappedErrors }));
      }
      setError(err.message || 'Could not save inspection record');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  if (loading) {
    return <LoadingState message="Loading inspection form..." />;
  }

  if (loadError) {
    return (
      <section>
        <AlertBanner type="error" message={loadError} />
        <Link to="/inspections" className="btn btn-secondary">
          Back to Inspections
        </Link>
      </section>
    );
  }

  if (!isEdit && batches.length === 0) {
    return (
      <section>
        <div className="page-header">
          <div>
            <h1 className="page-title">Record Quality Inspection</h1>
            <p className="page-subtitle">Create an inspection for an assigned production batch.</p>
          </div>
          <Link to="/inspections" className="btn btn-secondary">
            Back to Inspections
          </Link>
        </div>
        <EmptyState
          title="No assigned batches available"
          description="Ask a Production Manager or Admin to assign a production batch to you before recording an inspection."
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
            {isEdit ? 'Edit Quality Inspection' : 'Record Quality Inspection'}
          </h1>
          <p className="page-subtitle">
            Log fabric quality results and optionally attach a photo for automatic advisory AI check.
          </p>
        </div>
        <Link to="/inspections" className="btn btn-secondary">
          Back to Inspections
        </Link>
      </div>

      {!cloudinaryConfigured && (
        <AlertBanner
          type="info"
          message="Cloudinary credentials are not configured in server/.env yet. Photo uploads are disabled, but you can still submit inspections without a photo."
        />
      )}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      <AssignmentAlertsBanner highlightBatchId={form.productionBatch} />

      <div className="card">
        <form onSubmit={handleSubmit} noValidate>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="insp-batch">Production Batch</label>
              <select
                id="insp-batch"
                className="select"
                value={form.productionBatch}
                onChange={(e) => setForm((f) => ({ ...f, productionBatch: e.target.value }))}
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
              <label htmlFor="insp-date">Inspection Date</label>
              <input
                id="insp-date"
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
              <label htmlFor="insp-type">Inspection Type</label>
              <select
                id="insp-type"
                className="select"
                value={form.inspectionType}
                onChange={(e) => setForm((f) => ({ ...f, inspectionType: e.target.value }))}
              >
                {INSPECTION_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="insp-result">Inspection Result</label>
              <select
                id="insp-result"
                className="select"
                value={form.result}
                onChange={(e) => setForm((f) => ({ ...f, result: e.target.value }))}
              >
                {INSPECTION_RESULT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="insp-defects">Defect Count</label>
              <input
                id="insp-defects"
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
              <label htmlFor="insp-gsm">Measured GSM (optional)</label>
              <input
                id="insp-gsm"
                type="number"
                min="0.1"
                max="2000"
                step="any"
                className="input"
                value={form.measuredGsm}
                onChange={(e) => setForm((f) => ({ ...f, measuredGsm: e.target.value }))}
                placeholder="e.g. 185"
              />
              {formErrors.measuredGsm && (
                <span className="field-error">{formErrors.measuredGsm}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="insp-gsm-unit">GSM Unit</label>
              <select
                id="insp-gsm-unit"
                className="select"
                value={form.gsmUnit}
                onChange={(e) => setForm((f) => ({ ...f, gsmUnit: e.target.value }))}
              >
                {GSM_UNIT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="insp-gsm-min">Target GSM Min (optional)</label>
              <input
                id="insp-gsm-min"
                type="number"
                min="1"
                max="2000"
                step="any"
                className="input"
                value={form.targetGsmMin}
                onChange={(e) => setForm((f) => ({ ...f, targetGsmMin: e.target.value }))}
                placeholder="e.g. 170"
              />
              {formErrors.targetGsmMin && (
                <span className="field-error">{formErrors.targetGsmMin}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="insp-gsm-max">Target GSM Max (optional)</label>
              <input
                id="insp-gsm-max"
                type="number"
                min="1"
                max="2000"
                step="any"
                className="input"
                value={form.targetGsmMax}
                onChange={(e) => setForm((f) => ({ ...f, targetGsmMax: e.target.value }))}
                placeholder="e.g. 195"
              />
              {formErrors.targetGsmMax && (
                <span className="field-error">{formErrors.targetGsmMax}</span>
              )}
            </div>

            <div className="form-field">
              <label htmlFor="insp-shrinkage">Shrinkage % (optional)</label>
              <input
                id="insp-shrinkage"
                type="number"
                min="0"
                max="100"
                step="any"
                className="input"
                value={form.shrinkagePercent}
                onChange={(e) => setForm((f) => ({ ...f, shrinkagePercent: e.target.value }))}
                placeholder="e.g. 2.5"
              />
              {formErrors.shrinkagePercent && (
                <span className="field-error">{formErrors.shrinkagePercent}</span>
              )}
            </div>
          </div>

          <div className="form-field">
            {(() => {
              const selectedBatch = batches.find((b) => b._id === form.productionBatch);
              const gsmPreview = evaluateClientGsm({
                measuredGsm: form.measuredGsm,
                gsmUnit: form.gsmUnit,
                targetGsm: selectedBatch?.targetGsm ?? null,
                targetGsmMin:
                  String(form.targetGsmMin ?? '').trim() !== ''
                    ? form.targetGsmMin
                    : selectedBatch?.targetGsmMin ?? null,
                targetGsmMax:
                  String(form.targetGsmMax ?? '').trim() !== ''
                    ? form.targetGsmMax
                    : selectedBatch?.targetGsmMax ?? null,
              });
              return (
                <div
                  className="card"
                  style={{
                    marginBottom: '0.85rem',
                    padding: '0.65rem 0.85rem',
                    background: 'var(--sage-soft, #f1f5f0)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: '0.86rem' }}>
                    <strong>GSM Target Reference:</strong> {gsmPreview.targetRangeDisplay}
                    {gsmPreview.measuredInGsm !== null && (
                      <span> · Measured: {gsmPreview.measuredDisplay}</span>
                    )}
                  </div>
                  <span
                    className={`badge ${
                      gsmPreview.withinRange === true
                        ? 'badge-success'
                        : gsmPreview.withinRange === false
                          ? 'badge-danger'
                          : 'badge-neutral'
                    }`}
                  >
                    {gsmPreview.inRangeLabel}
                  </span>
                </div>
              );
            })()}
          </div>

          <div className="form-field">
            <label htmlFor="insp-defect-details">Defect Details (optional)</label>
            <input
              id="insp-defect-details"
              type="text"
              className="input"
              value={form.defectDetails}
              onChange={(e) => setForm((f) => ({ ...f, defectDetails: e.target.value }))}
              placeholder="e.g. Minor selvedge slub, uniform dye shade"
            />
            {formErrors.defectDetails && (
              <span className="field-error">{formErrors.defectDetails}</span>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="insp-notes">Inspector Notes (optional)</label>
            <textarea
              id="insp-notes"
              rows={3}
              className="textarea"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Additional observations or follow-up instructions..."
            />
            {formErrors.notes && <span className="field-error">{formErrors.notes}</span>}
          </div>

          <div className="form-field">
            <label>Inspection Photo (Optional — JPEG, PNG, WebP up to 5 MB)</label>

            <div
              className={`upload-dropzone ${dragging ? 'dragging' : ''}`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              data-testid="inspection-photo-dropzone"
            >
              <p className="upload-dropzone-hint">
                Selecting a photo uploads it to Cloudinary and triggers automatic single-pass AI
                defect screening.
              </p>

              <div className="yarn-upload-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!cloudinaryConfigured || uploading || saving}
                  onClick={() => photoInputRef.current?.click()}
                >
                  Upload photo
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!cloudinaryConfigured || uploading || saving}
                  onClick={cameraCapture.startCamera}
                >
                  {photo ? 'Retake photo' : 'Capture photo'}
                </button>

                {photo?.file && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!cloudinaryConfigured || uploading || saving}
                    onClick={handleRetryUpload}
                  >
                    {uploading ? 'Uploading...' : 'Retry Upload'}
                  </button>
                )}

                {photo && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={uploading || saving}
                    onClick={handleRemovePhoto}
                  >
                    Remove photo
                  </button>
                )}
              </div>

              <input
                ref={cameraCapture.fallbackInputRef}
                id="inspection-camera-input"
                aria-label="Capture Inspection Photo File"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                style={{ display: 'none' }}
                disabled={!cloudinaryConfigured || uploading || saving}
                onChange={handlePhotoInputChange}
              />

              <input
                ref={photoInputRef}
                id="inspection-photo-input"
                aria-label="Upload Inspection Photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                style={{ display: 'none' }}
                disabled={!cloudinaryConfigured || uploading || saving}
                onChange={handlePhotoInputChange}
              />

              {uploading && (
                <div className="upload-progress-wrap">
                  <div className="upload-progress-label">
                    <span>Uploading photo to Cloudinary...</span>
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

            {cameraCapture.cameraError && (
              <span className="field-error">{cameraCapture.cameraError}</span>
            )}
            {fileError && <span className="field-error">{fileError}</span>}

            <CameraPreviewBox
              cameraOpen={cameraCapture.cameraOpen}
              videoRef={cameraCapture.videoRef}
              onCapture={cameraCapture.captureSnapshot}
              onClose={cameraCapture.stopCamera}
            />
            {uploadSuccess && (
              <div style={{ marginTop: '0.65rem' }}>
                <AlertBanner
                  type="success"
                  message={uploadSuccess}
                  onClose={() => setUploadSuccess('')}
                />
              </div>
            )}

            {photo && (
              <div className="yarn-preview-card" style={{ marginTop: '0.75rem', maxWidth: 320 }}>
                <img
                  src={photo.previewUrl || photo.imageUrl}
                  alt="Selected inspection photo preview"
                  className="yarn-preview-img"
                />
                <div className="yarn-preview-meta">
                  <span className="yarn-preview-name" title={photo.name}>
                    {photo.name}
                  </span>
                  <span className={`badge ${photo.imageUrl ? 'badge-success' : 'badge-neutral'}`}>
                    {photo.imageUrl ? 'Uploaded' : 'Upload pending'}
                  </span>
                </div>
                {photo.sizeBytes > 0 && (
                  <div className="yarn-preview-size">{formatImageFileSize(photo.sizeBytes)}</div>
                )}
              </div>
            )}

            <InspectionAiPanel
              aiInspection={aiInspection}
              editable
              onUpdateFinding={handleUpdateFinding}
              onSetFindingReviewStatus={handleSetFindingReviewStatus}
              onRetry={handleRetryAi}
              retrying={retryingAi}
            />
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={saving || uploading}>
              {uploading
                ? 'Uploading photo...'
                : saving
                  ? 'Saving...'
                  : isEdit
                    ? 'Save Inspection Changes'
                    : 'Submit Inspection'}
            </button>
            <Link to="/inspections" className="btn btn-secondary">
              Cancel
            </Link>
          </div>
        </form>
      </div>
    </section>
  );
}
