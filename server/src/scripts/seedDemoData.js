import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import { connectDb, disconnectDb } from '../config/db.js';
import { User } from '../models/User.js';
import { Production } from '../models/Production.js';
import { Inspection } from '../models/Inspection.js';
import { YarnInspection } from '../models/YarnInspection.js';
import { Notification } from '../models/Notification.js';
import { ROLES } from '../constants/roles.js';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

const FALLBACK_DEMO_YARN_IMAGE_URL = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';

const DEMO_BATCHES = [
  {
    batchCode: 'DEMO-CLOTH-CTN-01',
    fabricType: '100% Combed Cotton Twill',
    quantity: 1200,
    unit: 'meters',
    productionDate: new Date('2026-12-20T00:00:00.000Z'),
    status: 'ready_for_inspection',
    targetGsm: 185,
    targetGsmMin: 175,
    targetGsmMax: 195,
    notes: 'Demo woven cotton twill batch — contains PASS and Hole/Tear FAIL samples.',
  },
  {
    batchCode: 'DEMO-CLOTH-DEN-02',
    fabricType: 'Indigo Cotton Denim',
    quantity: 850,
    unit: 'meters',
    productionDate: new Date('2026-12-21T00:00:00.000Z'),
    status: 'in_progress',
    targetGsm: 310,
    targetGsmMin: 295,
    targetGsmMax: 325,
    notes: 'Demo heavy indigo denim batch — includes oil stain, pin-hole FAIL, and oz/yd² check.',
  },
  {
    batchCode: 'DEMO-CLOTH-LIN-03',
    fabricType: 'Washed Belgian Linen',
    quantity: 600,
    unit: 'meters',
    productionDate: new Date('2026-12-22T00:00:00.000Z'),
    status: 'inspected',
    targetGsm: 160,
    targetGsmMin: 150,
    targetGsmMax: 170,
    notes: 'Demo linen batch — mixed PASS and PENDING/REVIEW conditional records.',
  },
  {
    batchCode: 'DEMO-YARN-RING-04',
    fabricType: 'Ring Spun Combed Cotton 40s Yarn',
    quantity: 450,
    unit: 'kg',
    productionDate: new Date('2026-12-21T00:00:00.000Z'),
    status: 'ready_for_inspection',
    targetGsm: null,
    targetGsmMin: null,
    targetGsmMax: null,
    notes: 'Demo yarn lot batch — includes PASS and slub/stain FAIL yarn cone inspections.',
  },
  {
    batchCode: 'DEMO-YARN-POLY-05',
    fabricType: 'Poly-Cotton Core Spun 30s Yarn',
    quantity: 520,
    unit: 'kg',
    productionDate: new Date('2026-12-22T00:00:00.000Z'),
    status: 'in_progress',
    targetGsm: null,
    targetGsmMin: null,
    targetGsmMax: null,
    notes: 'Demo core-spun yarn batch — includes PASS, broken-ply FAIL, and Recheck samples.',
  },
];

async function resolveDemoActors() {
  const admin = await User.findOne({ role: ROLES.ADMIN, isActive: true }).sort({ createdAt: 1 });
  const manager = await User.findOne({
    role: ROLES.PRODUCTION_MANAGER,
    isActive: true,
  }).sort({ createdAt: 1 });
  const inspector = await User.findOne({
    role: ROLES.PRODUCTION_INSPECTOR,
    isActive: true,
  }).sort({ createdAt: 1 });

  const owner = manager || admin;
  if (!owner || !inspector) {
    throw new Error(
      'Demo seed requires at least one active Admin or Production Manager AND one active Production Inspector in the database.'
    );
  }

  return { admin, manager: owner, inspector };
}

async function resolveSampleImageUrls() {
  const existingCloth = await Inspection.findOne({
    imageUrl: { $regex: '^https://' },
  }).select('imageUrl');
  const existingYarn = await YarnInspection.findOne({
    imageUrl: { $regex: '^https://' },
  }).select('imageUrl');

  return {
    clothUrl: existingCloth?.imageUrl || null,
    yarnUrl: existingYarn?.imageUrl || existingCloth?.imageUrl || FALLBACK_DEMO_YARN_IMAGE_URL,
  };
}

/**
 * Idempotently seed mixed PASS / FAIL / PENDING/REVIEW demo batches, cloth inspections
 * (including holes & stains), yarn inspections, and unread assignment alerts.
 */
