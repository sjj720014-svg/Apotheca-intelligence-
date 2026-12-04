import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { ResearchProject } from '../src/types/apotheca.ts';

const tmpDbPath = path.join(
  os.tmpdir(),
  `apotheca-upd-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.APOTHECA_NO_LISTEN = '1';
process.env.APOTHECA_DISABLE_SCHEDULER = '1';
process.env.APOTHECA_SKIP_NETWORK_AUDIT = '1';
process.env.APOTHECA_DB_PATH = tmpDbPath;
delete process.env.GEMINI_API_KEY;

const { app } = await import('../server.ts');
const dbMod = await import('../server/db.ts');
const updateDbMod = await import('../server/updateDb.ts');
const backupMod = await import('../server/updateBackupAndSecurity.ts');
const versionMod = await import('../src/utils/appVersion.ts');

let server: http.Server;
let baseUrl = '';
let authToken = '';
let userId = '';

describe('Apotheca Intelligence Autonomous Update Ecosystem', () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'updater.admin@apotheca.test',
        password: 'StrongPassword123!',
        displayName: 'Dr. Update Admin',
        role: 'researcher',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { token: string; user: { id: string } };
    authToken = regJson.token;
    userId = regJson.user.id;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const backupDir = backupMod.getResolvedBackupDir();
    for (const f of [tmpDbPath, `${tmpDbPath}-shm`, `${tmpDbPath}-wal`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    if (fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });

  it('rejects unauthenticated mutations on Update Center endpoints', async () => {
    const checkRes = await fetch(`${baseUrl}/api/updates/check`, { method: 'POST' });
    assert.equal(checkRes.status, 401);

    const cpRes = await fetch(`${baseUrl}/api/updates/checkpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Unauthorized backup' }),
    });
    assert.equal(cpRes.status, 401);
  });

  it('exposes overview with all 3 independent engines and 10 monitored AI modules', async () => {
    const res = await fetch(`${baseUrl}/api/updates/overview`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(res.status, 200);
    const overview = (await res.json()) as {
      engines: Array<{ engine: string }>;
      appStatus: { installedVersion: string; schemaIntegrityOk: boolean };
      aiStatus: { modules: Array<{ moduleId: string }> };
    };

    assert.equal(overview.appStatus.installedVersion, versionMod.APP_VERSION);
    assert.equal(overview.appStatus.schemaIntegrityOk, true);
    assert.deepEqual(
      overview.engines.map((e) => e.engine),
      ['app', 'ai', 'scientific']
    );
    assert.equal(overview.aiStatus.modules.length, 10);
  });

  it('runs App and AI engine checks independently and logs permanent audit history', async () => {
    const appRes = await fetch(`${baseUrl}/api/updates/engine/app/check`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(appRes.status, 200);
    const appJson = (await appRes.json()) as { result: { ok: boolean; engine: string } };
    assert.equal(appJson.result.engine, 'app');
    assert.equal(appJson.result.ok, true);

    const aiRes = await fetch(`${baseUrl}/api/updates/engine/ai/check`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(aiRes.status, 200);
    const aiJson = (await aiRes.json()) as { result: { ok: boolean; engine: string } };
    assert.equal(aiJson.result.engine, 'ai');
    assert.equal(aiJson.result.ok, true);

    const histRes = await fetch(`${baseUrl}/api/updates/history`);
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as { history: Array<{ engine: string; action: string }> };
    assert.ok(histJson.history.some((h) => h.engine === 'app' && h.action === 'engine_check'));
    assert.ok(histJson.history.some((h) => h.engine === 'ai' && h.action === 'engine_check'));
  });

  it('enforces approval gate on high-risk updates before applying with backup checkpoint', async () => {
    const pendingId = 'test_high_risk_patch_1';
    updateDbMod.upsertPendingUpdate({
      id: pendingId,
      engine: 'app',
      title: 'Critical TLS Library Upgrade',
      category: 'security_advisory',
      summary: 'High-risk security patch requiring administrator approval.',
      changelog: 'Fixes CVE-TEST-001',
      previousVersion: '1.0.0',
      targetVersion: '1.0.2',
      riskLevel: 'high',
      requiresApproval: true,
      approvalStatus: 'pending_approval',
      status: 'pending',
      source: 'OSV Test Advisory',
      validationSummary: null,
      createdAt: new Date().toISOString(),
      appliedAt: null,
      approvedBy: null,
      metadata: { packageName: 'test-tls-lib' },
    });

    const blockedRes = await fetch(`${baseUrl}/api/updates/pending/${pendingId}/apply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(blockedRes.status, 403);

    const approveRes = await fetch(`${baseUrl}/api/updates/pending/${pendingId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(approveRes.status, 200);

    const applyRes = await fetch(`${baseUrl}/api/updates/pending/${pendingId}/apply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(applyRes.status, 200);
    const appliedJson = (await applyRes.json()) as {
      item: { status: string };
      checkpointId: string;
    };
    assert.equal(appliedJson.item.status, 'applied');
    assert.ok(appliedJson.checkpointId.startsWith('cp_'));
  });

  it('blocks deprecated Gemini models and activates validated AI configurations safely', async () => {
    const badRes = await fetch(`${baseUrl}/api/updates/ai-config/propose`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        moduleId: 'platform_default',
        versionLabel: 'v-bad-legacy',
        primaryModel: 'gemini-1.5-pro',
        fallbackModel: 'gemini-3.1-flash-lite',
        promptSummary: 'Attempted legacy model',
      }),
    });
    assert.equal(badRes.status, 200);
    const badJson = (await badRes.json()) as {
      config: { id: string; validationPassed: boolean };
    };
    assert.equal(badJson.config.validationPassed, false);

    const badActRes = await fetch(
      `${baseUrl}/api/updates/ai-config/${badJson.config.id}/activate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(badActRes.status, 400);

    const goodRes = await fetch(`${baseUrl}/api/updates/ai-config/propose`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        moduleId: 'platform_default',
        versionLabel: 'v2.5.2-verified',
        primaryModel: 'gemini-4-neon',
        fallbackModel: 'gemini-4-hydrogen',
        promptSummary: 'Deep reasoning default with standard fallback.',
      }),
    });
    assert.equal(goodRes.status, 201);
    const goodJson = (await goodRes.json()) as {
      config: { id: string; validationPassed: boolean; previousVersionId: string | null };
    };
    assert.equal(goodJson.config.validationPassed, true);
    assert.ok(goodJson.config.previousVersionId);

    const actRes = await fetch(
      `${baseUrl}/api/updates/ai-config/${goodJson.config.id}/activate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(actRes.status, 200);
    const actJson = (await actRes.json()) as { config: { isActive: boolean } };
    assert.equal(actJson.config.isActive, true);
  });

  it('creates SQLite backup checkpoint and restores user research data cleanly on rollback', async () => {
    const now = new Date().toISOString();
    const project: ResearchProject = {
      id: 'proj_backup_test_1',
      title: 'Metformin — Type 2 Diabetes',
      query: 'Metformin AMPK activation',
      medication: 'Metformin',
      disease: 'Type 2 Diabetes',
      drugClass: 'Biguanide',
      createdAt: now,
      updatedAt: now,
      lastVerifiedAt: now,
      version: 1,
      data: {
        query: 'Metformin AMPK activation',
        identifiedEntities: {
          medication: 'Metformin',
          disease: 'Type 2 Diabetes',
          drugClass: 'Biguanide',
          mechanismSummary: 'Hepatic gluconeogenesis suppression',
        },
        executiveSummary: 'First-line biguanide therapy.',
        evidenceComparison: {
          agreements: [],
          contradictions: [],
          biasAndQualityAudit: 'Low risk',
          outdatedFindingsSummary: 'None',
          establishedFacts: ['HbA1c reduction ~1.0–1.5%'],
          uncertaintiesAndPreliminary: [],
          intelligentConclusion: 'Established first-line therapy.',
          sourcesStatus: [],
          studies: [],
        },
        drugStructure: {
          cid: 4091,
          compoundName: 'Metformin',
          iupacName: null,
          molecularFormula: 'C4H11N5',
          molecularWeight: 129.16,
          canonicalSmiles: 'CN(C)C(=N)NC(=N)N',
          isomericSmiles: null,
          inChIKey: null,
          xLogP: null,
          tpsa: null,
          hBondDonors: null,
          hBondAcceptors: null,
          rotatableBonds: null,
          complexity: null,
          heavyAtomCount: null,
          pubchemUrl: null,
          structureImageUrl: null,
          coordinateDimension: 'none',
          atoms: [],
          bonds: [],
          analogues: [],
          chemistryAnalysis: {
            structureOverview: 'Synthetic biguanide.',
            functionalGroups: [],
            structureActivityRelationship: 'Biguanide guanidinium core.',
            structurePropertyRelationship: 'High polarity.',
            lipophilicityAndHydrophilicity: 'Hydrophilic cation at physiological pH.',
            solubilityAndPermeability: 'OCT1/OCT2 transporter-mediated uptake.',
            metabolismAndTransformations: 'Not metabolized by CYP enzymes.',
            prodrugMechanisms: 'Active parent molecule.',
            drugDeliverySystems: 'Immediate and extended release oral tablets.',
            chemicalModificationsAndConsequences: 'Dimethyl substitution reduces toxicity vs phenformin.',
            analogueComparisonSummary: 'Safer lactic acidosis profile than phenformin.',
            supportingEvidence: [],
          },
        },
        regulatoryAndSafety: {
          fdaApprovals: [],
          fdaRecalls: [],
          fdaLabelHighlights: {
            brandName: 'Glucophage',
            genericName: 'Metformin Hydrochloride',
            mechanismOfAction: 'Decreases hepatic glucose production.',
          },
          clinicalTrials: [],
          recentGuidelinesAndEmaUpdates: [],
        },
        groundingSources: [],
        sourcesStatus: [],
      },
    };
    dbMod.saveProject(project, 'Initial save', userId);

    const cpRes = await fetch(`${baseUrl}/api/updates/checkpoints`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ label: 'Before project deletion' }),
    });
    assert.equal(cpRes.status, 201);
    const cpJson = (await cpRes.json()) as {
      checkpoint: { id: string; dbIntegrityOk: boolean; preservedCounts: Record<string, number> };
    };
    assert.equal(cpJson.checkpoint.dbIntegrityOk, true);
    assert.equal(cpJson.checkpoint.preservedCounts.projects, 1);

    // Mutate state by deleting the project
    assert.equal(dbMod.deleteProject('proj_backup_test_1', userId), true);
    assert.equal(dbMod.getProject('proj_backup_test_1', userId), null);

    // Rollback to checkpoint
    const rbRes = await fetch(
      `${baseUrl}/api/updates/checkpoints/${cpJson.checkpoint.id}/rollback`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(rbRes.status, 200);

    // Project & User must both be restored cleanly
    const restoredProject = dbMod.getProject('proj_backup_test_1', userId);
    assert.ok(restoredProject);
    assert.equal(restoredProject.title, 'Metformin — Type 2 Diabetes');
  });

  it('tracks retracted scientific alerts honestly and keeps critical security alerts enabled', async () => {
    const now = new Date().toISOString();
    dbMod.createMonitor(
      {
        id: 'mon_sci_retract',
        targetName: 'Example Trial Compound',
        targetType: 'medication',
        query: 'Example Trial Compound',
        frequency: 'weekly',
        enabled: true,
        createdAt: now,
        lastCheckedAt: now,
        lastSuccessfulUpdateAt: now,
        nextRunAt: now,
        lastStatus: 'success',
        lastError: null,
      },
      undefined,
      userId
    );
    dbMod.saveMonitorAlert({
      id: 'alert_retract_1',
      monitorId: 'mon_sci_retract',
      targetName: 'Example Trial Compound',
      targetType: 'medication',
      sourceName: 'PubMed (Retracted Publication)',
      title: 'Retracted: Study on Example Trial Compound',
      url: 'https://pubmed.ncbi.nlm.nih.gov/99999999/',
      publishedDate: '2024-02-01',
      detectedAt: now,
      whatChanged: 'Study flagged as Retracted Publication by journal.',
      scientificSignificance: 'Must not be relied upon for clinical conclusions.',
      updatedSummary: 'Original article retracted due to data fabrication concerns.',
      isRead: false,
    });

    const prefRes = await fetch(`${baseUrl}/api/updates/preferences`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        notifyOnAppUpdates: false,
        criticalSecurityAlertsAlwaysOn: false,
        frequency: 'daily_digest',
      }),
    });
    assert.equal(prefRes.status, 200);
    const prefJson = (await prefRes.json()) as {
      preferences: { criticalSecurityAlertsAlwaysOn: boolean; frequency: string };
    };
    assert.equal(prefJson.preferences.criticalSecurityAlertsAlwaysOn, true);
    assert.equal(prefJson.preferences.frequency, 'daily_digest');

    const ovRes = await fetch(`${baseUrl}/api/updates/overview`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      scientificStatus: {
        retractionAlertsCount: number;
        recentRecords: Array<{ id: string; isRetracted: boolean; evidenceTier: string }>;
      };
    };
    assert.ok(ovJson.scientificStatus.retractionAlertsCount >= 1);
    const retractedRec = ovJson.scientificStatus.recentRecords.find(
      (r) => r.id === 'alert_retract_1'
    );
    assert.ok(retractedRec);
    assert.equal(retractedRec.isRetracted, true);
    assert.equal(retractedRec.evidenceTier, 'conflicting');
  });

  it('runs AI Maintenance Assistant cleanly in deterministic telemetry mode when Gemini key is absent', async () => {
    const res = await fetch(`${baseUrl}/api/updates/assistant/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        focusEngine: 'all',
        question: 'Summarize platform update health',
      }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      analysis: {
        geminiConfigured: boolean;
        modelUsed: string | null;
        verifiedSystemFacts: string[];
        proposedFixes: Array<{ title: string }>;
      };
    };
    assert.equal(json.analysis.geminiConfigured, false);
    assert.equal(json.analysis.modelUsed, null);
    assert.ok(json.analysis.verifiedSystemFacts.some((f) => f.includes(versionMod.APP_VERSION)));
    assert.ok(json.analysis.proposedFixes.length >= 1);
  });
});
