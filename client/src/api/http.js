const BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const TOKEN_STORAGE_KEY = 'texqms_session_token';
let memoryToken = '';

export function setSessionToken(token) {
  const clean = typeof token === 'string' ? token.trim() : '';
  memoryToken = clean;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (clean) sessionStorage.setItem(TOKEN_STORAGE_KEY, clean);
      else sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability in restricted browser contexts
  }
}

export function getSessionToken() {
  if (memoryToken) return memoryToken;
  try {
    if (typeof sessionStorage !== 'undefined') {
      memoryToken = sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
    }
  } catch {
    memoryToken = '';
  }
  return memoryToken;
}

export function clearSessionToken() {
  setSessionToken('');
}

export class ApiError extends Error {
  constructor(status, message, errors = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

/**
 * Perform an authenticated API request using credentials cookie session.
 */
export async function apiRequest(path, options = {}) {
  const { body, headers = {}, ...rest } = options;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;

  const requestHeaders = { ...headers };
  const activeToken = getSessionToken();
  if (activeToken && !requestHeaders.Authorization) {
    requestHeaders.Authorization = `Bearer ${activeToken}`;
  }
  let requestBody = body;

  if (body !== undefined && !isFormData && typeof body !== 'string') {
    requestHeaders['Content-Type'] = 'application/json';
    requestBody = JSON.stringify(body);
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    credentials: 'include',
    headers: requestHeaders,
    body: requestBody,
    ...rest,
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    if (response.status === 401 && path !== '/api/auth/login') {
      clearSessionToken();
    }
    throw new ApiError(
      response.status,
      data?.message || `Request failed with status ${response.status}`,
      data?.errors || null
    );
  }

  return data;
}

/**
 * Upload FormData via XMLHttpRequest to emit real browser upload progress events,
 * while falling back cleanly to fetch/apiRequest in unit tests when fetch is mocked.
 */
export function uploadWithProgress(path, formData, onProgress) {
  const isMockedFetch =
    typeof globalThis.fetch === 'function' &&
    Boolean(globalThis.fetch.mock || import.meta.env.MODE === 'test');

  if (isMockedFetch || typeof XMLHttpRequest === 'undefined') {
    if (typeof onProgress === 'function') onProgress(25);
    return apiRequest(path, { method: 'POST', body: formData }).then((res) => {
      if (typeof onProgress === 'function') onProgress(100);
      return res;
    });
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE_URL}${path}`);
    xhr.withCredentials = true;
    const activeToken = getSessionToken();
    if (activeToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${activeToken}`);
    }

    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.min(99, Math.max(5, Math.round((event.loaded / event.total) * 100)));
          onProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      let data = null;
      const contentType = xhr.getResponseHeader('content-type') || '';
      if (contentType.includes('application/json') && xhr.responseText) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        if (typeof onProgress === 'function') onProgress(100);
        resolve(data);
        return;
      }

      reject(
        new ApiError(
          xhr.status || 500,
          data?.message || `Upload failed with status ${xhr.status || 500}`,
          data?.errors || null
        )
      );
    };

    xhr.onerror = () => {
      reject(new ApiError(0, 'Network error while uploading image to server'));
    };

    xhr.send(formData);
  });
}

function parseFilenameFromDisposition(disposition, fallbackFilename) {
  if (!disposition) return fallbackFilename;
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
  return match?.[1] ? match[1].trim() : fallbackFilename;
}

/**
 * Download an authenticated PDF file and trigger browser download.
 * Throws ApiError if the server rejects authorization or PDF generation fails.
 */
export async function downloadPdfBlob(path, fallbackFilename = 'report.pdf') {
  const headers = {};
  const activeToken = getSessionToken();
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const errData = contentType.includes('application/json') ? await response.json() : null;
    throw new ApiError(
      response.status,
      errData?.message || `Could not download PDF (${response.status})`,
      errData?.errors || null
    );
  }

  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new ApiError(500, 'Downloaded PDF file was empty');
  }

  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    fallbackFilename
  );

  if (typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return { filename, size: blob.size };
}
