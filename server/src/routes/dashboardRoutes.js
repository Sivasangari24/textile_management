import { Router } from 'express';
import { Production } from '../models/Production.js';
import { Inspection } from '../models/Inspection.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { User } from '../models/User.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getScopedInspectionQuery, normalizeInspectionRecord } from '../utils/accessScope.js';

function summarizeStatusCounts(docs, targetMap) {
  for (const doc of docs) {
    targetMap[doc._id] = doc.count;
  }
}

/**
 * Create role-aware dashboard summary router.
 */
export function createDashboardRouter({ config }) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const scope = await getScopedInspectionQuery(req.user);

      const [
        batchStatusAgg,
        fabricStatusAgg,
        yarnStatusAgg,
        recentBatches,
        recentFabric,
        recentYarn,
      ] = await Promise.all([
        Production.aggregate([
          { $match: scope.batchFilter },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        Inspection.aggregate([
          { $match: scope.recordFilter },
          { $group: { _id: '$result', count: { $sum: 1 } } },
        ]),
        YarnInspection.aggregate([
          { $match: scope.recordFilter },
          { $group: { _id: '$result', count: { $sum: 1 } } },
        ]),
        Production.find(scope.batchFilter)
          .populate('manager', 'name email')
          .populate('assignedInspector', 'name email')
          .sort({ createdAt: -1 })
          .limit(5),
        Inspection.find(scope.recordFilter)
          .populate('productionBatch', 'batchCode fabricType')
          .populate('inspector', 'name email')
          .sort({ inspectionDate: -1, createdAt: -1 })
          .limit(5),
        YarnInspection.find(scope.recordFilter)
          .populate('productionBatch', 'batchCode fabricType')
          .populate('inspector', 'name email')
          .sort({ inspectionDate: -1, createdAt: -1 })
          .limit(5),
      ]);

      const batchStatusMap = {};
      summarizeStatusCounts(batchStatusAgg, batchStatusMap);
      const batchTotal = Object.values(batchStatusMap).reduce((sum, n) => sum + n, 0);

      const fabricStatusMap = {};
      summarizeStatusCounts(fabricStatusAgg, fabricStatusMap);
      const fabricTotal = Object.values(fabricStatusMap).reduce((sum, n) => sum + n, 0);

      const yarnStatusMap = {};
      summarizeStatusCounts(yarnStatusAgg, yarnStatusMap);
      const yarnTotal = Object.values(yarnStatusMap).reduce((sum, n) => sum + n, 0);

      const passed = (fabricStatusMap.passed || 0) + (yarnStatusMap.passed || 0);
      const failed = (fabricStatusMap.failed || 0) + (yarnStatusMap.failed || 0);
      const pending = (fabricStatusMap.pending || 0) + (yarnStatusMap.pending || 0);
      const conditionalOrRecheck =
        (fabricStatusMap.conditional_pass || 0) + (yarnStatusMap.recheck || 0);

      const recentInspections = [
        ...recentFabric.map((doc) => normalizeInspectionRecord(doc, 'fabric')),
        ...recentYarn.map((doc) => normalizeInspectionRecord(doc, 'yarn')),
      ]
        .sort((a, b) => {
          const dateDiff =
            new Date(b.inspectionDate).getTime() - new Date(a.inspectionDate).getTime();
          if (dateDiff !== 0) return dateDiff;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        })
        .slice(0, 6);

      const responsePayload = {
        role: req.user.role,
        counts: {
          batches: {
            total: batchTotal,
            planned: batchStatusMap.planned || 0,
            inProgress: batchStatusMap.in_progress || 0,
            readyForInspection: batchStatusMap.ready_for_inspection || 0,
            inspected: batchStatusMap.inspected || 0,
            onHold: batchStatusMap.on_hold || 0,
          },
          inspections: {
            total: fabricTotal + yarnTotal,
            fabricTotal,
            yarnTotal,
            passed,
            failed,
            pending,
            conditionalOrRecheck,
          },
        },
        recentBatches,
        recentInspections,
      };

      if (req.user.role === ROLES.ADMIN) {
        const [totalUsers, activeUsers, managers, inspectors] = await Promise.all([
          User.countDocuments(),
          User.countDocuments({ isActive: true }),
          User.countDocuments({ role: ROLES.PRODUCTION_MANAGER, isActive: true }),
          User.countDocuments({ role: ROLES.PRODUCTION_INSPECTOR, isActive: true }),
        ]);
        responsePayload.counts.users = {
          total: totalUsers,
          active: activeUsers,
          managers,
          inspectors,
        };
      }

      res.status(200).json(responsePayload);
    })
  );

  return router;
}
