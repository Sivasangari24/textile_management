import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/http.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useNotifications } from '../context/NotificationContext.jsx';
import { ROLES } from '../constants/roles.js';
import {
  BATCH_STATUS_OPTIONS,
  BATCH_UNIT_OPTIONS,
  formatDateInput,
  formatDisplayDate,
} from '../constants/production.js';
import { AlertBanner, EmptyState, LoadingState, StatusBadge } from '../components/Feedback.jsx';
import { AssignmentAlertsBanner } from '../components/AssignmentAlertsBanner.jsx';

function buildEmptyForm() {
  return {
    batchCode: '',
    fabricType: '',
    quantity: '',
    unit: 'meters',
    productionDate: new Date().toISOString().slice(0, 10),
    status: 'planned',
    assignedInspector: '',
    manager: '',
    targetGsm: '',
    targetGsmMin: '',
    targetGsmMax: '',
    notes: '',
  };
}

export function BatchesPage() {
  const { user } = useAuth();
  const { refreshNotifications } = useNotifications();
  const canManage = user?.role === ROLES.ADMIN || user?.role === ROLES.PRODUCTION_MANAGER;
  const isAdmin = user?.role === ROLES.ADMIN;

  const [batches, setBatches] = useState([]);
  const [inspectors, setInspectors] = useState([]);
  const [inspectorsLoading, setInspectorsLoading] = useState(false);
  const [inspectorsError, setInspectorsError] = useState('');
  const [managers, setManagers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(buildEmptyForm);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState('');

  const loadBatches = useCallback(async (querySearch = search, queryStatus = statusFilter) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (querySearch.trim()) params.set('search', querySearch.trim());
      if (queryStatus) params.set('status', queryStatus);
      const qs = params.toString();
      const data = await apiRequest(`/api/batches${qs ? `?${qs}` : ''}`);
      setBatches(data.batches || []);
    } catch (err) {
      setError(err.message || 'Failed to load production batches');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    loadBatches('', '');
  }, []);

  const loadOptions = useCallback(async () => {
    if (!canManage) return;
    setInspectorsLoading(true);
    setInspectorsError('');
    try {
      const inspData = await apiRequest('/api/users/inspectors');
      const rawInspectors = inspData.inspectors || [];
      setInspectors(
        rawInspectors.filter(
          (item) => item && item.isActive !== false && (!item.role || item.role === ROLES.PRODUCTION_INSPECTOR)
        )
      );
      if (isAdmin) {
        const mgrData = await apiRequest('/api/users/managers').catch(() => ({ managers: [] }));
        setManagers(mgrData.managers || []);
      }
    } catch (err) {
      setInspectorsError(err.message || 'Unable to load active production inspectors.');
    } finally {
      setInspectorsLoading(false);
    }
  }, [canManage, isAdmin]);

  useEffect(() => {
    loadOptions();
  }, [loadOptions]);

  function openCreateForm() {
    setEditingId(null);
    setForm(buildEmptyForm());
    setFormErrors({});
    setShowForm(true);
  }

  function openEditForm(batch) {
    setEditingId(batch._id);
    setForm({
      batchCode: batch.batchCode || '',
      fabricType: batch.fabricType || '',
      quantity: String(batch.quantity ?? ''),
      unit: batch.unit || 'meters',
      productionDate: formatDateInput(batch.productionDate),
      status: batch.status || 'planned',
      assignedInspector: batch.assignedInspector?._id || '',
      manager: batch.manager?._id || '',
      targetGsm:
        batch.targetGsm !== null && batch.targetGsm !== undefined
          ? String(batch.targetGsm)
          : '',
      targetGsmMin:
        batch.targetGsmMin !== null && batch.targetGsmMin !== undefined
          ? String(batch.targetGsmMin)
          : '',
      targetGsmMax:
        batch.targetGsmMax !== null && batch.targetGsmMax !== undefined
          ? String(batch.targetGsmMax)
          : '',
      notes: batch.notes || '',
    });
    setFormErrors({});
    setShowForm(true);
  }

  function validateForm() {
    const errors = {};
    const normalizedCode = form.batchCode.trim().toUpperCase();
    if (normalizedCode.length < 3 || !/^[A-Z0-9_-]+$/.test(normalizedCode)) {
      errors.batchCode =
        'Batch code must be at least 3 characters (letters, numbers, hyphens, underscores).';
    }
    if (form.fabricType.trim().length < 2) {
      errors.fabricType = 'Fabric or product type must be at least 2 characters.';
    }
    const qty = Number(form.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      errors.quantity = 'Quantity must be greater than 0.';
    }
    if (!form.productionDate) {
      errors.productionDate = 'Production date is required.';
    }
    const minStr = String(form.targetGsmMin ?? '').trim();
    const maxStr = String(form.targetGsmMax ?? '').trim();
    const nominalStr = String(form.targetGsm ?? '').trim();
    let parsedMin = null;
    let parsedMax = null;
    if ((minStr !== '') !== (maxStr !== '')) {
      errors.targetGsmMin = 'Enter both minimum and maximum target GSM, or leave both blank.';
    } else if (minStr !== '' && maxStr !== '') {
      const minGsm = Number(minStr);
      const maxGsm = Number(maxStr);
      if (!Number.isFinite(minGsm) || minGsm < 1 || minGsm > 2000) {
        errors.targetGsmMin = 'Target GSM minimum must be between 1 and 2000.';
      } else if (!Number.isFinite(maxGsm) || maxGsm < 1 || maxGsm > 2000) {
        errors.targetGsmMax = 'Target GSM maximum must be between 1 and 2000.';
      } else if (minGsm > maxGsm) {
        errors.targetGsmMin = 'Minimum target GSM cannot exceed maximum target GSM.';
      } else {
        parsedMin = minGsm;
        parsedMax = maxGsm;
      }
    }
    if (nominalStr !== '') {
      const nominal = Number(nominalStr);
      if (!Number.isFinite(nominal) || nominal < 1 || nominal > 2000) {
        errors.targetGsm = 'Nominal target GSM must be between 1 and 2000.';
      } else if (
        parsedMin !== null &&
        parsedMax !== null &&
        (nominal < parsedMin || nominal > parsedMax)
      ) {
        errors.targetGsm = 'Nominal target GSM must fall within Target GSM min and max.';
      }
    }
    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setSaving(true);

    const payload = {
      batchCode: form.batchCode.trim().toUpperCase(),
      fabricType: form.fabricType.trim(),
      quantity: Number(form.quantity),
      unit: form.unit,
      productionDate: form.productionDate,
      status: form.status,
      targetGsm:
        String(form.targetGsm ?? '').trim() === '' ? null : Number(form.targetGsm),
      targetGsmMin:
        String(form.targetGsmMin ?? '').trim() === '' ? null : Number(form.targetGsmMin),
      targetGsmMax:
        String(form.targetGsmMax ?? '').trim() === '' ? null : Number(form.targetGsmMax),
      notes: form.notes.trim(),
      assignedInspector: form.assignedInspector || null,
    };

    if (isAdmin && form.manager) {
      payload.manager = form.manager;
    }

    try {
      if (editingId) {
        const data = await apiRequest(`/api/batches/${editingId}`, {
          method: 'PATCH',
          body: payload,
        });
        setBatches((prev) => prev.map((b) => (b._id === editingId ? data.batch : b)));
        setSuccess(`Updated production batch ${data.batch.batchCode}.`);
      } else {
        const data = await apiRequest('/api/batches', {
          method: 'POST',
          body: payload,
        });
        setBatches((prev) => [data.batch, ...prev]);
        setSuccess(`Created production batch ${data.batch.batchCode}.`);
      }
      refreshNotifications();
      setShowForm(false);
      setEditingId(null);
      setForm(buildEmptyForm());
    } catch (err) {
      setError(err.message || 'Could not save production batch');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatusChange(batch, nextStatus) {
    if (nextStatus === batch.status) return;
    setError('');
    setSuccess('');
    setUpdatingStatusId(batch._id);
    try {
      const data = await apiRequest(`/api/batches/${batch._id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      setBatches((prev) => prev.map((b) => (b._id === batch._id ? data.batch : b)));
      setSuccess(`Batch ${data.batch.batchCode} status updated to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      setError(err.message || 'Could not update batch status');
    } finally {
      setUpdatingStatusId('');
    }
  }

  function handleFilterSubmit(event) {
    event.preventDefault();
    loadBatches(search, statusFilter);
  }

  function handleClearFilters() {
    setSearch('');
    setStatusFilter('');
    loadBatches('', '');
  }

  const pageTitle = isAdmin
    ? 'All Production Batches'
    : canManage
      ? 'My Production Batches'
      : 'Assigned Production Batches';

  const pageSubtitle = canManage
    ? 'Create, edit, assign inspectors, and track production batch status.'
    : 'View production batches assigned to you for quality inspection.';

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">{pageTitle}</h1>
          <p className="page-subtitle">{pageSubtitle}</p>
        </div>
        {canManage && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={showForm ? () => setShowForm(false) : openCreateForm}
          >
            {showForm ? 'Close Form' : 'New Production Batch'}
          </button>
        )}
      </div>

      {success && <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />}
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      <AssignmentAlertsBanner />

      {canManage && showForm && (
        <div className="card" style={{ marginBottom: '1.25rem' }}>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>
            {editingId ? 'Edit Production Batch' : 'Create Production Batch'}
          </h2>
          <form onSubmit={handleSubmit} noValidate>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="batch-code">Batch Code</label>
                <input
                  id="batch-code"
                  type="text"
                  className="input"
                  value={form.batchCode}
                  onChange={(e) => setForm((f) => ({ ...f, batchCode: e.target.value }))}
                  placeholder="BATCH-2026-001"
                />
                {formErrors.batchCode && <span className="field-error">{formErrors.batchCode}</span>}
              </div>

              <div className="form-field">
                <label htmlFor="fabric-type">Fabric / Product Type</label>
                <input
                  id="fabric-type"
                  type="text"
                  className="input"
                  value={form.fabricType}
                  onChange={(e) => setForm((f) => ({ ...f, fabricType: e.target.value }))}
                  placeholder="100% Combed Cotton Twill"
                />
                {formErrors.fabricType && (
                  <span className="field-error">{formErrors.fabricType}</span>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="batch-quantity">Quantity</label>
                <input
                  id="batch-quantity"
                  type="number"
                  step="any"
                  min="0.01"
                  className="input"
                  value={form.quantity}
                  onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                  placeholder="1200"
                />
                {formErrors.quantity && <span className="field-error">{formErrors.quantity}</span>}
              </div>

              <div className="form-field">
                <label htmlFor="batch-unit">Unit</label>
                <select
                  id="batch-unit"
                  className="select"
                  value={form.unit}
                  onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                >
                  {BATCH_UNIT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="production-date">Production Date</label>
                <input
                  id="production-date"
                  type="date"
                  className="input"
                  value={form.productionDate}
                  onChange={(e) => setForm((f) => ({ ...f, productionDate: e.target.value }))}
                />
                {formErrors.productionDate && (
                  <span className="field-error">{formErrors.productionDate}</span>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="batch-status">Status</label>
                <select
                  id="batch-status"
                  className="select"
                  value={form.status}
                  onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                >
                  {BATCH_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="assigned-inspector">Assigned Inspector</label>
                <select
                  id="assigned-inspector"
                  className="select"
                  value={form.assignedInspector}
                  disabled={inspectorsLoading}
                  onChange={(e) => setForm((f) => ({ ...f, assignedInspector: e.target.value }))}
                >
                  <option value="">
                    {inspectorsLoading
                      ? 'Loading active inspectors...'
                      : inspectors.length === 0
                        ? 'No active Production Inspectors available'
                        : 'Unassigned'}
                  </option>
                  {inspectors.map((insp) => (
                    <option key={insp._id} value={insp._id}>
                      {insp.name} ({insp.email})
                    </option>
                  ))}
                </select>
                {inspectorsLoading && (
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    Loading active Production Inspector accounts...
                  </span>
                )}
                {inspectorsError && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <span className="field-error">{inspectorsError}</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={loadOptions}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!inspectorsLoading && !inspectorsError && inspectors.length === 0 && (
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    No active Production Inspector accounts exist yet. Ask an Admin to add or activate one.
                  </span>
                )}
              </div>

              {isAdmin && (
                <div className="form-field">
                  <label htmlFor="batch-manager">Batch Manager / Owner</label>
                  <select
                    id="batch-manager"
                    className="select"
                    value={form.manager}
                    onChange={(e) => setForm((f) => ({ ...f, manager: e.target.value }))}
                  >
                    <option value="">Current Admin ({user?.name})</option>
                    {managers.map((mgr) => (
                      <option key={mgr._id} value={mgr._id}>
                        {mgr.name} ({mgr.role.replace(/_/g, ' ')})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-field">
                <label htmlFor="batch-target-gsm">Target GSM Nominal (optional)</label>
                <input
                  id="batch-target-gsm"
                  type="number"
                  min="1"
                  max="2000"
                  step="any"
                  className="input"
                  value={form.targetGsm}
                  onChange={(e) => setForm((f) => ({ ...f, targetGsm: e.target.value }))}
                  placeholder="e.g. 180"
                />
                {formErrors.targetGsm && (
                  <span className="field-error">{formErrors.targetGsm}</span>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="batch-gsm-min">Target GSM Min (optional)</label>
                <input
                  id="batch-gsm-min"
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
                <label htmlFor="batch-gsm-max">Target GSM Max (optional)</label>
                <input
                  id="batch-gsm-max"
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
            </div>

            <div className="form-field">
              <label htmlFor="batch-notes">Notes</label>
              <textarea
                id="batch-notes"
                rows={2}
                className="textarea"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Optional weaving loom, dye lot, or handling notes..."
              />
            </div>

            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Batch'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setFormErrors({});
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="card" style={{ marginBottom: '1rem' }}>
        <form
          onSubmit={handleFilterSubmit}
          style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end' }}
        >
          <div className="form-field" style={{ flex: '1 1 220px', marginBottom: 0 }}>
            <label htmlFor="batch-search">Search Batch or Fabric</label>
            <input
              id="batch-search"
              type="text"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by batch code or fabric..."
            />
          </div>

          <div className="form-field" style={{ minWidth: 190, marginBottom: 0 }}>
            <label htmlFor="filter-status">Status</label>
            <select
              id="filter-status"
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              {BATCH_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" className="btn btn-secondary">
            Apply Filters
          </button>
          {(search || statusFilter) && (
            <button type="button" className="btn btn-secondary" onClick={handleClearFilters}>
              Clear
            </button>
          )}
        </form>
      </div>

      {loading && <LoadingState message="Loading production batches..." />}

      {!loading && batches.length === 0 && (
        <EmptyState
          title="No production batches found"
          description={
            canManage
              ? 'Create a production batch to start tracking textile output and assign inspectors.'
              : 'No production batches are currently assigned to you.'
          }
          action={
            canManage && !showForm ? (
              <button type="button" className="btn btn-primary" onClick={openCreateForm}>
                Create First Batch
              </button>
            ) : null
          }
        />
      )}

      {!loading && batches.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Batch Code</th>
                <th>Fabric Type</th>
                <th>Quantity</th>
                <th>Production Date</th>
                <th>Status</th>
                <th>Inspector</th>
                <th>Manager</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((batch) => {
                const busy = updatingStatusId === batch._id;
                return (
                  <tr key={batch._id}>
                    <td>
                      <Link to={`/batches/${batch._id}`}>
                        <strong>{batch.batchCode}</strong>
                      </Link>
                    </td>
                    <td>{batch.fabricType}</td>
                    <td>
                      {batch.quantity} {batch.unit}
                    </td>
                    <td>{formatDisplayDate(batch.productionDate)}</td>
                    <td>
                      {canManage ? (
                        <select
                          aria-label={`Status for ${batch.batchCode}`}
                          className="select"
                          style={{ minWidth: 165, padding: '0.3rem 0.5rem' }}
                          value={batch.status}
                          disabled={busy}
                          onChange={(e) => handleQuickStatusChange(batch, e.target.value)}
                        >
                          {BATCH_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <StatusBadge value={batch.status} />
                      )}
                    </td>
                    <td>{batch.assignedInspector?.name || 'Unassigned'}</td>
                    <td>{batch.manager?.name || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <Link to={`/batches/${batch._id}`} className="btn btn-secondary btn-sm">
                          View
                        </Link>
                        {canManage && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEditForm(batch)}
                          >
                            Edit
                          </button>
                        )}
                      </div>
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
