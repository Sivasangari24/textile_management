import { AI_DEFECT_CATEGORY_LABELS } from './defectAnalysisService.js';
import {
  computeInspectionDefectCounts,
  evaluateGsmStatus,
  formatOfficialResultBadge,
  INSPECTION_TYPE_LABELS,
  resolveTargetGsmRange,
  sanitizeReportFilenamePart,
} from './reportHelpers.js';

function mapBatchSummary(batch) {
  if (!batch) return null;
  return {
    _id: batch._id?.toString(),
    batchCode: batch.batchCode,
    fabricType: batch.fabricType,
    quantity: batch.quantity,
    unit: batch.unit,
    productionDate: batch.productionDate,
    status: batch.status,
    targetGsm: batch.targetGsm ?? null,
    targetGsmMin: batch.targetGsmMin ?? null,
    targetGsmMax: batch.targetGsmMax ?? null,
    manager: batch.manager
      ? { name: batch.manager.name, email: batch.manager.email }
      : null,
    assignedInspector: batch.assignedInspector
      ? { name: batch.assignedInspector.name, email: batch.assignedInspector.email }
      : null,
  };
}

/**
 * Build a complete individual cloth/textile quality inspection report from persisted records.
 * Keeps official inspector results and confirmed defects strictly separate from advisory AI findings.
 */
export function buildIndividualInspectionReport(inspection, linkedYarns = []) {
  const inspectionId = inspection._id.toString();
  const batch = inspection.productionBatch || null;
  const officialBadge = formatOfficialResultBadge(inspection.result);
  const targetRange = resolveTargetGsmRange(inspection, batch);
  const gsmEvaluation = evaluateGsmStatus({
    measuredGsm: inspection.measuredGsm,
    gsmUnit: inspection.gsmUnit || 'g/m²',
    targetRange,
    nominalTargetGsm: batch?.targetGsm ?? null,
    applicable: true,
  });

  const defectSummary = computeInspectionDefectCounts(inspection, 'fabric');

  const photos = [];
  if (inspection.imageUrl) {
    photos.push({
      source: 'inspection',
      label: 'Primary Inspection Photo',
      imageUrl: inspection.imageUrl,
      imagePublicId: inspection.imagePublicId || null,
    });
  }

  for (const yarn of linkedYarns || []) {
    const yarnImgs =
      Array.isArray(yarn.images) && yarn.images.length > 0
        ? yarn.images
        : yarn.imageUrl
          ? [{ imageUrl: yarn.imageUrl, imagePublicId: yarn.imagePublicId || null }]
          : [];
    for (const img of yarnImgs) {
      if (img?.imageUrl) {
        photos.push({
          source: 'yarn',
          label: `Linked Yarn Photo (${yarn.yarnLot || 'Yarn Sample'})`,
          imageUrl: img.imageUrl,
          imagePublicId: img.imagePublicId || null,
        });
      }
    }
  }

  const ai = inspection.aiInspection;
  const hasCompleteAi = Boolean(ai && ai.status === 'complete');
  const savedFindings =
    hasCompleteAi && Array.isArray(ai.findings)
      ? ai.findings
          .filter((f) => f && f.reviewStatus !== 'dismissed')
          .map((f) => ({
            id: f.id,
            category: f.category,
            categoryLabel: AI_DEFECT_CATEGORY_LABELS[f.category] || f.category,
            description: f.description,
            evidence: f.evidence,
            confidence: f.confidence,
            reviewStatus: f.reviewStatus || 'pending',
          }))
      : [];

  const limitationsNotes = [];
  if (!gsmEvaluation.measuredGsm) {
    limitationsNotes.push('Measured GSM was not recorded for this inspection.');
  }
  if (!gsmEvaluation.targetRange) {
    limitationsNotes.push('No target GSM range is configured for this inspection or batch.');
  }
  if (photos.length === 0) {
    limitationsNotes.push('No inspection or linked yarn photo was uploaded.');
  }
  if (!hasCompleteAi) {
    limitationsNotes.push(
      ai?.status === 'failed'
        ? 'Automatic AI analysis failed or could not complete for this photo.'
        : 'No saved AI advisory analysis exists for this inspection.'
    );
  } else if (ai.limitations) {
    limitationsNotes.push(ai.limitations);
  }

  return {
    reportType: 'individual_inspection',
    recordKind: 'fabric',
    generatedAt: new Date().toISOString(),
    reportFilename: `inspection-${sanitizeReportFilenamePart(inspectionId)}-report.pdf`,
    inspection: {
      _id: inspectionId,
      recordKind: 'fabric',
      inspectionDate: inspection.inspectionDate,
      inspectionType: inspection.inspectionType,
      inspectionTypeLabel:
        INSPECTION_TYPE_LABELS[inspection.inspectionType] || inspection.inspectionType,
      result: inspection.result,
      officialResultCode: officialBadge.code,
      officialResultLabel: officialBadge.label,
      officialResultTone: officialBadge.tone,
      defectCount: defectSummary.confirmedDefectCount,
      defectSummary,
      shrinkagePercent:
        typeof inspection.shrinkagePercent === 'number' ? inspection.shrinkagePercent : null,
      defectDetails: String(inspection.defectDetails || '').trim(),
      notes: String(inspection.notes || '').trim(),
      inspector: inspection.inspector
        ? {
            _id: inspection.inspector._id?.toString(),
            name: inspection.inspector.name,
            email: inspection.inspector.email,
          }
        : null,
      createdAt: inspection.createdAt,
      updatedAt: inspection.updatedAt,
    },
    batch: mapBatchSummary(batch),
    gsmEvaluation,
    photos,
    aiAdvisory: {
      advisoryOnly: true,
      note: 'AI findings are advisory only and never set or alter official PASS/FAIL/PENDING results.',
      available: hasCompleteAi,
      status: ai?.status || 'none',
      providerLabel: ai?.providerLabel || (hasCompleteAi ? 'AI Vision Assistant' : ''),
      findings: savedFindings,
      limitations:
        ai?.limitations ||
        (hasCompleteAi
          ? 'Advisory visual screening only; confirm physically.'
          : 'No saved AI advisory analysis available.'),
    },
    limitations: limitationsNotes,
  };
}

