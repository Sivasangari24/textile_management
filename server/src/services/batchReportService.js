import {
  AI_DEFECT_CATEGORIES,
  AI_DEFECT_CATEGORY_LABELS,
} from './defectAnalysisService.js';
import {
  computeInspectionDefectCounts,
  evaluateGsmStatus,
  formatOfficialResultBadge,
  INSPECTION_TYPE_LABELS,
  resolveTargetGsmRange,
  sanitizeReportFilenamePart,
} from './reportHelpers.js';

function createSubSummary() {
  return {
    total: 0,
    passedCount: 0,
    failedCount: 0,
    pendingReviewCount: 0,
    confirmedDefectCount: 0,
  };
}

function addResultToSubSummary(summary, result, confirmedDefects) {
  summary.total += 1;
  summary.confirmedDefectCount += confirmedDefects;
  if (result === 'passed') summary.passedCount += 1;
  else if (result === 'failed') summary.failedCount += 1;
  else summary.pendingReviewCount += 1;
}

/**
 * Build a batch quality report solely from saved cloth and yarn inspection records.
 * Keeps official inspector-confirmed counts and defect totals strictly separated from advisory AI summaries
 * and never lets AI alter official batch status.
 */
export function buildBatchQualityReport(batch, clothInspections = [], yarnInspections = []) {
  let passedCount = 0;
  let failedCount = 0;
  let pendingCount = 0;
  let conditionalPassCount = 0;
  let recheckCount = 0;
  let totalDefectsReported = 0;

  const clothSummary = createSubSummary();
  const yarnSummary = createSubSummary();

  let missingGsmCount = 0;
  let missingTargetRangeCount = 0;
  let missingPhotoCount = 0;
  let missingOfficialResultCount = 0;
  let missingAiCount = 0;

  const defectMap = new Map();
  const aiRecurringMap = new Map();
  const noteSnippets = [];

  const categoryCounts = new Map([
    ...AI_DEFECT_CATEGORIES.map((category) => [
      category,
      {
        category,
        label: AI_DEFECT_CATEGORY_LABELS[category] || category,
        count: 0,
        acceptedCount: 0,
        pendingCount: 0,
      },
    ]),
    [
      'yarn_defect',
      {
        category: 'yarn_defect',
        label: 'Yarn Visual Defect Advisory',
        count: 0,
        acceptedCount: 0,
        pendingCount: 0,
      },
    ],
  ]);

  let analyzedInspectionsCount = 0;
  let totalAiFindings = 0;
  let acceptedAiFindings = 0;
  let pendingAiFindings = 0;
  const limitationsSet = new Set();

  const batchGsmRange = resolveTargetGsmRange(null, batch);
  const nominalBatchGsm = batch?.targetGsm ?? null;
  const batchTargetGsmDisplay = batchGsmRange
    ? nominalBatchGsm
      ? `${batchGsmRange.min}-${batchGsmRange.max} g/m² (Nominal ${nominalBatchGsm} g/m²)`
      : `${batchGsmRange.min}-${batchGsmRange.max} g/m²`
    : nominalBatchGsm
      ? `Nominal ${nominalBatchGsm} g/m² (No target range configured)`
      : 'No target range configured';

  const clothHistory = (clothInspections || []).map((insp) => {
    const officialBadge = formatOfficialResultBadge(insp.result);
    if (insp.result === 'passed') passedCount += 1;
    else if (insp.result === 'failed') failedCount += 1;
    else if (insp.result === 'conditional_pass') {
      conditionalPassCount += 1;
      missingOfficialResultCount += 1;
    } else {
      pendingCount += 1;
      missingOfficialResultCount += 1;
    }

    const defectSummary = computeInspectionDefectCounts(insp, 'fabric');
    totalDefectsReported += defectSummary.confirmedDefectCount;
    addResultToSubSummary(clothSummary, insp.result, defectSummary.confirmedDefectCount);

    const targetRange = resolveTargetGsmRange(insp, batch);
    const gsmEvaluation = evaluateGsmStatus({
      measuredGsm: insp.measuredGsm,
      gsmUnit: insp.gsmUnit || 'g/m²',
      targetRange,
      nominalTargetGsm: nominalBatchGsm,
      applicable: true,
    });
    if (gsmEvaluation.measuredGsm === null) missingGsmCount += 1;
    if (!gsmEvaluation.targetRange) missingTargetRangeCount += 1;
    if (!insp.imageUrl) missingPhotoCount += 1;

    const detail = String(insp.defectDetails || '').trim();
    if (detail) {
      const normalizedKey = detail.toLowerCase();
      const existingDefect = defectMap.get(normalizedKey);
      if (existingDefect) existingDefect.occurrences += 1;
      else defectMap.set(normalizedKey, { label: detail, occurrences: 1 });
    }

    const note = String(insp.notes || '').trim();
    if (note && noteSnippets.length < 5) {
      noteSnippets.push({
        inspectionId: insp._id.toString(),
        inspectionDate: insp.inspectionDate,
        inspectorName: insp.inspector?.name || 'Inspector',
        note,
      });
    }

    const ai = insp.aiInspection;
    if (ai && ai.status === 'complete') {
      analyzedInspectionsCount += 1;
      if (ai.limitations && String(ai.limitations).trim()) {
        limitationsSet.add(String(ai.limitations).trim());
      }

      const findings = Array.isArray(ai.findings) ? ai.findings : [];
      for (const finding of findings) {
        if (!finding || finding.reviewStatus === 'dismissed') continue;
        const entry =
          categoryCounts.get(finding.category) || categoryCounts.get('other_irregularity');
        entry.count += 1;
        totalAiFindings += 1;
        if (finding.reviewStatus === 'accepted') {
          entry.acceptedCount += 1;
          acceptedAiFindings += 1;
        } else {
          entry.pendingCount += 1;
          pendingAiFindings += 1;
        }

        const aiKey = `${finding.category}:${String(finding.description || '').trim().toLowerCase()}`;
        const existingAi = aiRecurringMap.get(aiKey);
        if (existingAi) {
          existingAi.occurrences += 1;
        } else if (finding.description) {
          aiRecurringMap.set(aiKey, {
            category: finding.category,
            categoryLabel: AI_DEFECT_CATEGORY_LABELS[finding.category] || finding.category,
            description: finding.description,
            occurrences: 1,
          });
        }
      }
    } else {
      missingAiCount += 1;
    }

    return {
      _id: insp._id.toString(),
      kind: 'fabric',
      detailPath: `/inspections/${insp._id}`,
      reportPath: `/inspections/${insp._id}/report`,
      inspectionDate: insp.inspectionDate,
      inspectionType: insp.inspectionType,
      inspectionTypeLabel:
        INSPECTION_TYPE_LABELS[insp.inspectionType] || insp.inspectionType,
      result: insp.result,
      officialResultCode: officialBadge.code,
      officialResultLabel: officialBadge.label,
      defectCount: defectSummary.confirmedDefectCount,
      defectSummary,
      measuredGsm: gsmEvaluation.measuredGsm,
      gsmUnit: gsmEvaluation.gsmUnit,
      measuredGsmDisplay: gsmEvaluation.measuredDisplay,
      targetRange: gsmEvaluation.targetRange,
      targetRangeDisplay: gsmEvaluation.targetRangeDisplay,
      withinRange: gsmEvaluation.withinRange,
      inRangeLabel: gsmEvaluation.inRangeLabel,
      shrinkagePercent: insp.shrinkagePercent ?? null,
      defectDetails: insp.defectDetails || '',
      notes: insp.notes || '',
      imageUrl: insp.imageUrl || null,
      inspector: insp.inspector
        ? {
            _id: insp.inspector._id?.toString(),
            name: insp.inspector.name,
            email: insp.inspector.email,
          }
        : null,
      aiInspection: ai
        ? {
            status: ai.status,
            providerLabel: ai.providerLabel || '',
            findingsCount: Array.isArray(ai.findings)
              ? ai.findings.filter((f) => f.reviewStatus !== 'dismissed').length
              : 0,
            advisoryOnly: true,
          }
        : null,
    };
  });

  const yarnHistory = (yarnInspections || []).map((yarn) => {
    const officialBadge = formatOfficialResultBadge(yarn.result);
    if (yarn.result === 'passed') passedCount += 1;
    else if (yarn.result === 'failed') failedCount += 1;
    else if (yarn.result === 'recheck') {
      recheckCount += 1;
      missingOfficialResultCount += 1;
    } else {
      pendingCount += 1;
      missingOfficialResultCount += 1;
    }

    const defectSummary = computeInspectionDefectCounts(yarn, 'yarn');
    totalDefectsReported += defectSummary.confirmedDefectCount;
    addResultToSubSummary(yarnSummary, yarn.result, defectSummary.confirmedDefectCount);

    const primaryImage =
      (Array.isArray(yarn.images) && yarn.images[0]?.imageUrl) || yarn.imageUrl || null;
    if (!primaryImage) missingPhotoCount += 1;

    const defectNote = String(yarn.defectNotes || '').trim();
    if (defectNote) {
      const normalizedKey = defectNote.toLowerCase();
      const existingDefect = defectMap.get(normalizedKey);
      if (existingDefect) existingDefect.occurrences += 1;
      else defectMap.set(normalizedKey, { label: defectNote, occurrences: 1 });

      if (noteSnippets.length < 5) {
        noteSnippets.push({
          inspectionId: yarn._id.toString(),
          inspectionDate: yarn.inspectionDate,
          inspectorName: yarn.inspector?.name || 'Inspector',
          note: defectNote,
        });
      }
    }

    const ai = yarn.aiAnalysis;
    if (ai && ai.suspectedDefect) {
      analyzedInspectionsCount += 1;
      const reviewStatus = ai.reviewStatus || 'pending';
      if (reviewStatus !== 'dismissed') {
        const entry = categoryCounts.get('yarn_defect');
        entry.count += 1;
        totalAiFindings += 1;
        if (reviewStatus === 'accepted') {
          entry.acceptedCount += 1;
          acceptedAiFindings += 1;
        } else {
          entry.pendingCount += 1;
          pendingAiFindings += 1;
        }

        const aiKey = `yarn_defect:${String(ai.suspectedDefect).trim().toLowerCase()}`;
        const existingAi = aiRecurringMap.get(aiKey);
        if (existingAi) {
          existingAi.occurrences += 1;
        } else {
          aiRecurringMap.set(aiKey, {
            category: 'yarn_defect',
            categoryLabel: 'Yarn Visual Defect Advisory',
            description: ai.suspectedDefect,
            occurrences: 1,
          });
        }
      }
    } else {
      missingAiCount += 1;
    }

    const gsmEvaluation = evaluateGsmStatus({
      measuredGsm: null,
      gsmUnit: 'g/m²',
      targetRange: resolveTargetGsmRange(null, batch),
      nominalTargetGsm: nominalBatchGsm,
      applicable: false,
    });

    return {
      _id: yarn._id.toString(),
      kind: 'yarn',
      detailPath: `/yarn-inspections/${yarn._id}`,
      reportPath: `/yarn-inspections/${yarn._id}/report`,
      inspectionDate: yarn.inspectionDate,
      inspectionType: 'yarn_inspection',
      inspectionTypeLabel: `Yarn Inspection (${yarn.yarnLot || 'Yarn Sample'})`,
      yarnLot: yarn.yarnLot,
      result: yarn.result,
      officialResultCode: officialBadge.code,
      officialResultLabel: officialBadge.label,
      defectCount: defectSummary.confirmedDefectCount,
      defectSummary,
      measuredGsm: null,
      gsmUnit: 'g/m²',
      measuredGsmDisplay: gsmEvaluation.measuredDisplay,
      targetRange: gsmEvaluation.targetRange,
      targetRangeDisplay: gsmEvaluation.targetRangeDisplay,
      withinRange: null,
      inRangeLabel: gsmEvaluation.inRangeLabel,
      shrinkagePercent: null,
      defectDetails: defectNote,
      notes: defectNote,
      imageUrl: primaryImage,
      inspector: yarn.inspector
        ? {
            _id: yarn.inspector._id?.toString(),
            name: yarn.inspector.name,
            email: yarn.inspector.email,
          }
        : null,
      aiInspection: ai
        ? {
            status: 'complete',
            providerLabel:
              ai.providerUsed === 'groq'
                ? 'Groq Vision (Fallback)'
                : 'Gemini Vision (Primary)',
            findingsCount: (ai.reviewStatus || 'pending') === 'dismissed' ? 0 : 1,
            advisoryOnly: true,
          }
        : null,
    };
  });

  const combinedHistory = [...clothHistory, ...yarnHistory].sort(
    (a, b) => new Date(b.inspectionDate).getTime() - new Date(a.inspectionDate).getTime()
  );

  const needsReviewCount = pendingCount + conditionalPassCount + recheckCount;

  const commonDefects = Array.from(defectMap.values())
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 6);

  const recurringAiIssues = Array.from(aiRecurringMap.values())
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 5);

  const recurringIssuesSummary =
    analyzedInspectionsCount === 0
      ? 'No saved AI analyses exist across inspections in this batch.'
      : recurringAiIssues.length === 0
        ? 'Analyzed photos reported no recurring AI findings.'
        : recurringAiIssues
            .map(
              (item) =>
                `${item.categoryLabel}: ${item.description} (${item.occurrences} ${
                  item.occurrences === 1 ? 'record' : 'records'
                })`
            )
            .join('; ');

  const notesSummaryText =
    combinedHistory.length === 0
      ? 'No saved inspections recorded for this batch yet.'
      : noteSnippets.length > 0
        ? noteSnippets.map((item) => `${item.inspectorName}: "${item.note}"`).join(' | ')
        : commonDefects.length > 0
          ? `Recorded defect details focus on: ${commonDefects.map((d) => d.label).join(', ')}. No extra free-text notes entered.`
          : 'No inspector notes recorded across saved inspections.';

  const availabilityNotes = [];
  if (combinedHistory.length === 0) {
    availabilityNotes.push('No saved cloth or yarn inspections exist for this batch yet.');
  } else {
    if (clothHistory.length > 0 && missingGsmCount > 0) {
      availabilityNotes.push(
        `${missingGsmCount} of ${clothHistory.length} inspection(s) have no measured GSM recorded.`
      );
    }
    if (clothHistory.length > 0 && missingTargetRangeCount > 0) {
      availabilityNotes.push(
        `${missingTargetRangeCount} of ${clothHistory.length} inspection(s) have no target GSM range configured.`
      );
    }
    if (missingPhotoCount > 0) {
      availabilityNotes.push(
        `${missingPhotoCount} of ${combinedHistory.length} inspection(s) have no uploaded photo.`
      );
    }
    if (missingOfficialResultCount > 0) {
      availabilityNotes.push(
        `${missingOfficialResultCount} of ${combinedHistory.length} inspection(s) remain pending/review (not marked final PASS/FAIL).`
      );
    }
    if (missingAiCount > 0) {
      availabilityNotes.push(
        `${missingAiCount} of ${combinedHistory.length} inspection(s) have no completed AI advisory analysis.`
      );
    }
  }

  return {
    reportType: 'batch_summary',
    generatedAt: new Date().toISOString(),
    reportFilename: `batch-${sanitizeReportFilenamePart(batch.batchCode, batch._id.toString())}-quality-report.pdf`,
    batch,
    batchTargetGsmDisplay,
    officialSummary: {
      officialStatus: batch.status,
      inspectionCount: combinedHistory.length,
      clothCount: clothHistory.length,
      yarnCount: yarnHistory.length,
      clothSummary,
      yarnSummary,
      passedCount,
      failedCount,
      needsReviewCount,
      pendingCount,
      conditionalPassCount,
      recheckCount,
      totalDefectsReported,
      totalConfirmedDefects: totalDefectsReported,
    },
    aiAdvisorySummary: {
      advisoryOnly: true,
      note: 'AI-generated findings are advisory only and never determine official inspection results or official batch status.',
      analyzedInspectionsCount,
      totalFindings: totalAiFindings,
      acceptedCount: acceptedAiFindings,
      pendingCount: pendingAiFindings,
      byCategory: Array.from(categoryCounts.values()).filter(
        (cat) => cat.category !== 'yarn_defect' || cat.count > 0
      ),
      recurringIssues: recurringAiIssues,
      recurringIssuesSummary,
      limitations: Array.from(limitationsSet).slice(0, 4),
    },
    commonDefects,
    availabilityNotes,
    notesSummary: {
      text: notesSummaryText,
      entries: noteSnippets,
    },
    inspections: combinedHistory,
  };
}
