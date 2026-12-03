import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type {
  AcademicStudyPack,
  GeneratedReport,
  ResearchMonitor,
  ResearchProject,
  SavedDiscoveryItem,
} from '../src/types/apotheca.ts';

const tmpDbPath = path.join(
  os.tmpdir(),
  `apotheca-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.APOTHECA_NO_LISTEN = '1';
process.env.APOTHECA_DB_PATH = tmpDbPath;

const { app } = await import('../server.ts');
const dbMod = await import('../server/db.ts');
const diagMod = await import('../server/diagnostics.ts');
const exporterMod = await import('../server/reportExporter.ts');
const safeUrlMod = await import('../src/utils/safeUrl.ts');

let server: http.Server;
let baseUrl = '';

function buildSampleProject(id: string, title = 'Atorvastatin — Hyperlipidemia'): ResearchProject {
  const now = new Date().toISOString();
  return {
    id,
    title,
    query: 'Atorvastatin pharmacokinetics and clinical efficacy',
    medication: 'Atorvastatin',
    disease: 'Hyperlipidemia',
    drugClass: 'HMG-CoA Reductase Inhibitor',
    createdAt: now,
    updatedAt: now,
    lastVerifiedAt: now,
    version: 1,
    data: {
      query: 'Atorvastatin pharmacokinetics and clinical efficacy',
      identifiedEntities: {
        medication: 'Atorvastatin',
        disease: 'Hyperlipidemia',
        drugClass: 'HMG-CoA Reductase Inhibitor',
        mechanismSummary: 'Competitive inhibition of HMG-CoA reductase in hepatocytes.',
      },
      executiveSummary:
        'Atorvastatin ≥10 mg reduces LDL-C by ~35–55% (IC50 ≈ 8 nM; TPSA 111.8 Å²).',
      evidenceComparison: {
        agreements: ['Consistent LDL-C reduction across RCTs.'],
        contradictions: [
          {
            topic: 'Myalgia incidence',
            divergentFindings: 'Variable myalgia incidence across observational cohorts vs RCTs.',
            methodologicalExplanation: 'Observational nocebo effects explain higher reported myalgia rates.',
          },
        ],
        biasAndQualityAudit: 'Low risk of bias in blinded Phase 3/4 outcome RCTs.',
        outdatedFindingsSummary: 'None identified in core lipid-lowering outcome trials.',
        establishedFacts: ['Consistent LDL-C lowering across doses.'],
        uncertaintiesAndPreliminary: ['Very elderly (>85 y) primary prevention subgroups remain underpowered.'],
        intelligentConclusion: 'Strong RCT evidence confirms LDL-C reduction and cardiovascular event reduction.',
        sourcesStatus: [{ source: 'PubMed', status: 'ok', count: 1, checkedAt: now }],
        studies: [
          {
            pmid: '15014186',
            title: 'Intensive versus moderate lipid lowering with statins after acute coronary syndromes',
            authors: 'Cannon CP et al.',
            publicationYear: 2004,
            publicationDate: '2004-04-08',
            studyType: 'Randomized Controlled Trial',
            sampleSize: 'N = 4,162',
            methodology: 'Double-blind randomized controlled trial comparing 80 mg atorvastatin vs 40 mg pravastatin.',
            mainFindings: 'Atorvastatin 80 mg reduced major cardiovascular events by 16% (p=0.005).',
            outcomes: 'Primary composite endpoint HR 0.84.',
            limitations: 'Short 24-month median follow-up.',
            evidenceQuality: 'High (Level I)',
            qualityScore: 92,
            biasRisk: 'Low',
            isOutdated: false,
            doi: '10.1056/NEJMoa040583',
            doiUrl: 'https://doi.org/10.1056/NEJMoa040583',
            url: 'https://pubmed.ncbi.nlm.nih.gov/15014186/',
            sourceDatabase: 'PubMed',
          },
        ],
      },
      drugStructure: {
        cid: 60823,
        compoundName: 'Atorvastatin',
        iupacName: '(3R,5R)-7-[2-(4-fluorophenyl)-3-phenyl-4-(phenylcarbamoyl)-5-propan-2-ylpyrrol-1-yl]-3,5-dihydroxyheptanoic acid',
        molecularFormula: 'C33H35FN2O5',
        molecularWeight: 558.64,
        canonicalSmiles: 'CC(C)C1=C(C(=C(N1CC[C@H](C[C@H](CC(=O)O)O)O)C2=CC=C(C=C2)F)C3=CC=CC=C3)C(=O)NC4=CC=CC=C4',
        isomericSmiles: 'CC(C)C1=C(C(=C(N1CC[C@H](C[C@H](CC(=O)O)O)O)C2=CC=C(C=C2)F)C3=CC=CC=C3)C(=O)NC4=CC=CC=C4',
        inChIKey: 'XUKUURHRXDUEBC-KAYWLYCHSA-N',
        xLogP: 5.7,
        tpsa: 111.8,
        hBondDonors: 4,
        hBondAcceptors: 6,
        rotatableBonds: 12,
        complexity: 833,
        heavyAtomCount: 41,
        pubchemUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/60823',
        structureImageUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/60823/PNG',
        coordinateDimension: 'none',
        atoms: [],
        bonds: [],
        analogues: [
          {
            cid: 446157,
            name: 'Rosuvastatin',
            molecularFormula: 'C22H28FN3O6S',
            molecularWeight: 481.54,
            xLogP: 0.13,
            tpsa: 140.9,
            smiles: 'CC(C)C1=NC(=NC(=C1/C=C/[C@H](C[C@H](CC(=O)O)O)O)C2=CC=C(C=C2)F)N(C)S(=O)(=O)C',
            pubchemUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/446157',
            pharmacologicalComparison: 'Minimal CYP3A4 metabolism and higher hydrophilicity.',
          },
        ],
        chemistryAnalysis: {
          structureOverview: 'Synthetic statin with chiral 3,5-dihydroxyheptanoate pharmacophore.',
          functionalGroups: [
            {
              name: '3,5-dihydroxyheptanoate',
              moiety: 'Heptanoic acid chain',
              pharmacologicalRole: 'HMG-CoA transition-state mimic',
              evidenceBasis: 'Co-crystal structure',
            },
          ],
          structureActivityRelationship: 'The 3,5-dihydroxyheptanoic acid side chain mimics HMG-CoA.',
          structurePropertyRelationship: 'TPSA 111.8 Å² balances hepatocyte OATP1B1 uptake with modest passive permeability.',
          lipophilicityAndHydrophilicity: 'Lipophilic pyrrole substituents (XLogP 5.7) with hydrophilic dihydroxyacid.',
          solubilityAndPermeability: 'Low aqueous solubility at acidic pH; high permeability in ionized state via OATP1B1.',
          metabolismAndTransformations: 'CYP3A4 hydroxylation to ortho- and para-hydroxy active metabolites.',
          prodrugMechanisms: 'Administered as active calcium salt open hydroxy-acid form.',
          drugDeliverySystems: 'Immediate-release film-coated oral tablet.',
          chemicalModificationsAndConsequences: 'Fluorophenyl moiety blocks para-hydroxylation at that ring.',
          analogueComparisonSummary: 'Higher lipophilicity than rosuvastatin.',
          supportingEvidence: ['PMID:15014186'],
        },
      },
      regulatoryAndSafety: {
        fdaApprovals: [],
        fdaRecalls: [],
        fdaLabelHighlights: {
          brandName: 'Lipitor',
          genericName: 'Atorvastatin Calcium',
          mechanismOfAction: 'Inhibits HMG-CoA reductase.',
          warningsAndPrecautions: 'Myopathy and rhabdomyolysis risk at high systemic exposure.',
          adverseReactions: 'Nasopharyngitis, arthralgia, diarrhea.',
          drugInteractions: 'Strong CYP3A4 inhibitors.',
        },
        clinicalTrials: [],
        recentGuidelinesAndEmaUpdates: [],
      },
      groundingSources: [{ title: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov/15014186/' }],
      sourcesStatus: [{ source: 'PubMed', status: 'ok', count: 1, checkedAt: now }],
    },
  };
}

function buildSampleReport(id: string, projectId: string): GeneratedReport {
  const now = new Date().toISOString();
  return {
    id,
    projectId,
    title: 'Atorvastatin Dossier <script>alert(1)</script>',
    subtitle: 'TPSA 111.8 Å² · IC50 8 µM · ≥10 mg → α-subunit evaluation',
    config: {
      style: 'Detailed pharmaceutical report',
      length: 'Standard',
      depth: 'Graduate / PharmD',
      citationStyle: 'Vancouver',
      language: 'English',
      modelMode: 'gemini-4-hydrogen',
    },
    createdAt: now,
    lastVerifiedAt: now,
    keywords: ['Atorvastatin', 'HMG-CoA reductase', 'LDL-C'],
    sections: {
      titlePage: {
        title: 'Atorvastatin Dossier <script>alert(1)</script>',
        subtitle: 'TPSA 111.8 Å² · µM potency analysis',
        subjectCompound: 'Atorvastatin',
        drugClass: 'Statin',
        dateGenerated: now,
        lastVerificationDate: now,
        citationStandard: 'Vancouver',
      },
      abstract: 'Structured evaluation of atorvastatin ≥10 mg at µM concentrations (TPSA 111.8 Å²).',
      keywords: ['Atorvastatin', 'Lipids'],
      researchQuestion: 'How does atorvastatin compare in clinical LDL-C reduction?',
      introduction: 'HMG-CoA reductase inhibition lowers hepatic cholesterol synthesis.',
      background: 'Active hydroxy-acid pharmacophore.',
      researchMethodology: 'Multi-database triangulation across PubMed and ClinicalTrials.gov.',
      scientificEvidence: 'PROVE IT-TIMI 22 confirmed 16% risk reduction.',
      detailedFindings: 'CYP3A4 generates active ortho- and para-hydroxy metabolites.',
      evidenceComparison: 'High-dose RCTs outweigh small observational cohorts.',
      pharmaceuticalAndClinicalImplications: 'Monitor for strong CYP3A4 inhibitors.',
      limitations: 'Short-term trial windows.',
      researchGaps: 'Long-term octogenarian data.',
      discussion: 'Lipophilicity vs hydrophilicity trade-off among statins.',
      conclusion: 'Well-established first-line therapy.',
      establishedFacts: ['Reduces LDL-C ≥35% at 10–80 mg/day.'],
      preliminaryFindings: ['Pleiotropic anti-inflammatory markers remain exploratory.'],
      references: [
        {
          index: 1,
          formattedCitation: 'Cannon CP et al. NEJM. 2004;350:1495-1504.',
          title: 'PROVE IT-TIMI 22',
          authors: 'Cannon CP et al.',
          year: '2004',
          doi: '10.1056/NEJMoa040583',
          url: 'https://pubmed.ncbi.nlm.nih.gov/15014186/',
        },
        {
          index: 2,
          formattedCitation: 'Malicious Link Test',
          title: 'XSS Link Check',
          authors: 'Tester A',
          year: '2025',
          doi: null,
          url: 'javascript:alert(1)',
        },
      ],
    },
    evidenceTable: [
      {
        pmid: '15014186',
        title: 'PROVE IT-TIMI 22',
        authors: 'Cannon CP et al.',
        publicationYear: 2004,
        publicationDate: '2004-04-08',
        studyType: 'RCT',
        sampleSize: '4162',
        methodology: 'Randomized double-blind',
        mainFindings: '16% relative hazard reduction',
        outcomes: 'Primary endpoint HR 0.84',
        limitations: 'Median 2 years',
        evidenceQuality: 'High (Level I)',
        qualityScore: 92,
        biasRisk: 'Low',
        isOutdated: false,
        doi: '10.1056/NEJMoa040583',
        doiUrl: 'https://doi.org/10.1056/NEJMoa040583',
        url: 'https://pubmed.ncbi.nlm.nih.gov/15014186/',
      },
    ],
    analoguesTable: [
      {
        cid: 446157,
        name: 'Rosuvastatin',
        molecularFormula: 'C22H28FN3O6S',
        molecularWeight: 481.54,
        xLogP: 0.13,
        tpsa: 140.9,
        smiles: 'CC(C)C1=NC(=NC(=C1/C=C/[C@H](C[C@H](CC(=O)O)O)O)C2=CC=C(C=C2)F)N(C)S(=O)(=O)C',
        pubchemUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/446157',
        pharmacologicalComparison: 'Hydrophilic profile (TPSA 140.9 Å²)',
      },
    ],
  };
}

async function jsonReq(
  urlPath: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: any; raw: Buffer }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (opts.token) {
    headers['Authorization'] = `Bearer ${opts.token}`;
  }
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const ab = await response.arrayBuffer();
  const raw = Buffer.from(ab);
  let data: any = null;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    data = null;
  }
  return { status: response.status, data, raw };
}

before(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      if (fs.existsSync(`${tmpDbPath}${suffix}`)) {
        fs.unlinkSync(`${tmpDbPath}${suffix}`);
      }
    } catch {
      // Ignore cleanup errors on already removed temp files
    }
  }
});

describe('Apotheca AI — URL Safety & Diagnostics Redaction', () => {
  it('blocks dangerous URL schemes and accepts valid http/https/data:image URLs', () => {
    assert.equal(safeUrlMod.safeExternalHref('javascript:alert(1)'), undefined);
    assert.equal(safeUrlMod.safeExternalHref('data:text/html,<script>1</script>'), undefined);
    assert.equal(safeUrlMod.safeExternalHref('vbscript:msgbox(1)'), undefined);
    assert.equal(
      safeUrlMod.safeExternalHref('https://pubmed.ncbi.nlm.nih.gov/15014186/'),
      'https://pubmed.ncbi.nlm.nih.gov/15014186/'
    );

    assert.equal(safeUrlMod.safeImageSrc('data:text/html;base64,PHNjcmlwdD4='), undefined);
    assert.equal(safeUrlMod.safeImageSrc('javascript:alert(1)'), undefined);
    assert.equal(
      safeUrlMod.safeImageSrc('data:image/png;base64,iVBORw0KGgo='),
      'data:image/png;base64,iVBORw0KGgo='
    );
  });

  it('redacts Bearer tokens, API keys, secrets, and masks emails', () => {
    const raw =
      'Failed auth with Bearer secret_token_12345678, key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz, "password":"MySecret123", researcher@clinic.edu';
    const redacted = diagMod.redactSensitiveText(raw);
    assert.ok(!redacted.includes('secret_token_12345678'));
    assert.ok(!redacted.includes('AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz'));
    assert.ok(!redacted.includes('MySecret123'));
    assert.ok(!redacted.includes('researcher@clinic.edu'));
    assert.ok(redacted.includes('[REDACTED_TOKEN]'));
    assert.ok(redacted.includes('[REDACTED_API_KEY]'));
  });
});

describe('Apotheca AI — Report Exporters (PDF, DOCX, XLSX, HTML, Markdown)', () => {
  it('exports valid Unicode PDF without empty trailing blank pages', async () => {
    const report = buildSampleReport('rep_pdf_test', 'proj_pdf_test');
    const pdfBuf = await exporterMod.exportReportToPdf(report);
    assert.ok(pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-');
    assert.ok(pdfBuf.length > 1500);
    const pdfText = pdfBuf.toString('latin1');
    const pageMatches = pdfText.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
    assert.ok(pageMatches.length >= 1 && pageMatches.length <= 12);
  });

  it('exports valid DOCX and XLSX ZIP archives', async () => {
    const report = buildSampleReport('rep_office_test', 'proj_office_test');
    const docxBuf = await exporterMod.exportReportToDocx(report);
    const xlsxBuf = await exporterMod.exportReportToXlsx(report);
    assert.equal(docxBuf.subarray(0, 2).toString('ascii'), 'PK');
    assert.equal(xlsxBuf.subarray(0, 2).toString('ascii'), 'PK');
    assert.ok(docxBuf.length > 1000);
    assert.ok(xlsxBuf.length > 1000);
  });

  it('exports CSP-protected HTML with escaped scripts and sanitized hrefs, plus clean Markdown', () => {
    const report = buildSampleReport('rep_web_test', 'proj_web_test');
    const html = exporterMod.exportReportToHtml(report);
    assert.ok(html.includes('http-equiv="Content-Security-Policy"'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('href="javascript:alert(1)"'));

    const md = exporterMod.exportReportToMarkdown(report);
    assert.ok(md.includes('Atorvastatin Dossier'));
    assert.ok(md.includes('Å²'));
    assert.ok(md.includes('µM'));
  });
});

describe('Apotheca AI — HTTP Auth, Ownership Isolation & Diagnostics', () => {
  let tokenA = '';
  let tokenB = '';
  let userAId = '';
  let userBId = '';

  it('registers two distinct users, enforces login validation, and isolates preferences', async () => {
    const regA = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@pharma.org', password: 'Password123!', displayName: 'Dr. Alice', role: 'researcher' },
    });
    assert.equal(regA.status, 201);
    assert.ok(regA.data.token);
    tokenA = regA.data.token;
    userAId = regA.data.user.id;

    const regB = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { email: 'bob@pharma.org', password: 'Password456!', displayName: 'Dr. Bob', role: 'clinician' },
    });
    assert.equal(regB.status, 201);
    tokenB = regB.data.token;
    userBId = regB.data.user.id;

    const badLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@pharma.org', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    const meA = await jsonReq('/api/auth/me', { token: tokenA });
    assert.equal(meA.status, 200);
    assert.equal(meA.data.user.email, 'alice@pharma.org');

    const prefPut = await jsonReq('/api/preferences', {
      method: 'PUT',
      token: tokenA,
      body: {
        darkMode: true,
        defaultCitationStyle: 'APA',
        unexpectedAdminFlag: true,
      },
    });
    assert.equal(prefPut.status, 200);
    assert.equal(prefPut.data.preferences.darkMode, true);
    assert.equal(prefPut.data.preferences.defaultCitationStyle, 'APA');
    assert.equal(prefPut.data.preferences.unexpectedAdminFlag, undefined);
  });

  it('isolates projects, reports, monitors, academic packs, discovery items, and chat across users', async () => {
    const projA = buildSampleProject('proj_alice_1');
    dbMod.saveProject(projA, 'Initial test snapshot', userAId);

    const repA = buildSampleReport('rep_alice_1', projA.id);
    dbMod.saveReport(repA, userAId);

    const monRes = await jsonReq('/api/monitors', {
      method: 'POST',
      token: tokenA,
      body: {
        targetName: 'Atorvastatin',
        targetType: 'medication',
        query: 'Atorvastatin FDA',
        frequency: 'weekly',
        runImmediately: false,
      },
    });
    assert.equal(monRes.status, 200);
    const monAId = (monRes.data.monitor as ResearchMonitor).id;

    const packA: AcademicStudyPack = {
      id: 'pack_alice_1',
      title: 'Statin Pharmacology',
      sourceType: 'topic',
      fileName: null,
      preserveUploadedTermsNote: 'Lecture 1 terminology preserved.',
      explanationSections: [
        { heading: 'MOA', content: 'HMG-CoA inhibition', terminologyNotes: 'Mevalonate pathway' },
      ],
      keyConcepts: [{ term: 'OATP1B1', definition: 'Hepatic uptake transporter' }],
      mcqs: [],
      trueFalseQuestions: [],
      flashcards: [],
      revisionSummary: 'Key statin review.',
      externalVerificationNotes: [],
      createdAt: new Date().toISOString(),
    };
    dbMod.saveAcademicPack(packA, userAId);

    const discA: SavedDiscoveryItem = {
      id: 'disc_alice_1',
      kind: 'disease',
      title: 'Familial Hypercholesterolemia',
      categoryOrArea: 'Cardiovascular Diseases',
      confidenceLevel: 'High confidence',
      createdAt: new Date().toISOString(),
      payload: { id: 'disc_alice_1', diseaseName: 'Familial Hypercholesterolemia' } as any,
    };
    dbMod.saveDiscoveryItem(discA, userAId);

    dbMod.saveChatSession(
      projA.id,
      'gemini-4-hydrogen',
      [{ id: 'm1', role: 'user', text: 'Alice confidential query', createdAt: new Date().toISOString() }],
      userAId
    );

    // User B & guest see 0 of Alice's private items in lists
    const listProjB = await jsonReq('/api/projects', { token: tokenB });
    const listProjGuest = await jsonReq('/api/projects');
    assert.equal(listProjB.data.projects.length, 0);
    assert.equal(listProjGuest.data.projects.length, 0);

    const listRepB = await jsonReq('/api/reports', { token: tokenB });
    assert.equal(listRepB.data.reports.length, 0);

    const listMonB = await jsonReq('/api/monitors', { token: tokenB });
    assert.equal(listMonB.data.monitors.length, 0);

    const listPacksB = await jsonReq('/api/academic/packs', { token: tokenB });
    assert.equal(listPacksB.data.packs.length, 0);

    const listDiscB = await jsonReq('/api/discovery/saved', { token: tokenB });
    assert.equal(listDiscB.data.items.length, 0);

    // User B gets 404 on direct single-resource reads/mutations/deletes for Alice's records
    assert.equal((await jsonReq(`/api/projects/${projA.id}`, { token: tokenB })).status, 404);
    assert.equal((await jsonReq(`/api/projects/${projA.id}`, { method: 'DELETE', token: tokenB })).status, 404);
    assert.equal((await jsonReq(`/api/reports/${repA.id}/share`, { method: 'POST', token: tokenB })).status, 404);
    assert.equal((await jsonReq(`/api/reports/${repA.id}/export?format=pdf`, { token: tokenB })).status, 404);
    assert.equal(
      (await jsonReq(`/api/monitors/${monAId}`, { method: 'PATCH', token: tokenB, body: { enabled: false } })).status,
      404
    );
    assert.equal((await jsonReq(`/api/monitors/${monAId}`, { method: 'DELETE', token: tokenB })).status, 404);
    assert.equal((await jsonReq(`/api/academic/packs/${packA.id}`, { method: 'DELETE', token: tokenB })).status, 404);
    assert.equal((await jsonReq(`/api/discovery/saved/${discA.id}`, { method: 'DELETE', token: tokenB })).status, 404);
    assert.equal((await jsonReq(`/api/chat?projectId=${projA.id}`, { token: tokenB })).status, 404);

    // Alice can read & share her report, and shareToken unlocks shared read + export
    const shareRes = await jsonReq(`/api/reports/${repA.id}/share`, { method: 'POST', token: tokenA });
    assert.equal(shareRes.status, 200);
    const shareToken = shareRes.data.shareToken as string;
    assert.ok(shareToken && shareToken.length >= 16);

    const sharedFetch = await jsonReq(`/api/shared/${shareToken}`);
    assert.equal(sharedFetch.status, 200);
    assert.equal(sharedFetch.data.report.id, repA.id);

    const sharedPdf = await jsonReq(`/api/reports/${repA.id}/export?format=pdf&shareToken=${shareToken}`);
    assert.equal(sharedPdf.status, 200);
    assert.equal(sharedPdf.raw.subarray(0, 5).toString('ascii'), '%PDF-');

    const wrongSharePdf = await jsonReq(`/api/reports/${repA.id}/export?format=pdf&shareToken=wrongtoken999`);
    assert.equal(wrongSharePdf.status, 404);

    // Confirm Bob still exists cleanly in DB
    assert.ok(userBId.startsWith('usr_'));
  });

  it('validates invalid requests cleanly and returns redacted diagnostics', async () => {
    const badStream = await jsonReq('/api/research/stream', {
      method: 'POST',
      token: tokenA,
      body: { query: 'x' },
    });
    assert.equal(badStream.status, 400);

    const badChat = await jsonReq('/api/chat', {
      method: 'POST',
      token: tokenA,
      body: { message: '   ' },
    });
    assert.equal(badChat.status, 400);

    const clientErr = await jsonReq('/api/diagnostics/client-error', {
      method: 'POST',
      body: {
        source: 'TestRunner',
        message: 'Simulated failure with Bearer secret_token_abc1234567',
      },
    });
    assert.equal(clientErr.status, 200);

    const diag = await jsonReq('/api/diagnostics');
    assert.equal(diag.status, 200);
    assert.equal(diag.data.databaseOk, true);
    assert.equal(diag.data.pdfUnicodeFontsAvailable, true);
    const serialized = JSON.stringify(diag.data);
    assert.ok(!serialized.includes('secret_token_abc1234567'));
    assert.ok(serialized.includes('[REDACTED_TOKEN]'));
  });
});
