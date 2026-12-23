import crypto from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_SIZE_BYTES,
  hasValidImageSignature,
  normalizeImageMimeType,
} from '../middleware/uploadMiddleware.js';

const GEMINI_ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const REQUEST_TIMEOUT_MS = 15000;
const MAX_CACHE_ENTRIES = 200;

export const AI_DEFECT_CATEGORIES = Object.freeze([
  'damage',
  'uneven_thickness',
  'strain_deformation',
  'foreign_material',
  'other_irregularity',
]);

export const AI_DEFECT_CATEGORY_LABELS = Object.freeze({
  damage: 'Damage / Fraying / Broken Yarn',
  uneven_thickness: 'Uneven Thickness / Slubs',
  strain_deformation: 'Strain / Stretching / Deformation',
  foreign_material: 'Foreign Material / Thorn-like Particle',
  other_irregularity: 'Other Visible Irregularity',
});

const CATEGORY_ALIASES = {
  damage: 'damage',
  tear: 'damage',
  hole: 'damage',
  fraying: 'damage',
  broken_yarn: 'damage',
  uneven_thickness: 'uneven_thickness',
  slub: 'uneven_thickness',
  thick_thin: 'uneven_thickness',
  irregular_diameter: 'uneven_thickness',
  strain_deformation: 'strain_deformation',
  strain: 'strain_deformation',
  stretching: 'strain_deformation',
  deformation: 'strain_deformation',
  tension: 'strain_deformation',
  foreign_material: 'foreign_material',
  thorn: 'foreign_material',
  burr: 'foreign_material',
  contamination: 'foreign_material',
  other: 'other_irregularity',
  other_irregularity: 'other_irregularity',
};

const confidenceSchema = z.union([
  z
    .string()
    .trim()
    .transform((val) => val.toLowerCase())
    .pipe(z.enum(['low', 'medium', 'high'])),
  z
    .number()
    .min(0)
    .max(1)
    .transform((score) => (score >= 0.75 ? 'high' : score >= 0.4 ? 'medium' : 'low')),
]);

const categorySchema = z
  .string()
  .trim()
  .transform((val) => {
    const key = val.toLowerCase().replace(/[\s-]+/g, '_');
    if (AI_DEFECT_CATEGORIES.includes(key)) return key;
    if (CATEGORY_ALIASES[key]) return CATEGORY_ALIASES[key];
    return 'other_irregularity';
  });

const rawFindingSchema = z.object({
  category: categorySchema,
  description: z.string().trim().min(2).max(240),
  evidence: z.string().trim().min(2).max(240),
  confidence: confidenceSchema,
});

const structuredFindingsSchema = z.object({
  findings: z.array(rawFindingSchema).max(6),
  limitations: z.string().trim().max(400).optional().default(''),
  confidence: confidenceSchema.optional(),
  needsHumanReview: z.boolean().optional().default(true),
  suspectedDefect: z.string().trim().max(160).optional(),
  explanation: z.string().trim().max(500).optional(),
});

const legacyDefectSchema = z.object({
  suspectedDefect: z.string().trim().min(2).max(160),
  explanation: z.string().trim().min(5).max(500),
  confidence: confidenceSchema,
  needsHumanReview: z.boolean(),
  limitations: z.string().trim().max(400).optional().default(''),
});

function buildInspectionPrompt({ yarnLot = '', defectNotes = '', inspectionType = '', defectDetails = '' }) {
  const contextLines = [];
  if (inspectionType) contextLines.push(`Inspection type: ${inspectionType.replace(/_/g, ' ')}`);
  if (yarnLot) contextLines.push(`Yarn type/lot: ${yarnLot}`);
  if (defectDetails) contextLines.push(`Reported defect details: ${defectDetails}`);
  if (defectNotes) contextLines.push(`Inspector notes: ${defectNotes}`);

  return [
    'You are an advisory textile quality assistant supporting trained human inspectors.',
    'Carefully examine the uploaded fabric or yarn inspection photo for clearly visible signs of:',
    '1. "damage": holes, tears, fraying, broken or missing yarn',
    '2. "uneven_thickness": thick/thin places, slubs, irregular diameter',
    '3. "strain_deformation": stretching, tension distortion, deformation',
    '4. "foreign_material": thorn-like burrs, debris, embedded particles, surface contamination',
    '5. "other_irregularity": other clearly visible visual irregularities',
    'Important safety rules:',
    '- Be cautious and advisory only. Never declare an inspection passed or failed.',
    '- Do NOT claim exact thickness, GSM, or strain measurements without a visible calibration/measuring scale.',
    '- If the image is unclear, blurry, obstructed, or shows no obvious visible defect, state that in "limitations" and return an empty "findings" array with needsHumanReview: true.',
    contextLines.length ? contextLines.join('\n') : '',
    'Respond ONLY with a valid JSON object matching this exact structure:',
    '{',
    '  "findings": [',
    '    {',
    '      "category": "damage" | "uneven_thickness" | "strain_deformation" | "foreign_material" | "other_irregularity",',
    '      "description": "concise defect description without unverified numeric measurements",',
    '      "evidence": "specific visual region or pattern seen in the image",',
    '      "confidence": "low" | "medium" | "high"',
    '    }',
    '  ],',
    '  "limitations": "image quality limits, scale constraints, or confirmation that no clear defect is visible",',
    '  "confidence": "low" | "medium" | "high",',
    '  "needsHumanReview": true',
    '}',
  ]
    .filter(Boolean)
    .join('\n');
}

