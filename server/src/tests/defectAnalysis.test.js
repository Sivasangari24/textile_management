import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { createDefectAnalysisService } from '../services/defectAnalysisService.js';
import { User } from '../models/User.js';
import { Production } from '../models/Production.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const baseAiEnv = {
  NODE_ENV: 'test',
  PORT: '5000',
  MONGO_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'ai_defect_super_secret_testing_key_123456',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
  CLOUDINARY_CLOUD_NAME: 'yveebnu1',
  CLOUDINARY_API_KEY: '732772275691875',
  CLOUDINARY_API_SECRET: 'fake_cloudinary_secret',
  GEMINI_API_KEY: 'fake_gemini_secret_never_leak_999',
  GROQ_API_KEY: 'fake_groq_secret_never_leak_888',
};

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

let dbHandle;

async function createAndLogin(appInstance, { name, email, password, role }) {
  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email, passwordHash, role, isActive: true });
  const res = await request(appInstance).post('/api/auth/login').send({ email, password });
  return { user, token: res.body.token };
}

function mockCloudinary() {
  return {
    isConfigured: () => true,
    async uploadYarnImage() {
      return {
        imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-ai-sample.png',
        imagePublicId: 'textile-quality/yarn-inspections/yarn-ai-sample',
      };
    },
    async deleteYarnImage() {},
  };
}

