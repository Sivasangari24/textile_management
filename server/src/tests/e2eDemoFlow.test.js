import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { seedAdmin } from '../scripts/seedAdmin.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/tqim_e2e_test',
  JWT_SECRET: 'phase7_e2e_secret_key_for_verification_only_999',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
});

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

let dbHandle;
let app;
let uploadedCount = 0;

describe('Phase 7: End-to-End Demo Workflow & Security Verification', () => {
  before(async () => {
    dbHandle = await setupTestDb();
    app = createApp({
      config: testConfig,
      cloudinaryService: {
        isConfigured() {
          return true;
        },
        async uploadYarnImage(buffer) {
          uploadedCount += 1;
          assert.ok(buffer.length > 0);
          return {
            imageUrl: `https://res.cloudinary.com/demo/image/upload/e2e-yarn-${uploadedCount}.png`,
            imagePublicId: `textile-quality/yarn-inspections/e2e-yarn-${uploadedCount}`,
          };
        },
        async deleteYarnImage() {},
      },
    });
  });

  beforeEach(async () => {
    uploadedCount = 0;
    await clearTestDb();
  });

  after(async () => {
    if (dbHandle) {
      await dbHandle.teardown();
    }
  });

  it('executes complete demo flow across Admin, Manager, Inspector, Cloudinary mock, reports, and unauthorized blocks', async () => {
    // 0. Seed initial Admin safely using environment variables
    const seeded = await seedAdmin({
      MONGODB_URI: dbHandle.uri,
      SEED_ADMIN_NAME: 'Plant Administrator',
      SEED_ADMIN_EMAIL: 'admin@textile.local',
      SEED_ADMIN_PASSWORD: 'DemoAdminPassword!23',
    });
    assert.equal(seeded.created, true);

    // 1. Log in as Admin and create Manager + two Inspectors
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@textile.local',
      password: 'DemoAdminPassword!23',
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.token;
    assert.equal(adminLogin.body.user.passwordHash, undefined);

    const createManager = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Meera Manager',
        email: 'manager@textile.local',
        password: 'ManagerPassword!23',
        role: ROLES.PRODUCTION_MANAGER,
      });
    assert.equal(createManager.status, 201);

    const createInspector1 = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Ravi Inspector',
        email: 'inspector1@textile.local',
        password: 'InspectorPassword!23',
        role: ROLES.PRODUCTION_INSPECTOR,
      });
    assert.equal(createInspector1.status, 201);
    const inspector1Id = createInspector1.body.user._id;

    const createInspector2 = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Kiran Inspector',
        email: 'inspector2@textile.local',
        password: 'InspectorPassword!23',
        role: ROLES.PRODUCTION_INSPECTOR,
      });
    assert.equal(createInspector2.status, 201);

    // 2. Log in as Manager and create a production batch assigned to Inspector 1
    const mgrLogin = await request(app).post('/api/auth/login').send({
      email: 'manager@textile.local',
      password: 'ManagerPassword!23',
    });
    assert.equal(mgrLogin.status, 200);
    const mgrToken = mgrLogin.body.token;

    const listInspectors = await request(app)
      .get('/api/users/inspectors')
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(listInspectors.status, 200);
    assert.equal(listInspectors.body.inspectors.length, 2);

    const createBatch = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({
        batchCode: 'BATCH-DEMO-001',
        fabricType: '100% Combed Cotton Twill',
        quantity: 1200,
        unit: 'meters',
        productionDate: '2026-12-21',
        status: 'in_progress',
        notes: 'Loom line 2',
        assignedInspector: inspector1Id,
      });
    assert.equal(createBatch.status, 201);
    const batchId = createBatch.body.batch._id;

    const updateBatchStatus = await request(app)
      .patch(`/api/batches/${batchId}/status`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ status: 'ready_for_inspection' });
    assert.equal(updateBatchStatus.status, 200);
    assert.equal(updateBatchStatus.body.batch.status, 'ready_for_inspection');

    // 3 & 4. Log in as Inspector 1, create textile inspection, upload image via Cloudinary mock, and create yarn inspection
    const insp1Login = await request(app).post('/api/auth/login').send({
      email: 'inspector1@textile.local',
      password: 'InspectorPassword!23',
    });
    assert.equal(insp1Login.status, 200);
    const insp1Token = insp1Login.body.token;

    const insp1Batches = await request(app)
      .get('/api/batches')
      .set('Authorization', `Bearer ${insp1Token}`);
    assert.equal(insp1Batches.status, 200);
    assert.equal(insp1Batches.body.batches.length, 1);
    assert.equal(insp1Batches.body.batches[0]._id, batchId);

    const createInspection = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${insp1Token}`)
      .send({
        productionBatch: batchId,
        inspectionDate: '2026-12-21',
        inspectionType: 'final_fabric',
        result: 'passed',
        measuredGsm: 190,
        shrinkagePercent: 1.5,
        defectCount: 1,
        defectDetails: 'Minor selvedge slub',
        notes: 'Passed AQL check',
      });
    assert.equal(createInspection.status, 201);
    const inspectionId = createInspection.body.inspection._id;

    const uploadRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${insp1Token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'yarn-lot.png', contentType: 'image/png' });
    assert.equal(uploadRes.status, 201);
    assert.equal(uploadedCount, 1);
    assert.equal(
      uploadRes.body.imageUrl,
      'https://res.cloudinary.com/demo/image/upload/e2e-yarn-1.png'
    );

    const createYarn = await request(app)
      .post('/api/yarn-inspections')
      .set('Authorization', `Bearer ${insp1Token}`)
      .send({
        productionBatch: batchId,
        inspection: inspectionId,
        inspectionDate: '2026-12-21',
        yarnLot: 'Combed 30s — Lot Y-09',
        yarnCountNe: 30,
        tensileStrengthCn: 415,
        evennessPercent: 10.8,
        result: 'passed',
        defectNotes: 'Smooth cone winding',
        imageUrl: uploadRes.body.imageUrl,
        imagePublicId: uploadRes.body.imagePublicId,
      });
    assert.equal(createYarn.status, 201);
    const yarnId = createYarn.body.yarnInspection._id;

    // 5. View dashboard, history, details, and report across appropriate roles
    for (const token of [insp1Token, mgrToken, adminToken]) {
      const dash = await request(app)
        .get('/api/dashboard')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(dash.status, 200);
      assert.equal(dash.body.counts.batches.total, 1);
      assert.equal(dash.body.counts.inspections.total, 2);
      assert.equal(dash.body.counts.inspections.passed, 2);

      const history = await request(app)
        .get('/api/history')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(history.status, 200);
      assert.equal(history.body.items.length, 2);

      const inspDetail = await request(app)
        .get(`/api/inspections/${inspectionId}`)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(inspDetail.status, 200);
      assert.equal(inspDetail.body.inspection.measuredGsm, 190);

      const yarnDetail = await request(app)
        .get(`/api/yarn-inspections/${yarnId}`)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(yarnDetail.status, 200);
      assert.equal(yarnDetail.body.yarnInspection.imageUrl, uploadRes.body.imageUrl);

      const reportSummary = await request(app)
        .get('/api/reports/summary?dateFrom=2026-12-21&dateTo=2026-12-21')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(reportSummary.status, 200);
      assert.equal(reportSummary.body.summary.totalRecords, 2);
      assert.equal(reportSummary.body.summary.passRatePercent, 100);

      const csvRes = await request(app)
        .get('/api/reports/export.csv')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(csvRes.status, 200);
      assert.equal(csvRes.text.includes('BATCH-DEMO-001'), true);
      assert.equal(csvRes.text.includes('Combed 30s — Lot Y-09'), true);
    }

    // 6. Confirm unauthorized actions are blocked
    const insp2Login = await request(app).post('/api/auth/login').send({
      email: 'inspector2@textile.local',
      password: 'InspectorPassword!23',
    });
    assert.equal(insp2Login.status, 200);
    const insp2Token = insp2Login.body.token;

    assert.equal((await request(app).get('/api/dashboard')).status, 401);
    assert.equal(
      (
        await request(app)
          .post('/api/users')
          .set('Authorization', `Bearer ${mgrToken}`)
          .send({ name: 'X', email: 'x@t.local', password: 'Password!23', role: 'admin' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/inspections')
          .set('Authorization', `Bearer ${mgrToken}`)
          .send({ productionBatch: batchId })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/batches')
          .set('Authorization', `Bearer ${insp1Token}`)
          .send({
            batchCode: 'BATCH-NO',
            fabricType: 'Denim',
            quantity: 100,
            productionDate: '2026-12-21',
          })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/batches/${batchId}`)
          .set('Authorization', `Bearer ${insp2Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .patch(`/api/inspections/${inspectionId}`)
          .set('Authorization', `Bearer ${insp2Token}`)
          .send({ result: 'failed' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/yarn-inspections/${yarnId}`)
          .set('Authorization', `Bearer ${insp2Token}`)
      ).status,
      403
    );
  });
});
