import { Router } from 'express';
import { Inspection } from '../models/Inspection.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { queryScopedHistoryAndReport } from '../utils/accessScope.js';

function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  // Prevent CSV/spreadsheet formula injection on user-supplied text
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function formatIsoDateOnly(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

/**
 * Create combined inspection history router.
 */
export function createHistoryRouter({ config }) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const items = await queryScopedHistoryAndReport({
        InspectionModel: Inspection,
        YarnInspectionModel: YarnInspection,
        user: req.user,
        query: req.query,
      });

      res.status(200).json({ items, total: items.length });
    })
  );

  return router;
}

/**
 * Create simple report summary and CSV download routes.
 */
export function createReportRouter({ config }) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/summary',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const records = await queryScopedHistoryAndReport({
        InspectionModel: Inspection,
        YarnInspectionModel: YarnInspection,
        user: req.user,
        query: req.query,
      });

      let fabricCount = 0;
      let yarnCount = 0;
      let passedCount = 0;
      let failedCount = 0;
      let pendingCount = 0;
      let conditionalOrRecheckCount = 0;

      const statusCounts = {};
      const batchMap = new Map();

      for (const rec of records) {
        if (rec.kind === 'fabric') fabricCount += 1;
        else yarnCount += 1;

        statusCounts[rec.result] = (statusCounts[rec.result] || 0) + 1;

        if (rec.result === 'passed') passedCount += 1;
        else if (rec.result === 'failed') failedCount += 1;
        else if (rec.result === 'pending') pendingCount += 1;
        else conditionalOrRecheckCount += 1;

        const bKey = rec.batch?._id || 'unlinked';
        if (!batchMap.has(bKey)) {
          batchMap.set(bKey, {
            batchId: rec.batch?._id || null,
            batchCode: rec.batch?.batchCode || 'Unknown',
            fabricType: rec.batch?.fabricType || '—',
            total: 0,
            passed: 0,
            failed: 0,
            pending: 0,
          });
        }
        const entry = batchMap.get(bKey);
        entry.total += 1;
        if (rec.result === 'passed') entry.passed += 1;
        else if (rec.result === 'failed') entry.failed += 1;
        else if (rec.result === 'pending') entry.pending += 1;
      }

      const completedCount = passedCount + failedCount + conditionalOrRecheckCount;
      const passRatePercent =
        completedCount > 0 ? Math.round((passedCount / completedCount) * 100) : 0;

      const byStatus = Object.entries(statusCounts).map(([status, count]) => ({
        status,
        count,
      }));
      const byBatch = Array.from(batchMap.values());

      res.status(200).json({
        summary: {
          totalRecords: records.length,
          fabricCount,
          yarnCount,
          passedCount,
          failedCount,
          pendingCount,
          conditionalOrRecheckCount,
          passRatePercent,
        },
        byStatus,
        byBatch,
        records,
      });
    })
  );

  router.get(
    '/export.csv',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const records = await queryScopedHistoryAndReport({
        InspectionModel: Inspection,
        YarnInspectionModel: YarnInspection,
        user: req.user,
        query: req.query,
      });

      const headers = [
        'Kind',
        'Inspection Date',
        'Batch Code',
        'Fabric Type',
        'Inspection Type / Yarn Lot',
        'Result',
        'Inspector',
        'Key Metrics',
        'Notes',
      ];

      const rows = [
        headers.map(escapeCsvCell).join(','),
        ...records.map((rec) =>
          [
            rec.kind === 'fabric' ? 'Fabric' : 'Yarn',
            formatIsoDateOnly(rec.inspectionDate),
            rec.batch?.batchCode || '',
            rec.batch?.fabricType || '',
            rec.summaryLabel,
            rec.result,
            rec.inspector?.name || '',
            rec.metricsSummary,
            rec.notes,
          ]
            .map(escapeCsvCell)
            .join(',')
        ),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="textile-inspection-report.csv"');
      res.status(200).send(rows.join('\n'));
    })
  );

  return router;
}
