import { Type } from '@google/genai';
import cron from 'node-cron';
import type {
  AiMaintenanceAnalysisResult,
  ConnectDeepLinkTarget,
  PendingUpdateItem,
  UpdateCenterOverview,
  UpdateEngineId,
  UpdateScheduleFrequency,
} from '../src/types/apotheca.ts';
import { APP_VERSION } from '../src/utils/appVersion.ts';
import { listDbTelemetry } from './db.ts';
import { getDiagnosticsSnapshot } from './diagnostics.ts';
import {
  activateAiConfigWithCheckpoint,
  getAiModulesHealth,
  getBaselineCompatibilityResults,
  runAiUpdateCheck,
} from './engineAiUpdater.ts';
import {
  applyAppPendingUpdate,
  getAppRuntimeStatus,
  runAppUpdateCheck,
} from './engineAppUpdater.ts';
import {
  buildScientificUpdateFeed,
  runScientificUpdateCheck,
} from './engineScientificUpdater.ts';
import {
  buildModelConfig,
  DEFAULT_GEMINI_MODEL,
  getAiClient,
  parseJsonSafely,
  runWithModelFallbackDetailed,
} from './geminiService.ts';
import { emitUserNotification } from './pushService.ts';
import {
  createDatabaseBackupCheckpoint,
  restoreDatabaseBackupCheckpoint,
} from './updateBackupAndSecurity.ts';
import {
  appendUpdateHistoryLog,
  computeNextEngineRun,
  getPendingUpdateById,
  getUpdateEngineConfig,
  getUpdateNotificationPrefs,
  listAiConfigVersions,
  listPendingUpdates,
  listUpdateCheckpoints,
  listUpdateEngineConfigs,
  listUpdateHistoryLogs,
  updateEngineConfigState,
  updatePendingItemState,
} from './updateDb.ts';

const activeEngineLocks = new Set<UpdateEngineId>();
let schedulerTask: ReturnType<typeof cron.schedule> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;

function notifyUpdateEvent(params: {
  userId: string | null;
  engine: UpdateEngineId;
  title: string;
  body: string;
  isCriticalSecurityOrSafety: boolean;
  dedupeKey: string;
}): void {
  const prefs = getUpdateNotificationPrefs(params.userId);
  if (!params.isCriticalSecurityOrSafety) {
    if (!prefs.connectFeedEnabled) return;
    if (params.engine === 'app' && !prefs.notifyOnAppUpdates) return;
    if (params.engine === 'ai' && !prefs.notifyOnAiUpdates) return;
    if (params.engine === 'scientific' && !prefs.notifyOnScientificUpdates) return;
  }

  const category = params.isCriticalSecurityOrSafety
    ? 'security_alerts'
    : params.engine === 'app'
      ? 'system_updates'
      : params.engine === 'ai'
        ? 'ai_activity'
        : 'scientific_updates';

  const channelId = params.isCriticalSecurityOrSafety
    ? 'security_alerts'
    : params.engine === 'app'
      ? 'system_updates'
      : params.engine === 'ai'
        ? 'ai_tasks'
        : 'research_alerts';

  const deepLink: ConnectDeepLinkTarget = { type: 'settings', section: 'updates' };

  emitUserNotification({
    userId: params.userId,
    category,
    severity: params.isCriticalSecurityOrSafety ? 'critical' : 'important',
    channelId,
    title: params.title,
    body: params.body,
    sourceLabel:
      params.engine === 'app'
        ? 'App Update Engine'
        : params.engine === 'ai'
          ? 'AI Update Engine'
          : 'Scientific Update Engine',
    deepLink,
    dedupeKey: params.dedupeKey,
    isImportant: params.isCriticalSecurityOrSafety,
  });
}

async function withExponentialBackoff<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, i - 1)));
      }
    }
  }
  throw lastErr;
}

