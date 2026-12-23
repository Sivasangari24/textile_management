import path from 'node:path';
import multer from 'multer';
import { AppError } from './errorHandler.js';

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const MAX_IMAGES_PER_UPLOAD = 5;
export const ALLOWED_IMAGE_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Normalize image MIME aliases (for example image/jpg -> image/jpeg).
 */
export function normalizeImageMimeType(mimetype) {
  const lower = String(mimetype || '').toLowerCase().trim();
  if (lower === 'image/jpg') return 'image/jpeg';
  return lower;
}

/**
 * Verify file magic bytes match an allowed raster image format (JPEG, PNG, or WebP).
 */
export function hasValidImageSignature(buffer, mimetype) {
  const normalizedMime = normalizeImageMimeType(mimetype);
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;

  if (normalizedMime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (normalizedMime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (normalizedMime === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }

  return false;
}

function normalizeUploadError(err) {
  if (!err) return null;
  if (err instanceof AppError || err?.name === 'MulterError') return err;
  const msg = String(err.message || '');
  if (
    msg.includes('Multipart') ||
    msg.includes('Unexpected end of form') ||
    msg.includes('Malformed part')
  ) {
    return new AppError(400, 'Malformed multipart image upload request');
  }
  return err;
}

function createMulterUpload(maxFiles) {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_IMAGE_SIZE_BYTES,
      files: maxFiles,
    },
    fileFilter(_req, file, callback) {
      const normalizedMime = normalizeImageMimeType(file.mimetype);
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime) || (ext && !ALLOWED_EXTENSIONS.has(ext))) {
        return callback(new AppError(400, 'Only JPEG, PNG, and WebP images are allowed'));
      }
      file.normalizedMimeType = normalizedMime;
      return callback(null, true);
    },
  });
}

const singleUpload = createMulterUpload(1);
const multiUpload = createMulterUpload(MAX_IMAGES_PER_UPLOAD);

/**
 * Parse a single `image` multipart file in memory and enforce type, size, and magic-byte checks.
 */
export function uploadSingleImage(req, res, next) {
  singleUpload.single('image')(req, res, (err) => {
    if (err) {
      return next(normalizeUploadError(err));
    }
    if (!req.file) {
      return next(new AppError(400, 'Please attach an image file in the "image" field'));
    }
    const normalizedMime = req.file.normalizedMimeType || normalizeImageMimeType(req.file.mimetype);
    if (!hasValidImageSignature(req.file.buffer, normalizedMime)) {
      return next(
        new AppError(400, 'Uploaded file content does not match a valid JPEG, PNG, or WebP image')
      );
    }
    req.file.normalizedMimeType = normalizedMime;
    return next();
  });
}

/**
 * Parse an optional single `image` multipart file when Content-Type is multipart/form-data.
 */
export function uploadOptionalSingleImage(req, res, next) {
  if (req.is('multipart/form-data')) {
    return uploadSingleImage(req, res, next);
  }
  return next();
}

/**
 * Parse up to 5 `images` multipart files in memory and enforce type, size, and magic-byte checks.
 */
export function uploadMultipleImages(req, res, next) {
  multiUpload.array('images', MAX_IMAGES_PER_UPLOAD)(req, res, (err) => {
    if (err) {
      return next(normalizeUploadError(err));
    }
    const files = Array.isArray(req.files) ? req.files : [];
    if (files.length === 0) {
      return next(new AppError(400, 'Please attach at least one image in the "images" field'));
    }
    for (const file of files) {
      const normalizedMime = file.normalizedMimeType || normalizeImageMimeType(file.mimetype);
      if (!hasValidImageSignature(file.buffer, normalizedMime)) {
        return next(
          new AppError(
            400,
            'Each uploaded file content must match a valid JPEG, PNG, or WebP image'
          )
        );
      }
      file.normalizedMimeType = normalizedMime;
    }
    return next();
  });
}
