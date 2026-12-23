import mongoose from 'mongoose';

export const PRODUCTION_STATUSES = Object.freeze([
  'planned',
  'in_progress',
  'ready_for_inspection',
  'inspected',
  'on_hold',
]);

export const PRODUCTION_UNITS = Object.freeze(['meters', 'kg', 'rolls', 'yards']);

const productionSchema = new mongoose.Schema(
  {
    batchCode: {
      type: String,
      required: [true, 'Batch code is required'],
      unique: true,
      trim: true,
      uppercase: true,
      minlength: [3, 'Batch code must be at least 3 characters'],
      maxlength: [40, 'Batch code cannot exceed 40 characters'],
      match: [/^[A-Z0-9_-]+$/, 'Batch code may only contain letters, numbers, hyphens, and underscores'],
    },
    fabricType: {
      type: String,
      required: [true, 'Fabric or product type is required'],
      trim: true,
      minlength: [2, 'Fabric type must be at least 2 characters'],
      maxlength: [100, 'Fabric type cannot exceed 100 characters'],
    },
    quantity: {
      type: Number,
      required: [true, 'Quantity is required'],
      min: [0.01, 'Quantity must be greater than 0'],
    },
    unit: {
      type: String,
      enum: {
        values: PRODUCTION_UNITS,
        message: 'Unit must be meters, kg, rolls, or yards',
      },
      default: 'meters',
      required: true,
    },
    productionDate: {
      type: Date,
      required: [true, 'Production date is required'],
    },
    status: {
      type: String,
      enum: {
        values: PRODUCTION_STATUSES,
        message: 'Invalid production status',
      },
      default: 'planned',
      required: true,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Notes cannot exceed 500 characters'],
      default: '',
    },
    targetGsm: {
      type: Number,
      min: [1, 'Target GSM must be at least 1'],
      max: [2000, 'Target GSM cannot exceed 2000'],
      default: null,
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
    manager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Production manager is required'],
    },
    assignedInspector: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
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

productionSchema.index({ manager: 1, createdAt: -1 });
productionSchema.index({ assignedInspector: 1, createdAt: -1 });

export const Production =
  mongoose.models.Production || mongoose.model('Production', productionSchema);
