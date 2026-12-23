export const GSM_UNIT_OPTIONS = [
  { value: 'g/m²', label: 'g/m² (Grams per sq. meter)' },
  { value: 'oz/yd²', label: 'oz/yd² (Ounces per sq. yard)' },
];

const OZ_YD2_TO_GSM = 33.905747;

export function normalizeGsmUnit(unit) {
  if (!unit || unit === 'gsm') return 'g/m²';
  return unit === 'oz/yd²' ? 'oz/yd²' : 'g/m²';
}

/**
 * Evaluate measured GSM against explicit target range without ever inventing tolerance bounds.
 */
export function evaluateClientGsm({
  measuredGsm,
  gsmUnit = 'g/m²',
  targetGsm = null,
  targetGsmMin = null,
  targetGsmMax = null,
}) {
  const unit = normalizeGsmUnit(gsmUnit);
  const parsedMeasured =
    measuredGsm !== '' && measuredGsm !== null && measuredGsm !== undefined
      ? Number(measuredGsm)
      : null;
  const hasMeasured = parsedMeasured !== null && Number.isFinite(parsedMeasured);
  const measuredInGsm = hasMeasured
    ? unit === 'oz/yd²'
      ? Number((parsedMeasured * OZ_YD2_TO_GSM).toFixed(2))
      : parsedMeasured
    : null;

  const minVal =
    targetGsmMin !== '' && targetGsmMin !== null && targetGsmMin !== undefined
      ? Number(targetGsmMin)
      : null;
  const maxVal =
    targetGsmMax !== '' && targetGsmMax !== null && targetGsmMax !== undefined
      ? Number(targetGsmMax)
      : null;
  const nominalVal =
    targetGsm !== '' && targetGsm !== null && targetGsm !== undefined
      ? Number(targetGsm)
      : null;

  const hasValidRange =
    minVal !== null &&
    maxVal !== null &&
    Number.isFinite(minVal) &&
    Number.isFinite(maxVal) &&
    minVal <= maxVal;
  const hasNominal = nominalVal !== null && Number.isFinite(nominalVal);

  const withinRange =
    hasMeasured && hasValidRange
      ? measuredInGsm >= minVal && measuredInGsm <= maxVal
      : null;

  const measuredDisplay = !hasMeasured
    ? 'Not recorded'
    : unit === 'oz/yd²'
      ? `${parsedMeasured} oz/yd² (${measuredInGsm} g/m²)`
      : `${parsedMeasured} g/m²`;

  const targetRangeDisplay = hasValidRange
    ? `${minVal}-${maxVal} g/m²`
    : hasNominal
      ? `Nominal ${nominalVal} g/m² (No target range configured)`
      : 'No target range configured';

  const nominalDisplay = hasNominal ? `${nominalVal} g/m²` : 'Not configured';

  let inRangeLabel;
  if (withinRange === true) {
    inRangeLabel = 'Within Range';
  } else if (withinRange === false) {
    inRangeLabel = 'Out of Range';
  } else if (!hasMeasured) {
    inRangeLabel = 'Not recorded';
  } else {
    inRangeLabel = 'No target range configured';
  }

  return {
    unit,
    measuredDisplay,
    measuredInGsm,
    nominalDisplay,
    targetRangeDisplay,
    withinRange,
    inRangeLabel,
  };
}

function doesTextOverlapFinding(normalizedText, findingText) {
  if (!normalizedText || !findingText) return false;
  const clean = String(findingText)
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim();
  if (clean.length < 3) return false;
  if (normalizedText.includes(clean)) return true;

  const words = clean.split(/\s+/).filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  const hits = words.filter((w) => normalizedText.includes(w));
  return hits.length / words.length >= 0.6;
}

/**
 * Compute confirmed/inspector-approved defect count separately from advisory AI suggestions
 * without double-counting overlapping defects or counting dismissed findings.
 */
export function computeClientDefectCounts(record, kind = 'fabric') {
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
          manualDefectCount > 0 && doesTextOverlapFinding(normalizedDefectText, ai.suspectedDefect);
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
          manualDefectCount > 0 && doesTextOverlapFinding(normalizedDefectText, f.description);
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
