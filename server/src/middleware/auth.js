import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { AppError } from './errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';

function extractToken(req, cookieName) {
  const authHeader = req.headers.authorization;
  if (authHeader !== undefined) {
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'Invalid authorization header format');
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError(401, 'Invalid or missing bearer token');
    }
    return token;
  }

  const cookieToken = req.cookies?.[cookieName];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }

  return null;
}

/**
 * Verify JWT token from Bearer header or HttpOnly cookie and load active user.
 */
export function authenticate(config) {
  return asyncHandler(async (req, _res, next) => {
    const token = extractToken(req, config.cookieName);
    if (!token) {
      throw new AppError(401, 'Authentication required');
    }

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw new AppError(401, 'Invalid or expired authentication token');
    }

    if (!payload?.sub) {
      throw new AppError(401, 'Invalid authentication token payload');
    }

    const user = await User.findById(payload.sub).select('-passwordHash');
    if (!user || !user.isActive) {
      throw new AppError(401, 'Account not found or inactive');
    }

    req.user = user;
    next();
  });
}

/**
 * Require the authenticated user to hold one of the permitted roles.
 */
export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'You do not have permission to perform this action'));
    }
    return next();
  };
}
