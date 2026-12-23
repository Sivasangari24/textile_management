import { Router } from 'express';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { ROLES } from '../constants/roles.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { createUserSchema, updateUserSchema } from '../validators/authValidators.js';

/**
 * Create user management router.
 * Admin manages users; production managers and admins can list active inspectors.
 */
export function createUserRouter({ config }) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/inspectors',
    authorize(ROLES.ADMIN, ROLES.PRODUCTION_MANAGER),
    asyncHandler(async (_req, res) => {
      const inspectors = await User.find({
        role: ROLES.PRODUCTION_INSPECTOR,
        isActive: true,
      })
        .select('name email role isActive')
        .sort({ name: 1 });

      res.status(200).json({ inspectors });
    })
  );

  router.get(
    '/managers',
    authorize(ROLES.ADMIN),
    asyncHandler(async (_req, res) => {
      const managers = await User.find({
        role: { $in: [ROLES.PRODUCTION_MANAGER, ROLES.ADMIN] },
        isActive: true,
      })
        .select('name email role isActive')
        .sort({ name: 1 });

      res.status(200).json({ managers });
    })
  );

  router.get(
    '/',
    authorize(ROLES.ADMIN),
    asyncHandler(async (_req, res) => {
      const users = await User.find().select('-passwordHash').sort({ createdAt: -1 });
      res.status(200).json({ users });
    })
  );

  router.post(
    '/',
    authorize(ROLES.ADMIN),
    asyncHandler(async (req, res) => {
      const { name, email, password, role, isActive } = createUserSchema.parse(req.body);

      const existing = await User.findOne({ email });
      if (existing) {
        throw new AppError(409, 'A user with this email already exists');
      }

      const passwordHash = await User.hashPassword(password);
      const user = await User.create({
        name,
        email,
        passwordHash,
        role,
        isActive,
      });

      res.status(201).json({ user: user.toJSON() });
    })
  );

  router.patch(
    '/:id',
    authorize(ROLES.ADMIN),
    asyncHandler(async (req, res) => {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'Invalid user identifier');
      }

      const updates = updateUserSchema.parse(req.body);
      const targetUser = await User.findById(req.params.id).select('-passwordHash');
      if (!targetUser) {
        throw new AppError(404, 'User not found');
      }

      const isSelf = targetUser._id.equals(req.user._id);
      if (isSelf && (updates.isActive === false || (updates.role && updates.role !== ROLES.ADMIN))) {
        throw new AppError(
          400,
          'You cannot change your own role or deactivate your own admin account'
        );
      }

      if (updates.name !== undefined) targetUser.name = updates.name;
      if (updates.role !== undefined) targetUser.role = updates.role;
      if (updates.isActive !== undefined) targetUser.isActive = updates.isActive;
      if (updates.password !== undefined) {
        targetUser.passwordHash = await User.hashPassword(updates.password);
      }

      await targetUser.save();
      res.status(200).json({ user: targetUser.toJSON() });
    })
  );

  return router;
}
