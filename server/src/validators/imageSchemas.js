import { z } from 'zod';

/**
 * Verify a URL uses HTTP(S) and is never an embedded base64 data URI.
 */
export function isValidHttpUrl(val) {
  if (!val || typeof val !== 'string') return false;
  if (val.startsWith('data:')) return false;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const optionalImageUrlSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine((val) => val === undefined || val === null || isValidHttpUrl(val), {
    message: 'Image URL must be a valid HTTP(S) URL; binary data URIs are not permitted',
  });

export const optionalPublicIdSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine((val) => val === undefined || val === null || val.length <= 200, {
    message: 'Image public ID cannot exceed 200 characters',
  });
