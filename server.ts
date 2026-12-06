import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatMessage,
  DiscoveryApproach,
  DiseaseCategory,
  GeminiModelMode,
  GeneratedReport,
  HumanizerAction,
  HumanizerStyle,
  MonitorFrequency,
  MonitorTargetType,
  ProjectSnapshot,
  PubMedStudy,
  ReportConfig,
  ResearchMonitor,
  ResearchProgressEvent,
  ResearchProject,
  ResearchProjectData,
  ResearchWorkflowStage,
  RevisionSession,
  SavedDiscoveryItem,
  SourceStatus,
  SpecializedResearchWorkflow,
  UserProfile,
} from './src/types/apotheca.ts';
import { normalizeRevisionSession } from './src/utils/revisionReview.ts';
import { APP_CHANNEL, APP_SCHEMA_VERSION, APP_VERSION } from './src/utils/appVersion.ts';
import {
  analyzeToxicologyProfile,
  buildCitationIntegrityReport,
  buildDrugKnowledgeGraph,
  compareMultipleDrugs,
  generateAcademicStudyPack,
  generateDrugMonograph,
  runAiResearchCritic,
} from './server/advancedIntelligence.ts';
import {
  generateUnifiedDiscoveryReport,
  runDiseaseIntelligencePipeline,
  runDrugDiscoveryPipeline,
  runDrugRepurposingPipeline,
  runHumanizerPipeline,
  runHypothesisGeneratorPipeline,
} from './server/discoveryAndHumanizerService.ts';
import {
  createRateLimiter,
  generateSessionToken,
  hashPassword,
  isValidEmail,
  optionalAuthMiddleware,
  requireAuthMiddleware,
  verifyPassword,
} from './server/auth.ts';
import { attachConnectWebSocketServer } from './server/connectRealtime.ts';
import { registerConnectRoutes } from './server/connectRoutes.ts';
import { emitUserNotification } from './server/pushService.ts';
import {
  getDiagnosticsSnapshot,
  recordClientErrorEvent,
  recordExportEvent,
  recordHttpError,
  recordTestRunStatus,
} from './server/diagnostics.ts';
import {
  createMonitor,
  createShareableReportLink,
  createUser,
  DEFAULT_USER_PREFERENCES,
  deleteAcademicPack,
  deleteDiscoveryItem,
  deleteMonitor,
  deleteProject,
  deleteRevisionSession,
  deleteSession,
  getChatSession,
  getDiscoveryItem,
  getProject,
  getReport,
  getRevisionSession,
  getSharedReportByToken,
  getUserByEmail,
  getUserPreferences,
  isReportSharedWithToken,
  listAcademicPacks,
  listDbTelemetry,
  listDiscoveryItems,
  listMonitorAlerts,
  listMonitorRuns,
  listMonitors,
  listProjectSnapshots,
  listProjects,
  listReports,
  listRevisionSessions,
  markAlertRead,
  pingDatabase,
  saveAcademicPack,
  saveChatSession,
  saveDiscoveryItem,
  saveProject,
  saveReport,
  saveRevisionSession,
  saveSession,
  saveUserPreferences,
  updateMonitorState,
} from './server/db.ts';
import {
  DEFAULT_GEMINI_MODEL,
  analyzeDrugStructureAndSAR,
  analyzeEvidenceComparison,
  buildModelConfig,
  fetchGroundedGuidelinesAndUpdates,
  formatGeminiError,
  generateAcademicReport,
  generateMechanismVideo,
  generateScientificImage,
  getAiClient,
  getAiProviderHealth,
  identifyResearchEntities,
  isAbortError,
  isGeminiConfigured,
  isPaidTierOrLimitZeroError,
  isQuotaOrRateLimitError,
  parseJsonSafely,
  runPharmacologyChat,
  runPharmacologyChatStream,
  runWithModelFallbackDetailed,
  verifyGeminiProvider,
} from './server/geminiService.ts';
import {
  computeNextRunAt,
  runMonitorCheck,
  startMonitorScheduler,
} from './server/monitorScheduler.ts';
import {
  exportReportToDocx,
  exportReportToHtml,
  exportReportToMarkdown,
  exportReportToPdf,
  exportReportToXlsx,
} from './server/reportExporter.ts';
import {
  checkLiveDatabaseHealth,
  fetchDailyMedInfo,
  fetchOpenFdaData,
  fetchPubChemCompound,
  fetchPubMedById,
  searchClinicalTrials,
  searchMultiDatabaseLiterature,
  searchPubMed,
} from './server/scientificApis.ts';

import { registerUpdateRoutes } from './server/updateRoutes.ts';
import { startUpdateEcosystemScheduler } from './server/updateOrchestrator.ts';

const PORT = process.env.NGINX_PORT
  ? Number(process.env.DEFAULT_APP_PORT || 3000)
  : Number(process.env.PORT || process.env.DEFAULT_APP_PORT || 3000);
const SERVER_STARTED_AT = new Date().toISOString();

function getServerBuildId(): string {
  try {
    const buildIdPath = path.resolve(process.cwd(), 'dist', '.build-id');
    if (fs.existsSync(buildIdPath)) {
      const id = fs.readFileSync(buildIdPath, 'utf8').trim();
      if (id) return id;
    }
  } catch {
    // ignore fs read errors
  }
  return process.env.BUILD_ID?.trim() || `${APP_VERSION}-${SERVER_STARTED_AT}`;
}

export const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '12mb' }));
app.use(optionalAuthMiddleware);
registerConnectRoutes(app);
registerUpdateRoutes(app);

const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 25,
  keyPrefix: 'auth',
});
const researchRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 45,
  keyPrefix: 'research',
});
const clientTelemetryLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  keyPrefix: 'client_diag',
});

function sanitizeModelMode(input: unknown): GeminiModelMode {
  if (
    input === 'gemini-4-hydrogen' ||
    input === 'gemini-3.1-flash-lite' ||
    input === 'gemini-4-neon' ||
    input === 'gemini-4-carbon'
  ) {
    return input;
  }
  return DEFAULT_GEMINI_MODEL;
}

function geminiHttpStatus(err: unknown): number {
  if (isAbortError(err)) return 499;
  if (isPaidTierOrLimitZeroError(err)) return 402;
  if (isQuotaOrRateLimitError(err)) return 429;
  return 500;
}

function throwIfResearchAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Request cancelled by user.');
    err.name = 'AbortError';
    throw err;
  }
}

