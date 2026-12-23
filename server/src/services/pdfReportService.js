import PDFDocument from 'pdfkit';
import { AppError } from '../middleware/errorHandler.js';
import { hasValidImageSignature, MAX_IMAGE_SIZE_BYTES, normalizeImageMimeType } from '../middleware/uploadMiddleware.js';
import { formatReportDate } from './reportHelpers.js';

const PALETTE = {
  ivory: '#f6f3eb',
  cream: '#fffdf8',
  sage: '#ebf0ea',
  sageBorder: '#cfd9cf',
  forest: '#173427',
  forestAccent: '#1f4d3a',
  charcoal: '#1f2722',
  muted: '#55635a',
  amberBg: '#fbf2de',
  amberAccent: '#9a5b13',
  amberBorder: '#e3c894',
  passText: '#1f5f3b',
  passBg: '#e6f2ea',
  failText: '#9f2d24',
  failBg: '#fbeceb',
  border: '#d7dfd5',
};

function isAllowedCloudinaryUrl(imageUrl) {
  try {
    const parsed = new URL(imageUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'res.cloudinary.com' || host.endsWith('.cloudinary.com');
  } catch {
    return false;
  }
}

async function fetchPdfEmbeddableImage(imageUrl, fetchFn) {
  if (!imageUrl || typeof fetchFn !== 'function') return null;
  if (process.env.NODE_ENV === 'test' && fetchFn === globalThis.fetch) return null;
  if (!isAllowedCloudinaryUrl(imageUrl)) return null;

  try {
    const response = await fetchFn(imageUrl, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    if (!response?.ok) return null;

    const len = Number(response.headers?.get?.('content-length') || 0);
    if (Number.isFinite(len) && len > MAX_IMAGE_SIZE_BYTES) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_SIZE_BYTES) return null;

    // PDFKit embeds JPEG and PNG directly
    const rawMime = (response.headers?.get?.('content-type') || '').split(';')[0];
    const normalized = normalizeImageMimeType(rawMime);
    if (
      (normalized === 'image/jpeg' || hasValidImageSignature(buffer, 'image/jpeg')) ||
      (normalized === 'image/png' || hasValidImageSignature(buffer, 'image/png'))
    ) {
      return buffer;
    }
    return null;
  } catch {
    return null;
  }
}

function collectPdfBuffer(renderFn) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        compress: false,
        size: 'A4',
        margin: 42,
        bufferPages: true,
        info: {
          Producer: 'TexQMS Textile Quality Inspection Management',
          Creator: 'TexQMS Textile Quality Inspection Management',
        },
      });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err) => reject(err));

      Promise.resolve(renderFn(doc))
        .then(() => doc.end())
        .catch((err) => reject(err));
    } catch (err) {
      reject(err);
    }
  });
}

function ensurePageSpace(doc, neededHeight) {
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 24;
  if (doc.y + neededHeight > bottomLimit) {
    doc.addPage();
  }
}

function drawHeaderBanner(doc, title, subtitle, generatedAt) {
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const top = doc.y;

  doc.save();
  doc.rect(left, top, width, 64).fill(PALETTE.forest);
  doc
    .fillColor('#fffdf8')
    .font('Helvetica-Bold')
    .fontSize(15)
    .text(title, left + 14, top + 12, { width: width - 28 });
  doc
    .fillColor('#dce6df')
    .font('Helvetica')
    .fontSize(9.5)
    .text(`${subtitle}   |   Generated: ${formatReportDate(generatedAt)}`, left + 14, top + 36, {
      width: width - 28,
    });
  doc.restore();
  doc.y = top + 76;
}

function drawSectionHeading(doc, label, accentColor = PALETTE.forestAccent) {
  ensurePageSpace(doc, 32);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  doc
    .fillColor(accentColor)
    .font('Helvetica-Bold')
    .fontSize(11.5)
    .text(label, left, doc.y);
  const lineY = doc.y + 3;
  doc
    .strokeColor(PALETTE.sageBorder)
    .lineWidth(0.8)
    .moveTo(left, lineY)
    .lineTo(left + width, lineY)
    .stroke();
  doc.y = lineY + 8;
}

