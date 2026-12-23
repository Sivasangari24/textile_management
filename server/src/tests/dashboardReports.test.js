import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { Production } from '../models/Production.js';
import { Inspection } from '../models/Inspection.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'phase6_super_secret_key_for_testing_only_999',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
});

let dbHandle;
let app;

async function createAndLogin({ name, email, password, role }) {
  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email, passwordHash, role, isActive: true });
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return { user, token: res.body.token };
}

describe('Phase 6: Role-Aware Dashboard, Combined History, and CSV Reports', () => {
  before(async () => {
    dbHandle = await setupTestDb();
    app = createApp({ config: testConfig });
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  after(async () => {
    if (dbHandle) {
      await dbHandle.teardown();
    }
  });

  async function seedPlantDataset() {
    const admin = await createAndLogin({
      name: 'Plant Admin',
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

    const batchA1 = await Production.create({
      batchCode: 'BATCH-A1',
      fabricType: 'Cotton Twill',
      quantity: 1000,
      unit: 'meters',
      productionDate: new Date('2026-12-18'),
      status: 'ready_for_inspection',
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });
    const batchA2 = await Production.create({
      batchCode: 'BATCH-A2',
      fabricType: 'Organic Poplin',
      quantity: 500,
      unit: 'meters',
      productionDate: new Date('2026-12-19'),
      status: 'inspected',
      manager: managerA.user._id,
      assignedInspector: inspectorB.user._id,
    });
    const batchB1 = await Production.create({
      batchCode: 'BATCH-B1',
      fabricType: 'Polyester Knit',
      quantity: 750,
      unit: 'kg',
      productionDate: new Date('2026-12-20'),
      status: 'planned',
      manager: managerB.user._id,
      assignedInspector: inspectorB.user._id,
    });

    await Inspection.create([
      {
        productionBatch: batchA1._id,
        inspector: inspectorA.user._id,
        inspectionDate: new Date('2026-12-19'),
        inspectionType: 'final_fabric',
        result: 'passed',
        defectCount: 0,
        measuredGsm: 185,
      },
      {
        productionBatch: batchA2._id,
        inspector: inspectorB.user._id,
        inspectionDate: new Date('2026-12-20'),
        inspectionType: 'visual_defect',
        result: 'failed',
        defectCount: 6,
        defectDetails: 'Dye streak',
      },
      {
        productionBatch: batchB1._id,
        inspector: inspectorB.user._id,
        inspectionDate: new Date('2026-12-21'),
        inspectionType: 'in_process',
        result: 'pending',
        defectCount: 1,
      },
    ]);

    await YarnInspection.create([
      {
        productionBatch: batchA1._id,
        inspector: inspectorA.user._id,
        inspectionDate: new Date('2026-12-21'),
        yarnLot: 'Cotton 30s — Lot Y1',
        yarnCountNe: 30,
        result: 'failed',
        defectNotes: '=1+1 formula test',
      },
      {
        productionBatch: batchB1._id,
        inspector: inspectorB.user._id,
        inspectionDate: new Date('2026-12-21'),
        yarnLot: 'Poly 40s — Lot Y2',
        yarnCountNe: 40,
        result: 'passed',
      },
    ]);

    return { admin, managerA, managerB, inspectorA, inspectorB, batchA1, batchA2, batchB1 };
  }

  it('returns accurate role-scoped dashboard counts and recent records', async () => {
    const data = await seedPlantDataset();

    // Unauthenticated rejected
    const unauth = await request(app).get('/api/dashboard');
    assert.equal(unauth.status, 401);

    // Admin sees all 3 batches, 5 total inspections (2 passed, 2 failed, 1 pending), plus user counts
    const adminDash = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(adminDash.status, 200);
    assert.equal(adminDash.body.counts.batches.total, 3);
    assert.equal(adminDash.body.counts.batches.readyForInspection, 1);
    assert.equal(adminDash.body.counts.inspections.total, 5);
    assert.equal(adminDash.body.counts.inspections.fabricTotal, 3);
    assert.equal(adminDash.body.counts.inspections.yarnTotal, 2);
    assert.equal(adminDash.body.counts.inspections.passed, 2);
    assert.equal(adminDash.body.counts.inspections.failed, 2);
    assert.equal(adminDash.body.counts.inspections.pending, 1);
    assert.equal(adminDash.body.counts.users.total, 5);

    // Manager A sees ONLY Manager A's 2 batches and 3 inspections (1 passed, 2 failed), no users block
    const mgrADash = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${data.managerA.token}`);
    assert.equal(mgrADash.status, 200);
    assert.equal(mgrADash.body.counts.batches.total, 2);
    assert.equal(mgrADash.body.counts.inspections.total, 3);
    assert.equal(mgrADash.body.counts.inspections.passed, 1);
    assert.equal(mgrADash.body.counts.inspections.failed, 2);
    assert.equal(mgrADash.body.counts.users, undefined);

    // Inspector A sees ONLY assigned batchA1 (1 batch) and 2 inspections on batchA1 (1 passed, 1 failed)
    const inspADash = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${data.inspectorA.token}`);
    assert.equal(inspADash.status, 200);
    assert.equal(inspADash.body.counts.batches.total, 1);
    assert.equal(inspADash.body.counts.inspections.total, 2);
    assert.equal(inspADash.body.counts.inspections.passed, 1);
    assert.equal(inspADash.body.counts.inspections.failed, 1);
  });

  it('filters combined history and handles invalid filters and empty date ranges safely', async () => {
    const data = await seedPlantDataset();

    // Filter combined history by kind=yarn and status=failed
    const adminYarnFailed = await request(app)
      .get('/api/history?kind=yarn&status=failed')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(adminYarnFailed.status, 200);
    assert.equal(adminYarnFailed.body.items.length, 1);
    assert.equal(adminYarnFailed.body.items[0].batch.batchCode, 'BATCH-A1');
    assert.equal(adminYarnFailed.body.items[0].kind, 'yarn');

    // Manager A cannot retrieve Manager B's batch via ?batchId filter
    const mgrAOtherBatch = await request(app)
      .get(`/api/history?batchId=${data.batchB1._id.toString()}`)
      .set('Authorization', `Bearer ${data.managerA.token}`);
    assert.equal(mgrAOtherBatch.status, 200);
    assert.equal(mgrAOtherBatch.body.items.length, 0);

    // Empty date range returns empty list safely
    const emptyRange = await request(app)
      .get('/api/history?dateFrom=2020-01-01&dateTo=2020-01-10')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(emptyRange.status, 200);
    assert.equal(emptyRange.body.items.length, 0);

    // Invalid filters rejected cleanly with 400
    const badDate = await request(app)
      .get('/api/history?dateFrom=not-a-date')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(badDate.status, 400);

    const invertedRange = await request(app)
      .get('/api/reports/summary?dateFrom=2026-12-25&dateTo=2026-12-20')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(invertedRange.status, 400);

    const badStatus = await request(app)
      .get('/api/reports/summary?status=invalid_status')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(badStatus.status, 400);

    const badBatchId = await request(app)
      .get('/api/reports/export.csv?batchId=not-an-objectid')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(badBatchId.status, 400);
  });

  it('exports CSV with expected columns, permitted records only, formula neutralization, and safe empty ranges', async () => {
    const data = await seedPlantDataset();

    // Manager A CSV export includes ONLY Manager A's 3 records (BATCH-A1, BATCH-A2) and excludes BATCH-B1
    const mgrACsvRes = await request(app)
      .get('/api/reports/export.csv')
      .set('Authorization', `Bearer ${data.managerA.token}`);
    assert.equal(mgrACsvRes.status, 200);
    assert.match(mgrACsvRes.headers['content-type'], /text\/csv/);
    assert.match(mgrACsvRes.headers['content-disposition'], /textile-inspection-report\.csv/);

    const lines = mgrACsvRes.text.trim().split('\n');
    assert.equal(lines.length, 4); // 1 header + 3 permitted records
    assert.equal(
      lines[0],
      '"Kind","Inspection Date","Batch Code","Fabric Type","Inspection Type / Yarn Lot","Result","Inspector","Key Metrics","Notes"'
    );
    assert.equal(mgrACsvRes.text.includes('BATCH-A1'), true);
    assert.equal(mgrACsvRes.text.includes('BATCH-A2'), true);
    assert.equal(mgrACsvRes.text.includes('BATCH-B1'), false);
    // Formula injection neutralized with leading apostrophe
    assert.equal(mgrACsvRes.text.includes('"\'=1+1 formula test"'), true);

    // Empty date range CSV returns header row only
    const emptyCsvRes = await request(app)
      .get('/api/reports/export.csv?dateFrom=2020-01-01&dateTo=2020-01-05')
      .set('Authorization', `Bearer ${data.admin.token}`);
    assert.equal(emptyCsvRes.status, 200);
    assert.equal(emptyCsvRes.text.trim().split('\n').length, 1);
  });
});
