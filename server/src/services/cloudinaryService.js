import { v2 as cloudinary } from 'cloudinary';
import { AppError } from '../middleware/errorHandler.js';

/**
 * Create a Cloudinary upload/delete adapter bound to validated server env configuration.
 * Never returns API keys or secrets to callers.
 */
export function createCloudinaryService(config) {
  const configured = Boolean(config.cloudinary?.isConfigured);

  if (configured) {
    cloudinary.config({
      cloud_name: config.cloudinary.cloudName,
      api_key: config.cloudinary.apiKey,
      api_secret: config.cloudinary.apiSecret,
      secure: true,
    });
  }

  async function uploadImageToFolder(buffer, folder) {
    if (!configured) {
      throw new AppError(
        503,
        'Cloudinary image upload is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in server/.env to enable uploads.'
      );
    }

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AppError(400, 'Uploaded image file is empty');
    }

    let result;
    try {
      result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder,
            resource_type: 'image',
            allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
            timeout: 30000,
          },
          (error, uploadResult) => {
            if (error) return reject(error);
            return resolve(uploadResult);
          }
        );
        stream.end(buffer);
      });
    } catch (err) {
      const httpCode = Number(err?.http_code);
      if (httpCode === 400) {
        throw new AppError(400, 'Cloudinary rejected the uploaded image format or payload.');
      }
      if (httpCode === 401 || httpCode === 403) {
        throw new AppError(
          502,
          'Cloudinary authentication failed. Verify server Cloudinary credentials.'
        );
      }
      throw new AppError(502, 'Cloudinary upload failed. Please try again.');
    }

    if (!result?.secure_url || !result?.public_id) {
      throw new AppError(502, 'Image upload did not return a valid Cloudinary URL');
    }

    return {
      imageUrl: result.secure_url,
      imagePublicId: result.public_id,
    };
  }

  async function deleteImage(publicId) {
    if (!configured || !publicId) return;
    try {
      await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[Cloudinary Cleanup Warning]', err.message);
      }
    }
  }

  return {
    isConfigured() {
      return configured;
    },

    uploadYarnImage(buffer) {
      return uploadImageToFolder(buffer, 'textile-quality/yarn-inspections');
    },

    uploadInspectionImage(buffer) {
      return uploadImageToFolder(buffer, 'textile-quality/inspections');
    },

    deleteImage,
    deleteYarnImage: deleteImage,
  };
}
