import mongoose from 'mongoose';

export const YARN_INSPECTION_RESULTS = Object.freeze([
  'pending',
  'passed',
  'recheck',
  'failed',
]);

const yarnImageSchema = new mongoose.Schema(
  {
    imageUrl: {
      type: String,
      required: [true, 'Image URL is required'],
      trim: true,
      validate: {
        validator(val) {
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
  },
  { _id: false }
);

const yarnInspectionSchema = new mongoose.Schema(
  {
    productionBatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Production',
      required: [true, 'Production batch is required'],
    },
    inspection: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Inspection',
      default: null,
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
    yarnLot: {
      type: String,
      required: [true, 'Yarn type or lot is required'],
      trim: true,
      minlength: [2, 'Yarn type or lot must be at least 2 characters'],
      maxlength: [80, 'Yarn type or lot cannot exceed 80 characters'],
    },
    yarnCountNe: {
      type: Number,
      min: [1, 'Yarn count (Ne) must be at least 1'],
      max: [300, 'Yarn count (Ne) cannot exceed 300'],
      default: null,
    },
    tensileStrengthCn: {
      type: Number,
      min: [1, 'Tensile strength must be at least 1 cN'],
      max: [50000, 'Tensile strength cannot exceed 50000 cN'],
      default: null,
    },
    evennessPercent: {
      type: Number,
      min: [0, 'Evenness U% cannot be negative'],
      max: [100, 'Evenness U% cannot exceed 100'],
      default: null,
    },
    result: {
      type: String,
      enum: {
        values: YARN_INSPECTION_RESULTS,
        message: 'Result must be pending, passed, recheck, or failed',
      },
      required: [true, 'Inspection result is required'],
      default: 'pending',
    },
    defectNotes: {
      type: String,
      trim: true,
      maxlength: [500, 'Defect notes cannot exceed 500 characters'],
      default: '',
    },
    defectCount: {
      type: Number,
      min: [0, 'Defect count cannot be negative'],
      default: 0,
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
    images: {
      type: [yarnImageSchema],
      default: [],
    },
    aiAnalysis: {
      type: new mongoose.Schema(
        {
          suspectedDefect: { type: String, trim: true, maxlength: 160, required: true },
          explanation: { type: String, trim: true, maxlength: 500, required: true },
          confidence: { type: String, enum: ['low', 'medium', 'high'], required: true },
          needsHumanReview: { type: Boolean, default: true },
          advisoryOnly: { type: Boolean, default: true },
          reviewStatus: {
            type: String,
            enum: ['pending', 'accepted', 'dismissed'],
            default: 'pending',
          },
          providerUsed: { type: String, enum: ['gemini', 'groq'], required: true },
          fallbackUsed: { type: Boolean, default: false },
          providerStatus: { type: String, trim: true, maxlength: 200, default: '' },
          analyzedAt: { type: Date, default: Date.now },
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

yarnInspectionSchema.index({ productionBatch: 1, inspectionDate: -1 });
yarnInspectionSchema.index({ inspector: 1, inspectionDate: -1 });

export const YarnInspection =
  mongoose.models.YarnInspection || mongoose.model('YarnInspection', yarnInspectionSchema);
