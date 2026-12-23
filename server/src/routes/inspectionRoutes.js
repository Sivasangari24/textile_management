import { Router } from 'express';
import mongoose from 'mongoose';
import {
  Inspection,
  INSPECTION_RESULTS,
  INSPECTION_TYPES,
} from '../models/Inspection.js';
import { Production } from '../models/Production.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { uploadOptionalSingleImage, uploadSingleImage } from '../middleware/uploadMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parseDateRangeFilter } from '../utils/accessScope.js';
import { createCloudinaryService } from '../services/cloudinaryService.js';
import { createDefectAnalysisService } from '../services/defectAnalysisService.js';
import { buildIndividualInspectionReport } from '../services/inspectionReportService.js';
import { generateInspectionPdfBuffer } from '../services/pdfReportService.js';
import { hasValidGsmPairState } from '../validators/metricSchemas.js';
import {
  analyzeInspectionImageBodySchema,
  createInspectionSchema,
  updateInspectionSchema,
} from '../validators/inspectionValidators.js';

function populateInspectionQuery(query) {
  return query
    .populate({
      path: 'productionBatch',
      select:
        'batchCode fabricType quantity unit status productionDate targetGsm targetGsmMin targetGsmMax manager assignedInspector',
      populate: [
        { path: 'manager', select: 'name email role' },
        { path: 'assignedInspector', select: 'name email role' },
      ],
    })
    .populate('inspector', 'name email role');
}

async function loadAuthorizedInspectionReport(inspectionId, user) {
  if (!mongoose.isValidObjectId(inspectionId)) {
    throw new AppError(400, 'Invalid inspection identifier');
  }

  const inspection = await populateInspectionQuery(Inspection.findById(inspectionId));
  if (!inspection) {
    throw new AppError(404, 'Inspection record not found');
  }

  assertInspectionReadAccess(inspection, user);

  const linkedYarns = await YarnInspection.find({ inspection: inspection._id })
    .select('yarnLot imageUrl imagePublicId images')
    .sort({ inspectionDate: -1, createdAt: -1 });

  return buildIndividualInspectionReport(inspection, linkedYarns);
}

async function getAccessibleBatchForInspector(batchId, inspectorId) {
  const batch = await Production.findById(batchId);
  if (!batch) {
    throw new AppError(404, 'Production batch not found');
  }
  if (!batch.assignedInspector || !batch.assignedInspector.equals(inspectorId)) {
    throw new AppError(403, 'You can only inspect production batches assigned to you');
  }
  return batch;
}

function assertInspectionReadAccess(inspection, user) {
  if (user.role === ROLES.ADMIN) return;

  if (user.role === ROLES.PRODUCTION_MANAGER) {
    const batchManagerId = inspection.productionBatch?.manager?._id || inspection.productionBatch?.manager;
    if (batchManagerId && batchManagerId.equals(user._id)) return;
    throw new AppError(403, 'You can only view inspections for your own production batches');
  }

  if (user.role === ROLES.PRODUCTION_INSPECTOR) {
    const ownerId = inspection.inspector?._id || inspection.inspector;
    const assignedId =
      inspection.productionBatch?.assignedInspector?._id ||
      inspection.productionBatch?.assignedInspector;
    if ((ownerId && ownerId.equals(user._id)) || (assignedId && assignedId.equals(user._id))) {
      return;
    }
    throw new AppError(403, 'You do not have permission to view this inspection');
  }

  throw new AppError(403, 'You do not have permission to view this inspection');
}

/**
 * Create textile quality inspection routes protected by JWT, roles, and batch ownership/assignment.
 */