async function withStageBudget<T>(
  promise: Promise<T>,
  budgetMs: number,
  fallback: () => T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback()), budgetMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function executeUnifiedResearch(
  query: string,
  modelMode: GeminiModelMode,
  onProgress?: (ev: ResearchProgressEvent) => void,
  signal?: AbortSignal
): Promise<{
  medication: string;
  disease: string;
  drugClass: string;
  data: ResearchProjectData;
}> {
  const emit = (stage: ResearchWorkflowStage, label: string, detail: string, progressPercent: number) => {
    throwIfResearchAborted(signal);
    onProgress?.({
      stage,
      label,
      detail,
      progressPercent,
      timestamp: new Date().toISOString(),
    });
  };

  emit('planning', 'Planning Research Strategy', 'Extracting drug, condition, class, and optimal database search terms.', 10);
  const entities = await identifyResearchEntities(query, modelMode);
  throwIfResearchAborted(signal);
  const medSearch =
    entities.medication && entities.medication.toLowerCase() !== 'none'
      ? entities.medication
      : query;

  emit(
    'searching',
    'Searching Scientific Databases',
    `Querying PubMed, Europe PMC, Crossref, PubChem, ClinicalTrials.gov, OpenFDA, and DailyMed for ${medSearch}.`,
    25
  );

  const nowIso = new Date().toISOString();
  let [litRes, pubchemRes, trialsRes, fdaRes, dailymedRes, groundedRes] = await Promise.all([
    withStageBudget(searchMultiDatabaseLiterature(entities.pubmedQuery || query, 8), 11_500, () => ({
      studies: [],
      duplicateCount: 0,
      crossrefChecks: [],
      statuses: [
        {
          source: 'PubMed / Europe PMC',
          status: 'unavailable' as const,
          count: 0,
          message: 'Literature retrieval exceeded stage time budget.',
          checkedAt: nowIso,
        },
      ],
    })),
    withStageBudget(fetchPubChemCompound(entities.pubchemLookupName || medSearch), 10_000, () => ({
      found: false,
      cid: null,
      compoundName: medSearch,
      iupacName: null,
      molecularFormula: null,
      molecularWeight: null,
      canonicalSmiles: null,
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
      coordinateDimension: 'none' as const,
      atoms: [],
      bonds: [],
      analogues: [],
      unavailableReason: 'PubChem request exceeded stage time budget.',
      status: {
        source: 'PubChem (NIH/NCBI)',
        status: 'unavailable' as const,
        count: 0,
        message: 'PubChem request exceeded stage time budget.',
        checkedAt: nowIso,
      },
    })),
    withStageBudget(searchClinicalTrials(entities.clinicalTrialsQuery || medSearch, 8), 10_000, () => ({
      trials: [],
      status: {
        source: 'ClinicalTrials.gov API v2',
        status: 'unavailable' as const,
        count: 0,
        message: 'ClinicalTrials.gov request exceeded stage time budget.',
        checkedAt: nowIso,
      },
    })),
    withStageBudget(fetchOpenFdaData(medSearch), 10_000, () => ({
      approvals: [],
      recalls: [],
      labelHighlights: null,
      status: {
        source: 'OpenFDA (FDA.gov)',
        status: 'unavailable' as const,
        count: 0,
        message: 'OpenFDA request exceeded stage time budget.',
        checkedAt: nowIso,
      },
    })),
    withStageBudget(fetchDailyMedInfo(medSearch), 9_000, () => ({
      spls: [],
      status: {
        source: 'DailyMed (NIH NLM)',
        status: 'unavailable' as const,
        count: 0,
        message: 'DailyMed request exceeded stage time budget.',
        checkedAt: nowIso,
      },
    })),
    fetchGroundedGuidelinesAndUpdates(entities.medication, entities.disease, query, modelMode),
  ]);
  throwIfResearchAborted(signal);

  if (litRes.studies.length === 0 && medSearch) {
    const fallbackTerm =
      entities.disease && entities.disease !== 'General Pharmacotherapy'
        ? `${medSearch} ${entities.disease}`
        : medSearch;
    const retryLit = await withStageBudget(searchMultiDatabaseLiterature(fallbackTerm, 8), 8_000, () => litRes);
    if (retryLit.studies.length > 0) {
      litRes = retryLit;
    } else if (fallbackTerm !== medSearch) {
      const medOnlyLit = await withStageBudget(searchMultiDatabaseLiterature(medSearch, 8), 8_000, () => litRes);
      if (medOnlyLit.studies.length > 0) litRes = medOnlyLit;
    }
  }

  emit(
    'retrieving',
    'Retrieving Full Metadata & Deduplicating',
    `Retrieved ${litRes.studies.length} unique studies (${litRes.duplicateCount} duplicates removed), ${trialsRes.trials.length} trials.`,
    45
  );

  const sourcesStatus: SourceStatus[] = [
    ...litRes.statuses,
    pubchemRes.status,
    trialsRes.status,
    fdaRes.status,
    dailymedRes.status,
    groundedRes.status,
  ];

  const regulatoryAndSafety: ResearchProjectData['regulatoryAndSafety'] = {
    fdaApprovals: fdaRes.approvals,
    fdaRecalls: fdaRes.recalls,
    fdaLabelHighlights: fdaRes.labelHighlights,
    clinicalTrials: trialsRes.trials,
    recentGuidelinesAndEmaUpdates: groundedRes.updates,
  };

  emit(
    'analyzing',
    'Analyzing Evidence & Medicinal Chemistry',
    'Ranking studies by methodological rigor and extracting functional-group SAR & pharmacokinetic relationships.',
    62
  );

  // Overlap Stage 3 (evidence + SAR) directly into Stage 4 (citation integrity + knowledge graph)
  // so whichever branch finishes first immediately starts its downstream verification pass.
  const evidencePromise = analyzeEvidenceComparison(query, litRes.studies, sourcesStatus, modelMode);
  const structurePromise = analyzeDrugStructureAndSAR(pubchemRes, fdaRes.labelHighlights, litRes.studies, modelMode);

  const citationPromise = evidencePromise.then((evidenceComparison) =>
    buildCitationIntegrityReport(
      query,
      litRes.studies,
      evidenceComparison,
      litRes.duplicateCount,
      modelMode
    )
  );

  const knowledgeGraphPromise = structurePromise.then((drugStructure) =>
    buildDrugKnowledgeGraph(
      entities.medication,
      entities.disease,
      regulatoryAndSafety,
      drugStructure,
      litRes.studies,
      modelMode
    )
  );

  const [evidenceComparison, drugStructure] = await Promise.all([evidencePromise, structurePromise]);
  throwIfResearchAborted(signal);

  emit(
    'generating',
    'Verifying Claims & Building Knowledge Graph',
    'Cross-checking DOI retraction status, per-claim support, Drug Knowledge Graph, and running AI QA Critic.',
    82
  );

  const criticPromise = runAiResearchCritic(
    query,
    entities.medication,
    groundedRes.executiveSummary,
    evidenceComparison,
    drugStructure,
    regulatoryAndSafety,
    modelMode
  );

  const [citationIntegrity, knowledgeGraph, criticAudit] = await Promise.all([
    citationPromise,
    knowledgeGraphPromise,
    criticPromise,
  ]);
  throwIfResearchAborted(signal);
  evidenceComparison.citationIntegrity = citationIntegrity;

  emit(
    'auditing',
    'AI Research Critic Quality Assurance',
    'Finalizing claim verification, bias disclosures, and dossier consistency checks.',
    95
  );

  emit('completed', 'Research Dossier Verified & Saved', 'All verification checks completed.', 100);

  return {
    medication: entities.medication,
    disease: entities.disease,
    drugClass: entities.drugClass,
    data: {
      query,
      identifiedEntities: {
        medication: entities.medication,
        disease: entities.disease,
        drugClass: entities.drugClass,
        mechanismSummary: entities.mechanismSummary,
      },
      executiveSummary: groundedRes.executiveSummary,
      evidenceComparison,
      drugStructure,
      regulatoryAndSafety,
      groundingSources: groundedRes.groundingSources,
      sourcesStatus,
      knowledgeGraph,
      criticAudit,
    },
  };
}

// --- Health, Diagnostics & Telemetry ---
app.get('/api/health', (_req, res) => {
  res.json({ ok: pingDatabase(), timestamp: new Date().toISOString() });
});

app.get('/api/diagnostics', (_req, res) => {
  res.json({
    diagnostics: getDiagnosticsSnapshot(),
    databaseOk: pingDatabase(),
    pdfUnicodeFontsAvailable: fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'),
    databases: listDbTelemetry(),
  });
});

app.get('/api/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    name: 'APOTHECA INTELLIGENCE',
    version: APP_VERSION,
    channel: APP_CHANNEL,
    schemaVersion: APP_SCHEMA_VERSION,
    buildId: getServerBuildId(),
    startedAt: SERVER_STARTED_AT,
  });
});

app.get('/api/ai/health', (_req, res) => {
  res.json({
    ...getAiProviderHealth(),
    aiStats: getDiagnosticsSnapshot().aiStats,
    checkedAt: new Date().toISOString(),
  });
});

app.post('/api/ai/verify-provider', researchRateLimiter, async (req, res) => {
  const targetModel = sanitizeModelMode(req.body?.modelMode);
  const verification = await verifyGeminiProvider(targetModel);
  res.status(verification.geminiConfigured ? 200 : 503).json({
    ...verification,
    health: getAiProviderHealth(),
  });
});

