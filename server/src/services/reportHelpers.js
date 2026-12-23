export const INSPECTION_TYPE_LABELS = Object.freeze({
  in_process: 'In-Process Check',
  final_fabric: 'Final Fabric Inspection',
  shrinkage_gsm: 'Shrinkage & GSM Test',
  visual_defect: 'Visual Defect Audit',
});

const OZ_YD2_TO_GSM = 33.905747;

export function normalizeGsmUnit(unit) {
  if (!unit) return 'g/m²';
  if (unit === 'gsm') return 'g/m²';
  return unit === 'oz/yd²' ? 'oz/yd²' : 'g/m²';
}

/**
 * Format official inspector-saved result explicitly as PASS, FAIL, or PENDING/REVIEW.
 * Never treats pending, conditional_pass, or recheck as pass or fail.
 */
export function formatOfficialResultBadge(result) {
  if (result === 'passed') {
    return { code: 'PASS', label: 'PASS', tone: 'pass' };
  }
  if (result === 'failed') {
    return { code: 'FAIL', label: 'FAIL', tone: 'fail' };
  }
  if (result === 'conditional_pass') {
    return {
      code: 'PENDING/REVIEW',
      label: 'PENDING/REVIEW (Conditional Pass)',
      tone: 'review',
    };
  }
  if (result === 'recheck') {
    return {
      code: 'PENDING/REVIEW',
      label: 'PENDING/REVIEW (Recheck)',
      tone: 'review',
    };
  }
  return { code: 'PENDING/REVIEW', label: 'PENDING/REVIEW', tone: 'review' };
}

/**
 * Resolve an explicit valid target GSM range from the inspection record or its batch.
 * Returns null if missing or invalid; never invents or infers bounds.
 */
export function resolveTargetGsmRange(inspection, batch) {
  const inspMin = inspection?.targetGsmMin;
  const inspMax = inspection?.targetGsmMax;
  if (
    typeof inspMin === 'number' &&
    typeof inspMax === 'number' &&
    Number.isFinite(inspMin) &&
    Number.isFinite(inspMax) &&
    inspMin <= inspMax
  ) {
    return { min: inspMin, max: inspMax, source: 'inspection' };
  }

  const batchMin = batch?.targetGsmMin;
  const batchMax = batch?.targetGsmMax;
  if (
    typeof batchMin === 'number' &&
    typeof batchMax === 'number' &&
    Number.isFinite(batchMin) &&
    Number.isFinite(batchMax) &&
    batchMin <= batchMax
  ) {
    return { min: batchMin, max: batchMax, source: 'batch' };
  }

  return null;
}

/**
 * Evaluate measured GSM against an explicit saved target range without inventing missing data.
 */
export function evaluateGsmStatus({
  measuredGsm,
  gsmUnit = 'g/m²',
  targetRange,
  nominalTargetGsm = null,
  applicable = true,
}) {
  const unit = normalizeGsmUnit(gsmUnit);
  const hasMeasuredGsm = typeof measuredGsm === 'number' && Number.isFinite(measuredGsm);
  const measuredInGsm = hasMeasuredGsm
    ? unit === 'oz/yd²'
      ? Number((measuredGsm * OZ_YD2_TO_GSM).toFixed(2))
      : measuredGsm
    : null;

  const hasNominalTarget =
    typeof nominalTargetGsm === 'number' && Number.isFinite(nominalTargetGsm);
  const nominalTargetDisplay = hasNominalTarget
    ? `${nominalTargetGsm} g/m²`
    : 'Not configured';

  const hasValidRange = Boolean(
    targetRange &&
      typeof targetRange.min === 'number' &&
      typeof targetRange.max === 'number' &&
      Number.isFinite(targetRange.min) &&
      Number.isFinite(targetRange.max) &&
      targetRange.min <= targetRange.max
  );

  const withinRange =
    hasMeasuredGsm && hasValidRange
      ? measuredInGsm >= targetRange.min && measuredInGsm <= targetRange.max
      : null;

  const measuredDisplay = !applicable && !hasMeasuredGsm
    ? 'Not recorded (Yarn sample)'
    : !hasMeasuredGsm
      ? 'Not recorded'
      : unit === 'oz/yd²'
        ? `${measuredGsm} oz/yd² (${measuredInGsm} g/m²)`
        : `${measuredGsm} g/m²`;

  const targetRangeDisplay = hasValidRange
    ? `${targetRange.min}-${targetRange.max} g/m²`
    : hasNominalTarget
      ? `Nominal ${nominalTargetGsm} g/m² (No target range configured)`
      : 'No target range configured';

  let inRangeLabel;
  if (withinRange === true) {
    inRangeLabel = 'Within Range';
  } else if (withinRange === false) {
    inRangeLabel = 'Out of Range';
  } else if (!applicable && !hasMeasuredGsm && !hasValidRange) {
    inRangeLabel = 'Not evaluated (GSM not recorded for yarn sample)';
  } else if (!hasMeasuredGsm && !hasValidRange) {
    inRangeLabel = 'Not evaluated (Not recorded / No target range configured)';
  } else if (!hasMeasuredGsm) {
    inRangeLabel = 'Not evaluated (GSM not recorded)';
  } else {
    inRangeLabel = 'Not evaluated (No target range configured)';
  }

  return {
    applicable,
    measuredGsm: hasMeasuredGsm ? measuredGsm : null,
    measuredInGsm,
    gsmUnit: unit,
    measuredDisplay,
    nominalTargetGsm: hasNominalTarget ? nominalTargetGsm : null,
    nominalTargetDisplay,
    targetRange: hasValidRange ? targetRange : null,
    targetRangeDisplay,
    withinRange,
    inRangeLabel,
  };
}

