import { z } from 'zod';

/**
 * Shared optional numeric metric parser validating finite bounds when non-empty.
 */
export const optionalBoundedMetric = (minVal, maxVal, label) =>
  z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null || String(val).trim() === '') return null;
      return Number(val);
    })
    .refine(
      (val) =>
        val === undefined ||
        val === null ||
        (Number.isFinite(val) && val >= minVal && val <= maxVal),
      {
        message: `${label} must be between ${minVal} and ${maxVal}`,
      }
    );

/**
 * Validate a target GSM range pair when creating records or checking merged PATCH updates.
 */
export function hasValidGsmPairState(minVal, maxVal) {
  const hasMin = minVal !== null && minVal !== undefined;
  const hasMax = maxVal !== null && maxVal !== undefined;
  if (!hasMin && !hasMax) return { ok: true };
  if (hasMin !== hasMax) {
    return {
      ok: false,
      message: 'Provide both minimum and maximum target GSM values when setting a target range',
    };
  }
  if (minVal > maxVal) {
    return {
      ok: false,
      message: 'Target GSM minimum cannot be greater than target GSM maximum',
    };
  }
  return { ok: true };
}

/**
 * Validate optional nominal target GSM against configured min/max range when both exist.
 */
export function hasValidNominalTargetGsm(targetGsm, minVal, maxVal) {
  if (targetGsm === null || targetGsm === undefined) return { ok: true };
  const hasMin = minVal !== null && minVal !== undefined;
  const hasMax = maxVal !== null && maxVal !== undefined;
  if (hasMin && hasMax && (targetGsm < minVal || targetGsm > maxVal)) {
    return {
      ok: false,
      message: 'Nominal target GSM must fall within Target GSM min and max',
    };
  }
  return { ok: true };
}