export async function runEngineCheckWithIsolation(params: {
  engine: UpdateEngineId;
  actorUserId: string | null;
  actorName: string;
  force?: boolean;
  testLiveAi?: boolean;
}): Promise<{
  engine: UpdateEngineId;
  ok: boolean;
  summary: string;
  error?: string;
}> {
  if (activeEngineLocks.has(params.engine)) {
    return {
      engine: params.engine,
      ok: false,
      summary: `Engine "${params.engine}" is already running a verification cycle.`,
      error: 'duplicate_job_prevented',
    };
  }

  activeEngineLocks.add(params.engine);
  try {
    const cfg = getUpdateEngineConfig(params.engine);
    const nextRunAt = cfg ? computeNextEngineRun(cfg.frequency) : null;

    if (params.engine === 'app') {
      const res = await withExponentialBackoff(() =>
        runAppUpdateCheck({
          actorUserId: params.actorUserId,
          actorName: params.actorName,
          forceAudit: params.force,
        })
      );
      updateEngineConfigState('app', { nextRunAt });

      const criticalFound = res.discoveredUpdates.filter(
        (u) => u.category === 'security_advisory' || u.riskLevel === 'high'
      );
      if (criticalFound.length > 0) {
        notifyUpdateEvent({
          userId: params.actorUserId,
          engine: 'app',
          title: `Action Required: ${criticalFound[0].title}`,
          body: `${criticalFound.length} security/application update(s) detected and awaiting approval in Update Center.`,
          isCriticalSecurityOrSafety: criticalFound.some(
            (u) => u.category === 'security_advisory'
          ),
          dedupeKey: `upd_app_${criticalFound[0].id}_${new Date().toISOString().slice(0, 10)}`,
        });
      }

      if (cfg && cfg.enabled && !cfg.pausedNonCritical) {
        await autoApplySafePendingUpdates({ engine: 'app', actorName: params.actorName });
      }

      return {
        engine: 'app',
        ok: true,
        summary: `v${res.status.installedVersion} checked (${res.status.dependencies.length} deps, ${res.discoveredUpdates.length} new pending).`,
      };
    }

    if (params.engine === 'ai') {
      const res = await withExponentialBackoff(() =>
        runAiUpdateCheck({
          testLive: Boolean(params.testLiveAi),
          actorUserId: params.actorUserId,
          actorName: params.actorName,
        })
      );
      updateEngineConfigState('ai', { nextRunAt });

      if (res.deprecatedModelsDetected.length > 0 || res.discoveredUpdates.length > 0) {
        notifyUpdateEvent({
          userId: params.actorUserId,
          engine: 'ai',
          title:
            res.deprecatedModelsDetected.length > 0
              ? 'Deprecated AI Model Detected'
              : 'AI Configuration Recommendation Available',
          body:
            res.deprecatedModelsDetected.length > 0
              ? `Flagged deprecated model(s): ${res.deprecatedModelsDetected.join(', ')}. Review migration in Update Center.`
              : `${res.discoveredUpdates.length} AI optimization update(s) ready for benchmark verification.`,
          isCriticalSecurityOrSafety: res.deprecatedModelsDetected.length > 0,
          dedupeKey: `upd_ai_${new Date().toISOString().slice(0, 10)}_${res.discoveredUpdates.length}`,
        });
      }

      if (cfg && cfg.enabled && !cfg.pausedNonCritical) {
        await autoApplySafePendingUpdates({ engine: 'ai', actorName: params.actorName });
      }

      return {
        engine: 'ai',
        ok: true,
        summary: `Monitored ${res.modules.length} AI modules (${res.deprecatedModelsDetected.length} deprecated flagged).`,
      };
    }

    // engine === 'scientific'
    const res = await withExponentialBackoff(() =>
      runScientificUpdateCheck({
        actorUserId: params.actorUserId,
        actorName: params.actorName,
        forceDatabaseProbe: Boolean(params.force),
        runMonitors: true,
      })
    );
    updateEngineConfigState('scientific', { nextRunAt });

    if (res.retractionCount > 0 || res.newAlertsCount > 0) {
      notifyUpdateEvent({
        userId: params.actorUserId,
        engine: 'scientific',
        title:
          res.retractionCount > 0
            ? `Scientific Safety Alert: ${res.retractionCount} Retraction/Correction Record(s)`
            : `Scientific Sync Complete: ${res.newAlertsCount} New Research Update(s)`,
        body: `Verified ${res.databasesOkCount}/${res.databasesTotalCount} primary databases and ${res.monitorsChecked} followed topic(s).`,
        isCriticalSecurityOrSafety: res.retractionCount > 0,
        dedupeKey: `upd_sci_${new Date().toISOString().slice(0, 10)}_${res.newAlertsCount}_${res.retractionCount}`,
      });
    }

    if (cfg && cfg.enabled && !cfg.pausedNonCritical) {
      await autoApplySafePendingUpdates({ engine: 'scientific', actorName: params.actorName });
    }

    return {
      engine: 'scientific',
      ok: res.databasesOkCount > 0 || res.errors.length === 0,
      summary: `${res.databasesOkCount}/${res.databasesTotalCount} sources OK · ${res.monitorsChecked} follows synced (${res.newAlertsCount} new).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Engine check failed';
    return {
      engine: params.engine,
      ok: false,
      summary: `Engine ${params.engine} failed cleanly without affecting sibling engines.`,
      error: msg,
    };
  } finally {
    activeEngineLocks.delete(params.engine);
  }
}

export async function runAllEnginesCheck(params: {
  actorUserId: string | null;
  actorName: string;
  force?: boolean;
  testLiveAi?: boolean;
}) {
  const settled = await Promise.allSettled([
    runEngineCheckWithIsolation({ ...params, engine: 'app' }),
    runEngineCheckWithIsolation({ ...params, engine: 'ai' }),
    runEngineCheckWithIsolation({ ...params, engine: 'scientific' }),
  ]);

  return settled.map((s, idx) => {
    const fallbackEngine: UpdateEngineId = idx === 0 ? 'app' : idx === 1 ? 'ai' : 'scientific';
    return s.status === 'fulfilled'
      ? s.value
      : {
          engine: fallbackEngine,
          ok: false,
          summary: 'Isolated engine exception',
          error: s.reason instanceof Error ? s.reason.message : String(s.reason),
        };
  });
}

export function approvePendingUpdateItem(params: {
  id: string;
  actorUserId: string | null;
  actorName: string;
}): PendingUpdateItem {
  const existing = getPendingUpdateById(params.id);
  if (!existing) throw new Error('Pending update item not found.');

  const updated = updatePendingItemState(existing.id, {
    approvalStatus: 'approved',
    approvedBy: params.actorName,
  })!;

  appendUpdateHistoryLog({
    engine: updated.engine,
    action: 'approve_update',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    previousVersion: updated.previousVersion,
    newVersion: updated.targetVersion,
    source: updated.source,
    changesMade: [`Approved pending update: "${updated.title}"`],
    validationResults: 'Explicit human approval recorded.',
    deploymentResult: 'awaiting_approval',
    rollbackStatus: 'not_needed',
    errorDetails: null,
  });

  return updated;
}

export function rejectPendingUpdateItem(params: {
  id: string;
  actorUserId: string | null;
  actorName: string;
  reason?: string;
}): PendingUpdateItem {
  const existing = getPendingUpdateById(params.id);
  if (!existing) throw new Error('Pending update item not found.');

  const updated = updatePendingItemState(existing.id, {
    approvalStatus: 'rejected',
    status: 'rejected',
    approvedBy: params.actorName,
    validationSummary: params.reason || 'Rejected by researcher/administrator.',
  })!;

  appendUpdateHistoryLog({
    engine: updated.engine,
    action: 'reject_update',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    previousVersion: updated.previousVersion,
    newVersion: updated.targetVersion,
    source: updated.source,
    changesMade: [`Rejected update "${updated.title}"`],
    validationResults: params.reason || 'Rejected manually.',
    deploymentResult: 'skipped',
    rollbackStatus: 'not_needed',
    errorDetails: null,
  });

  return updated;
}

export async function applyPendingUpdateItem(params: {
  id: string;
  actorUserId: string | null;
  actorName: string;
}) {
  const existing = getPendingUpdateById(params.id);
  if (!existing) throw new Error('Pending update item not found.');
  if (existing.status === 'rejected') {
    throw new Error('Cannot apply a rejected update.');
  }
  if ((existing.requiresApproval || existing.riskLevel === 'high') && existing.approvalStatus !== 'approved') {
    throw new Error('High-risk or breaking update requires explicit approval before execution.');
  }

  if (existing.engine === 'app') {
    return applyAppPendingUpdate({
      pendingId: existing.id,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
    });
  }

  // AI or Scientific pending updates also create a checkpoint first
  const cp = createDatabaseBackupCheckpoint({
    engine: existing.engine,
    label: `Pre-update checkpoint: ${existing.title}`,
    checkpointType: 'pre_update',
    versionTag: existing.previousVersion,
    createdBy: params.actorName,
  });

  try {
    const configId =
      typeof existing.metadata.configId === 'string' ? existing.metadata.configId : null;
    if (existing.engine === 'ai' && configId) {
      activateAiConfigWithCheckpoint({
        configId,
        actorUserId: params.actorUserId,
        actorName: params.actorName,
      });
    }

    const appliedAt = new Date().toISOString();
    const updated = updatePendingItemState(existing.id, {
      status: 'applied',
      appliedAt,
      validationSummary: `Pre-update checkpoint ${cp.id} verified and update applied cleanly.`,
    })!;

    const history = appendUpdateHistoryLog({
      engine: existing.engine,
      action: 'apply_update',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      previousVersion: existing.previousVersion,
      newVersion: existing.targetVersion,
      source: existing.source,
      changesMade: [`Applied ${existing.engine} update: ${existing.title}`],
      validationResults: 'Pre-update checkpoint verified.',
      deploymentResult: 'success',
      rollbackStatus: 'not_needed',
      errorDetails: null,
    });

    return { item: updated, history, checkpointId: cp.id };
  } catch (err) {
    restoreDatabaseBackupCheckpoint({
      checkpointId: cp.id,
      actorUserId: params.actorUserId,
      actorName: `AutoRollback(${params.actorName})`,
    });
    updatePendingItemState(existing.id, {
      status: 'rolled_back',
      validationSummary: err instanceof Error ? err.message : 'Auto-rolled back on failure',
    });
    throw err;
  }
}

export async function autoApplySafePendingUpdates(params: {
  engine?: UpdateEngineId;
  actorName?: string;
} = {}): Promise<{ appliedIds: string[]; errors: string[] }> {
  const candidates = listPendingUpdates(params.engine).filter(
    (item) => item.status === 'pending' && !item.requiresApproval && item.riskLevel === 'safe'
  );
  const appliedIds: string[] = [];
  const errors: string[] = [];

  for (const item of candidates) {
    const cfg = getUpdateEngineConfig(item.engine);
    if (!cfg || !cfg.enabled || cfg.pausedNonCritical) continue;
    try {
      await applyPendingUpdateItem({
        id: item.id,
        actorUserId: null,
        actorName: params.actorName || 'Autonomous Auto-Updater',
      });
      appliedIds.push(item.id);
    } catch (err) {
      errors.push(`${item.id}: ${err instanceof Error ? err.message : 'Auto-apply failed'}`);
    }
  }

  return { appliedIds, errors };
}

export function configureEngineSchedule(params: {
  engine: UpdateEngineId;
  enabled?: boolean;
  pausedNonCritical?: boolean;
  frequency?: UpdateScheduleFrequency;
  actorUserId: string | null;
  actorName: string;
}) {
  const updated = updateEngineConfigState(params.engine, {
    enabled: params.enabled,
    pausedNonCritical: params.pausedNonCritical,
    frequency: params.frequency,
  });
  if (!updated) throw new Error('Update engine not found.');

  appendUpdateHistoryLog({
    engine: params.engine,
    action: 'configure_schedule',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    previousVersion: null,
    newVersion: null,
    source: 'Update Center Settings',
    changesMade: [
      `Engine=${params.engine}: enabled=${updated.enabled}, pausedNonCritical=${updated.pausedNonCritical}, frequency=${updated.frequency}`,
    ],
    validationResults: 'Schedule configuration saved.',
    deploymentResult: 'success',
    rollbackStatus: 'not_needed',
    errorDetails: null,
  });

  return updated;
}

export async function getUpdateCenterOverview(params: {
  userId: string | null;
  forceAudit?: boolean;
}): Promise<UpdateCenterOverview> {
  const engines = listUpdateEngineConfigs();
  const pendingUpdates = listPendingUpdates();
  const appStatus = await getAppRuntimeStatus(Boolean(params.forceAudit));
  const { modules, deprecatedModelsDetected } = getAiModulesHealth();
  const compatibilityTests = getBaselineCompatibilityResults();
  const configVersions = listAiConfigVersions();
  const diag = getDiagnosticsSnapshot();
  const databases = listDbTelemetry();
  const sciFeed = buildScientificUpdateFeed(params.userId);
  const history = listUpdateHistoryLogs(60);
  const checkpoints = listUpdateCheckpoints(25);
  const notificationPrefs = getUpdateNotificationPrefs(params.userId);

  const hasCriticalSecurity =
    !appStatus.schemaIntegrityOk ||
    appStatus.dependencies.some((d) =>
      d.vulnerabilities.some((v) => v.severity === 'critical' || v.severity === 'high')
    ) ||
    deprecatedModelsDetected.length > 0 ||
    sciFeed.retractionAlertsCount > 0;

  const hasPending = pendingUpdates.some((p) => p.status === 'pending' || p.status === 'validated');
  const hasEngineErr = engines.some((e) => e.lastStatus === 'error');

  const overallStatus: UpdateCenterOverview['overallStatus'] = hasCriticalSecurity
    ? 'critical_alert'
    : hasEngineErr || appStatus.recurringErrorsCount > 0
      ? 'attention_needed'
      : hasPending
        ? 'updates_available'
        : 'healthy';

  return {
    generatedAt: new Date().toISOString(),
    overallStatus,
    engines,
    pendingUpdates,
    appStatus,
    aiStatus: {
      geminiConfigured: diag.geminiConfigured,
      deprecatedModelsDetected,
      modules,
      compatibilityTests,
      configVersions,
      aiStats: {
        totalCalls: diag.aiStats.totalCalls,
        fallbacksTriggered: diag.aiStats.fallbacksTriggered,
        jsonParseFallbacks: diag.aiStats.jsonParseFallbacks,
        errors: diag.aiStats.errors,
        avgLatencyMs: diag.aiStats.avgLatencyMs,
      },
    },
    scientificStatus: {
      monitorsCount: sciFeed.monitorsCount,
      unreadScientificAlerts: sciFeed.unreadScientificAlerts,
      retractionAlertsCount: sciFeed.retractionAlertsCount,
      databases,
      recentRecords: sciFeed.recentRecords,
    },
    history,
    checkpoints,
    notificationPrefs,
    recentErrors: diag.recentEvents.slice(0, 25).map((e) => ({
      id: e.id,
      timestamp: e.timestamp,
      source: e.source,
      level: e.level,
      message: e.message,
    })),
  };
}

export async function runAiMaintenanceAssistant(params: {
  focusEngine?: UpdateEngineId | 'all';
  question?: string;
  userId: string | null;
}): Promise<AiMaintenanceAnalysisResult> {
  const overview = await getUpdateCenterOverview({ userId: params.userId, forceAudit: false });
  const diag = getDiagnosticsSnapshot();

  const verifiedFacts: string[] = [
    `Installed Apotheca Intelligence version: v${APP_VERSION} (Node ${overview.appStatus.nodeVersion}).`,
    `SQLite quick_check & schema integrity: ${overview.appStatus.schemaIntegrityOk ? 'PASSED' : 'FAILED'}.`,
    `Dependencies audited: ${overview.appStatus.dependencies.length} packages (${overview.appStatus.dependencies.filter((d) => d.updateAvailable).length} updates available, ${overview.appStatus.dependencies.reduce((acc, d) => acc + d.vulnerabilities.length, 0)} OSV advisories).`,
    `AI telemetry: ${diag.aiStats.totalCalls} calls, ${diag.aiStats.fallbacksTriggered} fallbacks, ${diag.aiStats.errors} errors, deprecated models flagged: ${overview.aiStatus.deprecatedModelsDetected.length}.`,
    `Scientific DB connectors: ${overview.scientificStatus.databases.filter((d) => d.status === 'ok').length}/${overview.scientificStatus.databases.length} operational, ${overview.scientificStatus.retractionAlertsCount} retraction/correction record(s).`,
    `Backup checkpoints available: ${overview.checkpoints.length}; pending update queue: ${overview.pendingUpdates.filter((p) => p.status === 'pending').length}.`,
  ];

  const testObservations: string[] = [
    diag.lastTestRun
      ? `Last runtime self-check (${diag.lastTestRun.ranAt}): ${diag.lastTestRun.passed ? 'PASSED' : 'FAILED'} — ${diag.lastTestRun.summary}`
      : 'No runtime self-check recorded yet in this process.',
    ...overview.appStatus.detectedIssues.slice(0, 4).map((i) => `[${i.severity.toUpperCase()}] ${i.title}: ${i.detail}`),
  ];

  const deterministicRecs: AiMaintenanceAnalysisResult['prioritizedRecommendations'] = [];
  for (const issue of overview.appStatus.detectedIssues.slice(0, 5)) {
    deterministicRecs.push({
      priority: issue.severity === 'critical' ? 'Critical' : issue.severity === 'warning' ? 'High' : 'Medium',
      engine: 'app',
      title: issue.title,
      rationale: `${issue.detail} Recommended action: ${issue.recommendedAction}`,
      riskLevel: issue.severity === 'critical' ? 'high' : 'moderate',
      requiresApproval: issue.severity === 'critical',
    });
  }
  if (overview.aiStatus.deprecatedModelsDetected.length > 0) {
    deterministicRecs.push({
      priority: 'Critical',
      engine: 'ai',
      title: 'Migrate deprecated AI model references',
      rationale: `Detected deprecated model(s): ${overview.aiStatus.deprecatedModelsDetected.join(', ')}.`,
      riskLevel: 'high',
      requiresApproval: true,
    });
  }
  if (overview.scientificStatus.retractionAlertsCount > 0) {
    deterministicRecs.push({
      priority: 'High',
      engine: 'scientific',
      title: 'Review retracted or corrected scientific literature',
      rationale: `${overview.scientificStatus.retractionAlertsCount} record(s) carry retraction or erratum flags.`,
      riskLevel: 'moderate',
      requiresApproval: false,
    });
  }

  const deterministicFixes: AiMaintenanceAnalysisResult['proposedFixes'] = [
    {
      title: 'Pre-Update SQLite Checkpoint & Validation Gate',
      targetArea: 'Database & Update Rollback Protection',
      validationPlan: 'Verify PRAGMA integrity_check and SHA-256 before applying any pending patch.',
      rollbackPlan: 'Restore verified snapshot via Update Center Checkpoints preserving users, projects, and reports.',
    },
  ];

  if (!diag.geminiConfigured) {
    return {
      generatedAt: new Date().toISOString(),
      modelUsed: null,
      geminiConfigured: false,
      overallHealthSummary:
        'Deterministic maintenance audit completed from live SQLite, dependency, AI, and scientific telemetry. Live Gemini reasoning is inactive because GEMINI_API_KEY is not configured.',
      verifiedSystemFacts: verifiedFacts,
      automatedTestObservations: testObservations,
      prioritizedRecommendations: deterministicRecs,
      proposedFixes: deterministicFixes,
      disclaimer:
        'All facts above are derived directly from live server telemetry. High-risk updates require explicit approval and a verified backup checkpoint.',
    };
  }

  try {
    const ai = getAiClient(20000);
    const compactTelemetry = {
      focusEngine: params.focusEngine || 'all',
      question: params.question || 'Audit overall platform health, bugs, security advisories, AI compatibility, and scientific update reliability.',
      verifiedFacts,
      testObservations,
      pendingUpdates: overview.pendingUpdates.slice(0, 12).map((p) => ({
        engine: p.engine,
        title: p.title,
        riskLevel: p.riskLevel,
        status: p.status,
      })),
      recentErrors: overview.recentErrors.slice(0, 10),
    };

    const { result: resp, modelUsed } = await runWithModelFallbackDetailed(
      DEFAULT_GEMINI_MODEL,
      (activeModel) =>
        ai.models.generateContent({
          model: activeModel,
          contents: `You are the internal AI Maintenance Assistant for APOTHECA INTELLIGENCE.
Analyze ONLY the real verified system telemetry JSON below. Do not invent versions, CVEs, error logs, or test passes not present in the telemetry.
Return strict JSON separating verified system facts, automated test observations, prioritized recommendations, and safe rollbackable proposed fixes.

TELEMETRY:
${JSON.stringify(compactTelemetry)}`,
          config: buildModelConfig(
            activeModel,
            'You are a careful systems maintenance auditor for Apotheca Intelligence. Base every finding strictly on the telemetry provided.',
            {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  overallHealthSummary: { type: Type.STRING },
                  prioritizedRecommendations: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        priority: { type: Type.STRING },
                        engine: { type: Type.STRING },
                        title: { type: Type.STRING },
                        rationale: { type: Type.STRING },
                        riskLevel: { type: Type.STRING },
                        requiresApproval: { type: Type.BOOLEAN },
                      },
                      required: ['priority', 'engine', 'title', 'rationale', 'riskLevel', 'requiresApproval'],
                    },
                  },
                  proposedFixes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        targetArea: { type: Type.STRING },
                        validationPlan: { type: Type.STRING },
                        rollbackPlan: { type: Type.STRING },
                      },
                      required: ['title', 'targetArea', 'validationPlan', 'rollbackPlan'],
                    },
                  },
                },
                required: ['overallHealthSummary', 'prioritizedRecommendations', 'proposedFixes'],
              },
            }
          ),
        })
    );

    const parsed = parseJsonSafely<{
      overallHealthSummary?: string;
      prioritizedRecommendations?: AiMaintenanceAnalysisResult['prioritizedRecommendations'];
      proposedFixes?: AiMaintenanceAnalysisResult['proposedFixes'];
    }>(resp.text, {}, 'maintenance_assistant');

    return {
      generatedAt: new Date().toISOString(),
      modelUsed,
      geminiConfigured: true,
      overallHealthSummary:
        parsed.overallHealthSummary ||
        `Live maintenance analysis completed using verified server telemetry (${modelUsed}).`,
      verifiedSystemFacts: verifiedFacts,
      automatedTestObservations: testObservations,
      prioritizedRecommendations:
        Array.isArray(parsed.prioritizedRecommendations) && parsed.prioritizedRecommendations.length > 0
          ? parsed.prioritizedRecommendations
          : deterministicRecs,
      proposedFixes:
        Array.isArray(parsed.proposedFixes) && parsed.proposedFixes.length > 0
          ? parsed.proposedFixes
          : deterministicFixes,
      disclaimer:
        'Grounded exclusively in verified server telemetry and diagnostics. Recommendations never auto-apply high-risk mutations without validation and approval.',
    };
  } catch (err) {
    return {
      generatedAt: new Date().toISOString(),
      modelUsed: null,
      geminiConfigured: true,
      overallHealthSummary: `Live AI synthesis encountered a transient error (${
        err instanceof Error ? err.message : 'unavailable'
      }); displaying verified deterministic audit from server telemetry.`,
      verifiedSystemFacts: verifiedFacts,
      automatedTestObservations: testObservations,
      prioritizedRecommendations: deterministicRecs,
      proposedFixes: deterministicFixes,
      disclaimer: 'Fallback deterministic telemetry report; no facts fabricated.',
    };
  }
}

async function runDueEnginesCycle(actorName: string): Promise<void> {
  const configs = listUpdateEngineConfigs();
  const nowMs = Date.now();
  for (const cfg of configs) {
    if (!cfg.enabled || cfg.pausedNonCritical || cfg.frequency === 'manual') continue;
    const due =
      !cfg.lastCheckedAt || !cfg.nextRunAt || new Date(cfg.nextRunAt).getTime() <= nowMs;
    if (!due) continue;
    try {
      await runEngineCheckWithIsolation({
        engine: cfg.engine,
        actorUserId: null,
        actorName,
        force: false,
        testLiveAi: false,
      });
    } catch (err) {
      console.error(`Update Ecosystem scheduler error (${cfg.engine}):`, err);
    }
  }
}

export function startUpdateEcosystemScheduler(): void {
  if (schedulerTask || process.env.APOTHECA_DISABLE_SCHEDULER === '1') return;

  schedulerTask = cron.schedule('*/30 * * * *', async () => {
    await runDueEnginesCycle('Autonomous Scheduler');
  });

  if (!startupTimer) {
    startupTimer = setTimeout(() => {
      startupTimer = null;
      void runDueEnginesCycle('Startup Auto-Update Check');
    }, 12_000);
    if (typeof startupTimer.unref === 'function') {
      startupTimer.unref();
    }
  }
}

export function stopUpdateEcosystemScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerTask) {
    schedulerTask.stop();
    schedulerTask = null;
  }
}