export async function seedDemoData() {
  const { manager, inspector } = await resolveDemoActors();
  const sampleUrls = await resolveSampleImageUrls();

  const batchMap = new Map();
  let createdBatches = 0;
  let createdNotifications = 0;

  for (const spec of DEMO_BATCHES) {
    let batch = await Production.findOne({ batchCode: spec.batchCode });
    if (!batch) {
      batch = await Production.create({
        ...spec,
        manager: manager._id,
        assignedInspector: inspector._id,
      });
      createdBatches += 1;

      await Notification.create({
        recipient: inspector._id,
        type: 'batch_assigned',
        batch: batch._id,
        batchCode: batch.batchCode,
        productType: batch.fabricType,
        assignedBy: manager._id,
        assignedByName: manager.name,
        assignedAt: new Date(),
      });
      createdNotifications += 1;
    }
    batchMap.set(spec.batchCode, batch);
  }

  const clothSpecs = [
    {
      batchCode: 'DEMO-CLOTH-CTN-01',
      inspectionDate: new Date('2026-12-21T09:30:00.000Z'),
      inspectionType: 'shrinkage_gsm',
      result: 'passed',
      measuredGsm: 184,
      gsmUnit: 'g/m²',
      shrinkagePercent: 1.4,
      defectCount: 0,
      defectDetails: '',
      notes: '[DEMO] Uniform twill weave density, zero stains or holes. Approved.',
      imageUrl: sampleUrls.clothUrl,
      imagePublicId: null,
      aiInspection: null,
    },
    {
      batchCode: 'DEMO-CLOTH-CTN-01',
      inspectionDate: new Date('2026-12-22T11:15:00.000Z'),
      inspectionType: 'visual_defect',
      result: 'failed',
      measuredGsm: 181,
      gsmUnit: 'g/m²',
      shrinkagePercent: 1.9,
      defectCount: 3,
      defectDetails: '2 puncture holes near left selvedge and 1 warp tear',
      notes: '[DEMO] Fabric holes found along roll center; roll quarantined and rejected.',
      imageUrl: sampleUrls.clothUrl,
      imagePublicId: null,
      aiInspection: {
        status: 'complete',
        advisoryOnly: true,
        providerUsed: 'gemini',
        providerLabel: 'Gemini Vision (Primary)',
        limitations: 'Advisory sample screen; confirmed physically on inspection table.',
        needsHumanReview: true,
        findings: [
          {
            id: 'demo-hole-1',
            category: 'damage',
            description: 'Puncture hole near selvedge',
            evidence: 'Open tear breaking multiple warp and weft yarns',
            confidence: 'high',
            reviewStatus: 'accepted',
          },
        ],
      },
    },
    {
      batchCode: 'DEMO-CLOTH-DEN-02',
      inspectionDate: new Date('2026-12-22T14:00:00.000Z'),
      inspectionType: 'final_fabric',
      result: 'failed',
      measuredGsm: 332,
      gsmUnit: 'g/m²',
      shrinkagePercent: 2.8,
      defectCount: 2,
      defectDetails: 'Heavy machine oil stain and uneven indigo dye stain across panel',
      notes: '[DEMO] Severe oil stains across 4m length and GSM above 325 g/m² max tolerance.',
      imageUrl: sampleUrls.clothUrl,
      imagePublicId: null,
      aiInspection: {
        status: 'complete',
        advisoryOnly: true,
        providerUsed: 'gemini',
        providerLabel: 'Gemini Vision (Primary)',
        limitations: 'Color cast under inspection lamp requires physical solvent spot check.',
        needsHumanReview: true,
        findings: [
          {
            id: 'demo-stain-1',
            category: 'foreign_material',
            description: 'Machine oil stain',
            evidence: 'Dark grease blotch discoloration across twill ribs',
            confidence: 'high',
            reviewStatus: 'accepted',
          },
        ],
      },
    },
    {
      batchCode: 'DEMO-CLOTH-DEN-02',
      inspectionDate: new Date('2026-12-23T08:45:00.000Z'),
      inspectionType: 'visual_defect',
      result: 'failed',
      measuredGsm: 8.1,
      gsmUnit: 'oz/yd²',
      shrinkagePercent: 3.1,
      defectCount: 4,
      defectDetails: 'Pin-holes along crease fold and dark grease stain spots',
      notes: '[DEMO] Both pin-holes and grease stains present; weight 8.1 oz/yd² is below 295 g/m².',
      imageUrl: sampleUrls.clothUrl,
      imagePublicId: null,
      aiInspection: null,
    },
    {
      batchCode: 'DEMO-CLOTH-LIN-03',
      inspectionDate: new Date('2026-12-22T16:20:00.000Z'),
      inspectionType: 'final_fabric',
      result: 'passed',
      measuredGsm: 4.72,
      gsmUnit: 'oz/yd²',
      shrinkagePercent: 1.2,
      defectCount: 0,
      defectDetails: '',
      notes: '[DEMO] Clean Belgian linen roll within 150-170 g/m² target range (4.72 oz/yd²).',
      imageUrl: sampleUrls.clothUrl,
      imagePublicId: null,
      aiInspection: null,
    },
    {
      batchCode: 'DEMO-CLOTH-LIN-03',
      inspectionDate: new Date('2026-12-23T10:10:00.000Z'),
      inspectionType: 'in_process',
      result: 'conditional_pass',
      measuredGsm: 164,
      gsmUnit: 'g/m²',
      shrinkagePercent: 1.6,
      defectCount: 1,
      defectDetails: 'Light water stain near leader end and isolated slub',
      notes: '[DEMO] Flagged PENDING/REVIEW for supervisor wash-fastness check on leader stain.',
      imageUrl: sampleUrls.clothUrl,
      imagePublicId: null,
      aiInspection: {
        status: 'complete',
        advisoryOnly: true,
        providerUsed: 'groq',
        providerLabel: 'Groq Vision (Fallback)',
        limitations: 'Minor edge shadows can resemble damp spots.',
        needsHumanReview: true,
        findings: [
          {
            id: 'demo-edge-pending',
            category: 'other_irregularity',
            description: 'Light edge stain discoloration',
            evidence: 'Dull tone near hem leader',
            confidence: 'medium',
            reviewStatus: 'pending',
          },
          {
            id: 'demo-edge-dismissed',
            category: 'damage',
            description: 'Lighting glare artifact',
            evidence: 'Specular highlight at corner',
            confidence: 'low',
            reviewStatus: 'dismissed',
          },
        ],
      },
    },
  ];

  let createdCloth = 0;
  for (const spec of clothSpecs) {
    const batch = batchMap.get(spec.batchCode);
    const exists = await Inspection.findOne({
      productionBatch: batch._id,
      notes: spec.notes,
    });
    if (!exists) {
      await Inspection.create({
        productionBatch: batch._id,
        inspector: inspector._id,
        inspectionDate: spec.inspectionDate,
        inspectionType: spec.inspectionType,
        result: spec.result,
        measuredGsm: spec.measuredGsm,
        gsmUnit: spec.gsmUnit,
        shrinkagePercent: spec.shrinkagePercent,
        defectCount: spec.defectCount,
        defectDetails: spec.defectDetails,
        notes: spec.notes,
        imageUrl: spec.imageUrl,
        imagePublicId: spec.imagePublicId,
        aiInspection: spec.aiInspection,
      });
      createdCloth += 1;
    }
  }

  const yarnSpecs = [
    {
      batchCode: 'DEMO-YARN-RING-04',
      inspectionDate: new Date('2026-12-21T10:30:00.000Z'),
      yarnLot: 'Ring Spun 40s — Lot YD-101 (PASS)',
      yarnCountNe: 40,
      tensileStrengthCn: 465,
      evennessPercent: 9.8,
      result: 'passed',
      defectCount: 0,
      defectNotes: '[DEMO] Uniform twist and clean cone wind; tensile strength exceeds 450 cN target.',
      aiAnalysis: null,
    },
    {
      batchCode: 'DEMO-YARN-RING-04',
      inspectionDate: new Date('2026-12-22T12:45:00.000Z'),
      yarnLot: 'Ring Spun 40s — Lot YD-102 (FAIL)',
      yarnCountNe: 39.2,
      tensileStrengthCn: 310,
      evennessPercent: 16.4,
      result: 'failed',
      defectCount: 3,
      defectNotes: '[DEMO] Thick/thin yarn slubs, high unevenness U% 16.4%, and oil stain on outer wrap.',
      aiAnalysis: {
        suspectedDefect: 'Uneven thickness (slub) and oil stain',
        explanation: 'Coarse thick places and dark oil transfer visible across cone layers.',
        confidence: 'high',
        needsHumanReview: true,
        advisoryOnly: true,
        reviewStatus: 'accepted',
        providerUsed: 'gemini',
        fallbackUsed: false,
        providerStatus: 'Analyzed with Gemini primary provider (demo advisory)',
      },
    },
    {
      batchCode: 'DEMO-YARN-POLY-05',
      inspectionDate: new Date('2026-12-22T15:30:00.000Z'),
      yarnLot: 'Poly-Cotton 30s — Lot YD-201 (FAIL)',
      yarnCountNe: 30,
      tensileStrengthCn: 280,
      evennessPercent: 14.9,
      result: 'failed',
      defectCount: 2,
      defectNotes: '[DEMO] Multiple broken filaments and low tensile strain failure during winding.',
      aiAnalysis: {
        suspectedDefect: 'Broken filaments',
        explanation: 'Frayed strand clusters visible along cone shoulder.',
        confidence: 'medium',
        needsHumanReview: true,
        advisoryOnly: true,
        reviewStatus: 'accepted',
        providerUsed: 'groq',
        fallbackUsed: true,
        providerStatus: 'Analyzed with Groq fallback provider (demo advisory)',
      },
    },
    {
      batchCode: 'DEMO-YARN-POLY-05',
      inspectionDate: new Date('2026-12-23T09:15:00.000Z'),
      yarnLot: 'Poly-Cotton 30s — Lot YD-202 (PASS)',
      yarnCountNe: 30.1,
      tensileStrengthCn: 495,
      evennessPercent: 9.2,
      result: 'passed',
      defectCount: 0,
      defectNotes: '[DEMO] Clean finish, zero nep clusters, and strong 495 cN tensile performance.',
      aiAnalysis: null,
    },
    {
      batchCode: 'DEMO-YARN-POLY-05',
      inspectionDate: new Date('2026-12-23T11:00:00.000Z'),
      yarnLot: 'Poly-Cotton 30s — Lot YD-203 (REVIEW)',
      yarnCountNe: 29.8,
      tensileStrengthCn: 395,
      evennessPercent: 12.1,
      result: 'recheck',
      defectCount: 1,
      defectNotes: '[DEMO] Minor localized hairiness near bottom flange; held PENDING/REVIEW for recheck.',
      aiAnalysis: {
        suspectedDefect: 'Localized cone hairiness',
        explanation: 'Light fuzziness along lower cone wind; recheck physical tension.',
        confidence: 'low',
        needsHumanReview: true,
        advisoryOnly: true,
        reviewStatus: 'pending',
        providerUsed: 'gemini',
        fallbackUsed: false,
        providerStatus: 'Analyzed with Gemini primary provider (demo advisory)',
      },
    },
  ];

  let createdYarn = 0;
  for (const spec of yarnSpecs) {
    const batch = batchMap.get(spec.batchCode);
    const exists = await YarnInspection.findOne({
      productionBatch: batch._id,
      yarnLot: spec.yarnLot,
    });
    if (!exists) {
      await YarnInspection.create({
        productionBatch: batch._id,
        inspector: inspector._id,
        inspectionDate: spec.inspectionDate,
        yarnLot: spec.yarnLot,
        yarnCountNe: spec.yarnCountNe,
        tensileStrengthCn: spec.tensileStrengthCn,
        evennessPercent: spec.evennessPercent,
        result: spec.result,
        defectCount: spec.defectCount,
        defectNotes: spec.defectNotes,
        images: [{ imageUrl: sampleUrls.yarnUrl, imagePublicId: null }],
        imageUrl: sampleUrls.yarnUrl,
        imagePublicId: null,
        aiAnalysis: spec.aiAnalysis,
      });
      createdYarn += 1;
    }
  }

  return {
    managerEmail: manager.email,
    inspectorEmail: inspector.email,
    createdBatches,
    createdCloth,
    createdYarn,
    createdNotifications,
  };
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  (async () => {
    try {
      const mongoUri = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
      const dbName = (process.env.MONGO_DB_NAME || 'textile_management').trim() || 'textile_management';
      if (!mongoUri) {
        throw new Error('MONGO_URI is required in server/.env to seed demo data.');
      }
      await connectDb(mongoUri, { dbName });
      const summary = await seedDemoData();
      console.log('TexQMS demo data seed completed:', JSON.stringify(summary));
      await disconnectDb();
      process.exit(0);
    } catch (err) {
      console.error('Demo data seed failed:', err.message);
      await disconnectDb().catch(() => {});
      process.exit(1);
    }
  })();
}
