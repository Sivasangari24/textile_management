import mongoose from 'mongoose';
import { z } from 'zod';
import { YARN_INSPECTION_RESULTS } from '../models/YarnInspection.js';
import {
  isValidHttpUrl,
  optionalImageUrlSchema,
  optionalPublicIdSchema,
} from './imageSchemas.js';

const optionalMetric = (minVal, maxVal, label) =>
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

const batchIdSchema = z
  .string({ required_error: 'Production batch is required' })
  .trim()
  .refine((val) => mongoose.isValidObjectId(val), {
    message: 'Invalid production batch identifier',
  });

const optionalInspectionIdSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine((val) => val === undefined || val === null || mongoose.isValidObjectId(val), {
    message: 'Invalid inspection identifier',
  });

const yarnImageItemSchema = z.object({
  imageUrl: z
    .string()
    .trim()
    .refine(isValidHttpUrl, {
      message: 'Image URL must be a valid HTTP(S) URL; binary data URIs are not permitted',
    }),
  imagePublicId: optionalPublicIdSchema.default(null),
});

const optionalAiAnalysisSchema = z
  .union([
    z.null(),
    z.object({
      suspectedDefect: z.string().trim().min(2).max(160),
      explanation: z.string().trim().min(5).max(500),
      confidence: z.enum(['low', 'medium', 'high']),
      needsHumanReview: z.boolean(),
      advisoryOnly: z.literal(true).optional().default(true),
      reviewStatus: z.enum(['pending', 'accepted', 'dismissed']).optional().default('pending'),
      providerUsed: z.enum(['gemini', 'groq']),
      fallbackUsed: z.boolean().optional().default(false),
      providerStatus: z.string().trim().max(200).optional().default(''),
      analyzedAt: z.coerce.date().optional().default(() => new Date()),
    }),
  ])
  .optional();

export const analyzeDefectsBodySchema = z.object({
  imageUrl: optionalImageUrlSchema,
  productionBatch: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (!val) return undefined;
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed;
    })
    .refine((val) => val === undefined || mongoose.isValidObjectId(val), {
      message: 'Invalid production batch identifier',
    }),
  yarnInspectionId: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (!val) return undefined;
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed;
    })
    .refine((val) => val === undefined || mongoose.isValidObjectId(val), {
      message: 'Invalid yarn inspection identifier',
    }),
  yarnLot: z.string().trim().max(80).optional().default(''),
  defectNotes: z.string().trim().max(500).optional().default(''),
});

export const createYarnInspectionSchema = z
  .object({
    productionBatch: batchIdSchema,
    inspection: optionalInspectionIdSchema,
    inspectionDate: z.coerce
      .date({ invalid_type_error: 'Valid inspection date is required' })
      .optional()
      .default(() => new Date()),
    yarnLot: z
      .string({ required_error: 'Yarn type or lot is required' })
      .trim()
      .min(2, 'Yarn type or lot must be at least 2 characters')
      .max(80, 'Yarn type or lot cannot exceed 80 characters'),
    yarnCountNe: optionalMetric(1, 300, 'Yarn count (Ne)'),
    tensileStrengthCn: optionalMetric(1, 50000, 'Tensile strength (cN)'),
    evennessPercent: optionalMetric(0, 100, 'Evenness (U%)'),
    result: z.enum(YARN_INSPECTION_RESULTS).optional().default('pending'),
    defectCount: z.coerce
      .number({ invalid_type_error: 'Defect count must be a valid integer' })
      .int('Defect count must be a whole number')
      .min(0, 'Defect count cannot be negative')
      .optional()
      .default(0),
    defectNotes: z
      .string()
      .trim()
      .max(500, 'Defect notes cannot exceed 500 characters')
      .optional()
      .default(''),
    imageUrl: optionalImageUrlSchema,
    imagePublicId: optionalPublicIdSchema,
    images: z.array(yarnImageItemSchema).max(5, 'Maximum 5 images allowed').optional(),
    aiAnalysis: optionalAiAnalysisSchema,
  })
  .transform((data) => {
    const normalizedImages =
      data.images && data.images.length > 0
        ? data.images
        : data.imageUrl
          ? [{ imageUrl: data.imageUrl, imagePublicId: data.imagePublicId ?? null }]
          : [];
    return {
      ...data,
      images: normalizedImages,
      imageUrl: normalizedImages[0]?.imageUrl ?? null,
      imagePublicId: normalizedImages[0]?.imagePublicId ?? null,
    };
  })
  .refine((data) => data.images.length >= 1, {
    path: ['images'],
    message: 'At least one yarn inspection image is required',
  });

export const updateYarnInspectionSchema = z
  .object({
    productionBatch: batchIdSchema.optional(),
    inspection: optionalInspectionIdSchema,
    inspectionDate: z.coerce
      .date({ invalid_type_error: 'Valid inspection date is required' })
      .optional(),
    yarnLot: z
      .string()
      .trim()
      .min(2, 'Yarn type or lot must be at least 2 characters')
      .max(80, 'Yarn type or lot cannot exceed 80 characters')
      .optional(),
    yarnCountNe: optionalMetric(1, 300, 'Yarn count (Ne)'),
    tensileStrengthCn: optionalMetric(1, 50000, 'Tensile strength (cN)'),
    evennessPercent: optionalMetric(0, 100, 'Evenness (U%)'),
    result: z.enum(YARN_INSPECTION_RESULTS).optional(),
    defectCount: z.coerce
      .number({ invalid_type_error: 'Defect count must be a valid integer' })
      .int('Defect count must be a whole number')
      .min(0, 'Defect count cannot be negative')
      .optional(),
    defectNotes: z
      .string()
      .trim()
      .max(500, 'Defect notes cannot exceed 500 characters')
      .optional(),
    imageUrl: optionalImageUrlSchema,
    imagePublicId: optionalPublicIdSchema,
    images: z.array(yarnImageItemSchema).max(5, 'Maximum 5 images allowed').optional(),
    aiAnalysis: optionalAiAnalysisSchema,
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update',
  })
  .refine(
    (data) => {
      if (data.images !== undefined) return data.images.length >= 1;
      if (data.imageUrl === null) return false;
      return true;
    },
    {
      path: ['images'],
      message: 'At least one yarn inspection image is required',
    }
  );
