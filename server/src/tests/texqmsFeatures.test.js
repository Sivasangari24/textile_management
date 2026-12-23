import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { Production } from '../models/Production.js';
import { Inspection } from '../models/Inspection.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { Notification } from '../models/Notification.js';
import { ROLES } from '../constants/roles.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'texqms_super_secret_testing_key_999',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
});

let dbHandle;
let app;

function parseBinaryResponse(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

function extractPdfReadableText(pdfBuffer) {
  const latin1 = pdfBuffer.toString('latin1');
  const pieces = [];
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  let match;
  while ((match = tjArrayRegex.exec(latin1)) !== null) {
    const hexRegex = /<([0-9a-fA-F]+)>/g;
    let hexMatch;
    while ((hexMatch = hexRegex.exec(match[1])) !== null) {
      pieces.push(Buffer.from(hexMatch[1], 'hex').toString('latin1'));
    }
  }
  return pieces.join('');
}

async function createAndLogin({ name, email, password, role, isActive = true }) {
  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email, passwordHash, role, isActive });
  if (!isActive) return { user, token: null };
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return { user, token: res.body.token };
}

describe('TexQMS Requirements: Alerts, Active Inspector Filtering, GSM Units, Defect Counts, Official Statuses & Unified Reports', () => {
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

  it('lists only active Production Inspectors, rejects invalid assignment, and creates/marks assignment notifications securely', async () => {
    const manager = await createAndLogin({
      name: 'Meera Manager',
      email: 'mgr-alert@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const activeInsp1 = await createAndLogin({
      name: 'Ravi Inspector',
      email: 'insp1-alert@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
      isActive: true,
    });
    const activeInsp2 = await createAndLogin({
      name: 'Sita Inspector',
      email: 'insp2-alert@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
      isActive: true,
    });
    const inactiveInsp = await createAndLogin({
      name: 'Inactive Inspector',
      email: 'inactive-alert@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
      isActive: false,
    });

    // Only active Production Inspectors appear in /api/users/inspectors
    const inspListRes = await request(app)
      .get('/api/users/inspectors')
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(inspListRes.status, 200);
    const listedIds = inspListRes.body.inspectors.map((u) => u._id);
    assert.equal(listedIds.includes(activeInsp1.user._id.toString()), true);
    assert.equal(listedIds.includes(activeInsp2.user._id.toString()), true);
    assert.equal(listedIds.includes(inactiveInsp.user._id.toString()), false);
    assert.equal(listedIds.includes(manager.user._id.toString()), false);

    // Server rejects assigning an inactive user or a non-inspector user (400)
    const badAssignInactive = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'BATCH-BAD-INACTIVE',
        fabricType: 'Cotton Poplin',
        quantity: 200,
        unit: 'meters',
        productionDate: '2026-12-23',
        assignedInspector: inactiveInsp.user._id.toString(),
      });
    assert.equal(badAssignInactive.status, 400);

    const badAssignManager = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'BATCH-BAD-ROLE',
        fabricType: 'Cotton Poplin',
        quantity: 200,
        unit: 'meters',
        productionDate: '2026-12-23',
        assignedInspector: manager.user._id.toString(),
      });
    assert.equal(badAssignManager.status, 400);

    // Valid batch assignment creates unread assignment alert immediately
    const batchRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'BATCH-ALERT-1',
        fabricType: 'Combed Twill',
        quantity: 500,
        unit: 'meters',
        productionDate: '2026-12-23',
        assignedInspector: activeInsp1.user._id.toString(),
        targetGsm: 180,
      });
    assert.equal(batchRes.status, 201);
    const batchId = batchRes.body.batch._id;

    // Assigned batch appears in activeInsp1's list, NOT activeInsp2's list
    const insp1Batches = await request(app)
      .get('/api/batches')
      .set('Authorization', `Bearer ${activeInsp1.token}`);
    assert.equal(insp1Batches.body.batches.length, 1);
    assert.equal(insp1Batches.body.batches[0]._id, batchId);

    const insp2Batches = await request(app)
      .get('/api/batches')
      .set('Authorization', `Bearer ${activeInsp2.token}`);
    assert.equal(insp2Batches.body.batches.length, 0);

    // Check unread notification created for activeInsp1
    const notifRes = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${activeInsp1.token}`);
    assert.equal(notifRes.status, 200);
    assert.equal(notifRes.body.unreadCount, 1);
    assert.equal(notifRes.body.notifications[0].batchCode, 'BATCH-ALERT-1');
    assert.equal(notifRes.body.notifications[0].productType, 'Combed Twill');
    assert.equal(notifRes.body.notifications[0].isRead, false);

    const notifId = notifRes.body.notifications[0]._id;

    // Non-recipient inspector cannot mark someone else's alert read (403)
    const hijackRes = await request(app)
      .patch(`/api/notifications/${notifId}/read`)
      .set('Authorization', `Bearer ${activeInsp2.token}`);
    assert.equal(hijackRes.status, 403);

    // Recipient marks alert as read -> persists and clears unreadCount
    const readRes = await request(app)
      .patch(`/api/notifications/${notifId}/read`)
      .set('Authorization', `Bearer ${activeInsp1.token}`);
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.unreadCount, 0);
    assert.equal(readRes.body.notification.isRead, true);

    const savedNotif = await Notification.findById(notifId);
    assert.equal(savedNotif.isRead, true);
  });

  it('computes non-double-counted defect counts, excludes dismissed findings, maps PENDING/REVIEW across cloth and yarn, evaluates GSM oz/yd², and includes both in unified reports', async () => {
    const manager = await createAndLogin({
      name: 'Manager Unified',
      email: 'mgr-unified@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspector = await createAndLogin({
      name: 'Inspector Unified',
      email: 'insp-unified@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const otherInspector = await createAndLogin({
      name: 'Other Inspector',
      email: 'other-unified@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    // Reject nominal targetGsm outside targetGsmMin..targetGsmMax
    const badNominalRes = await request(app)
      .post('/api/batches')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({
        batchCode: 'BATCH-GSM-BAD',
        fabricType: 'Denim',
        quantity: 100,
        unit: 'meters',
        productionDate: '2026-12-23',
        targetGsm: 250,
        targetGsmMin: 170,
        targetGsmMax: 190,
      });
    assert.equal(badNominalRes.status, 400);

    // Batch with nominal targetGsm ONLY (must NOT invent range)
    const nominalOnlyBatch = await Production.create({
      batchCode: 'BATCH-NOMINAL-ONLY',
      fabricType: 'Muslin',
      quantity: 300,
      unit: 'meters',
      productionDate: new Date('2026-12-22'),
      targetGsm: 150,
      manager: manager.user._id,
      assignedInspector: inspector.user._id,
    });

    const inspNominal = await Inspection.create({
      productionBatch: nominalOnlyBatch._id,
      inspector: inspector.user._id,
      inspectionDate: new Date('2026-12-23'),
      inspectionType: 'shrinkage_gsm',
      result: 'pending',
      measuredGsm: 150,
      gsmUnit: 'g/m²',
      defectCount: 0,
      aiInspection: {
        status: 'complete',
        advisoryOnly: true,
        providerLabel: 'Gemini Vision (Primary)',
        findings: [
          {
            id: 'f-dismissed',
            category: 'damage',
            description: 'Shadow smear',
            evidence: 'Edge artifact',
            confidence: 'low',
            reviewStatus: 'dismissed',
          },
          {
            id: 'f-pending',
            category: 'uneven_thickness',
            description: 'Possible thin weft',
            evidence: 'Light streak',
            confidence: 'low',
            reviewStatus: 'pending',
          },
        ],
      },
    });

    const nomRptRes = await request(app)
      .get(`/api/inspections/${inspNominal._id}/report`)
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(nomRptRes.status, 200);
    // Nominal target alone does NOT invent tolerance range!
    assert.equal(nomRptRes.body.report.gsmEvaluation.withinRange, null);
    assert.match(
      nomRptRes.body.report.gsmEvaluation.targetRangeDisplay,
      /Nominal 150 g\/m² \(No target range configured\)/i
    );
    // Official status mapped as PENDING/REVIEW
    assert.equal(nomRptRes.body.report.inspection.officialResultCode, 'PENDING/REVIEW');
    // Dismissed and pending findings NEVER count as confirmed defects -> 0!
    assert.equal(nomRptRes.body.report.inspection.defectSummary.confirmedDefectCount, 0);
    assert.equal(nomRptRes.body.report.inspection.defectSummary.advisoryFindingsCount, 1);

    // Batch with range + cloth (oz/yd² + non-double-counting) + yarn ('recheck' + accepted AI)
    const rangeBatch = await Production.create({
      batchCode: 'BATCH-TEXQMS-2',
      fabricType: 'Heavy Canvas',
      quantity: 450,
      unit: 'meters',
      productionDate: new Date('2026-12-22'),
      status: 'ready_for_inspection',
      targetGsm: 180,
      targetGsmMin: 170,
      targetGsmMax: 190,
      manager: manager.user._id,
      assignedInspector: inspector.user._id,
    });

    // 5.31 oz/yd² ≈ 180.04 g/m² -> Within 170-190 g/m²
    const clothInsp = await Inspection.create({
      productionBatch: rangeBatch._id,
      inspector: inspector.user._id,
      inspectionDate: new Date('2026-12-23'),
      inspectionType: 'shrinkage_gsm',
      result: 'conditional_pass',
      measuredGsm: 5.31,
      gsmUnit: 'oz/yd²',
      defectCount: 1,
      defectDetails: 'Broken warp near selvage',
      aiInspection: {
        status: 'complete',
        advisoryOnly: true,
        providerLabel: 'Gemini Vision (Primary)',
        findings: [
          {
            id: 'f-overlap',
            category: 'damage',
            description: 'Broken warp',
            evidence: 'Open yarn break',
            confidence: 'high',
            reviewStatus: 'accepted',
          },
          {
            id: 'f-extra',
            category: 'foreign_material',
            description: 'Embedded seed burr',
            evidence: 'Dark speck in weave',
            confidence: 'medium',
            reviewStatus: 'accepted',
          },
        ],
      },
    });

    const clothRpt = await request(app)
      .get(`/api/inspections/${clothInsp._id}/report`)
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(clothRpt.status, 200);
    assert.equal(clothRpt.body.report.inspection.officialResultCode, 'PENDING/REVIEW');
    assert.equal(clothRpt.body.report.gsmEvaluation.withinRange, true);
    assert.equal(clothRpt.body.report.gsmEvaluation.gsmUnit, 'oz/yd²');
    // 1 manual ('Broken warp near selvage') + 1 non-overlapping accepted ('Embedded seed burr') = 2 (NOT 3!)
    assert.equal(clothRpt.body.report.inspection.defectSummary.confirmedDefectCount, 2);
    assert.equal(clothRpt.body.report.inspection.defectSummary.overlappingAcceptedCount, 1);

    // Yarn inspection with result: 'recheck', 1 accepted AI finding, and zero manual defectCount -> confirmed = 1
    const yarnInsp = await YarnInspection.create({
      productionBatch: rangeBatch._id,
      inspector: inspector.user._id,
      inspectionDate: new Date('2026-12-23'),
      yarnLot: 'Combed 40s Cone-9',
      yarnCountNe: 40,
      tensileStrengthCn: 430,
      evennessPercent: 10.2,
      result: 'recheck',
      defectCount: 0,
      defectNotes: 'Visual twist irregularity check',
      images: [
        {
          imageUrl: 'https://res.cloudinary.com/demo/image/upload/yarn9.png',
          imagePublicId: 'textile-quality/yarn-inspections/yarn9',
        },
      ],
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/yarn9.png',
      imagePublicId: 'textile-quality/yarn-inspections/yarn9',
      aiAnalysis: {
        suspectedDefect: 'Irregular slub thick place',
        explanation: 'Thick zone near cone shoulder',
        confidence: 'medium',
        needsHumanReview: true,
        advisoryOnly: true,
        reviewStatus: 'accepted',
        providerUsed: 'groq',
        fallbackUsed: true,
      },
    });

    // Yarn individual report & PDF work with access control
    assert.equal(
      (
        await request(app)
          .get(`/api/yarn-inspections/${yarnInsp._id}/report`)
          .set('Authorization', `Bearer ${otherInspector.token}`)
      ).status,
      403
    );

    const yarnRptRes = await request(app)
      .get(`/api/yarn-inspections/${yarnInsp._id}/report`)
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(yarnRptRes.status, 200);
    assert.equal(yarnRptRes.body.report.recordKind, 'yarn');
    assert.equal(yarnRptRes.body.report.inspection.officialResultCode, 'PENDING/REVIEW');
    assert.equal(yarnRptRes.body.report.inspection.defectSummary.confirmedDefectCount, 1);

    const yarnPdfRes = await request(app)
      .get(`/api/yarn-inspections/${yarnInsp._id}/report.pdf`)
      .set('Authorization', `Bearer ${inspector.token}`)
      .buffer(true)
      .parse(parseBinaryResponse);
    assert.equal(yarnPdfRes.status, 200);
    assert.equal(yarnPdfRes.body.subarray(0, 5).toString('latin1'), '%PDF-');
    const yarnPdfText = extractPdfReadableText(yarnPdfRes.body);
    assert.equal(yarnPdfText.includes('TexQMS'), true);
    assert.equal(yarnPdfText.includes('LoomCare'), false);
    assert.equal(yarnPdfText.includes('PENDING/REVIEW'), true);
    assert.equal(yarnPdfText.includes('Combed 40s Cone-9'), true);

    // Unified Batch Quality Report includes BOTH cloth + yarn inspections accurately
    const batchRptRes = await request(app)
      .get(`/api/batches/${rangeBatch._id}/report`)
      .set('Authorization', `Bearer ${manager.token}`);
    assert.equal(batchRptRes.status, 200);
    const br = batchRptRes.body.report;
    assert.equal(br.officialSummary.inspectionCount, 2);
    assert.equal(br.officialSummary.clothCount, 1);
    assert.equal(br.officialSummary.yarnCount, 1);
    assert.equal(br.officialSummary.needsReviewCount, 2);
    assert.equal(br.officialSummary.passedCount, 0);
    assert.equal(br.officialSummary.failedCount, 0);
    // 2 confirmed cloth defects + 1 confirmed yarn defect = 3
    assert.equal(br.officialSummary.totalConfirmedDefects, 3);
    assert.equal(br.inspections.some((row) => row.kind === 'yarn'), true);
    assert.equal(br.inspections.some((row) => row.kind === 'fabric'), true);
  });
});
