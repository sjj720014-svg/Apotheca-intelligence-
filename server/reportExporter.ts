import fs from 'node:fs';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { GeneratedReport } from '../src/types/apotheca.ts';

const DEJAVU_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const DEJAVU_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function safeDateString(raw: string | undefined | null, mode: 'utc' | 'date' = 'utc'): string {
  if (!raw) return 'Not available';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return mode === 'date' ? d.toLocaleDateString('en-US') : d.toUTCString();
}

function sanitizePdfText(raw: string | undefined | null, hasUnicodeFont: boolean): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\uD800-\uDFFF]/g, '');
  if (hasUnicodeFont) return cleaned;
  // ASCII/WinAnsi safe fallback if TTF fonts are unavailable on host
  return cleaned
    .replace(/Å²/g, 'A^2')
    .replace(/µ/g, 'u')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/→/g, '->')
    .replace(/•/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF\n\t]/g, '');
}

function decodeDataUrlToBuffer(dataUrl?: string | null): Buffer | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const parts = dataUrl.split(',');
  if (parts.length < 2) return null;
  try {
    return Buffer.from(parts[1], 'base64');
  } catch {
    return null;
  }
}

export function exportReportToMarkdown(report: GeneratedReport): string {
  const s = report.sections;
  const lines: string[] = [
    `# ${s.titlePage.title}`,
    `**${s.titlePage.subtitle}**`,
    '',
    `- **Subject Compound:** ${s.titlePage.subjectCompound}`,
    `- **Drug Class:** ${s.titlePage.drugClass}`,
    `- **Report Style:** ${report.config.style} (${report.config.depth} · ${report.config.length})`,
    `- **Citation Standard:** ${report.config.citationStyle}`,
    `- **Generated:** ${s.titlePage.dateGenerated}`,
    `- **Last Scientific Verification:** ${s.titlePage.lastVerificationDate}`,
    '',
    '---',
    '',
    '## Abstract',
    s.abstract,
    '',
    `**Keywords:** ${s.keywords.join(', ')}`,
    '',
    '## 1. Research Question',
    s.researchQuestion,
    '',
    '## 2. Introduction',
    s.introduction,
    '',
    '## 3. Background',
    s.background,
    '',
    '## 4. Research Methodology',
    s.researchMethodology,
    '',
    '## 5. Scientific Evidence',
    s.scientificEvidence,
    '',
    '## 6. Detailed Findings',
    s.detailedFindings,
    '',
    '### Established Facts vs. Preliminary Findings',
    '**Established Facts (Level I–II Supported):**',
    ...s.establishedFacts.map((f) => `- ${f}`),
    '',
    '**Uncertainties & Preliminary Findings:**',
    ...s.preliminaryFindings.map((f) => `- ${f}`),
    '',
    '## 7. Evidence Comparison',
    s.evidenceComparison,
    '',
  ];

  if (report.evidenceTable.length > 0) {
    lines.push(
      '| Study Title | Authors | Year | Study Type | Sample Size | Population | Intervention | Main Findings | Limitations | Quality | DOI / Source |',
      '|---|---|---|---|---|---|---|---|---|---|---|'
    );
    for (const row of report.evidenceTable) {
      const esc = (v: string) => v.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(
        `| ${esc(row.title)} | ${esc(row.authors)} | ${row.publicationYear ?? row.publicationDate} | ${esc(
          row.studyType
        )} | ${esc(row.sampleSize)} | ${esc(row.population || 'N/A')} | ${esc(
          row.intervention || 'N/A'
        )} | ${esc(row.mainFindings)} | ${esc(row.limitations)} | ${esc(row.evidenceQuality)} | ${
          row.doi ? `https://doi.org/${row.doi}` : row.url
        } |`
      );
    }
    lines.push('');
  }

  if (report.analoguesTable.length > 0) {
    lines.push('### Structural Analogues Comparison', '');
    lines.push('| Compound | PubChem CID | Formula | MW (g/mol) | XLogP | TPSA (Å²) |');
    lines.push('|---|---|---|---|---|---|');
    for (const a of report.analoguesTable) {
      lines.push(
        `| ${a.name} | ${a.cid} | ${a.molecularFormula} | ${a.molecularWeight ?? 'N/A'} | ${
          a.xLogP ?? 'N/A'
        } | ${a.tpsa ?? 'N/A'} |`
      );
    }
    lines.push('');
  }

  if (report.criticAudit) {
    lines.push(
      '## AI Research Critic Audit',
      `- **Verdict:** ${report.criticAudit.overallVerdict} (${report.criticAudit.qualityScore}/100)`,
      ...report.criticAudit.checkedDimensions.map(
        (d) => `- **${d.dimension}** [${d.status.toUpperCase()}]: ${d.finding}`
      ),
      ''
    );
  }

  lines.push(
    '## 8. Pharmaceutical and Clinical Implications',
    s.pharmaceuticalAndClinicalImplications,
    '',
    '## 9. Limitations',
    s.limitations,
    '',
    '## 10. Research Gaps',
    s.researchGaps,
    '',
    '## 11. Discussion',
    s.discussion,
    '',
    '## 12. Conclusion',
    s.conclusion,
    '',
    `## 13. References (${report.config.citationStyle})`,
    ...s.references.map(
      (r) =>
        `- ${r.formattedCitation}${r.doi ? ` (DOI: https://doi.org/${r.doi})` : ''} — ${r.url}`
    ),
    ''
  );

  return lines.join('\n');
}

export async function exportReportToDocx(report: GeneratedReport): Promise<Buffer> {
  const s = report.sections;
  const imgBuffer = decodeDataUrlToBuffer(report.moleculeSnapshotDataUrl);

  const heading = (text: string) =>
    new Paragraph({
      text,
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 280, after: 120 },
    });

  const body = (text: string) =>
    new Paragraph({
      children: [new TextRun({ text: text || 'Not applicable.', size: 22 })],
      spacing: { after: 160 },
    });

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      children: [
        new TextRun({
          text: 'APOTHECA AI PHARMACEUTICAL INTELLIGENCE',
          bold: true,
          size: 20,
          color: '1D4ED8',
        }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { before: 400, after: 200 },
    }),
    new Paragraph({
      text: s.titlePage.title,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
    }),
    new Paragraph({
      children: [new TextRun({ text: s.titlePage.subtitle, italics: true, size: 24, color: '475569' })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 320 },
    }),
    body(`Subject Compound: ${s.titlePage.subjectCompound} | Drug Class: ${s.titlePage.drugClass}`),
    body(`Report Style: ${report.config.style} (${report.config.depth} · ${report.config.length})`),
    body(`Citation Standard: ${report.config.citationStyle} | Language: ${report.config.language}`),
    body(`Date Generated: ${safeDateString(s.titlePage.dateGenerated, 'utc')}`),
    body(`Last Verification Date: ${safeDateString(s.titlePage.lastVerificationDate, 'utc')}`),
  ];

  if (imgBuffer) {
    children.push(
      new Paragraph({
        children: [
          new ImageRun({
            data: imgBuffer,
            transformation: { width: 460, height: 270 },
            type: 'png',
          }),
        ],
        alignment: AlignmentType.CENTER,
        spacing: { before: 200, after: 200 },
      })
    );
  }

  children.push(
    heading('Abstract'),
    body(s.abstract),
    body(`Keywords: ${s.keywords.join(', ')}`),
    heading('Research Question'),
    body(s.researchQuestion),
    heading('Introduction'),
    body(s.introduction),
    heading('Background'),
    body(s.background),
    heading('Research Methodology'),
    body(s.researchMethodology),
    heading('Scientific Evidence'),
    body(s.scientificEvidence),
    heading('Detailed Findings'),
    body(s.detailedFindings),
    heading('Established Facts vs. Preliminary Findings'),
    ...s.establishedFacts.map(
      (f) =>
        new Paragraph({
          children: [new TextRun({ text: `Established Fact: ${f}`, size: 21 })],
          bullet: { level: 0 },
          spacing: { after: 80 },
        })
    ),
    ...s.preliminaryFindings.map(
      (f) =>
        new Paragraph({
          children: [new TextRun({ text: `Preliminary / Uncertain: ${f}`, size: 21 })],
          bullet: { level: 0 },
          spacing: { after: 80 },
        })
    ),
    heading('Evidence Comparison'),
    body(s.evidenceComparison)
  );

  if (report.evidenceTable.length > 0) {
    const headerRow = new TableRow({
      children: ['Study / Authors', 'Year / Type', 'Sample / Population', 'Main Findings', 'Quality / Source'].map(
        (h) =>
          new TableCell({
            children: [
              new Paragraph({
                children: [new TextRun({ text: h, bold: true, size: 18 })],
              }),
            ],
          })
      ),
    });

    const dataRows = report.evidenceTable.slice(0, 12).map(
      (r) =>
        new TableRow({
          children: [
            `${r.title} (${r.authors})`,
            `${r.publicationYear ?? r.publicationDate} · ${r.studyType}`,
            `${r.sampleSize}${r.population ? ` · ${r.population}` : ''}`,
            r.mainFindings,
            `${r.evidenceQuality} · ${r.doi ? `DOI:${r.doi}` : `PMID:${r.pmid}`}`,
          ].map(
            (cellText) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: cellText, size: 17 })] })],
              })
          ),
        })
    );

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...dataRows],
      })
    );
  }

  children.push(
    heading('Pharmaceutical and Clinical Implications'),
    body(s.pharmaceuticalAndClinicalImplications),
    heading('Limitations'),
    body(s.limitations),
    heading('Research Gaps'),
    body(s.researchGaps),
    heading('Discussion'),
    body(s.discussion),
    heading('Conclusion'),
    body(s.conclusion),
    heading(`References (${report.config.citationStyle})`),
    ...s.references.map(
      (r) =>
        new Paragraph({
          children: [
            new TextRun({
              text: `${r.formattedCitation} ${r.doi ? `https://doi.org/${r.doi}` : r.url}`,
              size: 19,
            }),
          ],
          spacing: { after: 100 },
        })
    )
  );

  const doc = new Document({
    sections: [{ children }],
  });

  return await Packer.toBuffer(doc);
}