function stripJsonCodeFences(rawText) {
  const withoutThinking = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const fencedMatch = withoutThinking.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fencedMatch ? fencedMatch[1].trim() : withoutThinking;
}

function mapLegacyToCategory(text) {
  const lower = String(text || '').toLowerCase();
  if (/hole|tear|fray|broken|missing/.test(lower)) return 'damage';
  if (/slub|thick|thin|diameter|uneven|hairiness/.test(lower)) return 'uneven_thickness';
  if (/strain|stretch|deform|tension/.test(lower)) return 'strain_deformation';
  if (/thorn|burr|particle|foreign|stain|contamin/.test(lower)) return 'foreign_material';
  return 'other_irregularity';
}

export function parseStructuredDefectOutput(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Empty AI response');
  }
  const cleaned = stripJsonCodeFences(rawText);
  const parsed = JSON.parse(cleaned);

  if (Array.isArray(parsed?.findings)) {
    const validated = structuredFindingsSchema.parse(parsed);
    const findings = validated.findings.map((item, idx) => ({
      id: `ai-finding-${idx + 1}`,
      category: item.category,
      description: item.description,
      evidence: item.evidence,
      confidence: item.confidence,
      reviewStatus: 'pending',
    }));

    const first = findings[0];
    const overallConfidence = validated.confidence || first?.confidence || 'low';
    const suspectedDefect =
      validated.suspectedDefect ||
      (first ? first.description : 'No clear defect confirmed visually');
    const explanation =
      validated.explanation ||
      (findings.length > 0
        ? findings.map((f) => `${f.description} (${f.evidence})`).join('; ')
        : validated.limitations || 'No clearly visible textile defect detected in this frame.');

    return {
      suspectedDefect: suspectedDefect.slice(0, 160),
      explanation: explanation.slice(0, 500),
      confidence: overallConfidence,
      needsHumanReview: validated.needsHumanReview ?? true,
      limitations: validated.limitations || '',
      findings,
    };
  }

  const legacy = legacyDefectSchema.parse(parsed);
  const isNoDefect = /no obvious|none|no defect|no clear defect/i.test(legacy.suspectedDefect);
  const findings = isNoDefect
    ? []
    : [
        {
          id: 'ai-finding-1',
          category: mapLegacyToCategory(`${legacy.suspectedDefect} ${legacy.explanation}`),
          description: legacy.suspectedDefect.slice(0, 240),
          evidence: legacy.explanation.slice(0, 240),
          confidence: legacy.confidence,
          reviewStatus: 'pending',
        },
      ];

  return {
    suspectedDefect: legacy.suspectedDefect,
    explanation: legacy.explanation,
    confidence: legacy.confidence,
    needsHumanReview: legacy.needsHumanReview,
    limitations: legacy.limitations || 'Advisory visual review only; verify physically with a reference scale.',
    findings,
  };
}

function isAllowedCloudinaryUrl(imageUrl) {
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  return host === 'res.cloudinary.com' || host.endsWith('.cloudinary.com');
}

function inferImageMimeFromSignature(buffer) {
  for (const mime of ALLOWED_IMAGE_MIME_TYPES) {
    if (hasValidImageSignature(buffer, mime)) {
      return mime;
    }
  }
  return null;
}

