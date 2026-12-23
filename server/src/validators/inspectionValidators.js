import mongoose from 'mongoose';
import { z } from 'zod';
import { GSM_UNITS, INSPECTION_RESULTS, INSPECTION_TYPES } from '../models/Inspection.js';
import { AI_DEFECT_CATEGORIES } from '../services/defectAnalysisService.js';
import { optionalImageUrlSchema, optionalPublicIdSchema } from './imageSchemas.js';
import { hasValidGsmPairState, optionalBoundedMetric } from './metricSchemas.js';

const aiFindingSchema = z.object({
  id: z.string().trim().min(1).max(60),
  category: z.enum(AI_DEFECT_CATEGORIES),
  description: z.string().trim().min(2).max(240),
  evidence: z.string().trim().min(2).max(240),
  confidence: z.enum(['low', 'medium', 'high']),
  reviewStatus: z.enum(['pending', 'accepted', 'dismissed']).optional().default('pending'),
});

export const optionalAiInspectionSchema = z
  .union([
    z.null(),
    z.object({
      status: z.enum(['none', 'pending', 'complete', 'failed']).optional().default('complete'),
      findings: z
        .array(aiFindingSchema)
        .max(10)
        .optional()
        .default([])
        .transform((items) => items.filter((item) => item.reviewStatus !== 'dismissed')),
      limitations: z.string().trim().max(400).optional().default(''),
      providerUsed: z.enum(['gemini', 'groq']).nullable().optional().default(null),
      providerLabel: z.string().trim().max(120).optional().default(''),
      providerStatus: z.string().trim().max(220).optional().default(''),
      fallbackUsed: z.boolean().optional().default(false),
      needsHumanReview: z.boolean().optional().default(true),
      advisoryOnly: z.literal(true).optional().default(true),
      imageUrl: optionalImageUrlSchema,
      imagePublicId: optionalPublicIdSchema,
      imageHash: z
        .union([z.string().trim().max(128), z.null(), z.undefined()])
        .optional()
        .default(null),
      errorMessage: z.string().trim().max(300).optional().default(''),
      analyzedAt: z.union([z.coerce.date(), z.null(), z.undefined()]).optional().default(null),
      reviewedAt: z.union([z.coerce.date(), z.null(), z.undefined()]).optional().default(null),
    }),
  ])
  .optional();

export const analyzeInspectionImageBodySchema = z.object({
  imageUrl: optionalImageUrlSchema,
  imagePublicId: optionalPublicIdSchema,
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
  inspectionId: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (!val) return undefined;
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed;
    })
    .refine((val) => val === undefined || mongoose.isValidObjectId(val), {
      message: 'Invalid inspection identifier',
    }),
  inspectionType: z.enum(INSPECTION_TYPES).optional(),
  defectDetails: z.string().trim().max(400).optional().default(''),
  notes: z.string().trim().max(600).optional().default(''),
  retry: z.boolean().optional().default(false),
});

const batchIdSchema = z
  .string({ required_error: 'Production batch is required' })
  .trim()
  .refine((val) => mongoose.isValidObjectId(val), {
    message: 'Invalid production batch identifier',
  });

const inspectionDateSchema = z.coerce.date({
  invalid_type_error: 'Valid inspection date is required',
});

const defectCountSchema = z.coerce
  .number({ invalid_type_error: 'Defect count must be a valid integer' })
  .int('Defect count must be a whole number')
  .min(0, 'Defect count cannot be negative');

export const createInspectionSchema = z
  .object({
    productionBatch: batchIdSchema,
    inspectionDate: inspectionDateSchema.optional().default(() => new Date()),
    inspectionType: z.enum(INSPECTION_TYPES).optional().default('final_fabric'),
    result: z.enum(INSPECTION_RESULTS).optional().default('pending'),
    measuredGsm: optionalBoundedMetric(0.1, 2000, 'Measured GSM'),
    gsmUnit: z.enum(GSM_UNITS).optional().default('g/m²'),
    targetGsmMin: optionalBoundedMetric(1, 2000, 'Target GSM minimum'),
    targetGsmMax: optionalBoundedMetric(1, 2000, 'Target GSM maximum'),
    shrinkagePercent: optionalBoundedMetric(0, 100, 'Shrinkage percent'),
    defectCount: defectCountSchema.optional().default(0),
    defectDetails: z
      .string()
      .trim()
      .max(400, 'Defect details cannot exceed 400 characters')
      .optional()
      .default(''),
    notes: z.string().trim().max(600, 'Notes cannot exceed 600 characters').optional().default(''),
    imageUrl: optionalImageUrlSchema,
    imagePublicId: optionalPublicIdSchema,
    aiInspection: optionalAiInspectionSchema,
  })
  .superRefine((data, ctx) => {
    const check = hasValidGsmPairState(data.targetGsmMin, data.targetGsmMax);
    if (!check.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetGsmMin'],
        message: check.message,
      });
    }
    if (
      (data.gsmUnit || 'g/m²') !== 'oz/yd²' &&
      data.measuredGsm !== null &&
      data.measuredGsm !== undefined &&
      data.measuredGsm < 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['measuredGsm'],
        message: 'Measured GSM must be between 1 and 2000',
      });
    }
  });

export const updateInspectionSchema = z
  .object({
    productionBatch: batchIdSchema.optional(),
    inspectionDate: inspectionDateSchema.optional(),
    inspectionType: z.enum(INSPECTION_TYPES).optional(),
    result: z.enum(INSPECTION_RESULTS).optional(),
    measuredGsm: optionalBoundedMetric(0.1, 2000, 'Measured GSM'),
    gsmUnit: z.enum(GSM_UNITS).optional(),
    targetGsmMin: optionalBoundedMetric(1, 2000, 'Target GSM minimum'),
    targetGsmMax: optionalBoundedMetric(1, 2000, 'Target GSM maximum'),
    shrinkagePercent: optionalBoundedMetric(0, 100, 'Shrinkage percent'),
    defectCount: defectCountSchema.optional(),
    defectDetails: z
      .string()
      .trim()
      .max(400, 'Defect details cannot exceed 400 characters')
      .optional(),
    notes: z.string().trim().max(600, 'Notes cannot exceed 600 characters').optional(),
    imageUrl: optionalImageUrlSchema,
    imagePublicId: optionalPublicIdSchema,
    aiInspection: optionalAiInspectionSchema,
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update',
  });