export async function exportReportToPdf(report: GeneratedReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      margins: { top: 58, bottom: 58, left: 54, right: 54 },
      size: 'A4',
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const hasRegularFont = fs.existsSync(DEJAVU_REGULAR);
    const hasBoldFont = fs.existsSync(DEJAVU_BOLD);
    if (hasRegularFont) {
      doc.registerFont('ApothecaSans', DEJAVU_REGULAR);
      doc.font('ApothecaSans');
    }
    if (hasBoldFont) {
      doc.registerFont('ApothecaSansBold', DEJAVU_BOLD);
    }
    const useRegular = () => {
      doc.font(hasRegularFont ? 'ApothecaSans' : 'Helvetica');
    };
    const useBold = () => {
      doc.font(hasBoldFont ? 'ApothecaSansBold' : hasRegularFont ? 'ApothecaSans' : 'Helvetica-Bold');
    };
    const txt = (val: string | undefined | null) => sanitizePdfText(val, hasRegularFont);

    const s = report.sections;
    const imgBuffer = decodeDataUrlToBuffer(report.moleculeSnapshotDataUrl);

    // Title Page
    useBold();
    doc
      .fontSize(10)
      .fillColor('#1D4ED8')
      .text(txt('APOTHECA AI · PHARMACEUTICAL INTELLIGENCE REPORT'), { align: 'left' });
    doc.moveDown(1.5);
    useBold();
    doc.fontSize(21).fillColor('#0F172A').text(txt(s.titlePage.title), { align: 'left' });
    doc.moveDown(0.5);
    useRegular();
    doc.fontSize(12).fillColor('#475569').text(txt(s.titlePage.subtitle));
    doc.moveDown(1.5);

    doc.fontSize(10).fillColor('#334155');
    doc.text(txt(`Subject Compound: ${s.titlePage.subjectCompound}`));
    doc.text(txt(`Drug Class: ${s.titlePage.drugClass}`));
    doc.text(txt(`Report Style: ${report.config.style} (${report.config.depth} · ${report.config.length})`));
    doc.text(txt(`Citation Style: ${report.config.citationStyle} · Language: ${report.config.language}`));
    doc.text(txt(`Date Generated: ${safeDateString(s.titlePage.dateGenerated, 'utc')}`));
    doc.text(txt(`Last Scientific Verification: ${safeDateString(s.titlePage.lastVerificationDate, 'utc')}`));
    doc.moveDown(1);

    if (imgBuffer) {
      try {
        doc.image(imgBuffer, { fit: [480, 240], align: 'center' });
        doc.moveDown(0.5);
        doc
          .fontSize(8.5)
          .fillColor('#64748B')
          .text(txt('Figure 1. Interactive 3D Molecular Conformer Snapshot (PubChem Geometry)'), {
            align: 'center',
          });
      } catch {
        // Ignore invalid image buffer
      }
    }

    doc.addPage();

    const section = (headingText: string, bodyText: string) => {
      if (doc.y > 700) doc.addPage();
      doc.moveDown(0.6);
      useBold();
      doc.fontSize(13).fillColor('#0F172A').text(txt(headingText));
      doc.moveDown(0.25);
      useRegular();
      doc.fontSize(10).fillColor('#1E293B').text(txt(bodyText || 'Not applicable.'), {
        lineGap: 3,
      });
    };

    section('Abstract', s.abstract);
    doc.moveDown(0.3);
    useRegular();
    doc.fontSize(9.5).fillColor('#475569').text(txt(`Keywords: ${s.keywords.join(', ')}`));

    section('1. Research Question', s.researchQuestion);
    section('2. Introduction', s.introduction);
    section('3. Background', s.background);
    section('4. Research Methodology', s.researchMethodology);
    section('5. Scientific Evidence', s.scientificEvidence);
    section('6. Detailed Findings', s.detailedFindings);

    section(
      'Established Facts vs. Preliminary Findings',
      [
        'ESTABLISHED FACTS:',
        ...s.establishedFacts.map((f) => `• ${f}`),
        '',
        'PRELIMINARY / UNCERTAIN:',
        ...s.preliminaryFindings.map((f) => `• ${f}`),
      ].join('\n')
    );

    section('7. Evidence Comparison Summary', s.evidenceComparison);

    if (report.evidenceTable.length > 0) {
      if (doc.y > 650) doc.addPage();
      doc.moveDown(0.5);
      useBold();
      doc.fontSize(12).fillColor('#0F172A').text(txt('Evidence Comparison Matrix'));
      doc.moveDown(0.3);
      for (const row of report.evidenceTable.slice(0, 12)) {
        if (doc.y > 700) doc.addPage();
        useBold();
        doc
          .fontSize(9.5)
          .fillColor('#0F172A')
          .text(txt(`${row.title} (${row.authors}, ${row.publicationYear ?? row.publicationDate})`));
        useRegular();
        doc
          .fontSize(8.5)
          .fillColor('#1D4ED8')
          .text(
            txt(
              `${row.studyType} · Sample: ${row.sampleSize} · ${row.evidenceQuality} · ${
                row.doi ? `DOI: ${row.doi}` : `PMID: ${row.pmid}`
              }`
            )
          );
        if (row.population || row.intervention) {
          doc
            .fontSize(8.5)
            .fillColor('#475569')
            .text(txt(`Population: ${row.population || 'N/A'} | Intervention: ${row.intervention || 'N/A'}`));
        }
        doc.fontSize(9).fillColor('#334155').text(txt(`Findings: ${row.mainFindings}`));
        doc.fontSize(8.5).fillColor('#64748B').text(txt(`Limitations: ${row.limitations}`));
        doc.moveDown(0.45);
      }
    }

    section(
      '8. Pharmaceutical and Clinical Implications',
      s.pharmaceuticalAndClinicalImplications
    );
    section('9. Limitations', s.limitations);
    section('10. Research Gaps', s.researchGaps);
    section('11. Discussion', s.discussion);
    section('12. Conclusion', s.conclusion);

    if (report.criticAudit) {
      section(
        'Quality Assurance — AI Research Critic Review',
        [
          `Verdict: ${report.criticAudit.overallVerdict} (${report.criticAudit.qualityScore}/100)`,
          ...report.criticAudit.checkedDimensions.map(
            (d) => `• ${d.dimension} [${d.status.toUpperCase()}]: ${d.finding}`
          ),
        ].join('\n')
      );
    }

    if (doc.y > 660) doc.addPage();
    doc.moveDown(0.8);
    useBold();
    doc.fontSize(13).fillColor('#0F172A').text(txt(`13. References (${report.config.citationStyle})`));
    doc.moveDown(0.3);
    useRegular();
    for (const r of s.references) {
      if (doc.y > 730) doc.addPage();
      const validUrl = /^https?:\/\//i.test(r.url) ? r.url : undefined;
      doc
        .fontSize(9)
        .fillColor('#1E293B')
        .text(txt(`${r.formattedCitation}${validUrl ? ` (${validUrl})` : ''}`), {
          link: validUrl,
          lineGap: 2,
        });
      doc.moveDown(0.25);
    }

    // Apply running headers and footers with page numbers across all pages without overflowing bottom margin
    const range = doc.bufferedPageRange();
    const shortHeaderTitle = txt(s.titlePage.title.slice(0, 56));
    const verifiedLabel = safeDateString(report.lastVerifiedAt, 'date');
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const pageNum = i - range.start + 1;
      useRegular();
      if (pageNum > 1) {
        doc
          .fontSize(7.5)
          .fillColor('#64748B')
          .text(txt(`Apotheca Intelligence · ${shortHeaderTitle}`), 54, 28, {
            width: 487,
            align: 'left',
            lineBreak: false,
          });
      }
      const footerY = doc.page.height - 34;
      doc
        .fontSize(7.5)
        .fillColor('#64748B')
        .text(
          txt(`Verified ${verifiedLabel} · Page ${pageNum} of ${range.count}`),
          54,
          footerY,
          { width: 487, align: 'right', lineBreak: false }
        );
    }

    doc.end();
  });
}