async function fetchValidatedCloudinaryImage(imageUrl, fetchFn) {
  if (!isAllowedCloudinaryUrl(imageUrl)) {
    throw new AppError(400, 'Image URL must be an HTTPS Cloudinary URL');
  }

  let response;
  try {
    response = await fetchFn(imageUrl, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new AppError(502, 'Could not fetch uploaded image for defect analysis');
  }

  if (!response?.ok) {
    throw new AppError(400, 'Uploaded image could not be accessed at the provided Cloudinary URL');
  }

  const contentLength = Number(response.headers?.get?.('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_SIZE_BYTES) {
    throw new AppError(413, 'Image exceeds the 5 MB analysis limit');
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (buffer.length === 0) {
    throw new AppError(400, 'Uploaded image is empty');
  }
  if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
    throw new AppError(413, 'Image exceeds the 5 MB analysis limit');
  }

  const rawContentType = (response.headers?.get?.('content-type') || '').split(';')[0];
  let mimeType = normalizeImageMimeType(rawContentType);
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mimeType)) {
    mimeType = inferImageMimeFromSignature(buffer);
  }

  if (!mimeType || !hasValidImageSignature(buffer, mimeType)) {
    throw new AppError(400, 'Image URL does not point to a valid JPEG, PNG, or WebP image');
  }

  return { buffer, mimeType };
}

class ProviderRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function callGeminiVision({
  fetchFn,
  apiKey,
  model,
  mimeType,
  base64Data,
  prompt,
}) {
  const endpoint = `${GEMINI_ENDPOINT_BASE}/${encodeURIComponent(model)}:generateContent`;
  const response = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        response_mime_type: 'application/json',
        temperature: 0.2,
        maxOutputTokens: 500,
      },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response?.ok) {
    throw new ProviderRequestError(response?.status || 502, 'Gemini provider rejected request');
  }

  const data = await response.json();
  const textParts = data?.candidates?.[0]?.content?.parts
    ?.map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('');

  return parseStructuredDefectOutput(textParts);
}

