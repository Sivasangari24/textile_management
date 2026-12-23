import mongoose from 'mongoose';
import { z } from 'zod';
import { PRODUCTION_STATUSES, PRODUCTION_UNITS } from '../models/Production.js';
import {
  hasValidGsmPairState,
  hasValidNominalTargetGsm,
  optionalBoundedMetric,
} from './metricSchemas.js';

const objectIdOrNullSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine((val) => val === undefined || val === null || mongoose.isValidObjectId(val), {
    message: 'Invalid user identifier',
  });

const batchCodeSchema = z
  .string({ required_error: 'Batch code is required' })
  .trim()
  .toUpperCase()
  .min(3, 'Batch code must be at least 3 characters')
  .max(40, 'Batch code cannot exceed 40 characters')
  .regex(/^[A-Z0-9_-]+$/, 'Batch code may only contain letters, numbers, hyphens, and underscores');

const fabricTypeSchema = z
  .string({ required_error: 'Fabric or product type is required' })
  .trim()
  .min(2, 'Fabric type must be at least 2 characters')
  .max(100, 'Fabric type cannot exceed 100 characters');

const quantitySchema = z.coerce
  .number({ invalid_type_error: 'Quantity must be a valid number' })
  .finite('Quantity must be a valid number')
  .positive('Quantity must be greater than 0');

const productionDateSchema = z.coerce.date({
  invalid_type_error: 'Valid production date is required',
});

export const createProductionSchema = z
  .object({
    batchCode: batchCodeSchema,
    fabricType: fabricTypeSchema,
    quantity: quantitySchema,
    unit: z.enum(PRODUCTION_UNITS).optional().default('meters'),
    productionDate: productionDateSchema,
    status: z.enum(PRODUCTION_STATUSES).optional().default('planned'),
    notes: z.string().trim().max(500, 'Notes cannot exceed 500 characters').optional().default(''),
    targetGsm: optionalBoundedMetric(1, 2000, 'Target GSM'),
    targetGsmMin: optionalBoundedMetric(1, 2000, 'Target GSM minimum'),
    targetGsmMax: optionalBoundedMetric(1, 2000, 'Target GSM maximum'),
    assignedInspector: objectIdOrNullSchema,
    manager: objectIdOrNullSchema,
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
    const nominalCheck = hasValidNominalTargetGsm(
      data.targetGsm,
      data.targetGsmMin,
      data.targetGsmMax
    );
    if (!nominalCheck.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetGsm'],
        message: nominalCheck.message,
      });
    }
  });

export const updateProductionSchema = z
  .object({
    batchCode: batchCodeSchema.optional(),
    fabricType: fabricTypeSchema.optional(),
    quantity: quantitySchema.optional(),
    unit: z.enum(PRODUCTION_UNITS).optional(),
    productionDate: productionDateSchema.optional(),
    status: z.enum(PRODUCTION_STATUSES).optional(),
    notes: z.string().trim().max(500, 'Notes cannot exceed 500 characters').optional(),
    targetGsm: optionalBoundedMetric(1, 2000, 'Target GSM'),
    targetGsmMin: optionalBoundedMetric(1, 2000, 'Target GSM minimum'),
    targetGsmMax: optionalBoundedMetric(1, 2000, 'Target GSM maximum'),
    assignedInspector: objectIdOrNullSchema,
    manager: objectIdOrNullSchema,
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update',
  });

export const updateProductionStatusSchema = z.object({
  status: z.enum(PRODUCTION_STATUSES, {
    errorMap: () => ({ message: 'Invalid production status' }),
  }),
});
