export const YARN_RESULT_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'passed', label: 'Passed' },
  { value: 'recheck', label: 'Recheck' },
  { value: 'failed', label: 'Failed' },
];

export const MAX_YARN_IMAGES = 5;
export const MAX_YARN_IMAGE_BYTES = 5 * 1024 * 1024;
export const ACCEPTED_YARN_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

function hasAcceptedExtension(name) {
  return /\.(jpe?g|png|webp)$/i.test(String(name || ''));
}

export function validateYarnImageFile(file) {
  if (!file) return '';
  const mime = String(file.type || '').toLowerCase();
  const validMime = ACCEPTED_YARN_IMAGE_TYPES.includes(mime);
  const validByExtFallback = !mime && hasAcceptedExtension(file.name);
  if (!validMime && !validByExtFallback) {
    return 'Please select a JPEG, PNG, or WebP image file.';
  }
  if (file.size === 0) {
    return 'Selected image file is empty.';
  }
  if (file.size > MAX_YARN_IMAGE_BYTES) {
    return 'Image file size must be 5 MB or smaller.';
  }
  return '';
}

export function formatImageFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function normalizeRecordImages(record) {
  if (!record) return [];
  if (Array.isArray(record.images) && record.images.length > 0) {
    return record.images.filter((img) => img && img.imageUrl);
  }
  if (record.imageUrl) {
    return [{ imageUrl: record.imageUrl, imagePublicId: record.imagePublicId || null }];
  }
  return [];
}
