import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { createCloudinaryService } from '../services/cloudinaryService.js';
import { User } from '../models/User.js';
import { Production } from '../models/Production.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGO_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'phase5_super_secret_key_for_testing_only_999',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
  CLOUDINARY_CLOUD_NAME: 'yveebnu1',
  CLOUDINARY_API_KEY: '732772275691875',
  CLOUDINARY_API_SECRET: 'your_api_secret',
});

// Minimal valid 16-byte PNG header buffer
const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

// Minimal valid 16-byte JPEG header buffer
const VALID_JPG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
]);

let dbHandle;
let mockUploads;
let mockDeletes;
let app;

function buildMockCloudinaryService() {
  return {
    isConfigured() {
      return true;
    },
    async uploadYarnImage(buffer) {
      mockUploads.push(buffer.length);
      const id = `textile-quality/yarn-inspections/mock-${mockUploads.length}`;
      return {
        imageUrl: `https://res.cloudinary.com/yveebnu1/image/upload/${id}.png`,
        imagePublicId: id,
      };
    },
    async deleteYarnImage(publicId) {
      mockDeletes.push(publicId);
    },
  };
}

async function createAndLogin(appInstance, { name, email, password, role }) {
  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email, passwordHash, role, isActive: true });
  const res = await request(appInstance).post('/api/auth/login').send({ email, password });
  return { user, token: res.body.token };
}