/**
 * Build a complete individual yarn inspection report strictly from persisted records.
 * Uses the same PASS/FAIL/PENDING/REVIEW mapping and separated advisory AI findings.
 */
export function buildIndividualYarnInspectionReport(yarnInspection) {
  const inspectionId = yarnInspection._id.toString();
  const batch = yarnInspection.productionBatch || null;
  const officialBadge = formatOfficialResultBadge(yarnInspection.result);
  const defectSummary = computeInspectionDefectCounts(yarnInspection, 'yarn');
  const targetRange = resolveTargetGsmRange(null, batch);
  const gsmEvaluation = evaluateGsmStatus({
    measuredGsm: null,
    gsmUnit: 'g/m²',
    targetRange,
    nominalTargetGsm: batch?.targetGsm ?? null,
    applicable: false,
  });

  const yarnImgs =
    Array.isArray(yarnInspection.images) && yarnInspection.images.length > 0
      ? yarnInspection.images
      : yarnInspection.imageUrl
        ? [{ imageUrl: yarnInspection.imageUrl, imagePublicId: yarnInspection.imagePublicId || null }]
        : [];

  const photos = yarnImgs
    .filter((img) => img?.imageUrl)
    .map((img, idx) => ({
      source: 'yarn',
      label: `Yarn Inspection Photo ${idx + 1} (${yarnInspection.yarnLot || 'Yarn Sample'})`,
      imageUrl: img.imageUrl,
      imagePublicId: img.imagePublicId || null,
    }));

  const ai = yarnInspection.aiAnalysis;
  const hasAi = Boolean(ai && ai.suspectedDefect);
  const reviewStatus = ai?.reviewStatus || 'pending';
  const savedFindings =
    hasAi && reviewStatus !== 'dismissed'
      ? [
          {
            id: 'yarn-ai-1',
            category: 'yarn_defect',
            categoryLabel: 'Yarn Visual Defect Advisory',
            description: ai.suspectedDefect,
            evidence: ai.explanation,
            confidence: ai.confidence || 'medium',
            reviewStatus,
          },
        ]
      : [];

  const limitationsNotes = [];
  limitationsNotes.push('GSM is a fabric measurement and is not recorded directly on yarn cone tests.');
  if (photos.length === 0) {
    limitationsNotes.push('No yarn sample photo was uploaded.');
  }
  if (!hasAi) {
    limitationsNotes.push('No saved AI advisory defect scan exists for this yarn inspection.');
  } else if (reviewStatus === 'dismissed') {
    limitationsNotes.push('Advisory AI finding was dismissed by the inspector and excluded from confirmed defects.');
  }

  return {
    reportType: 'individual_inspection',
    recordKind: 'yarn',
    generatedAt: new Date().toISOString(),
    reportFilename: `inspection-${sanitizeReportFilenamePart(inspectionId)}-report.pdf`,
    inspection: {
      _id: inspectionId,
      recordKind: 'yarn',
      inspectionDate: yarnInspection.inspectionDate,
      inspectionType: 'yarn_inspection',
      inspectionTypeLabel: `Yarn Inspection (${yarnInspection.yarnLot || 'Yarn Sample'})`,
      yarnLot: yarnInspection.yarnLot,
      yarnCountNe: yarnInspection.yarnCountNe ?? null,
      tensileStrengthCn: yarnInspection.tensileStrengthCn ?? null,
      evennessPercent: yarnInspection.evennessPercent ?? null,
      result: yarnInspection.result,
      officialResultCode: officialBadge.code,
      officialResultLabel: officialBadge.label,
      officialResultTone: officialBadge.tone,
      defectCount: defectSummary.confirmedDefectCount,
      defectSummary,
      shrinkagePercent: null,
      defectDetails: String(yarnInspection.defectNotes || '').trim(),
      notes: String(yarnInspection.defectNotes || '').trim(),
      inspector: yarnInspection.inspector
        ? {
            _id: yarnInspection.inspector._id?.toString(),
            name: yarnInspection.inspector.name,
            email: yarnInspection.inspector.email,
          }
        : null,
      createdAt: yarnInspection.createdAt,
      updatedAt: yarnInspection.updatedAt,
    },
    batch: mapBatchSummary(batch),
    gsmEvaluation,
    photos,
    aiAdvisory: {
      advisoryOnly: true,
      note: 'AI findings are advisory only and never set or alter official PASS/FAIL/PENDING results.',
      available: hasAi,
      status: hasAi ? 'complete' : 'none',
      providerLabel: ai?.providerUsed
        ? ai.providerUsed === 'groq'
          ? 'Groq Vision (Fallback)'
          : 'Gemini Vision (Primary)'
        : '',
      findings: savedFindings,
      limitations:
        ai?.providerStatus ||
        (hasAi
          ? 'Advisory visual screening only; verify with physical lab yarn testing.'
          : 'No saved AI advisory analysis available.'),
    },
    limitations: limitationsNotes,
  };
}