function drawKeyValueRows(doc, rows, bgColor = PALETTE.sage) {
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const paddingX = 10;
  const paddingY = 8;

  // Measure height before drawing card box
  let measuredHeight = paddingY * 2;
  for (const [, val] of rows) {
    const textHeight = doc.heightOfString(String(val ?? 'Not recorded'), {
      width: width - 175,
      fontSize: 9.5,
    });
    measuredHeight += Math.max(15, textHeight + 4);
  }

  ensurePageSpace(doc, measuredHeight + 8);
  const boxTop = doc.y;

  doc.save();
  doc
    .roundedRect(left, boxTop, width, measuredHeight, 5)
    .fillAndStroke(bgColor, PALETTE.sageBorder);

  let cursorY = boxTop + paddingY;
  for (const [key, val] of rows) {
    doc
      .fillColor(PALETTE.muted)
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(String(key), left + paddingX, cursorY, { width: 155 });
    doc
      .fillColor(PALETTE.charcoal)
      .font('Helvetica')
      .fontSize(9.5)
      .text(String(val ?? 'Not recorded'), left + 168, cursorY, { width: width - 180 });
    const rowH = doc.heightOfString(String(val ?? 'Not recorded'), {
      width: width - 180,
      fontSize: 9.5,
    });
    cursorY += Math.max(15, rowH + 4);
  }
  doc.restore();
  doc.y = boxTop + measuredHeight + 12;
}

function addFooters(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const footerY = doc.page.height - doc.page.margins.bottom + 4;
    doc
      .fillColor(PALETTE.muted)
      .font('Helvetica')
      .fontSize(8)
      .text(
        `TexQMS Textile Quality Inspection Management   |   Page ${i + 1} of ${range.count}`,
        doc.page.margins.left,
        footerY,
        {
          width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
          align: 'center',
        }
      );
  }
}

/**
 * Render an Individual Inspection Report PDF buffer from a persisted report object.
 */
