import { ZodError } from 'zod';

/**
 * Operational error with HTTP status code and optional validation field details.
 */
export class AppError extends Error {
  constructor(statusCode, message, errors = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

export function notFoundHandler(req, res) {
  res.status(404).json({ message: 'Route not found' });
}

/**
 * Convert known validation, auth, database, and operational errors into safe JSON responses.
 */
export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      message: err.message,
      ...(err.errors ? { errors: err.errors } : {}),
    });
  }

  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));
    return res.status(400).json({
      message: 'Validation failed',
      errors,
    });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON request body' });
  }

  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request payload exceeds size limit' });
  }

  if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') {
    return res.status(401).json({ message: 'Invalid or expired authentication token' });
  }

  if (err?.name === 'ValidationError' && err.errors) {
    const errors = Object.entries(err.errors).map(([field, detail]) => ({
      field,
      message: detail.message,
    }));
    return res.status(400).json({
      message: 'Validation failed',
      errors,
    });
  }

  if (err?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid identifier format' });
  }

  if (err?.code === 11000) {
    const duplicateFields = err.keyPattern ? Object.keys(err.keyPattern) : [];
    const fieldName = duplicateFields[0] || 'record';
    return res.status(409).json({
      message: `A record with this ${fieldName} already exists`,
    });
  }

  if (err?.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res
        .status(413)
        .json({ message: 'Uploaded image exceeds the maximum allowed size (5 MB)' });
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return res
        .status(400)
        .json({ message: 'You can upload at most 5 images in a single request' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({
        message:
          'Unexpected upload field name or too many files. Use "image" (single) or "images" (up to 5 files).',
      });
    }
    return res.status(400).json({ message: 'Invalid image upload request' });
  }

  if (err?.message === 'Origin not allowed by CORS') {
    return res.status(403).json({ message: 'CORS origin not permitted' });
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error('[Server Error]', err);
  }

  return res.status(500).json({ message: 'Internal server error' });
}
