import { Router } from 'express';
import mongoose from 'mongoose';
import { YarnInspection, YARN_INSPECTION_RESULTS } from '../models/YarnInspection.js';
import { Production } from '../models/Production.js';
import { Inspection } from '../models/Inspection.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import {
  uploadMultipleImages,
  uploadOptionalSingleImage,
  uploadSingleImage,
} from '../middleware/uploadMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parseDateRangeFilter } from '../utils/accessScope.js';
import { createDefectAnalysisService } from '../services/defectAnalysisService.js';
import { buildIndividualYarnInspectionReport } from '../services/inspectionReportService.js';
import { generateInspectionPdfBuffer } from '../services/pdfReportService.js';
import {
  analyzeDefectsBodySchema,
  createYarnInspectionSchema,
  updateYarnInspectionSchema,
} from '../validators/yarnInspectionValidators.js';

function populateYarnQuery(query) {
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
    .populate('inspection', 'inspectionType result inspectionDate')
    .populate('inspector', 'name email role');
}

async function getAccessibleBatchForInspector(batchId, inspectorId) {
  const batch = await Production.findById(batchId);
  if (!batch) {
    throw new AppError(404, 'Production batch not found');
  }
  if (!batch.assignedInspector || !batch.assignedInspector.equals(inspectorId)) {
    throw new AppError(403, 'You can only log yarn inspections for batches assigned to you');
  }
  return batch;
}

async function validateParentInspection(inspectionId, batchId) {
  if (!inspectionId) return null;
  const parentInspection = await Inspection.findById(inspectionId);
  if (!parentInspection) {
    throw new AppError(404, 'Linked textile quality inspection not found');
  }
  if (!parentInspection.productionBatch.equals(batchId)) {
    throw new AppError(
      400,
      'Linked textile inspection must belong to the selected production batch'
    );
  }
  return parentInspection._id;
}

function assertYarnReadAccess(record, user) {
  if (user.role === ROLES.ADMIN) return;

  if (user.role === ROLES.PRODUCTION_MANAGER) {
    const batchManagerId = record.productionBatch?.manager?._id || record.productionBatch?.manager;
    if (batchManagerId && batchManagerId.equals(user._id)) return;
    throw new AppError(403, 'You can only view yarn inspections for your own production batches');
  }

  if (user.role === ROLES.PRODUCTION_INSPECTOR) {
    const ownerId = record.inspector?._id || record.inspector;
    const assignedId =
      record.productionBatch?.assignedInspector?._id ||
      record.productionBatch?.assignedInspector;
    if ((ownerId && ownerId.equals(user._id)) || (assignedId && assignedId.equals(user._id))) {
      return;
    }
    throw new AppError(403, 'You do not have permission to view this yarn inspection');
  }

  throw new AppError(403, 'You do not have permission to view this yarn inspection');
}

async function loadAuthorizedYarnReport(yarnId, user) {
  if (!mongoose.isValidObjectId(yarnId)) {
    throw new AppError(400, 'Invalid yarn inspection identifier');
  }

  const yarnInspection = await populateYarnQuery(YarnInspection.findById(yarnId));
  if (!yarnInspection) {
    throw new AppError(404, 'Yarn inspection record not found');
  }

  assertYarnReadAccess(yarnInspection, user);
  return buildIndividualYarnInspectionReport(yarnInspection);
}

/**
 * Create yarn inspection and Cloudinary image upload routes.
 */