export async function exportReportToXlsx(report: GeneratedReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Apotheca Intelligence Platform';
  const createdDate = new Date(report.createdAt);
  wb.created = Number.isNaN(createdDate.getTime()) ? new Date() : createdDate;

  // Sheet 1: Summary
  const summaryWs = wb.addWorksheet('Executive Summary');
  summaryWs.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 96 },
  ];
  summaryWs.getRow(1).font = { bold: true };
  const s = report.sections;
  summaryWs.addRows([
    { field: 'Title', value: s.titlePage.title },
    { field: 'Subtitle', value: s.titlePage.subtitle },
    { field: 'Subject Compound', value: s.titlePage.subjectCompound },
    { field: 'Drug Class', value: s.titlePage.drugClass },
    { field: 'Style / Depth / Length', value: `${report.config.style} (${report.config.depth} · ${report.config.length})` },
    { field: 'Citation Standard', value: report.config.citationStyle },
    { field: 'Last Verified', value: report.lastVerifiedAt },
    { field: 'Abstract', value: s.abstract },
    { field: 'Research Question', value: s.researchQuestion },
    { field: 'Conclusion', value: s.conclusion },
    { field: 'Established Facts', value: s.establishedFacts.join(' | ') },
    { field: 'Preliminary / Uncertain', value: s.preliminaryFindings.join(' | ') },
  ]);

  // Sheet 2: Evidence Comparison Matrix
  const evWs = wb.addWorksheet('Evidence Matrix');
  evWs.columns = [
    { header: 'PMID / ID', key: 'pmid', width: 14 },
    { header: 'Study Title', key: 'title', width: 42 },
    { header: 'Authors', key: 'authors', width: 24 },
    { header: 'Year', key: 'year', width: 8 },
    { header: 'Study Type', key: 'studyType', width: 22 },
    { header: 'Sample Size', key: 'sampleSize', width: 20 },
    { header: 'Population', key: 'population', width: 28 },
    { header: 'Intervention', key: 'intervention', width: 26 },
    { header: 'Comparator', key: 'comparator', width: 22 },
    { header: 'Main Findings', key: 'mainFindings', width: 46 },
    { header: 'Limitations', key: 'limitations', width: 38 },
    { header: 'Evidence Quality', key: 'evidenceQuality', width: 22 },
    { header: 'Quality Score', key: 'qualityScore', width: 14 },
    { header: 'Bias Risk', key: 'biasRisk', width: 14 },
    { header: 'DOI', key: 'doi', width: 26 },
    { header: 'Source URL', key: 'url', width: 42 },
  ];
  evWs.getRow(1).font = { bold: true };
  for (const r of report.evidenceTable) {
    evWs.addRow({
      pmid: r.pmid,
      title: r.title,
      authors: r.authors,
      year: r.publicationYear ?? r.publicationDate,
      studyType: r.studyType,
      sampleSize: r.sampleSize,
      population: r.population || '',
      intervention: r.intervention || '',
      comparator: r.comparator || '',
      mainFindings: r.mainFindings,
      limitations: r.limitations,
      evidenceQuality: r.evidenceQuality,
      qualityScore: r.qualityScore,
      biasRisk: r.biasRisk,
      doi: r.doi || '',
      url: r.url,
    });
  }

  // Sheet 3: Structural Analogues
  const chemWs = wb.addWorksheet('Structural Analogues');
  chemWs.columns = [
    { header: 'CID', key: 'cid', width: 14 },
    { header: 'Name', key: 'name', width: 28 },
    { header: 'Formula', key: 'molecularFormula', width: 18 },
    { header: 'MW (g/mol)', key: 'molecularWeight', width: 14 },
    { header: 'XLogP', key: 'xLogP', width: 12 },
    { header: 'TPSA (Å²)', key: 'tpsa', width: 12 },
    { header: 'SMILES', key: 'smiles', width: 40 },
    { header: 'Comparison Note', key: 'note', width: 48 },
    { header: 'PubChem URL', key: 'pubchemUrl', width: 42 },
  ];
  chemWs.getRow(1).font = { bold: true };
  for (const a of report.analoguesTable) {
    chemWs.addRow({
      cid: a.cid,
      name: a.name,
      molecularFormula: a.molecularFormula,
      molecularWeight: a.molecularWeight ?? '',
      xLogP: a.xLogP ?? '',
      tpsa: a.tpsa ?? '',
      smiles: a.smiles,
      note: a.pharmacologicalComparison ?? '',
      pubchemUrl: a.pubchemUrl,
    });
  }

  // Sheet 4: References
  const refWs = wb.addWorksheet('References');
  refWs.columns = [
    { header: '#', key: 'index', width: 6 },
    { header: 'Formatted Citation', key: 'formattedCitation', width: 72 },
    { header: 'Year', key: 'year', width: 10 },
    { header: 'DOI', key: 'doi', width: 26 },
    { header: 'URL', key: 'url', width: 46 },
  ];
  refWs.getRow(1).font = { bold: true };
  for (const r of s.references) {
    refWs.addRow({
      index: r.index,
      formattedCitation: r.formattedCitation,
      year: r.year,
      doi: r.doi || '',
      url: r.url,
    });
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function exportReportToHtml(report: GeneratedReport): string {
  const s = report.sections;
  const sectionsList: Array<[string, string]> = [
    ['Abstract', s.abstract],
    ['1. Research Question', s.researchQuestion],
    ['2. Introduction', s.introduction],
    ['3. Background', s.background],
    ['4. Research Methodology', s.researchMethodology],
    ['5. Scientific Evidence', s.scientificEvidence],
    ['6. Detailed Findings', s.detailedFindings],
    ['7. Evidence Comparison', s.evidenceComparison],
    ['8. Pharmaceutical and Clinical Implications', s.pharmaceuticalAndClinicalImplications],
    ['9. Limitations', s.limitations],
    ['10. Research Gaps', s.researchGaps],
    ['11. Discussion', s.discussion],
    ['12. Conclusion', s.conclusion],
  ];

  const criticBlock = report.criticAudit
    ? `<section style="background:#f8fafc;border:1px solid #e2e8f0;padding:16px;border-radius:8px;margin:20px 0;">
        <h3 style="margin:0 0 8px 0;font-size:14px;">AI Research Critic QA Audit (${report.criticAudit.qualityScore}/100 · ${escapeHtml(
        report.criticAudit.overallVerdict
      )})</h3>
        <ul style="margin:0;padding-left:18px;font-size:13px;">
          ${report.criticAudit.checkedDimensions
            .map(
              (d) =>
                `<li><strong>${escapeHtml(d.dimension)}</strong> [${escapeHtml(
                  d.status.toUpperCase()
                )}]: ${escapeHtml(d.finding)}</li>`
            )
            .join('')}
        </ul>
      </section>`
    : '';

  const refsHtml = s.references
    .map((r) => {
      const safeUrl = /^https?:\/\/[^\s]+$/i.test(r.url || '') ? r.url : '';
      const linkHtml = r.doi
        ? `<a href="https://doi.org/${encodeURIComponent(r.doi)}" target="_blank" rel="noopener noreferrer">https://doi.org/${escapeHtml(
            r.doi
          )}</a>`
        : safeUrl
          ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeUrl)}</a>`
          : escapeHtml(r.url || '');
      return `<li>${escapeHtml(r.formattedCitation)} ${linkHtml}</li>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<title>${escapeHtml(s.titlePage.title)} — Apotheca Intelligence</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; line-height: 1.65; max-width: 920px; margin: 40px auto; padding: 0 24px; }
  header { border-bottom: 2px solid #e2e8f0; padding-bottom: 20px; margin-bottom: 28px; }
  h1 { font-size: 26px; margin: 8px 0; line-height: 1.25; }
  h2 { font-size: 18px; color: #0f172a; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; margin-top: 28px; }
  .meta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #475569; }
  .facts { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; background: #f8fafc; padding: 16px; border: 1px solid #e2e8f0; border-radius: 8px; }
  @media (max-width: 720px) { .facts { grid-template-columns: 1fr; } }
  p { white-space: pre-line; font-size: 15px; color: #1e293b; }
  a { color: #1d4ed8; }
</style>
</head>
<body>
<header>
  <div class="meta">APOTHECA AI · ${escapeHtml(report.config.style)} · ${escapeHtml(
    report.config.depth
  )} · ${escapeHtml(report.config.citationStyle)}</div>
  <h1>${escapeHtml(s.titlePage.title)}</h1>
  <div style="color:#475569;margin-bottom:10px;">${escapeHtml(s.titlePage.subtitle)}</div>
  <div class="meta">Subject: ${escapeHtml(s.titlePage.subjectCompound)} · Class: ${escapeHtml(
    s.titlePage.drugClass
  )} · Verified: ${escapeHtml(safeDateString(report.lastVerifiedAt, 'utc'))}</div>
</header>
${criticBlock}
${sectionsList
  .map(
    ([heading, body]) => `<section><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(body)}</p></section>`
  )
  .join('\n')}
<section class="facts">
  <div>
    <h3 style="margin-top:0;color:#047857;font-size:14px;">Established Facts</h3>
    <ul style="font-size:13px;">${s.establishedFacts
      .map((f) => `<li>${escapeHtml(f)}</li>`)
      .join('')}</ul>
  </div>
  <div>
    <h3 style="margin-top:0;color:#b45309;font-size:14px;">Preliminary Findings &amp; Uncertainties</h3>
    <ul style="font-size:13px;">${s.preliminaryFindings
      .map((f) => `<li>${escapeHtml(f)}</li>`)
      .join('')}</ul>
  </div>
</section>
<section>
  <h2>13. References (${escapeHtml(report.config.citationStyle)})</h2>
  <ol style="font-size:13px;">${refsHtml}</ol>
</section>
</body>
</html>`;
}