describe('AI Defect Detection (Gemini primary, Groq fallback)', () => {
  before(async () => {
    dbHandle = await setupTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  after(async () => {
    if (dbHandle) {
      await dbHandle.teardown();
    }
  });

  it('calls Gemini first and skips Groq on Gemini success without exposing API keys', async () => {
    const config = loadConfig(baseAiEnv);
    const calledUrls = [];

    const mockFetch = async (url) => {
      calledUrls.push(String(url));
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          suspectedDefect: 'Minor slub irregularity',
                          explanation: 'Localized thicker yarn section visible near cone shoulder.',
                          confidence: 'medium',
                          needsHumanReview: true,
                        }),
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }
      throw new Error(`Unexpected provider call to ${url}`);
    };

    const app = createApp({
      config,
      cloudinaryService: mockCloudinary(),
      defectAnalysisService: createDefectAnalysisService(config, { fetchFn: mockFetch }),
    });

    const health = await request(app).get('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body.aiConfigured, { gemini: true, groq: true });
    assert.equal(JSON.stringify(health.body).includes('fake_gemini_secret'), false);
    assert.equal(JSON.stringify(health.body).includes('fake_groq_secret'), false);

    const manager = await createAndLogin(app, {
      name: 'Mgr',
      email: 'mgr-ai@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspector = await createAndLogin(app, {
      name: 'Insp',
      email: 'insp-ai@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const batch = await Production.create({
      batchCode: 'AI-BATCH-01',
      fabricType: 'Organic Combed Yarn',
      quantity: 250,
      unit: 'kg',
      productionDate: new Date('2026-12-20'),
      manager: manager.user._id,
      assignedInspector: inspector.user._id,
    });

    // Unauthenticated rejected -> 401
    const unauth = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .attach('image', VALID_PNG_BUFFER, { filename: 'sample.png', contentType: 'image/png' });
    assert.equal(unauth.status, 401);

    // Manager rejected -> 403
    const mgrRes = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .set('Authorization', `Bearer ${manager.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'sample.png', contentType: 'image/png' });
    assert.equal(mgrRes.status, 403);

    // Unsafe non-Cloudinary SSRF URL rejected -> 400
    const ssrfRes = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .set('Authorization', `Bearer ${inspector.token}`)
      .send({ imageUrl: 'http://127.0.0.1:8080/internal-secret.png' });
    assert.equal(ssrfRes.status, 400);

    // Inspector upload multipart analysis succeeds via Gemini only
    const okRes = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .set('Authorization', `Bearer ${inspector.token}`)
      .field('productionBatch', batch._id.toString())
      .field('yarnLot', 'Lot AI-1')
      .attach('image', VALID_PNG_BUFFER, { filename: 'sample.png', contentType: 'image/png' });

    assert.equal(okRes.status, 200);
    assert.equal(calledUrls.length, 1);
    assert.match(calledUrls[0], /generativelanguage\.googleapis\.com/);
    assert.equal(okRes.body.analysis.providerUsed, 'gemini');
    assert.equal(okRes.body.analysis.fallbackUsed, false);
    assert.equal(okRes.body.analysis.advisoryOnly, true);
    assert.equal(okRes.body.analysis.suspectedDefect, 'Minor slub irregularity');
    assert.equal(okRes.body.analysis.needsHumanReview, true);

    // Saving yarn inspection with aiAnalysis does NOT auto-change manual result ('pending')
    const saveRes = await request(app)
      .post('/api/yarn-inspections')
      .set('Authorization', `Bearer ${inspector.token}`)
      .send({
        productionBatch: batch._id.toString(),
        yarnLot: 'Lot AI-1',
        result: 'pending',
        images: [
          {
            imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-ai-sample.png',
            imagePublicId: 'textile-quality/yarn-inspections/yarn-ai-sample',
          },
        ],
        aiAnalysis: okRes.body.analysis,
      });
    assert.equal(saveRes.status, 201);
    assert.equal(saveRes.body.yarnInspection.result, 'pending');
    assert.equal(saveRes.body.yarnInspection.aiAnalysis.providerUsed, 'gemini');
  });

  it('falls back to Groq when Gemini fails or returns malformed output, and handles Cloudinary URL analysis', async () => {
    const config = loadConfig(baseAiEnv);
    let geminiMode = 'malformed';

    const mockFetch = async (url) => {
      const target = String(url);
      if (target === 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-ai-sample.png') {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'image/png' }),
          async arrayBuffer() {
            return VALID_PNG_BUFFER;
          },
        };
      }
      if (target.startsWith('https://generativelanguage.googleapis.com/')) {
        if (geminiMode === 'error') {
          return { ok: false, status: 503, async json() { return { error: 'rate limited' }; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [{ text: 'Sorry I cannot parse JSON right now!' }],
                  },
                },
              ],
            };
          },
        };
      }
      if (target === 'https://api.groq.com/openai/v1/chat/completions') {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      suspectedDefect: 'Surface hairiness',
                      explanation: 'Slight loose fibers visible along spun yarn edge.',
                      confidence: 'low',
                      needsHumanReview: true,
                    }),
                  },
                },
              ],
            };
          },
        };
      }
      throw new Error(`Unexpected URL ${target}`);
    };

    const app = createApp({
      config,
      cloudinaryService: mockCloudinary(),
      defectAnalysisService: createDefectAnalysisService(config, { fetchFn: mockFetch }),
    });

    const inspector = await createAndLogin(app, {
      name: 'Insp Fallback',
      email: 'fallback@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    // Malformed Gemini -> Groq fallback via Cloudinary imageUrl
    const malformedFallback = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .set('Authorization', `Bearer ${inspector.token}`)
      .send({
        imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/yarn-ai-sample.png',
      });
    assert.equal(malformedFallback.status, 200);
    assert.equal(malformedFallback.body.analysis.providerUsed, 'groq');
    assert.equal(malformedFallback.body.analysis.fallbackUsed, true);
    assert.equal(malformedFallback.body.analysis.suspectedDefect, 'Surface hairiness');

    // HTTP error Gemini -> Groq fallback
    geminiMode = 'error';
    const errorFallback = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'sample.png', contentType: 'image/png' });
    assert.equal(errorFallback.status, 200);
    assert.equal(errorFallback.body.analysis.providerUsed, 'groq');
    assert.equal(errorFallback.body.analysis.fallbackUsed, true);
  });

  it('returns safe 503 error when both Gemini and Groq fail or return malformed output without leaking secrets', async () => {
    const config = loadConfig(baseAiEnv);

    const mockFetchBothMalformedOrDown = async (url) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        throw new Error(`Upstream network error with ${config.ai.geminiApiKey}`);
      }
      if (String(url) === 'https://api.groq.com/openai/v1/chat/completions') {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: '{"suspectedDefect": "Invalid confidence", "confidence": "certain"}',
                  },
                },
              ],
            };
          },
        };
      }
      throw new Error('Unexpected fetch');
    };

    const app = createApp({
      config,
      cloudinaryService: mockCloudinary(),
      defectAnalysisService: createDefectAnalysisService(config, {
        fetchFn: mockFetchBothMalformedOrDown,
      }),
    });

    const inspector = await createAndLogin(app, {
      name: 'Insp Fail',
      email: 'fail@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const res = await request(app)
      .post('/api/yarn-inspections/analyze-defects')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'sample.png', contentType: 'image/png' });

    assert.equal(res.status, 503);
    assert.match(res.body.message, /save your record/i);
    assert.equal(JSON.stringify(res.body).includes('fake_gemini_secret'), false);
    assert.equal(JSON.stringify(res.body).includes('fake_groq_secret'), false);
  });

  it('deduplicates repeated image analysis, triggers fresh analysis on new image or manual retry, and maps 429 quota to clear error without retry loops', async () => {
    const config = loadConfig(baseAiEnv);
    const pngA = Buffer.concat([VALID_PNG_BUFFER, Buffer.from([1, 2, 3, 4])]);
    const pngB = Buffer.concat([VALID_PNG_BUFFER, Buffer.from([9, 8, 7, 6])]);

    let geminiCalls = 0;
    let groqCalls = 0;
    let mode = 'structured_ok';

    const mockFetch = async (url) => {
      const target = String(url);
      if (target.startsWith('https://generativelanguage.googleapis.com/')) {
        geminiCalls += 1;
        if (mode === 'quota_gemini_only' || mode === 'quota_both') {
          return { ok: false, status: 429, async json() { return { error: 'rate limit' }; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          findings: [
                            {
                              category: 'foreign_material',
                              description: 'Possible embedded burr or thorn-like particle',
                              evidence: 'Dark sharp speck along warp edge',
                              confidence: 'medium',
                            },
                          ],
                          limitations: 'No physical scale reference visible.',
                          confidence: 'medium',
                          needsHumanReview: true,
                        }),
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }

      if (target === 'https://api.groq.com/openai/v1/chat/completions') {
        groqCalls += 1;
        if (mode === 'quota_both') {
          return { ok: false, status: 429, async json() { return { error: 'quota exceeded' }; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      findings: [
                        {
                          category: 'strain_deformation',
                          description: 'Possible localized stretching distortion',
                          evidence: 'Curved weft alignment near center',
                          confidence: 'low',
                        },
                      ],
                      limitations: 'Hand-held lighting angle may exaggerate curvature.',
                      confidence: 'low',
                      needsHumanReview: true,
                    }),
                  },
                },
              ],
            };
          },
        };
      }
      throw new Error(`Unexpected URL ${target}`);
    };

    const service = createDefectAnalysisService(config, { fetchFn: mockFetch });

    // First run on image A calls Gemini once
    const first = await service.analyzeDefect({ buffer: pngA, mimeType: 'image/png' });
    assert.equal(geminiCalls, 1);
    assert.equal(groqCalls, 0);
    assert.equal(first.reusedExisting, false);
    assert.equal(first.findings[0].category, 'foreign_material');
    assert.equal(first.providerLabel, 'Gemini Vision (Primary)');

    // Second run with identical image bytes reuses cached result without calling Gemini again
    const second = await service.analyzeDefect({ buffer: pngA, mimeType: 'image/png' });
    assert.equal(geminiCalls, 1);
    assert.equal(second.reusedExisting, true);

    // Explicit manual retry calls Gemini once
    const retried = await service.analyzeDefect({ buffer: pngA, mimeType: 'image/png', retry: true });
    assert.equal(geminiCalls, 2);
    assert.equal(retried.reusedExisting, false);

    // Replacing with different image B on quota fallback runs Gemini once (429) -> Groq once (200)
    mode = 'quota_gemini_only';
    const replaced = await service.analyzeDefect({ buffer: pngB, mimeType: 'image/png' });
    assert.equal(geminiCalls, 3);
    assert.equal(groqCalls, 1);
    assert.equal(replaced.providerUsed, 'groq');
    assert.equal(replaced.providerLabel, 'Groq Vision (Fallback)');
    assert.equal(replaced.findings[0].category, 'strain_deformation');

    // Both hitting 429 quota makes 1 Gemini attempt + 1 Groq attempt (no loops) and returns 429 AppError
    mode = 'quota_both';
    await assert.rejects(
      () => service.analyzeDefect({ buffer: pngB, mimeType: 'image/png', retry: true }),
      (err) => err?.statusCode === 429 && /quota or rate limit/i.test(err.message)
    );
    assert.equal(geminiCalls, 4);
    assert.equal(groqCalls, 2);
  });
});