export function createYarnInspectionRouter({
  config,
  cloudinaryService,
  defectAnalysisService = createDefectAnalysisService(config),
}) {
  const router = Router();
  router.use(authenticate(config));

  router.post(
    '/analyze-defects',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    uploadOptionalSingleImage,
    asyncHandler(async (req, res) => {
      const payload = analyzeDefectsBodySchema.parse(req.body || {});

      if (!req.file && !payload.imageUrl) {
        throw new AppError(
          400,
          'Upload an inspection photo or provide a Cloudinary image URL to analyze defects'
        );
      }

      if (payload.productionBatch) {
        await getAccessibleBatchForInspector(payload.productionBatch, req.user._id);
      }

      let contextLot = payload.yarnLot;
      let contextNotes = payload.defectNotes;

      if (payload.yarnInspectionId) {
        const record = await YarnInspection.findById(payload.yarnInspectionId);
        if (!record) {
          throw new AppError(404, 'Yarn inspection record not found');
        }
        if (!record.inspector.equals(req.user._id)) {
          throw new AppError(403, 'You can only run AI analysis on your own yarn inspection records');
        }
        if (!req.file && payload.imageUrl) {
          const allowedUrls = new Set([
            ...(record.images || []).map((img) => img.imageUrl),
            ...(record.imageUrl ? [record.imageUrl] : []),
          ]);
          if (!allowedUrls.has(payload.imageUrl)) {
            throw new AppError(400, 'Provided image URL does not belong to this yarn inspection record');
          }
        }
        contextLot = contextLot || record.yarnLot || '';
        contextNotes = contextNotes || record.defectNotes || '';
      }

      const analysis = await defectAnalysisService.analyzeDefect({
        buffer: req.file?.buffer,
        mimeType: req.file?.normalizedMimeType || req.file?.mimetype,
        imageUrl: req.file ? undefined : payload.imageUrl,
        yarnLot: contextLot,
        defectNotes: contextNotes,
      });

      res.status(200).json({ analysis });
    })
  );

  router.post(
    '/upload-image',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    uploadSingleImage,
    asyncHandler(async (req, res) => {
      const uploaded = await cloudinaryService.uploadYarnImage(req.file.buffer);
      res.status(201).json({
        imageUrl: uploaded.imageUrl,
        imagePublicId: uploaded.imagePublicId,
      });
    })
  );

  router.post(
    '/upload-images',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    uploadMultipleImages,
    asyncHandler(async (req, res) => {
      const uploadedImages = [];
      try {
        for (const file of req.files) {
          const uploaded = await cloudinaryService.uploadYarnImage(file.buffer);
          uploadedImages.push(uploaded);
        }
      } catch (err) {
        await Promise.all(
          uploadedImages.map((img) => cloudinaryService.deleteYarnImage(img.imagePublicId))
        );
        throw err;
      }

      res.status(201).json({ images: uploadedImages });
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
            return res.status(200).json({ yarnInspections: [] });
          }
          filter.productionBatch = batchObjectId;
        } else if (req.user.role === ROLES.PRODUCTION_INSPECTOR) {
          filter.$and = [{ $or: filter.$or }, { productionBatch: batchObjectId }];
          delete filter.$or;
        } else {
          filter.productionBatch = batchObjectId;
        }
      }

      if (typeof req.query.inspectionId === 'string' && req.query.inspectionId.trim()) {
        const inspectionId = req.query.inspectionId.trim();
        if (!mongoose.isValidObjectId(inspectionId)) {
          throw new AppError(400, 'Invalid inspection identifier filter');
        }
        filter.inspection = new mongoose.Types.ObjectId(inspectionId);
      }

      if (typeof req.query.result === 'string' && req.query.result.trim()) {
        const result = req.query.result.trim();
        if (!YARN_INSPECTION_RESULTS.includes(result)) {
          throw new AppError(400, 'Invalid result filter');
        }
        filter.result = result;
      }

      const dateRange = parseDateRangeFilter(req.query.dateFrom, req.query.dateTo);
      if (dateRange) {
        filter.inspectionDate = dateRange;
      }

      const yarnInspections = await populateYarnQuery(
        YarnInspection.find(filter).sort({ inspectionDate: -1, createdAt: -1 })
      );

      res.status(200).json({ yarnInspections });
    })
  );

  router.get(
    '/:id',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid yarn inspection identifier');
      }

      const yarnInspection = await populateYarnQuery(YarnInspection.findById(req.params.id));
      if (!yarnInspection) {
        throw new AppError(404, 'Yarn inspection record not found');
      }

      assertYarnReadAccess(yarnInspection, req.user);
      res.status(200).json({ yarnInspection });
    })
  );

  router.get(
    '/:id/report',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const report = await loadAuthorizedYarnReport(req.params.id, req.user);
      res.status(200).json({ report });
    })
  );

  router.get(
    '/:id/report.pdf',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const report = await loadAuthorizedYarnReport(req.params.id, req.user);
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
      const payload = createYarnInspectionSchema.parse(req.body);
      await getAccessibleBatchForInspector(payload.productionBatch, req.user._id);
      const linkedInspectionId = await validateParentInspection(
        payload.inspection,
        payload.productionBatch
      );

      const created = await YarnInspection.create({
        productionBatch: payload.productionBatch,
        inspection: linkedInspectionId,
        inspector: req.user._id,
        inspectionDate: payload.inspectionDate,
        yarnLot: payload.yarnLot,
        yarnCountNe: payload.yarnCountNe ?? null,
        tensileStrengthCn: payload.tensileStrengthCn ?? null,
        evennessPercent: payload.evennessPercent ?? null,
        result: payload.result,
        defectCount: payload.defectCount ?? 0,
        defectNotes: payload.defectNotes,
        images: payload.images,
        imageUrl: payload.imageUrl,
        imagePublicId: payload.imagePublicId,
        aiAnalysis: payload.aiAnalysis ?? null,
      });

      const yarnInspection = await populateYarnQuery(YarnInspection.findById(created._id));
      res.status(201).json({ yarnInspection });
    })
  );

  router.patch(
    '/:id',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid yarn inspection identifier');
      }

      const existing = await YarnInspection.findById(req.params.id);
      if (!existing) {
        throw new AppError(404, 'Yarn inspection record not found');
      }
      if (!existing.inspector.equals(req.user._id)) {
        throw new AppError(403, 'You can only edit your own yarn inspection records');
      }

      const updates = updateYarnInspectionSchema.parse(req.body);
      const targetBatchId = updates.productionBatch || existing.productionBatch.toString();
      await getAccessibleBatchForInspector(targetBatchId, req.user._id);

      if (updates.inspection !== undefined) {
        existing.inspection = await validateParentInspection(updates.inspection, targetBatchId);
      } else if (existing.inspection && updates.productionBatch) {
        await validateParentInspection(existing.inspection, targetBatchId);
      }

      const existingImages =
        Array.isArray(existing.images) && existing.images.length > 0
          ? existing.images
          : existing.imageUrl
            ? [{ imageUrl: existing.imageUrl, imagePublicId: existing.imagePublicId }]
            : [];
      const oldPublicIds = existingImages.map((img) => img.imagePublicId).filter(Boolean);

      if (updates.productionBatch !== undefined) existing.productionBatch = updates.productionBatch;
      if (updates.inspectionDate !== undefined) existing.inspectionDate = updates.inspectionDate;
      if (updates.yarnLot !== undefined) existing.yarnLot = updates.yarnLot;
      if (updates.yarnCountNe !== undefined) existing.yarnCountNe = updates.yarnCountNe;
      if (updates.tensileStrengthCn !== undefined) {
        existing.tensileStrengthCn = updates.tensileStrengthCn;
      }
      if (updates.evennessPercent !== undefined) existing.evennessPercent = updates.evennessPercent;
      if (updates.result !== undefined) existing.result = updates.result;
      if (updates.defectCount !== undefined) existing.defectCount = updates.defectCount;
      if (updates.defectNotes !== undefined) existing.defectNotes = updates.defectNotes;
      if (updates.aiAnalysis !== undefined) existing.aiAnalysis = updates.aiAnalysis;

      if (updates.images !== undefined) {
        existing.images = updates.images;
        existing.imageUrl = updates.images[0]?.imageUrl ?? null;
        existing.imagePublicId = updates.images[0]?.imagePublicId ?? null;
      } else if (updates.imageUrl !== undefined) {
        const nextImg = {
          imageUrl: updates.imageUrl,
          imagePublicId: updates.imagePublicId ?? null,
        };
        existing.images = [nextImg];
        existing.imageUrl = nextImg.imageUrl;
        existing.imagePublicId = nextImg.imagePublicId;
      }

      await existing.save();

      const currentPublicIds = new Set(
        (existing.images || []).map((img) => img.imagePublicId).filter(Boolean)
      );
      const removedPublicIds = oldPublicIds.filter((id) => !currentPublicIds.has(id));
      await Promise.all(
        removedPublicIds.map((id) => cloudinaryService.deleteYarnImage(id))
      );

      const yarnInspection = await populateYarnQuery(YarnInspection.findById(existing._id));
      res.status(200).json({ yarnInspection });
    })
  );

  router.delete(
    '/:id',
    authorize(ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid yarn inspection identifier');
      }

      const existing = await YarnInspection.findById(req.params.id);
      if (!existing) {
        throw new AppError(404, 'Yarn inspection record not found');
      }
      if (!existing.inspector.equals(req.user._id)) {
        throw new AppError(403, 'You can only delete your own yarn inspection records');
      }

      const publicIdsToDelete = Array.from(
        new Set([
          ...(existing.images || []).map((img) => img.imagePublicId).filter(Boolean),
          ...(existing.imagePublicId ? [existing.imagePublicId] : []),
        ])
      );
      await existing.deleteOne();
      await Promise.all(
        publicIdsToDelete.map((id) => cloudinaryService.deleteYarnImage(id))
      );

      res.status(200).json({ message: 'Yarn inspection deleted successfully' });
    })
  );

  return router;
}
