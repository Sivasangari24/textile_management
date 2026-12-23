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
  JWT_SECRET: 'pdf_report_super_secret_testing_key_999',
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

/**
 * Extract readable text from uncompressed PDFKit TJ/Tj hex & literal streams.
 */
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

async function createAndLogin({ name, email, password, role }) {
  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email, passwordHash, role, isActive: true });
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return { user, token: res.body.token };
}

describe('Complete PDF Report Generation (Individual Inspection & Production Batch Summary)', () => {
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

  it('generates isolated individual inspection preview and valid PDF with GSM range evaluation, separated AI findings, and strict authorization', async () => {
    const admin = await createAndLogin({
      name: 'Admin User',
      email: 'admin-pdf@textile.local',
      password: 'Password!123',
      role: ROLES.ADMIN,
    });
    const managerA = await createAndLogin({
      name: 'Manager A',
      email: 'mgra-pdf@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const managerB = await createAndLogin({
      name: 'Manager B',
      email: 'mgrb-pdf@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspectorA = await createAndLogin({
      name: 'Inspector A',
      email: 'inspa-pdf@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const inspectorB = await createAndLogin({
      name: 'Inspector B',
      email: 'inspb-pdf@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batchA = await Production.create({
      batchCode: 'BATCH-GSM-101',
      fabricType: 'Combed Ring Twill',
      quantity: 600,
      unit: 'meters',
      productionDate: new Date('2026-12-20'),
      status: 'ready_for_inspection',
      targetGsmMin: 170,
      targetGsmMax: 190,
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });

    const batchNoRange = await Production.create({
      batchCode: 'BATCH-NORANGE-102',
      fabricType: 'Raw Canvas',
      quantity: 250,
      unit: 'meters',
      productionDate: new Date('2026-12-21'),
      status: 'planned',
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });

    // Inspection 1: Official PASS even though AI suggested critical/high finding (AI never alters PASS/FAIL)
    const insp1 = await Inspection.create({
      productionBatch: batchA._id,
      inspector: inspectorA.user._id,
      inspectionDate: new Date('2026-12-22'),
      inspectionType: 'shrinkage_gsm',
      result: 'passed',
      measuredGsm: 182,
      shrinkagePercent: 1.5,
      defectCount: 1,
      defectDetails: 'Isolated slub ONLY_IN_INSP_1',
      notes: 'Verified within specification.',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/insp1.png',
      imagePublicId: 'textile-quality/inspections/insp1',
      aiInspection: {
        status: 'complete',
        advisoryOnly: true,
        providerUsed: 'gemini',
        providerLabel: 'Gemini Vision (Primary)',
        limitations: 'No physical ruler present in image.',
        findings: [
          {
            id: 'ai-1',
            category: 'damage',
            description: 'Possible minor surface scuff',
            evidence: 'Light crease near lower left',
            confidence: 'high',
            reviewStatus: 'accepted',
          },
        ],
      },
    });

    await YarnInspection.create({
      productionBatch: batchA._id,
      inspection: insp1._id,
      inspector: inspectorA.user._id,
      yarnLot: 'Lot Yarn-77',
      result: 'passed',
      images: [
        {
          imageUrl: 'https://res.cloudinary.com/demo/image/upload/yarn77.png',
          imagePublicId: 'textile-quality/yarn-inspections/yarn77',
        },
      ],
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/yarn77.png',
      imagePublicId: 'textile-quality/yarn-inspections/yarn77',
    });

    // Inspection 2 on same batch: Official FAIL, out-of-range GSM, distinct marker text
    const insp2 = await Inspection.create({
      productionBatch: batchA._id,
      inspector: inspectorA.user._id,
      inspectionDate: new Date('2026-12-22'),
      inspectionType: 'final_fabric',
      result: 'failed',
      measuredGsm: 215,
      defectCount: 6,
      defectDetails: 'ONLY_IN_INSP_2',
      notes: 'Reject roll weight out of tolerance.',
    });

    // Inspection 3 on batch with NO target GSM range and NO measured GSM
    const inspMissingGsm = await Inspection.create({
      productionBatch: batchNoRange._id,
      inspector: inspectorA.user._id,
      inspectionDate: new Date('2026-12-22'),
      inspectionType: 'visual_defect',
      result: 'pending',
      defectCount: 0,
    });

    // Preview JSON for insp1 includes ONLY insp1, within-range GSM, PASS, and linked yarn photo
    const previewRes = await request(app)
      .get(`/api/inspections/${insp1._id}/report`)
      .set('Authorization', `Bearer ${managerA.token}`);
    assert.equal(previewRes.status, 200);
    const rpt1 = previewRes.body.report;
    assert.equal(rpt1.inspection._id, insp1._id.toString());
    assert.equal(rpt1.inspection.officialResultCode, 'PASS');
    assert.equal(rpt1.inspection.officialResultLabel, 'PASS');
    assert.equal(rpt1.gsmEvaluation.measuredDisplay, '182 g/m²');
    assert.equal(rpt1.gsmEvaluation.targetRangeDisplay, '170-190 g/m²');
    assert.equal(rpt1.gsmEvaluation.withinRange, true);
    assert.equal(rpt1.gsmEvaluation.inRangeLabel, 'Within Range');
    assert.equal(rpt1.photos.length, 2);
    assert.equal(rpt1.aiAdvisory.advisoryOnly, true);
    assert.equal(rpt1.aiAdvisory.findings[0].category, 'damage');
    assert.equal(JSON.stringify(rpt1).includes('ONLY_IN_INSP_2'), false);

    // Out-of-range check on insp2
    const preview2 = await request(app)
      .get(`/api/inspections/${insp2._id}/report`)
      .set('Authorization', `Bearer ${inspectorA.token}`);
    assert.equal(preview2.status, 200);
    assert.equal(preview2.body.report.inspection.officialResultCode, 'FAIL');
    assert.equal(preview2.body.report.gsmEvaluation.withinRange, false);
    assert.equal(preview2.body.report.gsmEvaluation.inRangeLabel, 'Out of Range');

    // Missing GSM and missing target range never invented
    const preview3 = await request(app)
      .get(`/api/inspections/${inspMissingGsm._id}/report`)
      .set('Authorization', `Bearer ${admin.token}`);
    assert.equal(preview3.status, 200);
    assert.equal(preview3.body.report.gsmEvaluation.measuredDisplay, 'Not recorded');
    assert.equal(preview3.body.report.gsmEvaluation.targetRangeDisplay, 'No target range configured');
    assert.equal(preview3.body.report.gsmEvaluation.withinRange, null);
    assert.match(preview3.body.report.gsmEvaluation.inRangeLabel, /Not evaluated/i);

    // Unauthorized users blocked from preview and PDF download
    assert.equal((await request(app).get(`/api/inspections/${insp1._id}/report`)).status, 401);
    assert.equal((await request(app).get(`/api/inspections/${insp1._id}/report.pdf`)).status, 401);
    assert.equal(
      (
        await request(app)
          .get(`/api/inspections/${insp1._id}/report`)
          .set('Authorization', `Bearer ${managerB.token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/inspections/${insp1._id}/report.pdf`)
          .set('Authorization', `Bearer ${managerB.token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/inspections/${insp1._id}/report.pdf`)
          .set('Authorization', `Bearer ${inspectorB.token}`)
      ).status,
      403
    );

    // Download valid non-empty individual PDF and inspect content
    const pdfRes = await request(app)
      .get(`/api/inspections/${insp1._id}/report.pdf`)
      .set('Authorization', `Bearer ${inspectorA.token}`)
      .buffer(true)
      .parse(parseBinaryResponse);

    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers['content-type'], /application\/pdf/i);
    assert.match(
      pdfRes.headers['content-disposition'],
      new RegExp(`inspection-${insp1._id}-report\\.pdf`)
    );
    assert.ok(Buffer.isBuffer(pdfRes.body) && pdfRes.body.length > 500);
    assert.equal(pdfRes.body.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.equal(pdfRes.body.toString('latin1').includes('%%EOF'), true);

    const extracted = extractPdfReadableText(pdfRes.body);
    assert.equal(extracted.includes('BATCH-GSM-101'), true);
    assert.equal(extracted.includes('PASS'), true);
    assert.equal(extracted.includes('182'), true);
    assert.equal(extracted.includes('170-190'), true);
    assert.equal(extracted.includes('Within Range'), true);
    assert.equal(extracted.includes('ONLY_IN_INSP_1'), true);
    assert.equal(extracted.includes('ONLY_IN_INSP_2'), false);
    assert.equal(extracted.includes('Advisory'), true);
  });

  it('generates isolated production batch summary preview and PDF with official counts, per-inspection GSM ranges, separated AI totals, and strict authorization', async () => {
    const admin = await createAndLogin({
      name: 'Admin Batch',
      email: 'admin-brpt@textile.local',
      password: 'Password!123',
      role: ROLES.ADMIN,
    });
    const managerA = await createAndLogin({
      name: 'Manager Batch A',
      email: 'mgra-brpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const managerB = await createAndLogin({
      name: 'Manager Batch B',
      email: 'mgrb-brpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspectorA = await createAndLogin({
      name: 'Inspector Batch A',
      email: 'inspa-brpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });
    const inspectorB = await createAndLogin({
      name: 'Inspector Batch B',
      email: 'inspb-brpt@textile.local',
      password: 'Password!123',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const batchA = await Production.create({
      batchCode: 'BATCH-SUM-201',
      fabricType: 'Organic Pique',
      quantity: 800,
      unit: 'meters',
      productionDate: new Date('2026-12-20'),
      status: 'in_progress',
      targetGsmMin: 190,
      targetGsmMax: 210,
      manager: managerA.user._id,
      assignedInspector: inspectorA.user._id,
    });

    const batchB = await Production.create({
      batchCode: 'BATCH-OTHER-202',
      fabricType: 'Polyester Mesh',
      quantity: 400,
      unit: 'kg',
      productionDate: new Date('2026-12-21'),
      status: 'planned',
      manager: managerB.user._id,
      assignedInspector: inspectorB.user._id,
    });

    await Inspection.create([
      {
        productionBatch: batchA._id,
        inspector: inspectorA.user._id,
        inspectionDate: new Date('2026-12-21'),
        inspectionType: 'shrinkage_gsm',
        result: 'passed',
        measuredGsm: 200,
        defectCount: 1,
        defectDetails: 'Minor oil mark',
        notes: 'Batch A pass sample',
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/sum1.png',
        aiInspection: {
          status: 'complete',
          advisoryOnly: true,
          providerLabel: 'Gemini Vision (Primary)',
          findings: [
            {
              id: 'f1',
              category: 'foreign_material',
              description: 'Small stain spot',
              evidence: 'Edge smudge',
              confidence: 'medium',
              reviewStatus: 'accepted',
            },
          ],
        },
      },
      {
        productionBatch: batchA._id,
        inspector: inspectorA.user._id,
        inspectionDate: new Date('2026-12-22'),
        inspectionType: 'final_fabric',
        result: 'failed',
        measuredGsm: 225,
        defectCount: 5,
        defectDetails: 'Minor oil mark',
        notes: 'Hold second roll.',
      },
      {
        productionBatch: batchA._id,
        inspector: inspectorA.user._id,
        inspectionDate: new Date('2026-12-22'),
        inspectionType: 'visual_defect',
        result: 'conditional_pass',
        measuredGsm: null,
        defectCount: 1,
      },
      // Unrelated batch inspection must never appear in batchA's report
      {
        productionBatch: batchB._id,
        inspector: inspectorB.user._id,
        inspectionDate: new Date('2026-12-22'),
        inspectionType: 'final_fabric',
        result: 'failed',
        defectCount: 9,
        defectDetails: 'LEAK_FROM_BATCH_B',
      },
    ]);

    // Unauthorized users blocked from both preview and PDF
    assert.equal(
      (
        await request(app)
          .get(`/api/batches/${batchA._id}/report`)
          .set('Authorization', `Bearer ${managerB.token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/batches/${batchA._id}/report.pdf`)
          .set('Authorization', `Bearer ${managerB.token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/batches/${batchA._id}/report.pdf`)
          .set('Authorization', `Bearer ${inspectorB.token}`)
      ).status,
      403
    );

    const preview = await request(app)
      .get(`/api/batches/${batchA._id}/report`)
      .set('Authorization', `Bearer ${managerA.token}`);
    assert.equal(preview.status, 200);
    const rpt = preview.body.report;
    assert.equal(rpt.officialSummary.inspectionCount, 3);
    assert.equal(rpt.officialSummary.passedCount, 1);
    assert.equal(rpt.officialSummary.failedCount, 1);
    assert.equal(rpt.officialSummary.needsReviewCount, 1);
    assert.equal(rpt.officialSummary.officialStatus, 'in_progress');
    assert.equal(rpt.batchTargetGsmDisplay, '190-210 g/m²');
    assert.equal(rpt.aiAdvisorySummary.totalFindings, 1);
    assert.match(rpt.aiAdvisorySummary.recurringIssuesSummary, /Small stain spot/i);
    assert.equal(rpt.availabilityNotes.length >= 2, true);
    assert.equal(JSON.stringify(rpt).includes('LEAK_FROM_BATCH_B'), false);

    // Admin downloads batch PDF and verifies filename, headers, and extracted details
    const pdfRes = await request(app)
      .get(`/api/batches/${batchA._id}/report.pdf`)
      .set('Authorization', `Bearer ${admin.token}`)
      .buffer(true)
      .parse(parseBinaryResponse);

    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers['content-type'], /application\/pdf/i);
    assert.match(
      pdfRes.headers['content-disposition'],
      /batch-BATCH-SUM-201-quality-report\.pdf/
    );
    assert.ok(Buffer.isBuffer(pdfRes.body) && pdfRes.body.length > 500);
    assert.equal(pdfRes.body.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.equal(pdfRes.body.toString('latin1').includes('%%EOF'), true);

    const extracted = extractPdfReadableText(pdfRes.body);
    assert.equal(extracted.includes('BATCH-SUM-201'), true);
    assert.equal(extracted.includes('Organic Pique'), true);
    assert.equal(extracted.includes('190-210'), true);
    assert.equal(extracted.includes('Within Range'), true);
    assert.equal(extracted.includes('Out of Range'), true);
    assert.equal(extracted.includes('Not recorded'), true);
    assert.equal(extracted.includes('Small stain spot'), true);
    assert.equal(extracted.includes('LEAK_FROM_BATCH_B'), false);
  });
});