async function callGroqVision({
  fetchFn,
  apiKey,
  model,
  mimeType,
  base64Data,
  prompt,
}) {
  const response = await fetchFn(GROQ_CHAT_COMPLETIONS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 500,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${base64Data}`,
              },
            },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response?.ok) {
    throw new ProviderRequestError(response?.status || 502, 'Groq provider rejected request');
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  return parseStructuredDefectOutput(content);
}

function storeBoundedCache(cache, key, value) {
  if (!key || !value) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

/**
 * Create an AI-assisted textile/yarn defect analyzer with Gemini primary, Groq fallback,
 * single-attempt rate-limit safety, and SHA-256/URL result deduplication.
 * Never logs or exposes API keys, image bytes, or raw upstream provider payloads.
 */
export function createDefectAnalysisService(config, { fetchFn = globalThis.fetch } = {}) {
  const aiConfig = config.ai || {};
  const geminiConfigured = Boolean(aiConfig.geminiConfigured && aiConfig.geminiApiKey);
  const groqConfigured = Boolean(aiConfig.groqConfigured && aiConfig.groqApiKey);
  const analysisCache = new Map();

  return {
    isGeminiConfigured() {
      return geminiConfigured;
    },

    isGroqConfigured() {
      return groqConfigured;
    },

    isConfigured() {
      return geminiConfigured || groqConfigured;
    },

    async analyzeDefect({
      buffer,
      mimeType,
      imageUrl,
      imagePublicId = null,
      yarnLot = '',
      defectNotes = '',
      inspectionType = '',
      defectDetails = '',
      retry = false,
    }) {
      if (!geminiConfigured && !groqConfigured) {
        throw new AppError(
          503,
          'AI defect detection is not configured on the server. Set GEMINI_API_KEY or GROQ_API_KEY in server/.env, or continue by saving the inspection manually.'
        );
      }

      if (typeof fetchFn !== 'function') {
        throw new AppError(503, 'HTTP client unavailable for AI defect analysis');
      }

      // Fast cache check by URL or Cloudinary publicId before downloading image again
      if (!retry) {
        if (imageUrl && analysisCache.has(`url:${imageUrl}`)) {
          return { ...analysisCache.get(`url:${imageUrl}`), reusedExisting: true };
        }
        if (imagePublicId && analysisCache.has(`pid:${imagePublicId}`)) {
          return { ...analysisCache.get(`pid:${imagePublicId}`), reusedExisting: true };
        }
      }

      let resolvedBuffer = buffer;
      let resolvedMime = normalizeImageMimeType(mimeType);

      if (resolvedBuffer) {
        if (!Buffer.isBuffer(resolvedBuffer) || resolvedBuffer.length === 0) {
          throw new AppError(400, 'Image file cannot be empty');
        }
        if (resolvedBuffer.length > MAX_IMAGE_SIZE_BYTES) {
          throw new AppError(413, 'Image exceeds the 5 MB analysis limit');
        }
        if (!hasValidImageSignature(resolvedBuffer, resolvedMime)) {
          throw new AppError(400, 'Uploaded image must be a valid JPEG, PNG, or WebP file');
        }
      } else if (imageUrl) {
        const fetched = await fetchValidatedCloudinaryImage(imageUrl, fetchFn);
        resolvedBuffer = fetched.buffer;
        resolvedMime = fetched.mimeType;
      } else {
        throw new AppError(400, 'Provide an uploaded image file or Cloudinary image URL');
      }

      const imageHash = crypto.createHash('sha256').update(resolvedBuffer).digest('hex');
      if (!retry && analysisCache.has(`sha:${imageHash}`)) {
        const cached = analysisCache.get(`sha:${imageHash}`);
        if (imageUrl) storeBoundedCache(analysisCache, `url:${imageUrl}`, cached);
        if (imagePublicId) storeBoundedCache(analysisCache, `pid:${imagePublicId}`, cached);
        return { ...cached, reusedExisting: true };
      }

      const base64Data = resolvedBuffer.toString('base64');
      const prompt = buildInspectionPrompt({
        yarnLot,
        defectNotes,
        inspectionType,
        defectDetails,
      });

      let geminiAttempted = false;
      let sawQuotaLimit = false;

      if (geminiConfigured) {
        geminiAttempted = true;
        try {
          const result = await callGeminiVision({
            fetchFn,
            apiKey: aiConfig.geminiApiKey,
            model: aiConfig.geminiModel || 'gemini-3.5-flash-lite',
            mimeType: resolvedMime,
            base64Data,
            prompt,
          });

          const responsePayload = {
            ...result,
            status: 'complete',
            advisoryOnly: true,
            providerUsed: 'gemini',
            providerLabel: 'Gemini Vision (Primary)',
            fallbackUsed: false,
            providerStatus: 'Analyzed with Gemini Vision (Primary · advisory only)',
            imageHash,
            imageUrl: imageUrl || null,
            imagePublicId: imagePublicId || null,
            reusedExisting: false,
            analyzedAt: new Date().toISOString(),
          };
          storeBoundedCache(analysisCache, `sha:${imageHash}`, responsePayload);
          if (imageUrl) storeBoundedCache(analysisCache, `url:${imageUrl}`, responsePayload);
          if (imagePublicId) storeBoundedCache(analysisCache, `pid:${imagePublicId}`, responsePayload);
          return responsePayload;
        } catch (err) {
          if (err?.status === 429) sawQuotaLimit = true;
          // Fall back once to Groq without exposing provider details or credentials.
        }
      }

      if (groqConfigured) {
        try {
          const result = await callGroqVision({
            fetchFn,
            apiKey: aiConfig.groqApiKey,
            model: aiConfig.groqModel || 'qwen/qwen3.8-27b',
            mimeType: resolvedMime,
            base64Data,
            prompt,
          });

          const responsePayload = {
            ...result,
            status: 'complete',
            advisoryOnly: true,
            providerUsed: 'groq',
            providerLabel: 'Groq Vision (Fallback)',
            fallbackUsed: true,
            providerStatus: geminiAttempted
              ? 'Primary Gemini provider unavailable; analyzed with Groq Vision fallback (advisory only)'
              : 'Primary Gemini key not set; analyzed with Groq Vision fallback (advisory only)',
            imageHash,
            imageUrl: imageUrl || null,
            imagePublicId: imagePublicId || null,
            reusedExisting: false,
            analyzedAt: new Date().toISOString(),
          };
          storeBoundedCache(analysisCache, `sha:${imageHash}`, responsePayload);
          if (imageUrl) storeBoundedCache(analysisCache, `url:${imageUrl}`, responsePayload);
          if (imagePublicId) storeBoundedCache(analysisCache, `pid:${imagePublicId}`, responsePayload);
          return responsePayload;
        } catch (err) {
          if (err?.status === 429) sawQuotaLimit = true;
        }
      }

      if (sawQuotaLimit) {
        throw new AppError(
          429,
          'Free-tier AI quota or rate limit was reached. Your inspection details and uploaded photo are preserved—save manually or click Retry Analysis shortly.'
        );
      }

      throw new AppError(
        503,
        'AI defect detection could not analyze this photo right now. Please inspect the yarn manually and save your record.'
      );
    },
  };
}