app.post('/api/ai/self-test', researchRateLimiter, async (req, res) => {
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  const includeMediaProbe = req.body?.includeMediaProbe === true;
  const startedAll = Date.now();
  const configured = isGeminiConfigured();

  type SelfTestCheck = {
    id: string;
    label: string;
    status: 'operational' | 'partial' | 'configuration_required' | 'failed';
    latencyMs: number;
    modelUsed: string | null;
    usedFallback?: boolean;
    detail: string;
  };

  const checks: SelfTestCheck[] = [];

  if (!configured) {
    checks.push({
      id: 'provider_key',
      label: 'Gemini Provider Configuration',
      status: 'configuration_required',
      latencyMs: 0,
      modelUsed: null,
      detail: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    const databases = await checkLiveDatabaseHealth(false).catch(() => []);
    res.status(503).json({
      ok: false,
      ranAt: new Date().toISOString(),
      totalDurationMs: Date.now() - startedAll,
      checks,
      databases,
      health: getAiProviderHealth(),
    });
    return;
  }

  // 1. Live Provider + JSON Schema Structured Output
  const t1 = Date.now();
  try {
    const ai = getAiClient(20000);
    const { result, modelUsed, usedFallback } = await runWithModelFallbackDetailed(
      modelMode,
      (activeModel) =>
        ai.models.generateContent({
          model: activeModel,
          contents: 'Return strict JSON identifying aspirin target enzyme and class.',
          config: buildModelConfig(activeModel, 'Respond strictly with valid JSON.', {
            responseMimeType: 'application/json',
          }),
        })
    );
    const parsed = parseJsonSafely<Record<string, unknown>>(result.text, {}, 'self_test_json');
    const hasKeys = Object.keys(parsed).length > 0;
    checks.push({
      id: 'text_json',
      label: 'Structured JSON & Entity Reasoning',
      status: hasKeys ? (usedFallback ? 'partial' : 'operational') : 'failed',
      latencyMs: Date.now() - t1,
      modelUsed,
      usedFallback,
      detail: hasKeys
        ? `Valid JSON returned via ${modelUsed}${usedFallback ? ` (fallback from ${modelMode})` : ''}.`
        : 'Model returned non-JSON text.',
    });
  } catch (err) {
    checks.push({
      id: 'text_json',
      label: 'Structured JSON & Entity Reasoning',
      status: isPaidTierOrLimitZeroError(err) ? 'configuration_required' : 'failed',
      latencyMs: Date.now() - t1,
      modelUsed: null,
      detail: formatGeminiError(err, modelMode),
    });
  }

  // 2. Grounded Google Search Synthesis
  const t2 = Date.now();
  try {
    const grounded = await fetchGroundedGuidelinesAndUpdates(
      'Metformin',
      'Type 2 Diabetes',
      'Metformin mechanism and ADA guideline status',
      modelMode
    );
    const ok = grounded.status.status === 'ok' && grounded.executiveSummary.length > 40;
    checks.push({
      id: 'grounded_search',
      label: 'Google Search Grounded Guidelines',
      status: ok ? 'operational' : 'partial',
      latencyMs: Date.now() - t2,
      modelUsed: grounded.status.message || modelMode,
      detail: `${grounded.groundingSources.length} web grounding sources retrieved (${grounded.status.message || grounded.status.status}).`,
    });
  } catch (err) {
    checks.push({
      id: 'grounded_search',
      label: 'Google Search Grounded Guidelines',
      status: 'failed',
      latencyMs: Date.now() - t2,
      modelUsed: null,
      detail: formatGeminiError(err, modelMode),
    });
  }

  // 3. Humanizer Invariant Token Preservation
  const t3 = Date.now();
  try {
    const hum = await runHumanizerPipeline({
      text: 'Metformin 500 mg lowered HbA1c by 1.2% (p < 0.01) across PMID:32145678 and NCT04123456.',
      style: 'Academic Research',
      action: 'improve_clarity',
      modelMode,
    });
    const preserved =
      hum.qualityReview.invariantTokensPreserved === hum.qualityReview.invariantTokensTotal;
    checks.push({
      id: 'humanizer',
      label: 'Humanizer AI & Token Integrity',
      status: preserved ? 'operational' : 'partial',
      latencyMs: Date.now() - t3,
      modelUsed: modelMode,
      detail: `Preserved ${hum.qualityReview.invariantTokensPreserved}/${hum.qualityReview.invariantTokensTotal} invariant clinical tokens.`,
    });
  } catch (err) {
    checks.push({
      id: 'humanizer',
      label: 'Humanizer AI & Token Integrity',
      status: isPaidTierOrLimitZeroError(err) ? 'configuration_required' : 'failed',
      latencyMs: Date.now() - t3,
      modelUsed: null,
      detail: formatGeminiError(err, modelMode),
    });
  }

  // 4. Optional Live Image Generation Probe (Paid-tier check)
  if (includeMediaProbe) {
    const t4 = Date.now();
    try {
      const img = await generateScientificImage(
        'Minimal schematic of a small molecule binding a transmembrane receptor pocket',
        '1K',
        '16:9'
      );
      checks.push({
        id: 'media_image',
        label: 'Scientific Illustration Media Model',
        status: img.imageUrl ? 'operational' : 'failed',
        latencyMs: Date.now() - t4,
        modelUsed: img.modelUsed,
        detail: `Generated real illustration via ${img.modelUsed}.`,
      });
    } catch (err) {
      checks.push({
        id: 'media_image',
        label: 'Scientific Illustration Media Model',
        status: isPaidTierOrLimitZeroError(err) ? 'configuration_required' : 'failed',
        latencyMs: Date.now() - t4,
        modelUsed: null,
        detail: formatGeminiError(err, 'gemini-3.1-flash-lite-image'),
      });
    }
  }

  // 5. Scientific Databases Live Probe
  const databases = await checkLiveDatabaseHealth(true);
  const liveOkCount = databases.filter((d) => d.status === 'ok').length;
  const okAll = checks.every((c) => c.status === 'operational' || c.status === 'partial');
  recordTestRunStatus(
    okAll && liveOkCount > 0,
    `AI Self-Test: ${checks.filter((c) => c.status === 'operational' || c.status === 'partial').length}/${checks.length} AI probes healthy; ${liveOkCount}/${databases.length} DBs online.`
  );

  res.json({
    ok: okAll,
    ranAt: new Date().toISOString(),
    totalDurationMs: Date.now() - startedAll,
    checks,
    databases,
    health: getAiProviderHealth(),
  });
});

app.post('/api/diagnostics/check', async (req, res) => {
  try {
    const force = req.body?.force === true || req.query.force === '1';
    const databaseOk = pingDatabase();
    const databases = await checkLiveDatabaseHealth(force);
    const liveOkCount = databases.filter((d) => d.status === 'ok').length;
    const summary = `Self-check verified DB (${databaseOk ? 'OK' : 'FAIL'}) and ${liveOkCount}/${databases.length} scientific databases.`;
    recordTestRunStatus(databaseOk && liveOkCount > 0, summary);
    res.json({
      ok: databaseOk,
      databaseOk,
      pdfUnicodeFontsAvailable: fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'),
      databases,
      diagnostics: getDiagnosticsSnapshot(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Diagnostics self-check failed';
    recordHttpError('POST', '/api/diagnostics/check', 500, msg);
    res.status(500).json({ error: msg });
  }
});

app.post('/api/diagnostics/client-error', clientTelemetryLimiter, (req, res) => {
  const source =
    typeof req.body?.source === 'string' && req.body.source.trim()
      ? req.body.source.trim().slice(0, 120)
      : 'client';
  const message =
    typeof req.body?.message === 'string' && req.body.message.trim()
      ? req.body.message.trim().slice(0, 500)
      : 'Unknown client error';
  const url = typeof req.body?.url === 'string' ? req.body.url.slice(0, 200) : undefined;
  recordClientErrorEvent({ source, message, url });
  res.json({ ok: true });
});

app.get('/api/databases/status', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const existing = listDbTelemetry();
    if (!force && existing.length >= 6) {
      res.json({ databases: existing });
      return;
    }
    const databases = await checkLiveDatabaseHealth(force);
    res.json({ databases });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Status check failed' });
  }
});

app.get('/api/dashboard', async (req, res) => {
  try {
    const userId = req.user?.id ?? null;
    const projects = listProjects(userId);
    const reports = listReports(undefined, userId);
    const monitors = listMonitors(userId);
    const alerts = listMonitorAlerts(20, userId);
    const runs = listMonitorRuns(15, userId);
    const databases = listDbTelemetry();
    const academicPacks = listAcademicPacks(userId);

    const recentPublications = projects
      .flatMap((p) => p.data.evidenceComparison.studies.slice(0, 3))
      .slice(0, 8);

    res.json({
      stats: {
        projectCount: projects.length,
        reportCount: reports.length,
        monitorCount: monitors.length,
        unreadAlertsCount: alerts.filter((a) => !a.isRead).length,
        academicPackCount: academicPacks.length,
      },
      recentProjects: projects.slice(0, 6),
      recentReports: reports.slice(0, 5),
      recentAlerts: alerts.slice(0, 6),
      recentRuns: runs.slice(0, 6),
      recentPublications,
      databases,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Dashboard load failed' });
  }
});

// --- Auth & User Preferences ---
app.post('/api/auth/register', authRateLimiter, (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const displayName =
    typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const role: UserProfile['role'] =
    req.body?.role === 'clinician' || req.body?.role === 'educator'
      ? req.body.role
      : 'researcher';

  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }
  if (!displayName || displayName.length < 2) {
    res.status(400).json({ error: 'Please provide a display name (at least 2 characters).' });
    return;
  }

  if (getUserByEmail(email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();
  const user: UserProfile = {
    id: `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    email,
    displayName,
    role,
    createdAt: now,
  };
  createUser({ ...user, passwordHash: hash, passwordSalt: salt });
  const prefs = saveUserPreferences(user.id, DEFAULT_USER_PREFERENCES);
  const session = generateSessionToken();
  saveSession(session.tokenHash, user.id, session.expiresAt);

  emitUserNotification({
    userId: user.id,
    category: 'security_alerts',
    severity: 'important',
    channelId: 'security_alerts',
    title: 'Welcome to Apotheca Connect & Account Created',
    body: `Your Apotheca Intelligence account (${user.email}) is active. Security alerts are enabled automatically.`,
    sourceLabel: 'Account Security',
    deepLink: { type: 'settings', section: 'account' },
  });

  res.status(201).json({
    token: session.rawToken,
    user,
    preferences: prefs,
  });
});

app.post('/api/auth/login', authRateLimiter, (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!isValidEmail(email) || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const stored = getUserByEmail(email);
  if (!stored || !verifyPassword(password, stored.passwordHash, stored.passwordSalt)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const session = generateSessionToken();
  saveSession(session.tokenHash, stored.id, session.expiresAt);
  const preferences = getUserPreferences(stored.id);

  emitUserNotification({
    userId: stored.id,
    category: 'security_alerts',
    severity: 'important',
    channelId: 'security_alerts',
    title: 'New Sign-In to Apotheca Intelligence',
    body: `Signed in as ${stored.displayName} (${stored.email}) at ${new Date().toLocaleTimeString()}.`,
    sourceLabel: 'Account Security',
    deepLink: { type: 'settings', section: 'account' },
  });

  res.json({
    token: session.rawToken,
    user: {
      id: stored.id,
      email: stored.email,
      displayName: stored.displayName,
      role: stored.role,
      createdAt: stored.createdAt,
    },
    preferences,
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (req.sessionTokenHash) {
    deleteSession(req.sessionTokenHash);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  if (!req.user) {
    res.json({ user: null, preferences: DEFAULT_USER_PREFERENCES });
    return;
  }
  res.json({
    user: req.user,
    preferences: getUserPreferences(req.user.id),
  });
});

const ALLOWED_WRITING_STYLES: ReadonlySet<HumanizerStyle> = new Set([
  'Academic Research',
  'Professional Scientific',
  'University Student',
  'Clinical Research',
  'Simple Educational',
  'Formal Technical',
]);

app.put('/api/preferences', requireAuthMiddleware, (req, res) => {
  const user = req.user!;
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const cleanPrefs: Record<string, unknown> = {};

  if (
    body.defaultMode === 'research' ||
    body.defaultMode === 'academic' ||
    body.defaultMode === 'discovery'
  ) {
    cleanPrefs.defaultMode = body.defaultMode;
  }
  if (body.defaultModelMode !== undefined) {
    cleanPrefs.defaultModelMode = sanitizeModelMode(body.defaultModelMode);
  }
  if (body.defaultCitationStyle === 'Vancouver' || body.defaultCitationStyle === 'APA') {
    cleanPrefs.defaultCitationStyle = body.defaultCitationStyle;
  }
  if (typeof body.defaultLanguage === 'string' && body.defaultLanguage.trim()) {
    cleanPrefs.defaultLanguage = body.defaultLanguage.trim().slice(0, 40);
  }
  if (typeof body.darkMode === 'boolean') cleanPrefs.darkMode = body.darkMode;
  if (typeof body.humanizerEnabled === 'boolean') {
    cleanPrefs.humanizerEnabled = body.humanizerEnabled;
  }
  if (
    typeof body.preferredWritingStyle === 'string' &&
    ALLOWED_WRITING_STYLES.has(body.preferredWritingStyle as HumanizerStyle)
  ) {
    cleanPrefs.preferredWritingStyle = body.preferredWritingStyle;
  }
  if (typeof body.autoScientificVerification === 'boolean') {
    cleanPrefs.autoScientificVerification = body.autoScientificVerification;
  }
  if (typeof body.autoReferenceVerification === 'boolean') {
    cleanPrefs.autoReferenceVerification = body.autoReferenceVerification;
  }
  if (typeof body.showOriginalVsRevised === 'boolean') {
    cleanPrefs.showOriginalVsRevised = body.showOriginalVsRevised;
  }

  const updated = saveUserPreferences(user.id, cleanPrefs);
  emitUserNotification({
    userId: user.id,
    category: 'security_alerts',
    severity: 'info',
    channelId: 'security_alerts',
    title: 'Workspace Preferences Updated',
    body: 'Default model mode, citation style, or Humanizer settings were saved to your profile.',
    sourceLabel: 'Account Settings',
    deepLink: { type: 'settings', section: 'preferences' },
  });
  res.json({ preferences: updated });
});

// --- Projects & Research Pipelines ---
app.get('/api/projects', (req, res) => {
  res.json({ projects: listProjects(req.user?.id ?? null) });
});

app.get('/api/projects/:id', (req, res) => {
  const project = getProject(req.params.id, req.user?.id ?? null);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const snapshots = listProjectSnapshots(project.id);
  res.json({ project, snapshots });
});

app.delete('/api/projects/:id', (req, res) => {
  const deleted = deleteProject(req.params.id, req.user?.id ?? null);
  if (!deleted) {
    res.status(404).json({ error: 'Project not found or unauthorized.' });
    return;
  }
  res.json({ ok: true });
});

interface ResearchJobRecord {
  id: string;
  userId: string | null;
  query: string;
  modelMode: GeminiModelMode;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  progress: ResearchProgressEvent;
  project?: ResearchProject;
  snapshots?: ProjectSnapshot[];
  error?: string;
  httpStatus?: number;
  createdAt: number;
  updatedAt: number;
  lastPolledAt: number;
  abortController: AbortController;
  detachTimer?: ReturnType<typeof setTimeout>;
  listeners: Set<(payload: Record<string, unknown>) => void>;
}

const activeResearchJobs = new Map<string, ResearchJobRecord>();

function pruneResearchJobs(): void {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of activeResearchJobs.entries()) {
    if (job.status !== 'running' && job.updatedAt < cutoff) {
      if (job.detachTimer) clearTimeout(job.detachTimer);
      activeResearchJobs.delete(id);
    }
  }
  while (activeResearchJobs.size > 40) {
    const oldestKey = activeResearchJobs.keys().next().value;
    if (!oldestKey) break;
    const oldJob = activeResearchJobs.get(oldestKey);
    if (oldJob?.detachTimer) clearTimeout(oldJob.detachTimer);
    activeResearchJobs.delete(oldestKey);
  }
}

function buildUnifiedResearchProject(
  query: string,
  result: Awaited<ReturnType<typeof executeUnifiedResearch>>,
  userId: string | null
): { project: ResearchProject; snapshots: ProjectSnapshot[] } {
  const now = new Date().toISOString();
  const project: ResearchProject = {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title:
      result.medication && result.medication.toLowerCase() !== 'none'
        ? `${result.medication} — ${result.disease}`
        : query.slice(0, 80),
    query,
    medication: result.medication,
    disease: result.disease,
    drugClass: result.drugClass,
    createdAt: now,
    updatedAt: now,
    lastVerifiedAt: now,
    version: 1,
    data: result.data,
  };

  saveProject(project, 'Initial research synthesis created.', userId);
  emitUserNotification({
    userId,
    category: 'ai_activity',
    severity: 'info',
    channelId: 'ai_tasks',
    title: `Research Complete: ${project.title}`,
    body: `Verified ${project.data.evidenceComparison.studies.length} studies and ${project.data.regulatoryAndSafety.clinicalTrials.length} clinical trials.`,
    sourceLabel: 'Research Pipeline',
    deepLink: { type: 'project', projectId: project.id },
    dedupeKey: `proj_done_${project.id}`,
  });

  return {
    project,
    snapshots: listProjectSnapshots(project.id),
  };
}

function startBackgroundResearchJob(
  query: string,
  modelMode: GeminiModelMode,
  userId: string | null
): ResearchJobRecord {
  pruneResearchJobs();
  const nowMs = Date.now();
  const id = `rjob_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
  const job: ResearchJobRecord = {
    id,
    userId,
    query,
    modelMode,
    status: 'running',
    progress: {
      stage: 'planning',
      label: 'Initializing Scientific Pipeline',
      detail: 'Preparing unified multi-database research execution...',
      progressPercent: 5,
      timestamp: new Date().toISOString(),
    },
    createdAt: nowMs,
    updatedAt: nowMs,
    lastPolledAt: nowMs,
    abortController: new AbortController(),
    listeners: new Set(),
  };
  activeResearchJobs.set(id, job);

  const notifyListeners = (payload: Record<string, unknown>) => {
    for (const listener of job.listeners) {
      try {
        listener(payload);
      } catch {
        // ignore closed listener
      }
    }
  };

  void executeUnifiedResearch(
    query,
    modelMode,
    (event) => {
      job.progress = event;
      job.updatedAt = Date.now();
      notifyListeners({ type: 'progress', event });
    },
    job.abortController.signal
  )
    .then((result) => {
      const { project, snapshots } = buildUnifiedResearchProject(query, result, userId);
      job.status = 'completed';
      job.project = project;
      job.snapshots = snapshots;
      job.updatedAt = Date.now();
      if (job.detachTimer) {
        clearTimeout(job.detachTimer);
        job.detachTimer = undefined;
      }
      notifyListeners({ type: 'complete', project, snapshots });
    })
    .catch((err) => {
      const cancelled = isAbortError(err) || job.abortController.signal.aborted;
      const errMsg = formatGeminiError(err, modelMode);
      job.status = cancelled ? 'cancelled' : 'failed';
      job.error = errMsg;
      job.httpStatus = geminiHttpStatus(err);
      job.updatedAt = Date.now();
      if (job.detachTimer) {
        clearTimeout(job.detachTimer);
        job.detachTimer = undefined;
      }
      notifyListeners({ type: 'error', error: errMsg });
    });

  return job;
}

app.post('/api/research/jobs', researchRateLimiter, (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  if (!query || query.length < 3 || query.length > 2000) {
    res.status(400).json({ error: 'Please enter a pharmaceutical or clinical research query (3–2000 characters).' });
    return;
  }
  if (process.env.NETLIFY === '1') {
    res.json({ serverlessMode: true });
    return;
  }
  const job = startBackgroundResearchJob(query, modelMode, req.user?.id ?? null);
  res.status(202).json({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
  });
});

app.get('/api/research/jobs/:jobId', (req, res) => {
  const job = activeResearchJobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Research job not found or expired.' });
    return;
  }
  const userId = req.user?.id ?? null;
  if (job.userId && job.userId !== userId) {
    res.status(403).json({ error: 'Unauthorized access to research job.' });
    return;
  }
  if (job.detachTimer) {
    clearTimeout(job.detachTimer);
    job.detachTimer = undefined;
  }
  job.lastPolledAt = Date.now();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    project: job.project,
    snapshots: job.snapshots,
    error: job.error,
    httpStatus: job.httpStatus,
  });
});

app.post('/api/research/jobs/:jobId/cancel', (req, res) => {
  const job = activeResearchJobs.get(req.params.jobId);
  if (!job) {
    res.json({ ok: true });
    return;
  }
  const userId = req.user?.id ?? null;
  if (job.userId && job.userId !== userId) {
    res.status(403).json({ error: 'Unauthorized access to research job.' });
    return;
  }
  if (job.detachTimer) {
    clearTimeout(job.detachTimer);
    job.detachTimer = undefined;
  }
  if (job.status === 'running') {
    job.abortController.abort();
  }
  res.json({ ok: true });
});

app.post('/api/research/stream', researchRateLimiter, async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  if (!query || query.length < 3 || query.length > 2000) {
    res.status(400).json({ error: 'Please enter a pharmaceutical or clinical research query (3–2000 characters).' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  if (!res.writableEnded) {
    res.write(': stream-open\n\n');
  }

  const sendEvent = (payload: Record<string, unknown>) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 4_000);

  if (process.env.NETLIFY === '1') {
    const abortController = new AbortController();
    res.on('close', () => {
      clearInterval(heartbeat);
      if (!res.writableFinished) {
        abortController.abort();
      }
    });
    try {
      const result = await executeUnifiedResearch(
        query,
        modelMode,
        (event) => sendEvent({ type: 'progress', event }),
        abortController.signal
      );
      const { project, snapshots } = buildUnifiedResearchProject(query, result, req.user?.id ?? null);
      sendEvent({ type: 'complete', project, snapshots });
    } catch (err) {
      sendEvent({ type: 'error', error: formatGeminiError(err, modelMode) });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
    return;
  }

  const job = startBackgroundResearchJob(query, modelMode, req.user?.id ?? null);
  sendEvent({ type: 'job', jobId: job.id });
  sendEvent({ type: 'progress', event: job.progress });

  const cleanupListener = (listener: (payload: Record<string, unknown>) => void) => {
    job.listeners.delete(listener);
    clearInterval(heartbeat);
  };

  const onJobEvent = (payload: Record<string, unknown>) => {
    sendEvent(payload);
    if (payload.type === 'complete' || payload.type === 'error') {
      cleanupListener(onJobEvent);
      if (!res.writableEnded) {
        res.end();
      }
    }
  };

  job.listeners.add(onJobEvent);

  res.on('close', () => {
    cleanupListener(onJobEvent);
    if (!res.writableFinished && job.status === 'running') {
      // Allow a 15s grace window so mobile/proxy SSE drops can resume via GET /api/research/jobs/:jobId
      const pollBaseline = job.lastPolledAt;
      if (job.detachTimer) clearTimeout(job.detachTimer);
      job.detachTimer = setTimeout(() => {
        if (job.status === 'running' && job.lastPolledAt === pollBaseline && job.listeners.size === 0) {
          job.abortController.abort();
        }
      }, 15_000);
    }
  });
});

app.post('/api/research/run', researchRateLimiter, async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  if (!query || query.length < 3 || query.length > 2000) {
    res.status(400).json({ error: 'Please enter a pharmaceutical or clinical research query (3–2000 characters).' });
    return;
  }

  try {
    const result = await executeUnifiedResearch(query, modelMode);
    const { project, snapshots } = buildUnifiedResearchProject(query, result, req.user?.id ?? null);
    res.json({ project, snapshots });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/projects/:id/refresh', researchRateLimiter, async (req, res) => {
  const existing = getProject(req.params.id, req.user?.id ?? null);
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  try {
    const fresh = await executeUnifiedResearch(existing.query, modelMode);
    const prevPmids = new Set(existing.data.evidenceComparison.studies.map((s) => s.pmid));
    const newPmids = fresh.data.evidenceComparison.studies.filter((s) => !prevPmids.has(s.pmid));
    const prevTrials = new Set(
      existing.data.regulatoryAndSafety.clinicalTrials.map((t) => t.nctId)
    );
    const newTrials = fresh.data.regulatoryAndSafety.clinicalTrials.filter(
      (t) => !prevTrials.has(t.nctId)
    );
    const prevRecalls = new Set(
      existing.data.regulatoryAndSafety.fdaRecalls.map((r) => r.recallNumber)
    );
    const newRecalls = fresh.data.regulatoryAndSafety.fdaRecalls.filter(
      (r) => !prevRecalls.has(r.recallNumber)
    );

    const diffParts: string[] = [];
    if (newPmids.length > 0) {
      diffParts.push(
        `${newPmids.length} new peer-reviewed studies (${newPmids.map((s) => `PMID:${s.pmid}`).join(', ')})`
      );
    }
    if (newTrials.length > 0) {
      diffParts.push(`${newTrials.length} updated/new ClinicalTrials.gov records`);
    }
    if (newRecalls.length > 0) {
      diffParts.push(`${newRecalls.length} new FDA recall/enforcement entries`);
    }
    const diffSummary =
      diffParts.length > 0
        ? `Changes detected since v${existing.version}: ${diffParts.join('; ')}.`
        : `Re-verified against live scientific databases (v${existing.version + 1}): no newly indexed PMIDs, trials, or recalls detected since ${new Date(
            existing.lastVerifiedAt
          ).toLocaleDateString()}.`;

    const now = new Date().toISOString();
    const updated: ResearchProject = {
      ...existing,
      medication: fresh.medication,
      disease: fresh.disease,
      drugClass: fresh.drugClass,
      updatedAt: now,
      lastVerifiedAt: now,
      version: existing.version + 1,
      data: fresh.data,
    };

    saveProject(updated, diffSummary, req.user?.id ?? null);
    emitUserNotification({
      userId: req.user?.id ?? null,
      category: 'scientific_updates',
      severity: diffParts.length > 0 ? 'important' : 'info',
      channelId: 'research_alerts',
      title: `Dossier Re-Verified (v${updated.version}): ${updated.title}`,
      body: diffSummary,
      sourceLabel: 'Evidence Verification',
      deepLink: { type: 'project', projectId: updated.id },
    });
    res.json({
      project: updated,
      snapshots: listProjectSnapshots(updated.id),
      diffSummary,
    });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

// --- Evidence Comparison & Verification ---
app.post('/api/evidence/compare', researchRateLimiter, async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const pmidsRaw = Array.isArray(req.body?.pmids) ? (req.body.pmids as string[]) : [];
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!query && pmidsRaw.length === 0) {
    res.status(400).json({ error: 'Provide a research query or specific PubMed IDs to compare.' });
    return;
  }

  try {
    let studies: PubMedStudy[] = [];
    const statuses: SourceStatus[] = [];
    let duplicateCount = 0;

    if (pmidsRaw.length > 0) {
      const fetched = await Promise.all(pmidsRaw.slice(0, 12).map((id) => fetchPubMedById(String(id))));
      studies = fetched.filter((s): s is NonNullable<typeof s> => s !== null);
      statuses.push({
        source: 'PubMed Direct PMID Lookup',
        status: studies.length > 0 ? 'ok' : 'unavailable',
        count: studies.length,
        checkedAt: new Date().toISOString(),
      });
    }

    if (query) {
      const litRes = await searchMultiDatabaseLiterature(query, 8);
      statuses.push(...litRes.statuses);
      duplicateCount += litRes.duplicateCount;
      const seen = new Set(studies.map((s) => s.pmid));
      for (const s of litRes.studies) {
        if (!seen.has(s.pmid)) {
          studies.push(s);
          seen.add(s.pmid);
        } else {
          duplicateCount++;
        }
      }
    }

    const comparison = await analyzeEvidenceComparison(
      query || `Comparison of PMIDs: ${pmidsRaw.join(', ')}`,
      studies,
      statuses,
      modelMode
    );
    comparison.citationIntegrity = await buildCitationIntegrityReport(
      query || `Comparison of PMIDs: ${pmidsRaw.join(', ')}`,
      studies,
      comparison,
      duplicateCount,
      modelMode
    );
    res.json({ comparison });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/evidence/verify', researchRateLimiter, async (req, res) => {
  const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : '';
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  try {
    if (projectId) {
      const project = getProject(projectId, req.user?.id ?? null);
      if (!project) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      const litRes = await searchMultiDatabaseLiterature(project.query, 8);
      const integrity = await buildCitationIntegrityReport(
        project.query,
        litRes.studies,
        project.data.evidenceComparison,
        litRes.duplicateCount,
        modelMode
      );
      project.data.evidenceComparison.citationIntegrity = integrity;
      saveProject(project, 'Citation integrity re-verified.', req.user?.id ?? null);
      res.json({ citationIntegrity: integrity });
      return;
    }

    if (!query) {
      res.status(400).json({ error: 'Provide a projectId or query to verify.' });
      return;
    }

    const litRes = await searchMultiDatabaseLiterature(query, 8);
    const comp = await analyzeEvidenceComparison(query, litRes.studies, litRes.statuses, modelMode);
    const integrity = await buildCitationIntegrityReport(
      query,
      litRes.studies,
      comp,
      litRes.duplicateCount,
      modelMode
    );
    res.json({ citationIntegrity: integrity });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

// --- Knowledge Graph ---
app.post('/api/knowledge-graph/build', researchRateLimiter, async (req, res) => {
  const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  const project = projectId ? getProject(projectId, req.user?.id ?? null) : null;
  if (!project) {
    res.status(404).json({ error: 'Select or run a research project to inspect its Knowledge Graph.' });
    return;
  }

  try {
    const studies = await searchPubMed(project.query, 6);
    const graph = await buildDrugKnowledgeGraph(
      project.medication,
      project.disease,
      project.data.regulatoryAndSafety,
      project.data.drugStructure,
      studies.studies,
      modelMode
    );
    project.data.knowledgeGraph = graph;
    saveProject(project, 'Knowledge graph updated.', req.user?.id ?? null);
    res.json({ knowledgeGraph: graph });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

// --- Medicinal Chemistry ---
app.post('/api/structure/analyze', researchRateLimiter, async (req, res) => {
  const compoundName =
    typeof req.body?.compoundName === 'string' ? req.body.compoundName.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!compoundName) {
    res.status(400).json({ error: 'Provide a medication or chemical compound name.' });
    return;
  }

  try {
    const [pubchemRes, fdaRes, pubmedRes] = await Promise.all([
      fetchPubChemCompound(compoundName),
      fetchOpenFdaData(compoundName),
      searchPubMed(`${compoundName} AND (structure-activity OR pharmacokinetics OR metabolism)`, 6),
    ]);
    const structure = await analyzeDrugStructureAndSAR(
      pubchemRes,
      fdaRes.labelHighlights,
      pubmedRes.studies,
      modelMode
    );
    res.json({
      structure,
      sourcesStatus: [pubchemRes.status, fdaRes.status, pubmedRes.status],
    });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

// --- Clinical Pharmacology Modules: Monographs, Multi-Drug Comparison, Trials, Toxicology ---
app.post('/api/drugs/monograph', researchRateLimiter, async (req, res) => {
  const drugName = typeof req.body?.drugName === 'string' ? req.body.drugName.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  if (!drugName) {
    res.status(400).json({ error: 'Provide a generic or brand medication name.' });
    return;
  }

  try {
    const monograph = await generateDrugMonograph(drugName, modelMode);
    res.json({ monograph });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/drugs/compare', researchRateLimiter, async (req, res) => {
  const rawDrugs = Array.isArray(req.body?.drugs) ? (req.body.drugs as string[]) : [];
  const cleanDrugs = rawDrugs.map((d) => String(d).trim()).filter(Boolean);
  const condition = typeof req.body?.condition === 'string' ? req.body.condition.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (cleanDrugs.length < 2) {
    res.status(400).json({ error: 'Provide at least 2 medications to compare side-by-side.' });
    return;
  }

  try {
    const comparison = await compareMultipleDrugs(cleanDrugs, condition, modelMode);
    res.json({ comparison });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/trials/search', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const maxResults = Math.max(4, Math.min(20, Number(req.body?.maxResults || 12)));
  if (!query) {
    res.status(400).json({ error: 'Enter a condition, intervention, or NCT ID to search ClinicalTrials.gov.' });
    return;
  }

  try {
    const result = await searchClinicalTrials(query, maxResults);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'ClinicalTrials.gov search failed' });
  }
});

app.post('/api/toxicology/analyze', researchRateLimiter, async (req, res) => {
  const substance = typeof req.body?.substance === 'string' ? req.body.substance.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);
  if (!substance) {
    res.status(400).json({ error: 'Provide a medication or chemical substance for toxicology analysis.' });
    return;
  }

  try {
    const profile = await analyzeToxicologyProfile(substance, modelMode);
    res.json({ profile });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

// --- Academic Mode: Study Guides, Document Analysis, Quizzes & Flashcards ---
app.get('/api/academic/packs', (req, res) => {
  res.json({ packs: listAcademicPacks(req.user?.id ?? null) });
});

app.post('/api/academic/generate', researchRateLimiter, async (req, res) => {
  const topicOrText =
    typeof req.body?.topicOrText === 'string' ? req.body.topicOrText.trim() : '';
  const isUploadedDocument = Boolean(req.body?.isUploadedDocument);
  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : null;
  const questionCount = Number(req.body?.questionCount || 5);
  const difficulty = typeof req.body?.difficulty === 'string' ? req.body.difficulty : 'PharmD / Graduate';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!topicOrText || topicOrText.length < 4) {
    res.status(400).json({ error: 'Provide a pharmacology topic or paste/upload lecture notes.' });
    return;
  }

  try {
    const pack = await generateAcademicStudyPack(
      { topicOrText, isUploadedDocument, fileName, questionCount, difficulty },
      modelMode
    );
    saveAcademicPack(pack, req.user?.id ?? null);
    res.json({ pack });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.delete('/api/academic/packs/:id', (req, res) => {
  const deleted = deleteAcademicPack(req.params.id, req.user?.id ?? null);
  if (!deleted) {
    res.status(404).json({ error: 'Academic study pack not found or unauthorized.' });
    return;
  }
  res.json({ ok: true });
});

// --- Part 17: Disease Intelligence, Target Discovery, Repurposing, Hypotheses & Humanizer AI ---
app.get('/api/discovery/saved', (req, res) => {
  const kindRaw = typeof req.query.kind === 'string' ? req.query.kind : undefined;
  const kind =
    kindRaw === 'disease' || kindRaw === 'discovery' || kindRaw === 'repurposing' || kindRaw === 'hypothesis'
      ? kindRaw
      : undefined;
  res.json({ items: listDiscoveryItems(req.user?.id ?? null, kind) });
});

app.delete('/api/discovery/saved/:id', (req, res) => {
  const deleted = deleteDiscoveryItem(req.params.id, req.user?.id ?? null);
  if (!deleted) {
    res.status(404).json({ error: 'Saved discovery item not found or unauthorized.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/disease/analyze', researchRateLimiter, async (req, res) => {
  const diseaseName = typeof req.body?.diseaseName === 'string' ? req.body.diseaseName.trim() : '';
  const category = (req.body?.category as DiseaseCategory) || 'Cancer & Oncology';
  const specializedWorkflow = (req.body?.specializedWorkflow as SpecializedResearchWorkflow) || 'general';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!diseaseName || diseaseName.length < 2) {
    res.status(400).json({ error: 'Provide a disease or biomedical condition to analyze.' });
    return;
  }

  try {
    const profile = await runDiseaseIntelligencePipeline({
      diseaseName,
      category,
      specializedWorkflow,
      modelMode,
    });
    const saved: SavedDiscoveryItem = {
      id: profile.id,
      kind: 'disease',
      title: profile.diseaseName,
      categoryOrArea: profile.category,
      confidenceLevel: profile.confidenceSummary,
      createdAt: profile.createdAt,
      payload: profile,
    };
    saveDiscoveryItem(saved, req.user?.id ?? null);
    emitUserNotification({
      userId: req.user?.id ?? null,
      category: 'ai_activity',
      severity: 'info',
      channelId: 'ai_tasks',
      title: `Disease Profile Ready: ${saved.title}`,
      body: `Completed multi-source pathophysiology and therapeutic target analysis (${saved.confidenceLevel}).`,
      sourceLabel: 'Disease Intelligence',
      deepLink: { type: 'discovery', savedId: saved.id },
      dedupeKey: `disc_${saved.id}`,
    });
    res.json({ profile, savedItem: saved });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/discovery/candidate', researchRateLimiter, async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const approach = (req.body?.approach as DiscoveryApproach) || 'Structure-Based Drug Discovery';
  const targetContext = typeof req.body?.targetContext === 'string' ? req.body.targetContext.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!query || query.length < 2) {
    res.status(400).json({ error: 'Provide a compound, scaffold, or drug candidate name.' });
    return;
  }

  try {
    const candidate = await runDrugDiscoveryPipeline({
      query,
      approach,
      targetContext,
      modelMode,
    });
    const saved: SavedDiscoveryItem = {
      id: candidate.id,
      kind: 'discovery',
      title: candidate.chemicalIdentity.name,
      categoryOrArea: candidate.approach,
      confidenceLevel: candidate.confidenceLevel,
      createdAt: candidate.createdAt,
      payload: candidate,
    };
    saveDiscoveryItem(saved, req.user?.id ?? null);
    res.json({ candidate, savedItem: saved });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/discovery/repurposing', researchRateLimiter, async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const focusType = req.body?.focusType === 'disease' ? 'disease' : 'drug';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!query || query.length < 2) {
    res.status(400).json({ error: 'Provide a medication or disease to screen repurposing opportunities.' });
    return;
  }

  try {
    const analysis = await runDrugRepurposingPipeline({ query, focusType, modelMode });
    const topConf = analysis.opportunities[0]?.confidenceLevel ?? 'Insufficient evidence';
    const saved: SavedDiscoveryItem = {
      id: analysis.id,
      kind: 'repurposing',
      title: `Repurposing: ${analysis.query}`,
      categoryOrArea: focusType === 'drug' ? 'Drug-Centric Repurposing' : 'Disease-Centric Repurposing',
      confidenceLevel: topConf,
      createdAt: analysis.createdAt,
      payload: analysis,
    };
    saveDiscoveryItem(saved, req.user?.id ?? null);
    res.json({ analysis, savedItem: saved });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/hypothesis/generate', researchRateLimiter, async (req, res) => {
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!topic || topic.length < 3) {
    res.status(400).json({ error: 'Enter a disease, molecular target, or therapeutic hypothesis topic.' });
    return;
  }

  try {
    const result = await runHypothesisGeneratorPipeline({ topic, modelMode });
    const topConf = result.hypotheses[0]?.evidenceQuality ?? 'Low confidence';
    const saved: SavedDiscoveryItem = {
      id: result.id,
      kind: 'hypothesis',
      title: `Hypotheses: ${result.topic}`,
      categoryOrArea: 'Unverified Research Hypotheses',
      confidenceLevel: topConf,
      createdAt: result.createdAt,
      payload: result,
    };
    saveDiscoveryItem(saved, req.user?.id ?? null);
    res.json({ result, savedItem: saved });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.post('/api/humanizer/rewrite', researchRateLimiter, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const style = (req.body?.style as HumanizerStyle) || 'Academic Research';
  const action = (req.body?.action as HumanizerAction) || 'humanize_document';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!text || text.length < 10 || text.length > 60000) {
    res.status(400).json({ error: 'Provide scientific text (10–60,000 characters) to refine.' });
    return;
  }

  try {
    const result = await runHumanizerPipeline({ text, style, action, modelMode });
    res.json({ result });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.get('/api/humanizer/sessions', (req, res) => {
  const userId = req.user?.id ?? null;
  res.json({ sessions: listRevisionSessions(userId) });
});

app.get('/api/humanizer/sessions/:id', (req, res) => {
  const session = getRevisionSession(req.params.id, req.user?.id ?? null);
  if (!session) {
    res.status(404).json({ error: 'Revision session not found or unauthorized.' });
    return;
  }
  res.json({ session });
});

app.put('/api/humanizer/sessions/:id', (req, res) => {
  const id = req.params.id;
  if (!/^[a-zA-Z0-9._-]{4,80}$/.test(id)) {
    res.status(400).json({ error: 'Invalid revision session identifier.' });
    return;
  }

  const rawSession = req.body?.session as RevisionSession | undefined;
  if (
    !rawSession ||
    rawSession.id !== id ||
    !Array.isArray(rawSession.paragraphs) ||
    rawSession.paragraphs.length === 0
  ) {
    res.status(400).json({ error: 'Valid revision session payload with paragraphs is required.' });
    return;
  }

  for (const p of rawSession.paragraphs) {
    if (
      !p ||
      typeof p.id !== 'string' ||
      !p.id.trim() ||
      typeof p.originalText !== 'string' ||
      typeof p.revisedText !== 'string' ||
      (p.decision !== 'PENDING' &&
        p.decision !== 'REVISION_ACCEPTED' &&
        p.decision !== 'REVISION_REJECTED')
    ) {
      res.status(400).json({ error: 'Malformed paragraph entry or invalid decision state.' });
      return;
    }
  }

  try {
    const normalized = normalizeRevisionSession({
      ...rawSession,
      updatedAt: new Date().toISOString(),
    });
    const saved = saveRevisionSession(normalized, req.user?.id ?? null);
    res.json({ ok: true, session: saved, savedAt: saved.updatedAt });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save revision session.';
    const status = /Unauthorized/i.test(msg) ? 403 : 500;
    res.status(status).json({ error: msg });
  }
});

app.delete('/api/humanizer/sessions/:id', (req, res) => {
  const deleted = deleteRevisionSession(req.params.id, req.user?.id ?? null);
  if (!deleted) {
    res.status(404).json({ error: 'Revision session not found or unauthorized.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/humanizer/export', async (req, res) => {
  const title =
    typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 140)
      : 'Final Revised Scientific Manuscript';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const styleLabel =
    typeof req.body?.style === 'string' && req.body.style.trim()
      ? req.body.style.trim()
      : 'Academic Research';
  const format = String(req.body?.format || 'docx').toLowerCase();
  const acceptedCount = Number(req.body?.acceptedCount ?? 0);
  const rejectedCount = Number(req.body?.rejectedCount ?? 0);

  if (!text || text.length > 100000) {
    res.status(400).json({ error: 'Manuscript text is required for export (max 100,000 characters).' });
    return;
  }

  const safeBase =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'revised_manuscript';

  const nowIso = new Date().toISOString();
  const syntheticReport: GeneratedReport = {
    id: `hum_export_${Date.now()}`,
    projectId: '',
    title,
    subtitle: `Final Assembled Manuscript · ${styleLabel} (${acceptedCount} accepted, ${rejectedCount} original retained)`,
    config: {
      style: 'Detailed pharmaceutical report',
      length: 'Standard',
      depth: 'Graduate / PharmD',
      citationStyle: 'Vancouver',
      language: 'English',
      modelMode: DEFAULT_GEMINI_MODEL,
    },
    createdAt: nowIso,
    lastVerifiedAt: nowIso,
    keywords: ['Scientific Manuscript', styleLabel, 'Revision Review'],
    sections: {
      titlePage: {
        title,
        subtitle: `Assembled via Apotheca Intelligence Humanizer AI · Style: ${styleLabel}`,
        subjectCompound: title,
        drugClass: 'Manuscript Revision Export',
        dateGenerated: nowIso,
        lastVerificationDate: nowIso,
        citationStandard: 'Vancouver',
      },
      abstract: `Final assembled scientific manuscript following paragraph-by-paragraph editorial review (${acceptedCount} revisions accepted, ${rejectedCount} original paragraphs retained).`,
      keywords: ['Manuscript Revision', styleLabel],
      researchQuestion: title,
      introduction: '',
      background: '',
      researchMethodology: '',
      scientificEvidence: '',
      detailedFindings: text,
      evidenceComparison: '',
      pharmaceuticalAndClinicalImplications: '',
      limitations: '',
      researchGaps: '',
      discussion: '',
      conclusion: '',
      establishedFacts: [],
      preliminaryFindings: [],
      references: [],
    },
    evidenceTable: [],
    analoguesTable: [],
  };

  const started = Date.now();
  try {
    if (format === 'md' || format === 'markdown') {
      const md = `# ${title}\n\n${text}\n`;
      recordExportEvent({ format: 'md', durationMs: Date.now() - started, success: true });
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.md"`);
      res.send(md);
      return;
    }

    if (format === 'html') {
      const html = exportReportToHtml(syntheticReport);
      recordExportEvent({ format: 'html', durationMs: Date.now() - started, success: true });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.html"`);
      res.send(html);
      return;
    }

    if (format === 'pdf') {
      const pdfBuf = await exportReportToPdf(syntheticReport);
      recordExportEvent({ format: 'pdf', durationMs: Date.now() - started, success: true });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.pdf"`);
      res.send(pdfBuf);
      return;
    }

    const docxBuf = await exportReportToDocx(syntheticReport);
    recordExportEvent({ format: 'docx', durationMs: Date.now() - started, success: true });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.docx"`);
    res.send(docxBuf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Manuscript export failed';
    recordExportEvent({ format, durationMs: Date.now() - started, success: false, error: msg });
    res.status(500).json({ error: msg });
  }
});

// --- Monitoring endpoints ---
app.get('/api/monitors', (req, res) => {
  const userId = req.user?.id ?? null;
  res.json({
    monitors: listMonitors(userId),
    alerts: listMonitorAlerts(100, userId),
    runs: listMonitorRuns(40, userId),
  });
});

app.post('/api/monitors', async (req, res) => {
  const userId = req.user?.id ?? null;
  const targetName =
    typeof req.body?.targetName === 'string' ? req.body.targetName.trim() : '';
  const targetType = (req.body?.targetType as MonitorTargetType) || 'medication';
  const query =
    typeof req.body?.query === 'string' && req.body.query.trim()
      ? req.body.query.trim()
      : targetName;
  const frequency = (req.body?.frequency as MonitorFrequency) || 'weekly';
  const runImmediately = req.body?.runImmediately !== false;

  if (!targetName || targetName.length > 240) {
    res.status(400).json({ error: 'Monitor target name is required (max 240 characters).' });
    return;
  }

  const now = new Date();
  const monitor: ResearchMonitor = {
    id: `mon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    targetName,
    targetType,
    query: query.slice(0, 500),
    frequency,
    enabled: true,
    createdAt: now.toISOString(),
    lastCheckedAt: null,
    lastSuccessfulUpdateAt: null,
    nextRunAt: computeNextRunAt(frequency, now),
    lastStatus: 'never_run',
    lastError: null,
  };

  createMonitor(monitor, undefined, userId);

  if (runImmediately) {
    try {
      const checkRes = await runMonitorCheck(monitor.id, userId, false);
      res.json({
        monitor: checkRes.monitor,
        runLog: checkRes.runLog,
        newAlertsCount: checkRes.newAlertsCount,
      });
      return;
    } catch (err) {
      res.status(200).json({
        monitor,
        error: err instanceof Error ? err.message : 'Initial check failed',
      });
      return;
    }
  }

  res.json({ monitor });
});

app.patch('/api/monitors/:id', (req, res) => {
  const userId = req.user?.id ?? null;
  const id = req.params.id;
  const updates: { enabled?: boolean; frequency?: MonitorFrequency; nextRunAt?: string } = {};
  if (typeof req.body?.enabled === 'boolean') updates.enabled = req.body.enabled;
  if (
    req.body?.frequency === 'daily' ||
    req.body?.frequency === 'weekly' ||
    req.body?.frequency === 'monthly'
  ) {
    updates.frequency = req.body.frequency;
    updates.nextRunAt = computeNextRunAt(req.body.frequency);
  }
  const ok = updateMonitorState(id, updates, userId);
  if (!ok) {
    res.status(404).json({ error: 'Monitor not found or unauthorized.' });
    return;
  }
  res.json({ monitors: listMonitors(userId) });
});

app.post('/api/monitors/:id/run', async (req, res) => {
  const userId = req.user?.id ?? null;
  try {
    const result = await runMonitorCheck(req.params.id, userId, false);
    res.json({
      ...result,
      monitors: listMonitors(userId),
      alerts: listMonitorAlerts(100, userId),
      runs: listMonitorRuns(40, userId),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Monitor run failed';
    if (/not found/i.test(msg)) {
      res.status(404).json({ error: 'Monitor not found or unauthorized.' });
      return;
    }
    res.status(500).json({ error: msg });
  }
});

app.delete('/api/monitors/:id', (req, res) => {
  const deleted = deleteMonitor(req.params.id, req.user?.id ?? null);
  if (!deleted) {
    res.status(404).json({ error: 'Monitor not found or unauthorized.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/alerts/read', (req, res) => {
  const userId = req.user?.id ?? null;
  const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId : 'all';
  const ok = markAlertRead(alertId, userId);
  if (!ok) {
    res.status(404).json({ error: 'Alert not found or unauthorized.' });
    return;
  }
  res.json({ alerts: listMonitorAlerts(100, userId) });
});

// --- Reports, Critic QA, Sharing & Multi-Format Export ---
app.get('/api/reports', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  res.json({ reports: listReports(projectId, req.user?.id ?? null) });
});

app.post('/api/reports/generate', researchRateLimiter, async (req, res) => {
  const userId = req.user?.id ?? null;
  const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : '';
  const project = getProject(projectId, userId);
  if (!project) {
    res.status(404).json({ error: 'Research project not found.' });
    return;
  }

  const config: ReportConfig = {
    style: req.body?.config?.style || 'Detailed pharmaceutical report',
    length: req.body?.config?.length || 'Standard',
    depth: req.body?.config?.depth || 'Graduate / PharmD',
    citationStyle: req.body?.config?.citationStyle === 'APA' ? 'APA' : 'Vancouver',
    language: req.body?.config?.language || 'English',
    modelMode: sanitizeModelMode(req.body?.config?.modelMode),
  };

  const moleculeSnapshotDataUrl =
    typeof req.body?.moleculeSnapshotDataUrl === 'string'
      ? req.body.moleculeSnapshotDataUrl
      : null;

  try {
    const report = await generateAcademicReport(project, config, moleculeSnapshotDataUrl);
    report.knowledgeGraph = project.data.knowledgeGraph;
    report.criticAudit =
      project.data.criticAudit ??
      (await runAiResearchCritic(
        project.query,
        project.medication,
        report.sections.abstract,
        project.data.evidenceComparison,
        project.data.drugStructure,
        project.data.regulatoryAndSafety,
        config.modelMode
      ));
    saveReport(report, userId);
    emitUserNotification({
      userId,
      category: 'ai_activity',
      severity: 'info',
      channelId: 'ai_tasks',
      title: `Academic Report Generated: ${report.title}`,
      body: `${report.config.style} (${report.sections.references.length} verified references) is ready to inspect or export.`,
      sourceLabel: 'Report Studio',
      deepLink: { type: 'report', reportId: report.id },
      dedupeKey: `rep_${report.id}`,
    });
    res.json({ report });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, config.modelMode) });
  }
});

app.post('/api/reports/generate-discovery', researchRateLimiter, async (req, res) => {
  const userId = req.user?.id ?? null;
  const savedId = typeof req.body?.savedDiscoveryId === 'string' ? req.body.savedDiscoveryId : '';
  const rawPayload = req.body?.sourcePayload as Record<string, unknown> | undefined;
  const sourceKind =
    req.body?.sourceKind === 'discovery' ||
    req.body?.sourceKind === 'repurposing' ||
    req.body?.sourceKind === 'hypothesis'
      ? req.body.sourceKind
      : 'disease';

  const savedItem = savedId ? getDiscoveryItem(savedId, userId) : null;
  if (savedId && !savedItem) {
    res.status(404).json({ error: 'Saved discovery dossier not found or unauthorized.' });
    return;
  }

  const payloadToUse = savedItem ? (savedItem.payload as unknown as Record<string, unknown>) : rawPayload;
  const titleToUse =
    typeof req.body?.reportTitle === 'string' && req.body.reportTitle.trim()
      ? req.body.reportTitle.trim()
      : savedItem?.title || 'Therapeutic Discovery Dossier';

  if (!payloadToUse) {
    res.status(400).json({ error: 'Provide a saved discovery dossier ID or source payload.' });
    return;
  }

  const userPrefs = req.user ? getUserPreferences(req.user.id) : DEFAULT_USER_PREFERENCES;
  const config: ReportConfig & { applyHumanizer?: boolean; writingStyle?: HumanizerStyle } = {
    style: req.body?.config?.style || 'Detailed pharmaceutical report',
    length: req.body?.config?.length || 'Standard',
    depth: req.body?.config?.depth || 'Graduate / PharmD',
    citationStyle:
      req.body?.config?.citationStyle === 'APA'
        ? 'APA'
        : req.body?.config?.citationStyle === 'Vancouver'
          ? 'Vancouver'
          : userPrefs.defaultCitationStyle,
    language: req.body?.config?.language || userPrefs.defaultLanguage || 'English',
    modelMode: sanitizeModelMode(req.body?.config?.modelMode ?? userPrefs.defaultModelMode),
    applyHumanizer:
      typeof req.body?.config?.applyHumanizer === 'boolean'
        ? req.body.config.applyHumanizer
        : userPrefs.humanizerEnabled,
    writingStyle:
      (req.body?.config?.writingStyle as HumanizerStyle) || userPrefs.preferredWritingStyle,
  };

  try {
    const report = await generateUnifiedDiscoveryReport({
      sourceKind: savedItem ? savedItem.kind : sourceKind,
      sourcePayload: payloadToUse,
      reportTitle: titleToUse,
      config,
    });
    saveReport(report, userId);
    emitUserNotification({
      userId,
      category: 'ai_activity',
      severity: 'info',
      channelId: 'ai_tasks',
      title: `Discovery Report Ready: ${report.title}`,
      body: `${report.config.style} is ready for export in PDF, DOCX, XLSX, Markdown, or HTML.`,
      sourceLabel: 'Discovery Report Studio',
      deepLink: { type: 'report', reportId: report.id },
      dedupeKey: `rep_${report.id}`,
    });
    res.json({ report });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, config.modelMode) });
  }
});

app.post('/api/reports/:id/share', (req, res) => {
  const userId = req.user?.id ?? null;
  const report = getReport(req.params.id, userId);
  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  const shareToken = crypto.randomBytes(12).toString('hex');
  const link = createShareableReportLink(shareToken, report.id, userId);
  res.json({ shareToken: link.shareToken, createdAt: link.createdAt });
});

app.get('/api/shared/:token', (req, res) => {
  const report = getSharedReportByToken(req.params.token);
  if (!report) {
    res.status(404).json({ error: 'Shared report link is invalid or no longer exists.' });
    return;
  }
  res.json({ report });
});

app.get('/api/reports/:id/export', async (req, res) => {
  const userId = req.user?.id ?? null;
  const shareToken = typeof req.query.shareToken === 'string' ? req.query.shareToken.trim() : '';

  const report =
    shareToken && isReportSharedWithToken(req.params.id, shareToken)
      ? getSharedReportByToken(shareToken)
      : getReport(req.params.id, userId);

  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }

  const format = String(req.query.format || 'pdf').toLowerCase();
  const safeBase =
    report.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'apotheca_report';

  const started = Date.now();
  try {
    if (format === 'md' || format === 'markdown') {
      const md = exportReportToMarkdown(report);
      recordExportEvent({ format: 'md', durationMs: Date.now() - started, success: true });
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.md"`);
      res.send(md);
      return;
    }

    if (format === 'html') {
      const html = exportReportToHtml(report);
      recordExportEvent({ format: 'html', durationMs: Date.now() - started, success: true });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.html"`);
      res.send(html);
      return;
    }

    if (format === 'docx') {
      const buf = await exportReportToDocx(report);
      recordExportEvent({ format: 'docx', durationMs: Date.now() - started, success: true });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.docx"`);
      res.send(buf);
      return;
    }

    if (format === 'xlsx' || format === 'excel') {
      const buf = await exportReportToXlsx(report);
      recordExportEvent({ format: 'xlsx', durationMs: Date.now() - started, success: true });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.xlsx"`);
      res.send(buf);
      return;
    }

    const pdfBuf = await exportReportToPdf(report);
    recordExportEvent({ format: 'pdf', durationMs: Date.now() - started, success: true });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeBase}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Export failed';
    recordExportEvent({ format, durationMs: Date.now() - started, success: false, error: msg });
    res.status(500).json({ error: msg });
  }
});

// --- Chat endpoints ---
app.get('/api/chat', (req, res) => {
  const userId = req.user?.id ?? null;
  const projectId =
    typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  if (projectId && !getProject(projectId, userId)) {
    res.status(404).json({ error: 'Project not found or unauthorized.' });
    return;
  }
  res.json(getChatSession(projectId, userId));
});

app.post('/api/chat/stream', researchRateLimiter, async (req, res) => {
  const userId = req.user?.id ?? null;
  const projectId =
    typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null;
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!message || message.length > 8000) {
    res.status(400).json({ error: 'Message text is required (max 8,000 characters).' });
    return;
  }

  const project = projectId ? getProject(projectId, userId) : null;
  if (projectId && !project) {
    res.status(404).json({ error: 'Project not found or unauthorized.' });
    return;
  }

  const session = getChatSession(projectId, userId);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  if (!res.writableEnded) {
    res.write(': stream-open\n\n');
  }

  const abortController = new AbortController();
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 4_000);

  res.on('close', () => {
    clearInterval(heartbeat);
    if (!res.writableFinished) {
      abortController.abort();
    }
  });

  const sendSse = (payload: Record<string, unknown>) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    const reply = await runPharmacologyChatStream(
      project,
      session.messages,
      message,
      modelMode,
      (delta) => {
        sendSse({ type: 'delta', text: delta });
      },
      { signal: abortController.signal }
    );

    const now = new Date().toISOString();
    const userMsg: ChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      text: message,
      createdAt: now,
    };
    const modelMsg: ChatMessage = {
      id: `msg_m_${Date.now() + 1}`,
      role: 'model',
      text: reply.aborted ? `${reply.text}\n\n[Generation stopped]` : reply.text,
      createdAt: new Date().toISOString(),
      modelUsed: reply.modelUsed,
      usedFallback: reply.usedFallback,
      groundingSources: reply.groundingSources,
    };
    const updatedMessages = [...session.messages, userMsg, modelMsg];
    saveChatSession(projectId, reply.modelUsed, updatedMessages, userId);

    sendSse({
      type: 'done',
      messages: updatedMessages,
      modelUsed: reply.modelUsed,
      usedFallback: reply.usedFallback,
      aborted: reply.aborted,
    });
  } catch (err) {
    sendSse({
      type: 'error',
      status: geminiHttpStatus(err),
      error: formatGeminiError(err, modelMode),
    });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

app.post('/api/chat', researchRateLimiter, async (req, res) => {
  const userId = req.user?.id ?? null;
  const projectId =
    typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null;
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const modelMode = sanitizeModelMode(req.body?.modelMode);

  if (!message || message.length > 8000) {
    res.status(400).json({ error: 'Message text is required (max 8,000 characters).' });
    return;
  }

  const project = projectId ? getProject(projectId, userId) : null;
  if (projectId && !project) {
    res.status(404).json({ error: 'Project not found or unauthorized.' });
    return;
  }

  const session = getChatSession(projectId, userId);

  try {
    const reply = await runPharmacologyChat(project, session.messages, message, modelMode);
    const now = new Date().toISOString();
    const userMsg: ChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      text: message,
      createdAt: now,
    };
    const modelMsg: ChatMessage = {
      id: `msg_m_${Date.now() + 1}`,
      role: 'model',
      text: reply.text,
      createdAt: new Date().toISOString(),
      modelUsed: reply.modelUsed,
      usedFallback: reply.usedFallback,
      groundingSources: reply.groundingSources,
    };
    const updatedMessages = [...session.messages, userMsg, modelMsg];
    saveChatSession(projectId, reply.modelUsed, updatedMessages, userId);
    res.json({
      messages: updatedMessages,
      modelUsed: reply.modelUsed,
      usedFallback: reply.usedFallback,
    });
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, modelMode) });
  }
});

app.delete('/api/chat', (req, res) => {
  const userId = req.user?.id ?? null;
  const projectId =
    typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  if (projectId && !getProject(projectId, userId)) {
    res.status(404).json({ error: 'Project not found or unauthorized.' });
    return;
  }
  saveChatSession(projectId, DEFAULT_GEMINI_MODEL, [], userId);
  res.json({ ok: true });
});

// --- Scientific Media (1K/2K/4K Image & Omni Video) ---
app.post('/api/media/image', researchRateLimiter, async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const imageSize =
    req.body?.imageSize === '2K' || req.body?.imageSize === '4K' ? req.body.imageSize : '1K';
  const aspectRatio =
    req.body?.aspectRatio === '4:3' || req.body?.aspectRatio === '1:1'
      ? req.body.aspectRatio
      : '16:9';

  if (!prompt || prompt.length > 1500) {
    res.status(400).json({ error: 'Scientific illustration prompt is required (max 1,500 chars).' });
    return;
  }

  try {
    const result = await generateScientificImage(prompt, imageSize, aspectRatio);
    res.json(result);
  } catch (err) {
    const fallbackImgModel =
      imageSize === '2K' || imageSize === '4K' ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, fallbackImgModel) });
  }
});

app.post('/api/media/video', researchRateLimiter, async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const aspectRatio = req.body?.aspectRatio === '9:16' ? '9:16' : '16:9';

  if (!prompt || prompt.length > 1500) {
    res.status(400).json({ error: 'Mechanism animation prompt is required (max 1,500 chars).' });
    return;
  }

  try {
    const result = await generateMechanismVideo(prompt, aspectRatio);
    res.json(result);
  } catch (err) {
    res.status(geminiHttpStatus(err)).json({ error: formatGeminiError(err, 'gemini-omni-1.2-flash') });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Central JSON error boundary for Express (handles malformed JSON bodies cleanly)
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    recordHttpError(req.method, req.path, status, msg);
    if (!res.headersSent) {
      res.status(status).json({
        error: status === 400 ? 'Invalid JSON request payload.' : 'Internal server error.',
      });
    }
  }
);

export async function startServer() {
  startMonitorScheduler();
  startUpdateEcosystemScheduler();

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    process.env.DISABLE_HMR = process.env.DISABLE_HMR || 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed) return next();
        const patched = transformed.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send('export default function registerDevSW() {}\n');
    });
    app.get(['/dev-sw.js', '/sw.js'], (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        [
          "self.addEventListener('install', () => { self.skipWaiting(); });",
          "self.addEventListener('activate', (event) => {",
          '  event.waitUntil((async () => {',
          '    const keys = await caches.keys();',
          '    await Promise.all(keys.map((k) => caches.delete(k)));',
          '    await self.registration.unregister();',
          '  })());',
          '});',
        ].join('\n')
      );
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 300_000;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  attachConnectWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Apotheca AI server listening on http://0.0.0.0:${PORT} (WebSocket /ws/connect active)`);
  });
}

if (process.env.APOTHECA_NO_LISTEN !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start Apotheca AI server:', err);
    process.exit(1);
  });
}