export function createInspectionRouter({
  config,
  cloudinaryService = createCloudinaryService(config),
  defectAnalysisService = createDefectAnalysisService(config),
}) {
  const router = Router();
  router.use(authenticate(config));

  router.post(
    '/upload-image',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    uploadSingleImage,
    asyncHandler(async (req, res) => {
      const uploadFn = cloudinaryService.uploadInspectionImage || cloudinaryService.uploadYarnImage;
      const uploaded = await uploadFn.call(cloudinaryService, req.file.buffer);
      res.status(201).json({
        imageUrl: uploaded.imageUrl,
        imagePublicId: uploaded.imagePublicId,
      });
    })
  );

  router.post(
    '/analyze-image',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    uploadOptionalSingleImage,
    asyncHandler(async (req, res) => {
      const payload = analyzeInspectionImageBodySchema.parse(req.body || {});

      if (!req.file && !payload.imageUrl) {
        throw new AppError(
          400,
          'Upload a photo or provide a confirmed Cloudinary image URL to run inspection analysis'
        );
      }

      if (payload.productionBatch) {
        await getAccessibleBatchForInspector(payload.productionBatch, req.user._id);
      }

      let contextType = payload.inspectionType || '';
      let contextDetails = payload.defectDetails || '';
      let contextNotes = payload.notes || '';

      if (payload.inspectionId) {
        const record = await Inspection.findById(payload.inspectionId);
        if (!record) {
          throw new AppError(404, 'Inspection record not found');
        }
        if (!record.inspector.equals(req.user._id)) {
          throw new AppError(403, 'You can only analyze photos on your own inspection records');
        }
        if (!req.file && payload.imageUrl && record.imageUrl && payload.imageUrl !== record.imageUrl) {
          throw new AppError(400, 'Provided image URL does not match this inspection record');
        }
        contextType = contextType || record.inspectionType || '';
        contextDetails = contextDetails || record.defectDetails || '';
        contextNotes = contextNotes || record.notes || '';
      }

      // Reuse already-saved completed analysis for identical image URL/publicId unless retrying
      if (!req.file && !payload.retry && (payload.imagePublicId || payload.imageUrl)) {
        const matchConditions = [];
        if (payload.imagePublicId) matchConditions.push({ imagePublicId: payload.imagePublicId });
        if (payload.imageUrl) matchConditions.push({ imageUrl: payload.imageUrl });

        if (matchConditions.length > 0) {
          const existingSaved = await Inspection.findOne({
            $or: matchConditions,
            'aiInspection.status': 'complete',
          })
            .select('aiInspection')
            .sort({ updatedAt: -1 });

          if (existingSaved?.aiInspection?.status === 'complete') {
            return res.status(200).json({
              analysis: {
                ...existingSaved.aiInspection.toObject(),
                reusedExisting: true,
              },
            });
          }
        }
      }

      const analysis = await defectAnalysisService.analyzeDefect({
        buffer: req.file?.buffer,
        mimeType: req.file?.normalizedMimeType || req.file?.mimetype,
        imageUrl: req.file ? undefined : payload.imageUrl,
        imagePublicId: payload.imagePublicId || null,
        inspectionType: contextType,
        defectDetails: contextDetails,
        defectNotes: contextNotes,
        retry: payload.retry,
      });

      return res.status(200).json({ analysis });
    })
  );

  router.get(
    '/',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const filter = {};

      if (req.user.role === ROLES.PRODUCTION_MANAGER) {
        const managerBatchIds = await Production.find({ manager: req.user._id }).distinct('_id');
        filter.productionBatch = { $in: managerBatchIds };
      } else if (req.user.role === ROLES.PRODUCTION_INSPECTOR) {
        const assignedBatchIds = await Production.find({
          assignedInspector: req.user._id,
        }).distinct('_id');
        filter.$or = [
          { inspector: req.user._id },
          { productionBatch: { $in: assignedBatchIds } },
        ];
      }

      if (typeof req.query.batchId === 'string' && req.query.batchId.trim()) {
        const batchId = req.query.batchId.trim();
        if (!mongoose.isValidObjectId(batchId)) {
          throw new AppError(400, 'Invalid batch identifier filter');
        }
        const batchObjectId = new mongoose.Types.ObjectId(batchId);
        if (req.user.role === ROLES.PRODUCTION_MANAGER) {
          const allowedIds = filter.productionBatch.$in.map((id) => id.toString());
          if (!allowedIds.includes(batchId)) {
            return res.status(200).json({ inspections: [] });
          }
          filter.productionBatch = batchObjectId;
        } else if (req.user.role === ROLES.PRODUCTION_INSPECTOR) {
          filter.$and = [{ $or: filter.$or }, { productionBatch: batchObjectId }];
          delete filter.$or;
        } else {
          filter.productionBatch = batchObjectId;
        }
      }

      if (typeof req.query.result === 'string' && req.query.result.trim()) {
        const result = req.query.result.trim();
        if (!INSPECTION_RESULTS.includes(result)) {
          throw new AppError(400, 'Invalid result filter');
        }
        filter.result = result;
      }

      if (typeof req.query.inspectionType === 'string' && req.query.inspectionType.trim()) {
        const inspectionType = req.query.inspectionType.trim();
        if (!INSPECTION_TYPES.includes(inspectionType)) {
          throw new AppError(400, 'Invalid inspection type filter');
        }
        filter.inspectionType = inspectionType;
      }

      const dateRange = parseDateRangeFilter(req.query.dateFrom, req.query.dateTo);
      if (dateRange) {
        filter.inspectionDate = dateRange;
      }

      const inspections = await populateInspectionQuery(
        Inspection.find(filter).sort({ inspectionDate: -1, createdAt: -1 })
      );

      res.status(200).json({ inspections });
    })
  );

  router.get(
    '/:id',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid inspection identifier');
      }

      const inspection = await populateInspectionQuery(Inspection.findById(req.params.id));
      if (!inspection) {
        throw new AppError(404, 'Inspection record not found');
      }

      assertInspectionReadAccess(inspection, req.user);
      res.status(200).json({ inspection });
    })
  );

  router.get(
    '/:id/report',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const report = await loadAuthorizedInspectionReport(req.params.id, req.user);
      res.status(200).json({ report });
    })
  );

  router.get(
    '/:id/report.pdf',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const report = await loadAuthorizedInspectionReport(req.params.id, req.user);
      const pdfBuffer = await generateInspectionPdfBuffer(report);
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
    authorize(ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const payload = createInspectionSchema.parse(req.body);
      await getAccessibleBatchForInspector(payload.productionBatch, req.user._id);

      const created = await Inspection.create({
        productionBatch: payload.productionBatch,
        inspector: req.user._id,
        inspectionDate: payload.inspectionDate,
        inspectionType: payload.inspectionType,
        result: payload.result,
        measuredGsm: payload.measuredGsm ?? null,
        gsmUnit: payload.gsmUnit || 'g/m²',
        targetGsmMin: payload.targetGsmMin ?? null,
        targetGsmMax: payload.targetGsmMax ?? null,
        shrinkagePercent: payload.shrinkagePercent ?? null,
        defectCount: payload.defectCount,
        defectDetails: payload.defectDetails,
        notes: payload.notes,
        imageUrl: payload.imageUrl ?? null,
        imagePublicId: payload.imagePublicId ?? null,
        aiInspection: payload.aiInspection ?? null,
      });

      const inspection = await populateInspectionQuery(Inspection.findById(created._id));
      res.status(201).json({ inspection });
    })
  );

  router.patch(
    '/:id',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid inspection identifier');
      }

      const inspection = await Inspection.findById(req.params.id);
      if (!inspection) {
        throw new AppError(404, 'Inspection record not found');
      }

      if (!inspection.inspector.equals(req.user._id)) {
        throw new AppError(403, 'You can only edit your own inspection records');
      }

      const updates = updateInspectionSchema.parse(req.body);

      const targetBatchId = updates.productionBatch || inspection.productionBatch.toString();
      await getAccessibleBatchForInspector(targetBatchId, req.user._id);

      const oldPublicId = inspection.imagePublicId || null;

      if (updates.productionBatch !== undefined) inspection.productionBatch = updates.productionBatch;
      if (updates.inspectionDate !== undefined) inspection.inspectionDate = updates.inspectionDate;
      if (updates.inspectionType !== undefined) inspection.inspectionType = updates.inspectionType;
      if (updates.result !== undefined) inspection.result = updates.result;
      if (updates.measuredGsm !== undefined) inspection.measuredGsm = updates.measuredGsm;
      if (updates.gsmUnit !== undefined) inspection.gsmUnit = updates.gsmUnit;
      if (
        (inspection.gsmUnit || 'g/m²') !== 'oz/yd²' &&
        inspection.measuredGsm !== null &&
        inspection.measuredGsm !== undefined &&
        inspection.measuredGsm < 1
      ) {
        throw new AppError(400, 'Measured GSM must be between 1 and 2000');
      }
      if (updates.targetGsmMin !== undefined) inspection.targetGsmMin = updates.targetGsmMin;
      if (updates.targetGsmMax !== undefined) inspection.targetGsmMax = updates.targetGsmMax;
      const gsmPairCheck = hasValidGsmPairState(inspection.targetGsmMin, inspection.targetGsmMax);
      if (!gsmPairCheck.ok) {
        throw new AppError(400, gsmPairCheck.message);
      }
      if (updates.shrinkagePercent !== undefined) {
        inspection.shrinkagePercent = updates.shrinkagePercent;
      }
      if (updates.defectCount !== undefined) inspection.defectCount = updates.defectCount;
      if (updates.defectDetails !== undefined) inspection.defectDetails = updates.defectDetails;
      if (updates.notes !== undefined) inspection.notes = updates.notes;
      if (updates.imageUrl !== undefined) {
        inspection.imageUrl = updates.imageUrl;
        if (updates.imageUrl === null) {
          inspection.imagePublicId = null;
        }
      }
      if (updates.imagePublicId !== undefined && updates.imageUrl !== null) {
        inspection.imagePublicId = updates.imagePublicId;
      }
      if (updates.aiInspection !== undefined) {
        inspection.aiInspection = updates.aiInspection;
      } else if (updates.imageUrl === null) {
        inspection.aiInspection = null;
      }

      await inspection.save();

      if (oldPublicId && oldPublicId !== inspection.imagePublicId) {
        const deleteFn = cloudinaryService.deleteImage || cloudinaryService.deleteYarnImage;
        if (typeof deleteFn === 'function') {
          await deleteFn.call(cloudinaryService, oldPublicId);
        }
      }

      const populated = await populateInspectionQuery(Inspection.findById(inspection._id));
      res.status(200).json({ inspection: populated });
    })
  );

  return router;
}
