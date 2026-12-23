import mongoose from 'mongoose';

export const NOTIFICATION_TYPES = Object.freeze(['batch_assigned']);

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Notification recipient is required'],
    },
    type: {
      type: String,
      enum: NOTIFICATION_TYPES,
      default: 'batch_assigned',
      required: true,
    },
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Production',
      required: [true, 'Production batch reference is required'],
    },
    batchCode: {
      type: String,
      required: [true, 'Batch code is required'],
      trim: true,
    },
    productType: {
      type: String,
      required: [true, 'Product or fabric type is required'],
      trim: true,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    assignedByName: {
      type: String,
      trim: true,
      default: '',
    },
    assignedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    isRead: {
      type: Boolean,
      default: false,
      required: true,
    },
    readAt: {
      type: Date,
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

notificationSchema.index({ recipient: 1, isRead: 1, assignedAt: -1 });

export const Notification =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