describe('Phase 5 & Cloudinary Multi-Image: Yarn Inspections & Upload Security', () => {
  before(async () => {
    dbHandle = await setupTestDb();
    mockUploads = [];
    mockDeletes = [];
    app = createApp({
      config: testConfig,
      cloudinaryService: buildMockCloudinaryService(),
    });
  });

  beforeEach(async () => {
    mockUploads = [];
    mockDeletes = [];
    await clearTestDb();
  });

  after(async () => {
    if (dbHandle) {
      await dbHandle.teardown();
    }
  });

  it('requires authentication/inspector role for upload, rejects non-images and >5MB files, and never leaks secrets', async () => {
    const manager = await createAndLogin(app, {
      name: 'Manager',
      email: 'mgr@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspector = await createAndLogin(app, {
      name: 'Inspector',
      email: 'insp@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    // Unauthenticated upload rejected
    const unauthRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .attach('image', VALID_PNG_BUFFER, { filename: 'yarn.png', contentType: 'image/png' });
    assert.equal(unauthRes.status, 401);

    // Non-inspector upload rejected
    const mgrUploadRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${manager.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'yarn.png', contentType: 'image/png' });
    assert.equal(mgrUploadRes.status, 403);

    // Non-image MIME/extension rejected
    const textUploadRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', Buffer.from('hello world text'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    assert.equal(textUploadRes.status, 400);

    // Spoofed .png extension with non-image content rejected by magic-byte check
    const spoofedRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', Buffer.from('<svg>not-a-png-file</svg>'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    assert.equal(spoofedRes.status, 400);

    // Oversized (> 5 MB) file rejected with 413
    const oversizedBuffer = Buffer.concat([VALID_PNG_BUFFER, Buffer.alloc(5 * 1024 * 1024 + 64)]);
    const bigRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', oversizedBuffer, { filename: 'huge.png', contentType: 'image/png' });
    assert.equal(bigRes.status, 413);

    // Valid PNG upload uses mock Cloudinary service and returns only URL + publicId
    const validUploadRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'yarn.png', contentType: 'image/png' });
    assert.equal(validUploadRes.status, 201);
    assert.equal(mockUploads.length, 1);
    assert.match(validUploadRes.body.imageUrl, /^https:\/\/res\.cloudinary\.com\//);
    assert.ok(validUploadRes.body.imagePublicId);

    // Multiple image upload works and validates all files
    const multiUploadRes = await request(app)
      .post('/api/yarn-inspections/upload-images')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('images', VALID_PNG_BUFFER, { filename: 'yarn1.png', contentType: 'image/png' })
      .attach('images', VALID_JPG_BUFFER, { filename: 'yarn2.jpg', contentType: 'image/jpeg' });
    assert.equal(multiUploadRes.status, 201);
    assert.equal(multiUploadRes.body.images.length, 2);
    assert.equal(mockUploads.length, 3);

    const serialized = JSON.stringify(multiUploadRes.body);
    assert.equal(serialized.includes('apiKey'), false);
    assert.equal(serialized.includes('apiSecret'), false);
    assert.equal(serialized.includes('your_api_secret'), false);
  });

  it('saves/retrieves multi-image yarn inspections, requires >=1 image, rejects data URIs, and enforces RBAC + cleanup', async () => {
    const admin = await createAndLogin(app, {
      name: 'Admin',
      email: 'admin@textile.local',
      password: 'Password!123',
      role: ROLES.ADMIN,
    });
    const managerA = await createAndLogin(app, {
      name: 'Manager A',
      email: 'mgra@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const managerB = await createAndLogin(app, {
      name: 'Manager B',
      email: 'mgrb@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspectorA = await createAndLogin(app, {
      name: 'Inspector A',
      email: 'inspa@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const inspectorB = await createAndLogin(app, {
      name: 'Inspector B',
      email: 'inspb@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batchA = await Production.create({
      batchCode: 'BATCH-YARN-A',
      fabricType: 'Combed Cotton',
      quantity: 800,
      unit: 'meters',
      productionDate: new Date('2026-12-20'),
      status: 'ready_for_inspection',
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });

    // Missing image rejected with 400 (at least one image is mandatory)
    const missingImgRes = await request(app)
      .post('/api/yarn-inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        yarnLot: 'Lot Y-100',
        result: 'passed',
      });
    assert.equal(missingImgRes.status, 400);

    // Inspector B cannot log yarn inspection on batch assigned to Inspector A -> 403
    const unauthBatchRes = await request(app)
      .post('/api/yarn-inspections')
      .set('Authorization', `Bearer ${inspectorB.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        yarnLot: 'Lot Y-100',
        result: 'passed',
        imageUrl: 'https://res.cloudinary.com/yveebnu1/image/upload/test.png',
      });
    assert.equal(unauthBatchRes.status, 403);

    // Embedded base64 data URI rejected so image binaries are never stored in MongoDB
    const dataUriRes = await request(app)
      .post('/api/yarn-inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        yarnLot: 'Lot Y-100',
        result: 'passed',
        imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
      });
    assert.equal(dataUriRes.status, 400);

    // Upload 2 images then create valid yarn inspection
    const uploadRes = await request(app)
      .post('/api/yarn-inspections/upload-images')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .attach('images', VALID_PNG_BUFFER, { filename: 'sample1.png', contentType: 'image/png' })
      .attach('images', VALID_JPG_BUFFER, { filename: 'sample2.jpg', contentType: 'image/jpeg' });
    assert.equal(uploadRes.status, 201);

    const createRes = await request(app)
      .post('/api/yarn-inspections')
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({
        productionBatch: batchA._id.toString(),
        inspectionDate: '2026-12-21',
        yarnLot: 'Ring Spun 30s — Lot Y-402',
        yarnCountNe: 30,
        tensileStrengthCn: 410,
        evennessPercent: 11.2,
        result: 'passed',
        defectNotes: 'Uniform yarn twist',
        images: uploadRes.body.images,
      });
    assert.equal(createRes.status, 201);
    const yarnId = createRes.body.yarnInspection._id;
    assert.equal(createRes.body.yarnInspection.images.length, 2);
    assert.equal(createRes.body.yarnInspection.imageUrl, uploadRes.body.images[0].imageUrl);

    // Cannot clear all images on PATCH -> 400
    const clearAllRes = await request(app)
      .patch(`/api/yarn-inspections/${yarnId}`)
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({ images: [] });
    assert.equal(clearAllRes.status, 400);

    // Removing 1st image on PATCH cleans up only that publicId in Cloudinary
    const removeOneRes = await request(app)
      .patch(`/api/yarn-inspections/${yarnId}`)
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .send({ images: [uploadRes.body.images[1]] });
    assert.equal(removeOneRes.status, 200);
    assert.equal(removeOneRes.body.yarnInspection.images.length, 1);
    assert.deepEqual(mockDeletes, [uploadRes.body.images[0].imagePublicId]);

    // Manager A can view; Manager B cannot view -> 403
    const mgrARead = await request(app)
      .get(`/api/yarn-inspections/${yarnId}`)
      .set('Authorization', `Bearer ${managerA.token}`);
    assert.equal(mgrARead.status, 200);

    const mgrBList = await request(app)
      .get('/api/yarn-inspections')
      .set('Authorization', `Bearer ${managerB.token}`);
    assert.equal(mgrBList.status, 200);
    assert.equal(mgrBList.body.yarnInspections.length, 0);

    const mgrBRead = await request(app)
      .get(`/api/yarn-inspections/${yarnId}`)
      .set('Authorization', `Bearer ${managerB.token}`);
    assert.equal(mgrBRead.status, 403);

    // Admin sees all
    const adminList = await request(app)
      .get('/api/yarn-inspections')
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.yarnInspections.length, 1);

    // Inspector B cannot delete Inspector A's record -> 403
    const inspBDelete = await request(app)
      .delete(`/api/yarn-inspections/${yarnId}`)
      .set('Authorization', `Bearer ${inspectorB.token}`);
    assert.equal(inspBDelete.status, 403);

    // Creator Inspector A deletes record -> triggers Cloudinary cleanup of remaining image
    const inspADelete = await request(app)
      .delete(`/api/yarn-inspections/${yarnId}`)
      .set('Authorization', `Bearer ${inspectorA.token}`);
    assert.equal(inspADelete.status, 200);
    assert.deepEqual(mockDeletes, [
      uploadRes.body.images[0].imagePublicId,
      uploadRes.body.images[1].imagePublicId,
    ]);
  });

  it('requires CLOUDINARY_API_SECRET for uploads and returns 503 when secret is placeholder', async () => {
    const unconfiguredApp = createApp({
      config: testConfig,
      cloudinaryService: createCloudinaryService(testConfig),
    });

    const inspector = await createAndLogin(unconfiguredApp, {
      name: 'Inspector',
      email: 'insp@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const healthRes = await request(unconfiguredApp).get('/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.cloudinaryConfigured, false);

    const uploadRes = await request(unconfiguredApp)
      .post('/api/yarn-inspections/upload-images')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('images', VALID_PNG_BUFFER, { filename: 'yarn.png', contentType: 'image/png' });
    assert.equal(uploadRes.status, 503);
    assert.match(uploadRes.body.message, /Cloudinary image upload is not configured/i);
  });

  it('accepts extensionless camera image blobs with valid magic bytes, rejects wrong field names, and surfaces safe 502 on Cloudinary failure', async () => {
    const inspector = await createAndLogin(app, {
      name: 'Inspector Cam',
      email: 'cam@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    // Camera/blob upload without filename extension and image/jpg alias
    const camRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('image', VALID_JPG_BUFFER, { filename: 'blob', contentType: 'image/jpg' });
    assert.equal(camRes.status, 201);
    assert.match(camRes.body.imageUrl, /^https:\/\/res\.cloudinary\.com\//);

    // Wrong field name -> clear 400 error
    const badFieldRes = await request(app)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${inspector.token}`)
      .attach('photo', VALID_PNG_BUFFER, { filename: 'yarn.png', contentType: 'image/png' });
    assert.equal(badFieldRes.status, 400);
    assert.match(badFieldRes.body.message, /unexpected upload field/i);

    // Failing Cloudinary upstream error returns 502 cleanly without leaking secrets
    const { AppError } = await import('../middleware/errorHandler.js');
    const failingApp = createApp({
      config: testConfig,
      cloudinaryService: {
        isConfigured: () => true,
        async uploadYarnImage() {
          throw new AppError(502, 'Cloudinary upload failed. Please try again.');
        },
        async deleteYarnImage() {},
      },
    });
    const failLogin = await request(failingApp).post('/api/auth/login').send({
      email: 'cam@textile.local',
      password: 'Password!123',
    });
    const failedUpload = await request(failingApp)
      .post('/api/yarn-inspections/upload-image')
      .set('Authorization', `Bearer ${failLogin.body.token}`)
      .attach('image', VALID_PNG_BUFFER, { filename: 'yarn.png', contentType: 'image/png' });
    assert.equal(failedUpload.status, 502);
    assert.match(failedUpload.body.message, /cloudinary upload failed/i);
    assert.equal(JSON.stringify(failedUpload.body).includes('732772275691875'), false);
  });
});
