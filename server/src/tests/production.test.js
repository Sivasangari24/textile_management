import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'phase3_super_secret_key_for_testing_only_999',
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

describe('Phase 3: Production Batch Management & Role Scoping', () => {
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

  it('creates and retrieves valid production batches with normalized uppercase batchCode', async () => {
    const manager = await createAndLogin({
      name: 'Manager One',
      email: 'mgr1@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspector = await createAndLogin({
      name: 'Inspector One',
      email: 'insp1@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const createRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'batch-2026-001',
        fabricType: 'Combed Cotton Twill',
        quantity: 1250,
        unit: 'meters',
        productionDate: '2026-12-20',
        status: 'in_progress',
        notes: 'Loom line A',
        assignedInspector: inspector.user._id.toString(),
      });

    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.batch.batchCode, 'BATCH-2026-001');
    assert.equal(createRes.body.batch.manager._id, manager.user._id.toString());
    assert.equal(createRes.body.batch.assignedInspector._id, inspector.user._id.toString());
    assert.equal(JSON.stringify(createRes.body).includes('passwordHash'), false);

    const listRes = await request(app)
      .get('/api/batches?search=twill&status=in_progress')
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.batches.length, 1);

    const detailRes = await request(app)
      .get(`/api/batches/${createRes.body.batch._id}`)
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.batch.batchCode, 'BATCH-2026-001');
  });

  it('rejects missing/invalid fields, non-inspector assignments, and duplicate batch codes', async () => {
    const manager = await createAndLogin({
      name: 'Manager One',
      email: 'mgr1@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });

    // Missing required fields & negative quantity
    const invalidRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'ab',
        fabricType: '',
        quantity: -5,
        productionDate: 'not-a-date',
      });
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.body.message, 'Validation failed');

    // Assigning a non-inspector user is rejected
    const badInspectorRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'BATCH-2026-002',
        fabricType: 'Denim 12oz',
        quantity: 400,
        unit: 'meters',
        productionDate: '2026-12-20',
        assignedInspector: manager.user._id.toString(),
      });
    assert.equal(badInspectorRes.status, 400);

    // Create valid batch then attempt case-insensitive duplicate
    const firstRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'BATCH-DUP-01',
        fabricType: 'Polyester Knit',
        quantity: 500,
        unit: 'kg',
        productionDate: '2026-12-21',
      });
    assert.equal(firstRes.status, 201);

    const dupRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'batch-dup-01',
        fabricType: 'Different Fabric',
        quantity: 200,
        unit: 'kg',
        productionDate: '2026-12-21',
      });
    assert.equal(dupRes.status, 409);
  });

  it('enforces role and ownership permissions across admin, managers, and inspectors', async () => {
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

    // Manager A creates a batch (even if trying to spoof managerB, owner stays managerA)
    const batchARes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${managerA.token}`)
      .send({
        batchCode: 'BATCH-MGR-A',
        fabricType: 'Organic Linen',
        quantity: 800,
        unit: 'meters',
        productionDate: '2026-12-21',
        assignedInspector: inspectorA.user._id.toString(),
        manager: managerB.user._id.toString(),
      });
    assert.equal(batchARes.status, 201);
    const batchAId = batchARes.body.batch._id;
    assert.equal(batchARes.body.batch.manager._id, managerA.user._id.toString());

    // Manager B creates their own batch
    const batchBRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${managerB.token}`)
      .send({
        batchCode: 'BATCH-MGR-B',
        fabricType: 'Silk Blend',
        quantity: 300,
        unit: 'meters',
        productionDate: '2026-12-21',
        assignedInspector: inspectorB.user._id.toString(),
      });
    assert.equal(batchBRes.status, 201);
    const batchBId = batchBRes.body.batch._id;

    // Manager B only sees their own batch and gets 403 viewing or editing Manager A's batch
    const mgrBList = await request(app)
      .get('/api/batches')
      .set('Authorization', `Bearer ${managerB.token}`);
    assert.equal(mgrBList.status, 200);
    assert.equal(mgrBList.body.batches.length, 1);
    assert.equal(mgrBList.body.batches[0]._id, batchBId);

    const mgrBReadA = await request(app)
      .get(`/api/batches/${batchAId}`)
      .set('Authorization', `Bearer ${managerB.token}`);
    assert.equal(mgrBReadA.status, 403);

    const mgrBEditA = await request(app)
      .patch(`/api/batches/${batchAId}`)
      .set('Authorization', `Bearer ${managerB.token}`)
      .send({ quantity: 999 });
    assert.equal(mgrBEditA.status, 403);

    const mgrBStatusA = await request(app)
      .patch(`/api/batches/${batchAId}/status`)
      .set('Authorization', `Bearer ${managerB.token}`)
      .send({ status: 'on_hold' });
    assert.equal(mgrBStatusA.status, 403);

    // Inspector A sees only assigned batch A, gets 403 on batch B and on all batch mutations
    const inspAList = await request(app)
      .get('/api/batches')
      .set('Authorization', `Bearer ${inspectorA.token}`);
    assert.equal(inspAList.status, 200);
    assert.equal(inspAList.body.batches.length, 1);
    assert.equal(inspAList.body.batches[0]._id, batchAId);

    const inspAReadB = await request(app)
      .get(`/api/batches/${batchBId}`)
      .set('Authorization', `Bearer ${inspectorA.token}`);
    assert.equal(inspAReadB.status, 403);

    const inspACreate = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        batchCode: 'BATCH-INSP-NO',
        fabricType: 'Cotton',
        quantity: 100,
        unit: 'meters',
        productionDate: '2026-12-21',
      });
    assert.equal(inspACreate.status, 403);

    const inspAEdit = await request(app)
      .patch(`/api/batches/${batchAId}`)
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({ quantity: 50 });
    assert.equal(inspAEdit.status, 403);

    const inspAStatus = await request(app)
      .patch(`/api/batches/${batchAId}/status`)
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({ status: 'inspected' });
    assert.equal(inspAStatus.status, 403);

    // Admin sees all batches and can update any batch status
    const adminList = await request(app)
      .get('/api/batches')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.batches.length, 2);

    const adminStatusA = await request(app)
      .patch(`/api/batches/${batchAId}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'ready_for_inspection' });
    assert.equal(adminStatusA.status, 200);
    assert.equal(adminStatusA.body.batch.status, 'ready_for_inspection');
  });
});
