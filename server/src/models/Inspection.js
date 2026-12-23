import mongoose from 'mongoose';

export const INSPECTION_TYPES = Object.freeze([
  'in_process',
  'final_fabric',
  'shrinkage_gsm',
  'visual_defect',
]);

export const INSPECTION_RESULTS = Object.freeze([
  'pending',
  'passed',
  'conditional_pass',
  'failed',
]);

export const GSM_UNITS = Object.freeze(['g/m²', 'gsm', 'oz/yd²']);

const inspectionSchema = new mongoose.Schema(
  {
    productionBatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Production',
      required: [true, 'Production batch is required'],
    },
    inspector: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Inspector is required'],
    },
    inspectionDate: {
      type: Date,
      required: [true, 'Inspection date is required'],
      default: Date.now,
    },
    inspectionType: {
      type: String,
      enum: {
        values: INSPECTION_TYPES,
        message: 'Invalid inspection type',
      },
      required: [true, 'Inspection type is required'],
      default: 'final_fabric',
    },
    result: {
      type: String,
      enum: {
        values: INSPECTION_RESULTS,
        message: 'Result must be pending, passed, conditional_pass, or failed',
      },
      required: [true, 'Inspection result is required'],
      default: 'pending',
    },
    measuredGsm: {
      type: Number,
      min: [0.1, 'Measured GSM must be positive'],
      max: [2000, 'Measured GSM cannot exceed 2000'],
      default: null,
    },
    gsmUnit: {
      type: String,
      enum: {
        values: GSM_UNITS,
        message: 'GSM unit must be g/m², gsm, or oz/yd²',
      },
      default: 'g/m²',
      required: true,
    },
    targetGsmMin: {
      type: Number,
      min: [1, 'Minimum target GSM must be at least 1'],
      max: [2000, 'Minimum target GSM cannot exceed 2000'],
      default: null,
    },
    targetGsmMax: {
      type: Number,
      min: [1, 'Maximum target GSM must be at least 1'],
      max: [2000, 'Maximum target GSM cannot exceed 2000'],
      default: null,
    },
    shrinkagePercent: {
      type: Number,
      min: [0, 'Shrinkage percent cannot be negative'],
      max: [100, 'Shrinkage percent cannot exceed 100'],
      default: null,
    },
    defectCount: {
      type: Number,
      required: [true, 'Defect count is required'],
      min: [0, 'Defect count cannot be negative'],
      default: 0,
    },
    defectDetails: {
      type: String,
      trim: true,
      maxlength: [400, 'Defect details cannot exceed 400 characters'],
      default: '',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [600, 'Notes cannot exceed 600 characters'],
      default: '',
    },
    imageUrl: {
      type: String,
      trim: true,
      default: null,
      validate: {
        validator(val) {
          if (val === null || val === '') return true;
          return /^https?:\/\/.+/.test(val) && !val.startsWith('data:');
        },
        message: 'Image URL must be an external HTTP(S) URL, not embedded binary data',
      },
    },
    imagePublicId: {
      type: String,
      trim: true,
      maxlength: [200, 'Image public ID cannot exceed 200 characters'],
      default: null,
    },
    aiInspection: {
      type: new mongoose.Schema(
        {
          status: {
            type: String,
            enum: ['none', 'pending', 'complete', 'failed'],
            default: 'none',
          },
          findings: {
            type: [
              new mongoose.Schema(
                {
                  id: { type: String, trim: true, maxlength: 60, required: true },
                  category: {
                    type: String,
                    enum: [
                      'damage',
                      'uneven_thickness',
                      'strain_deformation',
                      'foreign_material',
                      'other_irregularity',
                    ],
                    required: true,
                  },
                  description: { type: String, trim: true, maxlength: 240, required: true },
                  evidence: { type: String, trim: true, maxlength: 240, required: true },
                  confidence: { type: String, enum: ['low', 'medium', 'high'], required: true },
                  reviewStatus: {
                    type: String,
                    enum: ['pending', 'accepted', 'dismissed'],
                    default: 'pending',
                  },
                },
                { _id: false }
              ),
            ],
            default: [],
          },
          limitations: { type: String, trim: true, maxlength: 400, default: '' },
          providerUsed: { type: String, enum: ['gemini', 'groq'], default: null },
          providerLabel: { type: String, trim: true, maxlength: 120, default: '' },
          providerStatus: { type: String, trim: true, maxlength: 220, default: '' },
          fallbackUsed: { type: Boolean, default: false },
          needsHumanReview: { type: Boolean, default: true },
          advisoryOnly: { type: Boolean, default: true },
          imageUrl: { type: String, trim: true, default: null },
          imagePublicId: { type: String, trim: true, maxlength: 200, default: null },
          imageHash: { type: String, trim: true, maxlength: 128, default: null },
          errorMessage: { type: String, trim: true, maxlength: 300, default: '' },
          analyzedAt: { type: Date, default: null },
          reviewedAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

inspectionSchema.index({ productionBatch: 1, inspectionDate: -1 });
inspectionSchema.index({ inspector: 1, inspectionDate: -1 });

export const Inspection =
  mongoose.models.Inspection || mongoose.model('Inspection', inspectionSchema);
