import { Router } from 'express';
import mongoose from 'mongoose';
import { Notification } from '../models/Notification.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * Create in-app assignment notification routes scoped strictly to the logged-in user.
 */
export function createNotificationRouter({ config }) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      const filter = { recipient: req.user._id };
      if (String(req.query.unreadOnly || '').toLowerCase() === 'true') {
        filter.isRead = false;
      }

      const [notifications, unreadCount] = await Promise.all([
        Notification.find(filter)
          .sort({ isRead: 1, assignedAt: -1, createdAt: -1 })
          .limit(30),
        Notification.countDocuments({ recipient: req.user._id, isRead: false }),
      ]);

      res.status(200).json({ notifications, unreadCount });
    })
  );

  router.patch(
    '/read-all',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      await Notification.updateMany(
        { recipient: req.user._id, isRead: false },
        { $set: { isRead: true, readAt: new Date() } }
      );

      res.status(200).json({ unreadCount: 0 });
    })
  );

  router.patch(
    '/:id/read',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER, ROLES.PRODUCTION_INSPECTOR),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid notification identifier');
      }

      const notification = await Notification.findById(req.params.id);
      if (!notification) {
        throw new AppError(404, 'Alert not found');
      }

      if (!notification.recipient.equals(req.user._id)) {
        throw new AppError(403, 'You can only mark your own alerts as read');
      }

      if (!notification.isRead) {
        notification.isRead = true;
        notification.readAt = new Date();
        await notification.save();
      }

      const unreadCount = await Notification.countDocuments({
        recipient: req.user._id,
        isRead: false,
      });

      res.status(200).json({ notification, unreadCount });
    })
  );

  return router;
}