function doesTextMatchFinding(normalizedText, findingText) {
  if (!normalizedText || !findingText) return false;
  const cleanFinding = String(findingText)
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim();
  if (cleanFinding.length < 3) return false;
  if (normalizedText.includes(cleanFinding)) return true;

  const words = cleanFinding.split(/\s+/).filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  const matched = words.filter((w) => normalizedText.includes(w));
  return matched.length / words.length >= 0.6;
}

/**
 * Compute confirmed/inspector-approved defect count separately from advisory AI suggestions
 * without double-counting overlapping defects or counting dismissed AI findings.
 */
export function computeInspectionDefectCounts(record, kind = 'fabric') {
  const manualDefectCount = Math.max(0, Math.round(Number(record?.defectCount) || 0));
  const normalizedDefectText =
    kind === 'yarn'
      ? String(record?.defectNotes || '').toLowerCase()
      : String(record?.defectDetails || '').toLowerCase();

  let acceptedTotal = 0;
  let additionalAcceptedCount = 0;
  let pendingAdvisoryCount = 0;
  let dismissedAiCount = 0;

  if (kind === 'yarn') {
    const ai = record?.aiAnalysis;
    if (ai && ai.suspectedDefect) {
      const status = ai.reviewStatus || 'pending';
      if (status === 'dismissed') {
        dismissedAiCount = 1;
      } else if (status === 'accepted') {
        acceptedTotal = 1;
        const overlapsManual =
          manualDefectCount > 0 && doesTextMatchFinding(normalizedDefectText, ai.suspectedDefect);
        additionalAcceptedCount = overlapsManual ? 0 : 1;
      } else {
        pendingAdvisoryCount = 1;
      }
    }
  } else {
    const findings = Array.isArray(record?.aiInspection?.findings)
      ? record.aiInspection.findings
      : [];
    const seenAcceptedKeys = new Set();

    for (const f of findings) {
      if (!f) continue;
      if (f.reviewStatus === 'dismissed') {
        dismissedAiCount += 1;
        continue;
      }
      if (f.reviewStatus === 'accepted') {
        const key = `${f.category || 'other'}:${String(f.description || '')
          .trim()
          .toLowerCase()}`;
        if (seenAcceptedKeys.has(key)) continue;
        seenAcceptedKeys.add(key);
        acceptedTotal += 1;

        const overlapsManual =
          manualDefectCount > 0 && doesTextMatchFinding(normalizedDefectText, f.description);
        if (!overlapsManual) {
          additionalAcceptedCount += 1;
        }
      } else {
        pendingAdvisoryCount += 1;
      }
    }
  }

  return {
    manualDefectCount,
    acceptedAiCount: acceptedTotal,
    overlappingAcceptedCount: acceptedTotal - additionalAcceptedCount,
    confirmedDefectCount: manualDefectCount + additionalAcceptedCount,
    pendingAdvisoryCount,
    dismissedAiCount,
    advisoryFindingsCount: acceptedTotal + pendingAdvisoryCount,
  };
}

export function sanitizeReportFilenamePart(value, fallback = 'record') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

export function formatReportDate(value) {
  if (!value) return 'Not recorded';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Not recorded';
  return parsed.toISOString().slice(0, 10);
}