export async function generateInspectionPdfBuffer(
  report,
  { fetchFn = globalThis.fetch } = {}
) {
  try {
    const { inspection, batch, gsmEvaluation, photos, aiAdvisory, limitations, generatedAt } =
      report;

    const primaryPhotoBuffer = photos?.[0]?.imageUrl
      ? await fetchPdfEmbeddableImage(photos[0].imageUrl, fetchFn)
      : null;

    return await collectPdfBuffer((doc) => {
      const isYarnRecord = report.recordKind === 'yarn' || inspection.recordKind === 'yarn';
      drawHeaderBanner(
        doc,
        isYarnRecord
          ? 'TexQMS Yarn Inspection Quality Report'
          : 'TexQMS Textile Quality Inspection Report',
        `Inspection ID: ${inspection._id}`,
        generatedAt
      );

      // Official Inspector Verdict Banner
      const left = doc.page.margins.left;
      const width = doc.page.width - left - doc.page.margins.right;
      const resultTone = inspection.officialResultTone;
      const boxBg =
        resultTone === 'pass'
          ? PALETTE.passBg
          : resultTone === 'fail'
            ? PALETTE.failBg
            : PALETTE.amberBg;
      const textCol =
        resultTone === 'pass'
          ? PALETTE.passText
          : resultTone === 'fail'
            ? PALETTE.failText
            : PALETTE.amberAccent;

      const verdictTop = doc.y;
      doc.save();
      doc.roundedRect(left, verdictTop, width, 42, 6).fillAndStroke(boxBg, textCol);
      doc
        .fillColor(PALETTE.muted)
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text('OFFICIAL INSPECTOR RESULT (CONFIRMED HUMAN DECISION)', left + 12, verdictTop + 8);
      doc
        .fillColor(textCol)
        .font('Helvetica-Bold')
        .fontSize(14)
        .text(inspection.officialResultLabel, left + 12, verdictTop + 20);
      doc.restore();
      doc.y = verdictTop + 54;

      drawSectionHeading(doc, '1. Production Batch & Inspection Record');
      drawKeyValueRows(doc, [
        ['Batch Code', batch?.batchCode || 'Not recorded'],
        ['Product / Fabric Type', batch?.fabricType || 'Not recorded'],
        [
          'Batch Quantity & Status',
          batch ? `${batch.quantity} ${batch.unit} (${String(batch.status).replace(/_/g, ' ')})` : 'Not recorded',
        ],
        ['Production Date', formatReportDate(batch?.productionDate)],
        ['Inspection ID', inspection._id],
        ['Inspection Date', formatReportDate(inspection.inspectionDate)],
        ['Inspection Type', inspection.inspectionTypeLabel || inspection.inspectionType],
        [
          'Inspector',
          inspection.inspector
            ? `${inspection.inspector.name} (${inspection.inspector.email || ''})`
            : 'Not recorded',
        ],
      ]);

      drawSectionHeading(doc, '2. GSM Measurements, Defects & Notes');
      const defectSummary = inspection.defectSummary;
      const metricRows = [];
      if (inspection.recordKind === 'yarn') {
        metricRows.push(['Yarn Lot / Type', inspection.yarnLot || 'Not recorded']);
        metricRows.push([
          'Yarn Count (Ne)',
          inspection.yarnCountNe !== null && inspection.yarnCountNe !== undefined
            ? String(inspection.yarnCountNe)
            : 'Not recorded',
        ]);
        metricRows.push([
          'Tensile Strength (cN)',
          inspection.tensileStrengthCn !== null && inspection.tensileStrengthCn !== undefined
            ? String(inspection.tensileStrengthCn)
            : 'Not recorded',
        ]);
        metricRows.push([
          'Evenness (U%)',
          inspection.evennessPercent !== null && inspection.evennessPercent !== undefined
            ? `${inspection.evennessPercent}%`
            : 'Not recorded',
        ]);
        metricRows.push(['Batch Nominal Target GSM', gsmEvaluation.nominalTargetDisplay]);
        metricRows.push(['Batch Target GSM Range', gsmEvaluation.targetRangeDisplay]);
      } else {
        metricRows.push(['Measured GSM', gsmEvaluation.measuredDisplay]);
        metricRows.push(['GSM Unit', gsmEvaluation.gsmUnit]);
        metricRows.push(['Batch Nominal Target GSM', gsmEvaluation.nominalTargetDisplay]);
        metricRows.push(['Target GSM Range', gsmEvaluation.targetRangeDisplay]);
        metricRows.push(['GSM In-Range Status', gsmEvaluation.inRangeLabel]);
        metricRows.push([
          'Shrinkage %',
          inspection.shrinkagePercent !== null && inspection.shrinkagePercent !== undefined
            ? `${inspection.shrinkagePercent}%`
            : 'Not recorded',
        ]);
      }
      metricRows.push([
        'Confirmed Defect Count',
        String(defectSummary?.confirmedDefectCount ?? inspection.defectCount ?? 0),
      ]);
      metricRows.push([
        'Advisory AI Suggestions',
        defectSummary
          ? `${defectSummary.advisoryFindingsCount} separate advisory (${defectSummary.acceptedAiCount} accepted, ${defectSummary.pendingAdvisoryCount} pending)`
          : '0',
      ]);
      metricRows.push(['Defect Details', inspection.defectDetails || 'None recorded']);
      metricRows.push(['Inspector Notes', inspection.notes || 'None recorded']);
      drawKeyValueRows(doc, metricRows);

      drawSectionHeading(doc, '3. Inspection Photo Evidence');
      if (!photos || photos.length === 0) {
        drawKeyValueRows(doc, [['Photo Status', 'No inspection or yarn photo uploaded']]);
      } else {
        if (primaryPhotoBuffer) {
          ensurePageSpace(doc, 165);
          const imgTop = doc.y;
          try {
            doc.image(primaryPhotoBuffer, left, imgTop, { fit: [240, 145] });
            doc.y = imgTop + 152;
          } catch {
            // Fallback to link-only text below if image stream isn't renderable
          }
        }
        drawKeyValueRows(
          doc,
          photos.map((p, idx) => [`Photo ${idx + 1} (${p.source})`, `${p.label}: ${p.imageUrl}`])
        );
      }

      drawSectionHeading(
        doc,
        '4. Advisory AI Findings (Separate From Official Result)',
        PALETTE.amberAccent
      );
      if (!aiAdvisory.available) {
        drawKeyValueRows(
          doc,
          [
            ['Advisory Status', aiAdvisory.status === 'failed' ? 'Failed / Unavailable' : 'Not run'],
            ['Notice', aiAdvisory.note],
            ['Limitations', aiAdvisory.limitations],
          ],
          PALETTE.amberBg
        );
      } else {
        const aiRows = [
          ['Advisory Disclaimer', aiAdvisory.note],
          ['Provider Used', aiAdvisory.providerLabel || 'AI Vision Assistant'],
          ['Limitations / Uncertainty', aiAdvisory.limitations || 'None noted'],
        ];
        if (aiAdvisory.findings.length === 0) {
          aiRows.push(['Findings', 'No specific visible defects flagged automatically.']);
        } else {
          for (let i = 0; i < aiAdvisory.findings.length; i += 1) {
            const f = aiAdvisory.findings[i];
            aiRows.push([
              `Finding ${i + 1} (${f.categoryLabel})`,
              `${f.description} | Evidence: ${f.evidence} | Confidence: ${f.confidence} | Review: ${f.reviewStatus}`,
            ]);
          }
        }
        drawKeyValueRows(doc, aiRows, PALETTE.amberBg);
      }

      if (limitations && limitations.length > 0) {
        drawSectionHeading(doc, '5. Report Limitations & Data Notes');
        drawKeyValueRows(
          doc,
          limitations.map((item, idx) => [`Note ${idx + 1}`, item])
        );
      }

      addFooters(doc);
    });
  } catch {
    throw new AppError(500, 'Failed to generate inspection PDF report');
  }
}

