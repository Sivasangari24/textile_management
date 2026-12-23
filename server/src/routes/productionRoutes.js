import { Router } from 'express';
import mongoose from 'mongoose';
import { Production, PRODUCTION_STATUSES } from '../models/Production.js';
import { Inspection } from '../models/Inspection.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { buildBatchQualityReport } from '../services/batchReportService.js';
import { generateBatchPdfBuffer } from '../services/pdfReportService.js';
import { hasValidGsmPairState, hasValidNominalTargetGsm } from '../validators/metricSchemas.js';
import {
  createProductionSchema,
  updateProductionSchema,
  updateProductionStatusSchema,
} from '../validators/productionValidators.js';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function validateAssignedInspector(inspectorId) {
  if (!inspectorId) return null;
  const inspector = await User.findById(inspectorId).select('role isActive');
  if (!inspector || !inspector.isActive || inspector.role !== ROLES.PRODUCTION_INSPECTOR) {
    throw new AppError(400, 'Assigned inspector must be an active production inspector');
  }
  return inspector._id;
}

async function resolveManagerId(reqUser, requestedManagerId) {
  if (reqUser.role !== ROLES.ADMIN || !requestedManagerId) {
    return reqUser._id;
  }
  const manager = await User.findById(requestedManagerId).select('role isActive');
  if (
    !manager ||
    !manager.isActive ||
    (manager.role !== ROLES.PRODUCTION_MANAGER && manager.role !== ROLES.ADMIN)
  ) {
    throw new AppError(400, 'Selected manager must be an active production manager or admin');
  }
  return manager._id;
}

function populateBatchQuery(query) {
  return query
    .populate('manager', 'name email role')
    .populate('assignedInspector', 'name email role');
}

function assertBatchReadAccess(batch, user) {
  if (user.role === ROLES.ADMIN) return;
  if (user.role === ROLES.PRODUCTION_MANAGER) {
    if (batch.manager?._id?.equals(user._id) || batch.manager?.equals?.(user._id)) return;
    throw new AppError(403, 'You do not have permission to view another manager’s batch');
  }
  if (user.role === ROLES.PRODUCTION_INSPECTOR) {
    if (
      batch.assignedInspector?._id?.equals(user._id) ||
      batch.assignedInspector?.equals?.(user._id)
    ) {
      return;
    }
    throw new AppError(403, 'You can only view production batches assigned to you');
  }
  throw new AppError(403, 'You do not have permission to view this batch');
}

function assertBatchWriteAccess(batch, user) {
  if (user.role === ROLES.ADMIN) return;
  if (user.role === ROLES.PRODUCTION_MANAGER) {
    if (batch.manager.equals(user._id)) return;
    throw new AppError(403, 'You can only edit your own production batches');
  }
  throw new AppError(403, 'You do not have permission to modify production batches');
}

async function createAssignmentAlert({ batch, assignedByUser }) {
  if (!batch?.assignedInspector) return;
  await Notification.create({
    recipient: batch.assignedInspector,
    type: 'batch_assigned',
    batch: batch._id,
    batchCode: batch.batchCode,
    productType: batch.fabricType,
    assignedBy: assignedByUser?._id || null,
    assignedByName: assignedByUser?.name || '',
    assignedAt: new Date(),
  });
}

async function loadAuthorizedBatchReport(batchId, user) {
  if (!mongoose.isValidObjectId(batchId)) {
    throw new AppError(400, 'Invalid batch identifier');
  }

  const batch = await populateBatchQuery(Production.findById(batchId));
  if (!batch) {
    throw new AppError(404, 'Production batch not found');
  }

  assertBatchReadAccess(batch, user);

  const [savedInspections, savedYarnInspections] = await Promise.all([
    Inspection.find({ productionBatch: batch._id })
      .populate('inspector', 'name email role')
      .sort({ inspectionDate: -1, createdAt: -1 }),
    YarnInspection.find({ productionBatch: batch._id })
      .populate('inspector', 'name email role')
      .sort({ inspectionDate: -1, createdAt: -1 }),
  ]);

  return buildBatchQualityReport(batch, savedInspections, savedYarnInspections);
}

/**
 * Create production batch routes protected by JWT and role/ownership checks.
 */
