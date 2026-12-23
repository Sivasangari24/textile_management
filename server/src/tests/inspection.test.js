import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { Production } from '../models/Production.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'phase4_super_secret_key_for_testing_only_999',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
});

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

let dbHandle;
let app;
let mockUploads = [];
let mockDeletes = [];
let forceUploadFail = false;

function buildMockCloudinaryService() {
  return {
    isConfigured() {
      return true;
    },
    async uploadInspectionImage(buffer) {
      if (forceUploadFail) {
        const { AppError } = await import('../middleware/errorHandler.js');
        throw new AppError(502, 'Cloudinary upload failed. Please try again.');
      }
      mockUploads.push(buffer.length);
      const id = `textile-quality/inspections/mock-${mockUploads.length}`;
      return {
        imageUrl: `https://res.cloudinary.com/demo/image/upload/${id}.png`,
        imagePublicId: id,
      };
    },
    async deleteImage(publicId) {
      mockDeletes.push(publicId);
    },
  };
}

async function createAndLogin({ name, email, password, role }) {
  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email, passwordHash, role, isActive: true });
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return { user, token: res.body.token };
}

describe('Phase 4: Textile Quality Inspections & Role Scoping', () => {
  before(async () => {
    dbHandle = await setupTestDb();
    app = createApp({ config: testConfig, cloudinaryService: buildMockCloudinaryService() });
  });

  beforeEach(async () => {
    mockUploads = [];
    mockDeletes = [];
    forceUploadFail = false;
    await clearTestDb();
  });

  after(async () => {
    if (dbHandle) {
      await dbHandle.teardown();
    }
  });

  it('creates inspections only for existing accessible batches and rejects invalid fields', async () => {
    const manager = await createAndLogin({
      name: 'Manager One',
      email: 'mgr1@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspectorA = await createAndLogin({
      name: 'Inspector A',
      email: 'inspa@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const inspectorB = await createAndLogin({
      name: 'Inspector B',
      email: 'inspb@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batchA = await Production.create({
      batchCode: 'BATCH-INSP-A',
      fabricType: 'Combed Cotton',
      quantity: 1000,
      unit: 'meters',
      productionDate: new Date('2026-12-20'),
      status: 'ready_for_inspection',
      manager: manager.user._id,
      assignedInspector: inspectorA.user._id,
    });

    // Non-existent batch -> 404
    const missingBatchRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: new mongoose.Types.ObjectId().toString(),
        inspectionDate: '2026-12-21',
        inspectionType: 'final_fabric',
        result: 'passed',
        defectCount: 0,
      });
    assert.equal(missingBatchRes.status, 404);

    // Inspector B cannot inspect batch assigned to Inspector A -> 403
    const unauthorizedBatchRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorB.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionDate: '2026-12-21',
        inspectionType: 'final_fabric',
        result: 'passed',
        defectCount: 0,
      });
    assert.equal(unauthorizedBatchRes.status, 403);

    // Manager & Admin cannot create inspections -> 403
    const managerCreateRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionDate: '2026-12-21',
        inspectionType: 'final_fabric',
        result: 'passed',
        defectCount: 0,
      });
    assert.equal(managerCreateRes.status, 403);

    // Invalid fields -> 400
    const invalidRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionType: 'invalid_type',
        result: 'bad_result',
        defectCount: -2,
        shrinkagePercent: 150,
      });
    assert.equal(invalidRes.status, 400);

    // Valid creation by assigned Inspector A -> 201
    const createRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionDate: '2026-12-21',
        inspectionType: 'shrinkage_gsm',
        result: 'passed',
        measuredGsm: 185,
        shrinkagePercent: 2.2,
        defectCount: 1,
        defectDetails: 'Minor selvedge slub',
        notes: 'Within tolerance',
      });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.inspection.inspector._id, inspectorA.user._id.toString());
    assert.equal(createRes.body.inspection.productionBatch.batchCode, 'BATCH-INSP-A');
    assert.equal(createRes.body.inspection.measuredGsm, 185);
    assert.equal(JSON.stringify(createRes.body).includes('passwordHash'), false);
  });

  it('prevents inspectors from editing another inspector’s record and scopes manager/admin visibility', async () => {
    const admin = await createAndLogin({
      name: 'Admin',
      email: 'admin@textile.local',
      password: 'Password!123',
      role: ROLES.ADMIN,
    });
    const managerA = await createAndLogin({
      name: 'Manager A',
      email: 'mgra@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const managerB = await createAndLogin({
      name: 'Manager B',
      email: 'mgrb@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspectorA = await createAndLogin({
      name: 'Inspector A',
      email: 'inspa@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const inspectorB = await createAndLogin({
      name: 'Inspector B',
      email: 'inspb@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batchA = await Production.create({
      batchCode: 'BATCH-A-01',
      fabricType: 'Cotton Twill',
      quantity: 500,
      unit: 'meters',
      productionDate: new Date('2026-12-19'),
      status: 'ready_for_inspection',
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });

    const batchB = await Production.create({
      batchCode: 'BATCH-B-01',
      fabricType: 'Polyester Knit',
      quantity: 600,
      unit: 'kg',
      productionDate: new Date('2026-12-20'),
      status: 'ready_for_inspection',
      manager: managerB.user._id,
      assignedInspector: inspectorB.user._id,
    });

    const inspARes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionDate: '2026-12-20',
        inspectionType: 'final_fabric',
        result: 'conditional_pass',
        defectCount: 2,
      });
    assert.equal(inspARes.status, 201);
    const inspAId = inspARes.body.inspection._id;

    const inspBRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorB.token}`)
      .send({
        productionBatch: batchB._id.toString(),
        inspectionDate: '2026-12-21',
        inspectionType: 'visual_defect',
        result: 'failed',
        defectCount: 7,
      });
    assert.equal(inspBRes.status, 201);
    const inspBId = inspBRes.body.inspection._id;

    // Creator Inspector A can edit own record
    const ownEditRes = await request(app)
      .patch(`/api/inspections/${inspAId}`)
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({ result: 'passed', defectCount: 1 });
    assert.equal(ownEditRes.status, 200);
    assert.equal(ownEditRes.body.inspection.result, 'passed');

    // Reassign batchA to Inspector B — Inspector B STILL cannot edit Inspector A's record!
    await Production.findByIdAndUpdate(batchA._id, { assignedInspector: inspectorB.user._id });
    const otherEditRes = await request(app)
      .patch(`/api/inspections/${inspAId}`)
      .set('Authorization', `Bearer ${inspectorB.token}`)
      .send({ result: 'failed' });
    assert.equal(otherEditRes.status, 403);

    // Manager A sees ONLY inspections for Manager A's production
    const mgrAList = await request(app)
      .get('/api/inspections')
      .set('Authorization', `Bearer ${managerA.token}`);
    assert.equal(mgrAList.status, 200);
    assert.equal(mgrAList.body.inspections.length, 1);
    assert.equal(mgrAList.body.inspections[0]._id, inspAId);

    // Manager A filtering by Manager B's batchId gets empty array, and GET /:id returns 403
    const mgrAFilterB = await request(app)
      .get(`/api/inspections?batchId=${batchB._id.toString()}`)
      .set('Authorization', `Bearer ${managerA.token}`);
    assert.equal(mgrAFilterB.status, 200);
    assert.equal(mgrAFilterB.body.inspections.length, 0);

    const mgrAReadB = await request(app)
      .get(`/api/inspections/${inspBId}`)
      .set('Authorization', `Bearer ${managerA.token}`);
    assert.equal(mgrAReadB.status, 403);

    // Admin sees ALL inspections and can filter by result and date
    const adminList = await request(app)
      .get('/api/inspections')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.inspections.length, 2);

    const adminFailedFilter = await request(app)
      .get('/api/inspections?result=failed&dateFrom=2026-12-21&dateTo=2026-12-21')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(adminFailedFilter.status, 200);
    assert.equal(adminFailedFilter.body.inspections.length, 1);
    assert.equal(adminFailedFilter.body.inspections[0]._id, inspBId);
  });

  it('supports optional photo upload to Cloudinary, rejects unauthenticated/bad/oversized uploads, sets inspector from session, and cleans up replaced images', async () => {
    const manager = await createAndLogin({
      name: 'Mgr Photo',
      email: 'mgr-photo@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspector = await createAndLogin({
      name: 'Insp Photo',
      email: 'insp-photo@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batch = await Production.create({
      batchCode: 'BATCH-PHOTO-01',
      fabricType: 'Mercerized Cotton',
      quantity: 350,
      unit: 'meters',
      productionDate: new Date('2026-12-21'),
      status: 'ready_for_inspection',
      manager: manager.user._id,
      assignedInspector: inspector.user._id,
    });

    // Unauthenticated upload & creation rejected -> 401
    const unauthUpload = await request(app)
      .post('/api/inspections/upload-image')
      .attach('image', VALID_PNG_BUFFER, { filename: 'fabric.png', contentType: 'image/png' });
    assert.equal(unauthUpload.status, 401);

    const unauthCreate = await request(app)
      .post('/api/inspections')
      .send({ productionBatch: batch._id.toString() });
    assert.equal(unauthCreate.status, 401);

    // Manager rejected on upload -> 403
    const mgrUpload = await request(app)
      .post('/api/inspections/upload-image')
      .set('Authorization', `Bearer ${manager.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'fabric.png', contentType: 'image/png' });
    assert.equal(mgrUpload.status, 403);

    // Unsupported type & oversized file rejected
    const badType = await request(app)
      .post('/api/inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', Buffer.from('not image'), { filename: 'doc.pdf', contentType: 'application/pdf' });
    assert.equal(badType.status, 400);

    const oversized = Buffer.concat([VALID_PNG_BUFFER, Buffer.alloc(5 * 1024 * 1024 + 64)]);
    const bigRes = await request(app)
      .post('/api/inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', oversized, { filename: 'huge.png', contentType: 'image/png' });
    assert.equal(bigRes.status, 413);

    // Simulated Cloudinary failure returns safe 502
    forceUploadFail = true;
    const failUpload = await request(app)
      .post('/api/inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'fabric.png', contentType: 'image/png' });
    assert.equal(failUpload.status, 502);
    forceUploadFail = false;

    // Upload succeeds twice (1st image then replacement image)
    const upload1 = await request(app)
      .post('/api/inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'fabric1.png', contentType: 'image/png' });
    assert.equal(upload1.status, 201);
    assert.match(upload1.body.imageUrl, /^https:\/\/res\.cloudinary\.com\//);
    assert.ok(upload1.body.imagePublicId);

    // Embedded binary data URIs rejected
    const dataUriRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspector.token}`)
      .send({
        productionBatch: batch._id.toString(),
        imageUrl: 'data:image/png;base64,AAA=',
      });
    assert.equal(dataUriRes.status, 400);

    // Create inspection with photo + attempt to spoof inspector field -> uses session user
    const createRes = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspector.token}`)
      .send({
        productionBatch: batch._id.toString(),
        inspector: manager.user._id.toString(),
        inspectionDate: '2026-12-22',
        inspectionType: 'visual_defect',
        result: 'conditional_pass',
        defectCount: 2,
        defectDetails: 'Weft bar near meter 120',
        notes: 'Attached photo evidence',
        imageUrl: upload1.body.imageUrl,
        imagePublicId: upload1.body.imagePublicId,
      });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.inspection.inspector._id, inspector.user._id.toString());
    assert.equal(createRes.body.inspection.imageUrl, upload1.body.imageUrl);
    assert.equal(createRes.body.inspection.imagePublicId, upload1.body.imagePublicId);

    // Combined history includes imageUrl for saved inspection
    const historyRes = await request(app)
      .get('/api/history?kind=fabric')
      .set('Authorization', `Bearer ${inspector.token}`);
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.body.items[0].imageUrl, upload1.body.imageUrl);

    // Clearing photo on PATCH deletes old Cloudinary public ID
    const clearRes = await request(app)
      .patch(`/api/inspections/${createRes.body.inspection._id}`)
      .set('Authorization', `Bearer ${inspector.token}`)
      .send({ imageUrl: null });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.body.inspection.imageUrl, null);
    assert.deepEqual(mockDeletes, [upload1.body.imagePublicId]);
  });

  it('reuses saved AI analysis for identical images, excludes dismissed findings, builds batch quality reports from saved records, and blocks unauthorized batch report access', async () => {
    const admin = await createAndLogin({
      name: 'Admin Report',
      email: 'admin-rpt@textile.local',
      password: 'Password!123',
      role: ROLES.ADMIN,
    });
    const managerA = await createAndLogin({
      name: 'Manager A',
      email: 'mgra-rpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const managerB = await createAndLogin({
      name: 'Manager B',
      email: 'mgrb-rpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspectorA = await createAndLogin({
      name: 'Inspector A',
      email: 'inspa-rpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const inspectorB = await createAndLogin({
      name: 'Inspector B',
      email: 'inspb-rpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batchA = await Production.create({
      batchCode: 'BATCH-RPT-A',
      fabricType: 'Combed Silk Blend',
      quantity: 450,
      unit: 'meters',
      productionDate: new Date('2026-12-22'),
      status: 'ready_for_inspection',
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });

    let analyzeCalls = 0;
    const mockDefectService = {
      isGeminiConfigured: () => true,
      isGroqConfigured: () => true,
      isConfigured: () => true,
      async analyzeDefect({ imageUrl, imagePublicId }) {
        analyzeCalls += 1;
        return {
          status: 'complete',
          advisoryOnly: true,
          providerUsed: 'gemini',
          providerLabel: 'Gemini Vision (Primary)',
          providerStatus: 'Analyzed with Gemini Vision (Primary · advisory only)',
          fallbackUsed: false,
          needsHumanReview: true,
          limitations: 'No physical ruler visible in image.',
          imageHash: 'hash-abc',
          imageUrl,
          imagePublicId,
          reusedExisting: false,
          findings: [
            {
              id: 'ai-finding-1',
              category: 'damage',
              description: 'Fraying yarn thread near edge',
              evidence: 'Loose warp filaments on left edge',
              confidence: 'medium',
              reviewStatus: 'pending',
            },
            {
              id: 'ai-finding-2',
              category: 'uneven_thickness',
              description: 'Possible slub knot',
              evidence: 'Short thick segment',
              confidence: 'low',
              reviewStatus: 'pending',
            },
          ],
        };
      },
    };

    const reportApp = createApp({
      config: testConfig,
      cloudinaryService: buildMockCloudinaryService(),
      defectAnalysisService: mockDefectService,
    });

    const loginA = await request(reportApp).post('/api/auth/login').send({
      email: 'inspa-rpt@textile.local',
      password: 'Password!123',
    });

    // Save two inspections for Batch A: one passed with accepted+dismissed AI findings, one conditional_pass
    const analyzeFirst = await request(reportApp)
      .post('/api/inspections/analyze-image')
      .set('Authorization', `Bearer ${loginA.body.token}`)
      .send({
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/rpt-1.png',
        imagePublicId: 'textile-quality/inspections/rpt-1',
        productionBatch: batchA._id.toString(),
      });
    assert.equal(analyzeFirst.status, 200);
    assert.equal(analyzeCalls, 1);

    const saveFirst = await request(reportApp)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${loginA.body.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionType: 'visual_defect',
        result: 'passed',
        defectCount: 1,
        defectDetails: 'Minor edge fray',
        notes: 'Accepted after trimming loose yarn.',
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/rpt-1.png',
        imagePublicId: 'textile-quality/inspections/rpt-1',
        aiInspection: {
          ...analyzeFirst.body.analysis,
          findings: [
            { ...analyzeFirst.body.analysis.findings[0], reviewStatus: 'accepted' },
            { ...analyzeFirst.body.analysis.findings[1], reviewStatus: 'dismissed' },
          ],
        },
      });
    assert.equal(saveFirst.status, 201);
    // Dismissed finding was excluded from saved inspection record
    assert.equal(saveFirst.body.inspection.aiInspection.findings.length, 1);
    assert.equal(saveFirst.body.inspection.aiInspection.findings[0].category, 'damage');

    // Re-running analyze-image for same saved publicId reuses DB record without calling mockDefectService again
    const analyzeReuse = await request(reportApp)
      .post('/api/inspections/analyze-image')
      .set('Authorization', `Bearer ${loginA.body.token}`)
      .send({
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/rpt-1.png',
        imagePublicId: 'textile-quality/inspections/rpt-1',
        productionBatch: batchA._id.toString(),
      });
    assert.equal(analyzeReuse.status, 200);
    assert.equal(analyzeReuse.body.analysis.reusedExisting, true);
    assert.equal(analyzeCalls, 1);

    // Second inspection marked failed
    await request(reportApp)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${loginA.body.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionType: 'final_fabric',
        result: 'failed',
        defectCount: 4,
        defectDetails: 'Minor edge fray',
        notes: 'Hold roll for repair.',
      });

    // Unauthenticated / unauthorized batch reports blocked
    const unauthReport = await request(reportApp).get(`/api/batches/${batchA._id}/report`);
    assert.equal(unauthReport.status, 401);

    const mgrBLogin = await request(reportApp).post('/api/auth/login').send({
      email: 'mgrb-rpt@textile.local',
      password: 'Password!123',
    });
    const mgrBReport = await request(reportApp)
      .get(`/api/batches/${batchA._id}/report`)
      .set('Authorization', `Bearer ${mgrBLogin.body.token}`);
    assert.equal(mgrBReport.status, 403);

    const inspBLogin = await request(reportApp).post('/api/auth/login').send({
      email: 'inspb-rpt@textile.local',
      password: 'Password!123',
    });
    const inspBReport = await request(reportApp)
      .get(`/api/batches/${batchA._id}/report`)
      .set('Authorization', `Bearer ${inspBLogin.body.token}`);
    assert.equal(inspBReport.status, 403);

    // Owning Manager A & Admin retrieve report with official counts separate from AI advisory counts
    const mgrALogin = await request(reportApp).post('/api/auth/login').send({
      email: 'mgra-rpt@textile.local',
      password: 'Password!123',
    });
    const mgrAReport = await request(reportApp)
      .get(`/api/batches/${batchA._id}/report`)
      .set('Authorization', `Bearer ${mgrALogin.body.token}`);
    assert.equal(mgrAReport.status, 200);

    const { officialSummary, aiAdvisorySummary, commonDefects, inspections } = mgrAReport.body.report;
    assert.equal(officialSummary.officialStatus, 'ready_for_inspection');
    assert.equal(officialSummary.inspectionCount, 2);
    assert.equal(officialSummary.passedCount, 1);
    assert.equal(officialSummary.failedCount, 1);
    assert.equal(officialSummary.needsReviewCount, 0);
    assert.equal(aiAdvisorySummary.advisoryOnly, true);
    assert.equal(aiAdvisorySummary.totalFindings, 1);
    const damageEntry = aiAdvisorySummary.byCategory.find((c) => c.category === 'damage');
    assert.equal(damageEntry.count, 1);
    assert.equal(damageEntry.acceptedCount, 1);
    assert.equal(commonDefects[0].label, 'Minor edge fray');
    assert.equal(commonDefects[0].occurrences, 2);
    assert.equal(inspections.length, 2);

    const adminLogin = await request(reportApp).post('/api/auth/login').send({
      email: 'admin-rpt@textile.local',
      password: 'Password!123',
    });
    const adminReport = await request(reportApp)
      .get(`/api/batches/${batchA._id}/report`)
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    assert.equal(adminReport.status, 200);
  });
});
