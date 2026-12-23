import mongoose from 'mongoose';
import { Production } from '../models/Production.js';
import { INSPECTION_RESULTS } from '../models/Inspection.js';
import { YARN_INSPECTION_RESULTS } from '../models/YarnInspection.js';
import { ROLES } from '../constants/roles.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  computeInspectionDefectCounts,
  formatOfficialResultBadge,
  normalizeGsmUnit,
} from '../services/reportHelpers.js';

export const COMBINED_RESULTS = Object.freeze([
  ...new Set([...INSPECTION_RESULTS, ...YARN_INSPECTION_RESULTS]),
]);

export const RECORD_KINDS = Object.freeze(['all', 'fabric', 'yarn']);

/**
 * Parse and validate optional dateFrom/dateTo query strings into a MongoDB range filter.
 */
export function parseDateRangeFilter(dateFromInput, dateToInput) {
  const dateFromRaw = typeof dateFromInput === 'string' ? dateFromInput.trim() : '';
  const dateToRaw = typeof dateToInput === 'string' ? dateToInput.trim() : '';
  if (!dateFromRaw && !dateToRaw) return null;

  const dateRange = {};
  if (dateFromRaw) {
    const fromDate = new Date(dateFromRaw);
    if (Number.isNaN(fromDate.getTime())) {
      throw new AppError(400, 'Invalid dateFrom filter');
    }
    dateRange.$gte = fromDate;
  }
  if (dateToRaw) {
    const toDate = new Date(dateToRaw);
    if (Number.isNaN(toDate.getTime())) {
      throw new AppError(400, 'Invalid dateTo filter');
    }
    toDate.setUTCHours(23, 59, 59, 999);
    dateRange.$lte = toDate;
  }
  if (dateRange.$gte && dateRange.$lte && dateRange.$gte > dateRange.$lte) {
    throw new AppError(400, 'dateFrom cannot be after dateTo');
  }
  return dateRange;
}

/**
 * Resolve accessible batch IDs and query filter for inspection-like collections.
 */
export async function getScopedInspectionQuery(user) {
  if (user.role === ROLES.ADMIN) {
    return {
      batchFilter: {},
      recordFilter: {},
      accessibleBatchIds: null,
    };
  }

  if (user.role === ROLES.PRODUCTION_MANAGER) {
    const batchIds = await Production.find({ manager: user._id }).distinct('_id');
    return {
      batchFilter: { manager: user._id },
      recordFilter: { productionBatch: { $in: batchIds } },
      accessibleBatchIds: batchIds.map((id) => id.toString()),
    };
  }

  if (user.role === ROLES.PRODUCTION_INSPECTOR) {
    const assignedBatchIds = await Production.find({
      assignedInspector: user._id,
    }).distinct('_id');
    return {
      batchFilter: { assignedInspector: user._id },
      recordFilter: {
        $or: [
          { inspector: user._id },
          { productionBatch: { $in: assignedBatchIds } },
        ],
      },
      accessibleBatchIds: assignedBatchIds.map((id) => id.toString()),
    };
  }

  throw new AppError(403, 'Role is not permitted to access inspection records');
}

/**
 * Validate and normalize combined history/report filters without leaking unauthorized data.
 */
export function parseReportFilters(query, scope) {
  const kind = typeof query.kind === 'string' && query.kind.trim() ? query.kind.trim() : 'all';
  if (!RECORD_KINDS.includes(kind)) {
    throw new AppError(400, 'Invalid record kind filter; use all, fabric, or yarn');
  }

  const statusRaw =
    typeof query.status === 'string' && query.status.trim()
      ? query.status.trim()
      : typeof query.result === 'string' && query.result.trim()
        ? query.result.trim()
        : '';

  if (statusRaw && !COMBINED_RESULTS.includes(statusRaw)) {
    throw new AppError(400, 'Invalid status filter');
  }

  let batchId = '';
  let emptyDueToBatchScope = false;
  if (typeof query.batchId === 'string' && query.batchId.trim()) {
    batchId = query.batchId.trim();
    if (!mongoose.isValidObjectId(batchId)) {
      throw new AppError(400, 'Invalid batch identifier filter');
    }
    if (scope.accessibleBatchIds && !scope.accessibleBatchIds.includes(batchId)) {
      // For managers, filtering by another manager's batch yields empty results, never data leaks.
      // For inspectors, still allow own inspections on previously assigned batches via $and below.
      if (Object.prototype.hasOwnProperty.call(scope.recordFilter, 'productionBatch')) {
        emptyDueToBatchScope = true;
      }
    }
  }

  const dateRange = parseDateRangeFilter(query.dateFrom, query.dateTo);

  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';

  const buildCollectionFilter = () => {
    const clauses = [];
    if (Object.keys(scope.recordFilter).length > 0) {
      clauses.push(scope.recordFilter);
    }
    if (batchId) {
      clauses.push({ productionBatch: new mongoose.Types.ObjectId(batchId) });
    }
    if (statusRaw) {
      clauses.push({ result: statusRaw });
    }
    if (dateRange) {
      clauses.push({ inspectionDate: dateRange });
    }

    if (clauses.length === 0) return {};
    if (clauses.length === 1) return clauses[0];
    return { $and: clauses };
  };

  return {
    kind,
    status: statusRaw,
    batchId,
    search,
    emptyDueToBatchScope,
    buildCollectionFilter,
  };
}