export function createProductionRouter({ config }) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const filter = {};

      if (req.user.role === ROLES.PRODUCTION_MANAGER) {
        filter.manager = req.user._id;
      } else if (req.user.role === ROLES.PRODUCTION_INSPECTOR) {
        filter.assignedInspector = req.user._id;
      }

      if (typeof req.query.status === 'string' && req.query.status.trim()) {
        const status = req.query.status.trim();
        if (!PRODUCTION_STATUSES.includes(status)) {
          throw new AppError(400, 'Invalid status filter');
        }
        filter.status = status;
      }

      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        const pattern = new RegExp(escapeRegex(req.query.search.trim()), 'i');
        filter.$or = [{ batchCode: pattern }, { fabricType: pattern }];
      }

      const batches = await populateBatchQuery(
        Production.find(filter).sort({ createdAt: -1 })
      );

      res.status(200).json({ batches });
    })
  );

  router.get(
    '/:id',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid batch identifier');
      }

      const batch = await populateBatchQuery(Production.findById(req.params.id));
      if (!batch) {
        throw new AppError(404, 'Production batch not found');
      }

      assertBatchReadAccess(batch, req.user);
      res.status(200).json({ batch });
    })
  );

  router.get(
    '/:id/report',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const report = await loadAuthorizedBatchReport(req.params.id, req.user);
      res.status(200).json({ report });
    })
  );

  router.get(
    '/:id/report.pdf',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const report = await loadAuthorizedBatchReport(req.params.id, req.user);
      const pdfBuffer = await generateBatchPdfBuffer(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${report.reportFilename}"`
      );
      res.status(200).send(pdfBuffer);
    })
  );

  router.post(
    '/',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER),
    asyncHandler(async (req, res) => {
      const payload = createProductionSchema.parse(req.body);

      const existing = await Production.findOne({ batchCode: payload.batchCode });
      if (existing) {
        throw new AppError(409, 'A production batch with this batch code already exists');
      }

      const managerId = await resolveManagerId(req.user, payload.manager);
      const inspectorId = await validateAssignedInspector(payload.assignedInspector);

      const created = await Production.create({
        batchCode: payload.batchCode,
        fabricType: payload.fabricType,
        quantity: payload.quantity,
        unit: payload.unit,
        productionDate: payload.productionDate,
        status: payload.status,
        notes: payload.notes,
        targetGsm: payload.targetGsm ?? null,
        targetGsmMin: payload.targetGsmMin ?? null,
        targetGsmMax: payload.targetGsmMax ?? null,
        manager: managerId,
        assignedInspector: inspectorId,
      });

      if (inspectorId) {
        await createAssignmentAlert({ batch: created, assignedByUser: req.user });
      }

      const batch = await populateBatchQuery(Production.findById(created._id));
      res.status(201).json({ batch });
    })
  );

  router.patch(
    '/:id',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid batch identifier');
      }

      const batch = await Production.findById(req.params.id);
      if (!batch) {
        throw new AppError(404, 'Production batch not found');
      }

      assertBatchWriteAccess(batch, req.user);

      const updates = updateProductionSchema.parse(req.body);

      if (updates.batchCode && updates.batchCode !== batch.batchCode) {
        const duplicate = await Production.findOne({
          batchCode: updates.batchCode,
          _id: { $ne: batch._id },
        });
        if (duplicate) {
          throw new AppError(409, 'A production batch with this batch code already exists');
        }
        batch.batchCode = updates.batchCode;
      }

      if (updates.fabricType !== undefined) batch.fabricType = updates.fabricType;
      if (updates.quantity !== undefined) batch.quantity = updates.quantity;
      if (updates.unit !== undefined) batch.unit = updates.unit;
      if (updates.productionDate !== undefined) batch.productionDate = updates.productionDate;
      if (updates.status !== undefined) batch.status = updates.status;
      if (updates.notes !== undefined) batch.notes = updates.notes;
      if (updates.targetGsm !== undefined) batch.targetGsm = updates.targetGsm;
      if (updates.targetGsmMin !== undefined) batch.targetGsmMin = updates.targetGsmMin;
      if (updates.targetGsmMax !== undefined) batch.targetGsmMax = updates.targetGsmMax;

      const gsmPairCheck = hasValidGsmPairState(batch.targetGsmMin, batch.targetGsmMax);
      if (!gsmPairCheck.ok) {
        throw new AppError(400, gsmPairCheck.message);
      }
      const nominalGsmCheck = hasValidNominalTargetGsm(
        batch.targetGsm,
        batch.targetGsmMin,
        batch.targetGsmMax
      );
      if (!nominalGsmCheck.ok) {
        throw new AppError(400, nominalGsmCheck.message);
      }

      const previousInspectorId = batch.assignedInspector
        ? batch.assignedInspector.toString()
        : null;
      if (updates.assignedInspector !== undefined) {
        batch.assignedInspector = await validateAssignedInspector(updates.assignedInspector);
      }
      const nextInspectorId = batch.assignedInspector
        ? batch.assignedInspector.toString()
        : null;

      if (updates.manager !== undefined && req.user.role === ROLES.ADMIN) {
        batch.manager = await resolveManagerId(req.user, updates.manager);
      }

      await batch.save();
      if (nextInspectorId && nextInspectorId !== previousInspectorId) {
        await createAssignmentAlert({ batch, assignedByUser: req.user });
      }
      const populated = await populateBatchQuery(Production.findById(batch._id));
      res.status(200).json({ batch: populated });
    })
  );

  router.patch(
    '/:id/status',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid batch identifier');
      }

      const batch = await Production.findById(req.params.id);
      if (!batch) {
        throw new AppError(404, 'Production batch not found');
      }

      assertBatchWriteAccess(batch, req.user);

      const { status } = updateProductionStatusSchema.parse(req.body);
      batch.status = status;
      await batch.save();

      const populated = await populateBatchQuery(Production.findById(batch._id));
      res.status(200).json({ batch: populated });
    })
  );

  return router;
}