/**
 * Render a Production Batch Quality Summary PDF buffer from persisted saved records.
 */
export async function generateBatchPdfBuffer(report) {
  try {
    const {
      batch,
      batchTargetGsmDisplay,
      officialSummary,
      aiAdvisorySummary,
      commonDefects,
      availabilityNotes,
      notesSummary,
      inspections,
      generatedAt,
    } = report;

    return await collectPdfBuffer((doc) => {
      drawHeaderBanner(
        doc,
        `TexQMS Production Batch Quality Report — ${batch.batchCode}`,
        `${batch.fabricType}   |   Official Status: ${String(officialSummary.officialStatus).replace(/_/g, ' ').toUpperCase()}`,
        generatedAt
      );

      drawSectionHeading(doc, '1. Batch Overview & Official Inspector Summary');
      const clothSum = officialSummary.clothSummary || {};
      const yarnSum = officialSummary.yarnSummary || {};
      drawKeyValueRows(doc, [
        ['Batch Code', batch.batchCode],
        ['Product / Fabric Type', batch.fabricType],
        ['Quantity', `${batch.quantity} ${batch.unit}`],
        ['Production Date', formatReportDate(batch.productionDate)],
        ['Official Batch Status', String(officialSummary.officialStatus).replace(/_/g, ' ')],
        ['Batch Target GSM Range', batchTargetGsmDisplay],
        ['Production Manager', batch.manager?.name || 'Not recorded'],
        ['Assigned Inspector', batch.assignedInspector?.name || 'Unassigned'],
        [
          'Total Saved Inspections',
          `${officialSummary.inspectionCount} (${officialSummary.clothCount ?? officialSummary.inspectionCount} cloth, ${officialSummary.yarnCount ?? 0} yarn)`,
        ],
        ['PASS Count (Confirmed)', String(officialSummary.passedCount)],
        ['FAIL Count (Confirmed)', String(officialSummary.failedCount)],
        [
          'PENDING/REVIEW Count',
          `${officialSummary.needsReviewCount} (${officialSummary.pendingCount} pending, ${officialSummary.conditionalPassCount || 0} conditional, ${officialSummary.recheckCount || 0} recheck)`,
        ],
        [
          'Cloth Summary (P/F/Rev)',
          `${clothSum.passedCount ?? 0} PASS / ${clothSum.failedCount ?? 0} FAIL / ${clothSum.pendingReviewCount ?? 0} PENDING/REVIEW (${clothSum.confirmedDefectCount ?? 0} defects)`,
        ],
        [
          'Yarn Summary (P/F/Rev)',
          `${yarnSum.passedCount ?? 0} PASS / ${yarnSum.failedCount ?? 0} FAIL / ${yarnSum.pendingReviewCount ?? 0} PENDING/REVIEW (${yarnSum.confirmedDefectCount ?? 0} defects)`,
        ],
        [
          'Total Confirmed Defects',
          String(officialSummary.totalConfirmedDefects ?? officialSummary.totalDefectsReported ?? 0),
        ],
      ]);

      drawSectionHeading(doc, '2. Per-Inspection Records');
      if (!inspections || inspections.length === 0) {
        drawKeyValueRows(doc, [
          ['Saved Inspections', 'No saved inspection records exist for this batch yet.'],
        ]);
      } else {
        for (let i = 0; i < inspections.length; i += 1) {
          const insp = inspections[i];
          drawKeyValueRows(doc, [
            [`Inspection ${i + 1} ID`, insp._id],
            ['Date & Type', `${formatReportDate(insp.inspectionDate)} — ${insp.inspectionTypeLabel}`],
            ['Inspector', insp.inspector?.name || 'Not recorded'],
            ['Official Result', insp.officialResultLabel],
            ['Measured GSM', insp.measuredGsmDisplay],
            ['Target GSM Range', insp.targetRangeDisplay],
            ['GSM In-Range Status', insp.inRangeLabel],
            [
              'Confirmed Defects',
              `${insp.defectCount ?? 0} (${insp.defectDetails || 'None recorded'})`,
            ],
            ['Photo URL', insp.imageUrl || 'No photo uploaded'],
          ]);
        }
      }

      drawSectionHeading(
        doc,
        '3. Advisory AI Findings Summary (Separate From Official Results)',
        PALETTE.amberAccent
      );
      const aiRows = [
        ['Advisory Disclaimer', aiAdvisorySummary.note],
        [
          'Analyzed Saved Inspections',
          `${aiAdvisorySummary.analyzedInspectionsCount} (${aiAdvisorySummary.totalFindings} total findings, ${aiAdvisorySummary.acceptedCount} accepted)`,
        ],
        ...aiAdvisorySummary.byCategory.map((cat) => [
          cat.label,
          `${cat.count} finding(s) (${cat.acceptedCount} accepted, ${cat.pendingCount} pending review)`,
        ]),
        ['Recurring AI Issues Summary', aiAdvisorySummary.recurringIssuesSummary],
      ];
      drawKeyValueRows(doc, aiRows, PALETTE.amberBg);

      drawSectionHeading(doc, '4. Common Reported Defects, Notes & Data Availability');
      const defectSummaryText =
        commonDefects.length > 0
          ? commonDefects.map((d) => `${d.label} (${d.occurrences})`).join('; ')
          : 'No recurring defect descriptions recorded.';
      const noteRows = [
        ['Common Defects', defectSummaryText],
        ['Inspector Notes Summary', notesSummary.text],
        ...(availabilityNotes || []).map((n, idx) => [`Availability Note ${idx + 1}`, n]),
      ];
      drawKeyValueRows(doc, noteRows);

      addFooters(doc);
    });
  } catch {
    throw new AppError(500, 'Failed to generate batch PDF quality report');
  }
}