/**
 * Normalize a textile or yarn inspection document into a unified history/report row.
 */
export function normalizeInspectionRecord(doc, kind) {
  const isFabric = kind === 'fabric';
  const batch = doc.productionBatch
    ? {
        _id: doc.productionBatch._id.toString(),
        batchCode: doc.productionBatch.batchCode,
        fabricType: doc.productionBatch.fabricType,
      }
    : null;

  const inspector = doc.inspector
    ? {
        _id: doc.inspector._id.toString(),
        name: doc.inspector.name,
      }
    : null;

  const defectSummary = computeInspectionDefectCounts(doc, kind);
  const officialBadge = formatOfficialResultBadge(doc.result);

  const metricParts = [];
  if (isFabric) {
    if (doc.measuredGsm !== null && doc.measuredGsm !== undefined) {
      metricParts.push(`${doc.measuredGsm} ${normalizeGsmUnit(doc.gsmUnit)}`);
    }
    if (doc.shrinkagePercent !== null && doc.shrinkagePercent !== undefined) {
      metricParts.push(`${doc.shrinkagePercent}% shrink`);
    }
    metricParts.push(`${defectSummary.confirmedDefectCount} defects`);
  } else {
    if (doc.yarnCountNe !== null && doc.yarnCountNe !== undefined) {
      metricParts.push(`${doc.yarnCountNe} Ne`);
    }
    if (doc.tensileStrengthCn !== null && doc.tensileStrengthCn !== undefined) {
      metricParts.push(`${doc.tensileStrengthCn} cN`);
    }
    if (doc.evennessPercent !== null && doc.evennessPercent !== undefined) {
      metricParts.push(`${doc.evennessPercent}% U`);
    }
    if (defectSummary.confirmedDefectCount > 0) {
      metricParts.push(`${defectSummary.confirmedDefectCount} defects`);
    }
  }

  return {
    _id: doc._id.toString(),
    kind,
    detailPath: isFabric ? `/inspections/${doc._id}` : `/yarn-inspections/${doc._id}`,
    reportPath: isFabric ? `/inspections/${doc._id}/report` : `/yarn-inspections/${doc._id}/report`,
    inspectionDate: doc.inspectionDate,
    createdAt: doc.createdAt,
    batch,
    inspector,
    summaryLabel: isFabric ? doc.inspectionType.replace(/_/g, ' ') : doc.yarnLot,
    result: doc.result,
    officialResultCode: officialBadge.code,
    officialResultLabel: officialBadge.label,
    defectCount: defectSummary.confirmedDefectCount,
    metricsSummary: metricParts.join(' · ') || '—',
    notes: isFabric ? doc.defectDetails || doc.notes || '' : doc.defectNotes || '',
    imageUrl: doc.imageUrl || null,
  };
}

/**
 * Fetch combined, normalized, sorted inspection records within user scope and filters.
 */
export async function queryScopedHistoryAndReport({
  InspectionModel,
  YarnInspectionModel,
  user,
  query,
}) {
  const scope = await getScopedInspectionQuery(user);
  const filters = parseReportFilters(query, scope);

  if (filters.emptyDueToBatchScope) {
    return [];
  }

  const collectionFilter = filters.buildCollectionFilter();
  const populateBatch = { path: 'productionBatch', select: 'batchCode fabricType' };
  const populateInspector = { path: 'inspector', select: 'name email' };

  const [fabricDocs, yarnDocs] = await Promise.all([
    filters.kind === 'yarn'
      ? Promise.resolve([])
      : InspectionModel.find(collectionFilter)
          .populate(populateBatch)
          .populate(populateInspector)
          .sort({ inspectionDate: -1, createdAt: -1 }),
    filters.kind === 'fabric'
      ? Promise.resolve([])
      : YarnInspectionModel.find(collectionFilter)
          .populate(populateBatch)
          .populate(populateInspector)
          .sort({ inspectionDate: -1, createdAt: -1 }),
  ]);

  let combined = [
    ...fabricDocs.map((doc) => normalizeInspectionRecord(doc, 'fabric')),
    ...yarnDocs.map((doc) => normalizeInspectionRecord(doc, 'yarn')),
  ];

  if (filters.search) {
    combined = combined.filter((item) => {
      const haystack = [
        item.batch?.batchCode,
        item.batch?.fabricType,
        item.summaryLabel,
        item.notes,
        item.inspector?.name,
        item.result,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(filters.search);
    });
  }

  combined.sort((a, b) => {
    const dateDiff = new Date(b.inspectionDate).getTime() - new Date(a.inspectionDate).getTime();
    if (dateDiff !== 0) return dateDiff;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return combined;
}
