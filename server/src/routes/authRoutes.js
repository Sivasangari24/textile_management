import { Router } from 'express';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { User } from '../models/User.js';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { loginSchema } from '../validators/authValidators.js';

function getCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: config.isProduction ? 'none' : 'lax',
    secure: config.isProduction,
    path: '/',
  };
}

/**
 * Create authentication router (login, logout, current user).
 * Public registration is intentionally omitted so roles can only be assigned by admins.
 */
export function createAuthRouter({ config }) {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: config.nodeEnv === 'test' ? 500 : 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many login attempts. Please try again later.' },
  });

  router.post(
    '/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const { email, password } = loginSchema.parse(req.body);

      const user = await User.findOne({ email }).select('+passwordHash');
      if (!user) {
        throw new AppError(401, 'Invalid email or password');
      }

      if (!user.isActive) {
        throw new AppError(403, 'Account is deactivated. Contact an administrator.');
      }

      const validPassword = await user.verifyPassword(password);
      if (!validPassword) {
        throw new AppError(401, 'Invalid email or password');
      }

      const token = jwt.sign(
        { sub: user._id.toString(), role: user.role },
        config.jwtSecret,
        { expiresIn: config.jwtExpiresIn }
      );

      res.cookie(config.cookieName, token, {
        ...getCookieOptions(config),
        maxAge: 24 * 60 * 60 * 1000,
      });

      res.status(200).json({
        user: user.toJSON(),
        token,
      });
    })
  );

  router.post('/logout', (req, res) => {
    res.clearCookie(config.cookieName, getCookieOptions(config));
    res.status(200).json({ message: 'Logged out successfully' });
  });

  router.get('/me', authenticate(config), (req, res) => {
    res.status(200).json({ user: req.user.toJSON() });
  });

  return router;
}
