import crypto from 'node:crypto';
import type {
  AiConfigVersionRecord,
  PendingUpdateItem,
  UpdateApprovalStatus,
  UpdateBackupCheckpoint,
  UpdateEngineConfigRecord,
  UpdateEngineId,
  UpdateHistoryLogRecord,
  UpdateNotificationPreferences,
  UpdatePendingStatus,
  UpdateScheduleFrequency,
} from '../src/types/apotheca.ts';
import { db, safeDbJsonParse } from './db.ts';

db.exec(`
  CREATE TABLE IF NOT EXISTS update_engine_configs (
    engine TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    paused_non_critical INTEGER NOT NULL DEFAULT 0,
    frequency TEXT NOT NULL DEFAULT 'daily',
    cron_expression TEXT NOT NULL DEFAULT '0 3 * * *',
    last_checked_at TEXT,
    last_success_at TEXT,
    next_run_at TEXT,
    last_status TEXT NOT NULL DEFAULT 'never_run',
    last_error TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS update_pending_items (
    id TEXT PRIMARY KEY,
    engine TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    changelog TEXT NOT NULL,
    previous_version TEXT NOT NULL,
    target_version TEXT NOT NULL,
    risk_level TEXT NOT NULL,
    requires_approval INTEGER NOT NULL DEFAULT 0,
    approval_status TEXT NOT NULL DEFAULT 'not_required',
    status TEXT NOT NULL DEFAULT 'pending',
    source TEXT NOT NULL,
    validation_summary TEXT,
    created_at TEXT NOT NULL,
    applied_at TEXT,
    approved_by TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS update_history_logs (
    id TEXT PRIMARY KEY,
    engine TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_user_id TEXT,
    actor_name TEXT NOT NULL,
    previous_version TEXT,
    new_version TEXT,
    source TEXT NOT NULL,
    changes_made_json TEXT NOT NULL DEFAULT '[]',
    validation_results TEXT NOT NULL,
    deployment_result TEXT NOT NULL,
    rollback_status TEXT NOT NULL DEFAULT 'not_needed',
    error_details TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS update_checkpoints (
    id TEXT PRIMARY KEY,
    engine TEXT NOT NULL,
    label TEXT NOT NULL,
    checkpoint_type TEXT NOT NULL,
    version_tag TEXT NOT NULL,
    backup_file_name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    db_integrity_ok INTEGER NOT NULL DEFAULT 1,
    preserved_counts_json TEXT NOT NULL DEFAULT '{}',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    restored_at TEXT
  );

  CREATE TABLE IF NOT EXISTS ai_config_versions (
    id TEXT PRIMARY KEY,
    version_label TEXT NOT NULL,
    module_id TEXT NOT NULL,
    primary_model TEXT NOT NULL,
    fallback_model TEXT NOT NULL,
    prompt_summary TEXT NOT NULL,
    validation_passed INTEGER NOT NULL DEFAULT 0,
    validation_report TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    previous_version_id TEXT,
    created_at TEXT NOT NULL,
    activated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS update_notification_prefs (
    scope_id TEXT PRIMARY KEY,
    prefs_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_update_pending_engine_status
    ON update_pending_items (engine, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_update_history_created
    ON update_history_logs (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_config_module_active
    ON ai_config_versions (module_id, is_active);
`);

export const DEFAULT_UPDATE_NOTIFICATION_PREFS: UpdateNotificationPreferences = {
  inAppEnabled: true,
  connectFeedEnabled: true,
  criticalSecurityAlertsAlwaysOn: true,
  notifyOnAppUpdates: true,
  notifyOnAiUpdates: true,
  notifyOnScientificUpdates: true,
  notifyOnRetractions: true,
  frequency: 'realtime',
  minPriority: 'all',
};

export function computeNextEngineRun(
  frequency: UpdateScheduleFrequency,
  fromDate = new Date()
): string | null {
  if (frequency === 'manual') return null;
  const next = new Date(fromDate.getTime());
  if (frequency === 'hourly') {
    next.setHours(next.getHours() + 1);
  } else if (frequency === 'daily') {
    next.setDate(next.getDate() + 1);
  } else {
    next.setDate(next.getDate() + 7);
  }
  return next.toISOString();
}

export function cronForFrequency(frequency: UpdateScheduleFrequency): string {
  if (frequency === 'hourly') return '0 * * * *';
  if (frequency === 'daily') return '0 3 * * *';
  if (frequency === 'weekly') return '0 4 * * 1';
  return 'manual';
}

function seedDefaultEngineConfigs(): void {
  const now = new Date();
  const defaults: Array<{
    engine: UpdateEngineId;
    name: string;
    description: string;
    frequency: UpdateScheduleFrequency;
  }> = [
    {
      engine: 'app',
      name: 'Apotheca App Update Engine',
      description:
        'Monitors installed release version, npm dependencies, OSV advisories, SQLite schema integrity, PWA/Android readiness, and recurring runtime errors.',
      frequency: 'daily',
    },
    {
      engine: 'ai',
      name: 'Apotheca AI Update Engine',
      description:
        'Audits Gemini model health, deprecated model guards, latency, structured JSON compatibility, and versioned prompt configurations across all 10 AI modules.',
      frequency: 'daily',
    },
    {
      engine: 'scientific',
      name: 'Apotheca Scientific Update Engine',
      description:
        'Synchronizes authorized PubMed, Europe PMC, Crossref DOI retraction feeds, ClinicalTrials.gov v2, OpenFDA, DailyMed, and user research follows.',
      frequency: 'daily',
    },
  ];

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO update_engine_configs (
      engine, name, description, enabled, paused_non_critical, frequency, cron_expression,
      last_checked_at, last_success_at, next_run_at, last_status, last_error, metadata_json
    ) VALUES (?, ?, ?, 1, 0, ?, ?, NULL, NULL, ?, 'never_run', NULL, '{}')
  `);

  for (const d of defaults) {
    stmt.run(
      d.engine,
      d.name,
      d.description,
      d.frequency,
      cronForFrequency(d.frequency),
      computeNextEngineRun(d.frequency, now)
    );
  }
}

function seedDefaultAiConfigVersions(): void {
  const existing = db.prepare(`SELECT COUNT(*) AS cnt FROM ai_config_versions`).get() as {
    cnt?: number;
  };
  if (Number(existing?.cnt ?? 0) > 0) return;

  const now = new Date().toISOString();
  const seeds: Array<{
    id: string;
    versionLabel: string;
    moduleId: AiConfigVersionRecord['moduleId'];
    primaryModel: string;
    fallbackModel: string;
    promptSummary: string;
  }> = [
    {
      id: 'aicfg_platform_v250',
      versionLabel: 'v2.5.0-baseline',
      moduleId: 'platform_default',
      primaryModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.1-flash-lite',
      promptSummary:
        'Verified clinical evidence hierarchy, strict DOI/PMID grounding, and JSON schema validation.',
    },
    {
      id: 'aicfg_discovery_v250',
      versionLabel: 'v2.5.0-discovery',
      moduleId: 'drug_discovery',
      primaryModel: 'gemini-4-carbon',
      fallbackModel: 'gemini-4-hydrogen',
      promptSummary:
        'High-precision cheminformatics SAR, Lipinski/ADMET screening, and hypothesis separation.',
    },
    {
      id: 'aicfg_connect_v250',
      versionLabel: 'v2.5.0-connect',
      moduleId: 'apotheca_connect_ai',
      primaryModel: 'gemini-3.1-flash-lite',
      fallbackModel: 'gemini-4-hydrogen',
      promptSummary:
        'Low-latency conversation summarization, task extraction, and reference indexing with review guard.',
    },
  ];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO ai_config_versions (
      id, version_label, module_id, primary_model, fallback_model, prompt_summary,
      validation_passed, validation_report, is_active, previous_version_id, created_at, activated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, NULL, ?, ?)
  `);

  for (const s of seeds) {
    insert.run(
      s.id,
      s.versionLabel,
      s.moduleId,
      s.primaryModel,
      s.fallbackModel,
      s.promptSummary,
      'Verified against current Gemini model registry and schema contract.',
      now,
      now
    );
  }
}

seedDefaultEngineConfigs();
seedDefaultAiConfigVersions();

// --- Engine Configs ---

export function listUpdateEngineConfigs(): UpdateEngineConfigRecord[] {
  const rows = db
    .prepare(
      `SELECT engine, name, description, enabled, paused_non_critical, frequency, cron_expression,
              last_checked_at, last_success_at, next_run_at, last_status, last_error, metadata_json
       FROM update_engine_configs
       ORDER BY CASE engine WHEN 'app' THEN 1 WHEN 'ai' THEN 2 ELSE 3 END`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    engine: String(r.engine) as UpdateEngineId,
    name: String(r.name),
    description: String(r.description),
    enabled: Number(r.enabled) === 1,
    pausedNonCritical: Number(r.paused_non_critical) === 1,
    frequency: String(r.frequency) as UpdateScheduleFrequency,
    cronExpression: String(r.cron_expression),
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
    lastSuccessAt: r.last_success_at ? String(r.last_success_at) : null,
    nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
    lastStatus: String(r.last_status) as UpdateEngineConfigRecord['lastStatus'],
    lastError: r.last_error ? String(r.last_error) : null,
    metadata: safeDbJsonParse<Record<string, string | number | boolean | null>>(
      r.metadata_json,
      {},
      `engine_meta:${String(r.engine)}`
    ),
  }));
}

export function getUpdateEngineConfig(engine: UpdateEngineId): UpdateEngineConfigRecord | null {
  return listUpdateEngineConfigs().find((e) => e.engine === engine) ?? null;
}

export function updateEngineConfigState(
  engine: UpdateEngineId,
  patch: Partial<{
    enabled: boolean;
    pausedNonCritical: boolean;
    frequency: UpdateScheduleFrequency;
    lastCheckedAt: string | null;
    lastSuccessAt: string | null;
    nextRunAt: string | null;
    lastStatus: UpdateEngineConfigRecord['lastStatus'];
    lastError: string | null;
    metadata: Record<string, string | number | boolean | null>;
  }>
): UpdateEngineConfigRecord | null {
  const existing = getUpdateEngineConfig(engine);
  if (!existing) return null;

  const nextFreq = patch.frequency ?? existing.frequency;
  const nextCron = patch.frequency ? cronForFrequency(patch.frequency) : existing.cronExpression;
  const nextRun =
    patch.nextRunAt !== undefined
      ? patch.nextRunAt
      : patch.frequency
        ? computeNextEngineRun(patch.frequency)
        : existing.nextRunAt;

  db.prepare(`
    UPDATE update_engine_configs
    SET enabled = ?,
        paused_non_critical = ?,
        frequency = ?,
        cron_expression = ?,
        last_checked_at = ?,
        last_success_at = ?,
        next_run_at = ?,
        last_status = ?,
        last_error = ?,
        metadata_json = ?
    WHERE engine = ?
  `).run(
    (patch.enabled ?? existing.enabled) ? 1 : 0,
    (patch.pausedNonCritical ?? existing.pausedNonCritical) ? 1 : 0,
    nextFreq,
    nextCron,
    patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : existing.lastCheckedAt,
    patch.lastSuccessAt !== undefined ? patch.lastSuccessAt : existing.lastSuccessAt,
    nextRun,
    patch.lastStatus ?? existing.lastStatus,
    patch.lastError !== undefined ? patch.lastError : existing.lastError,
    JSON.stringify(patch.metadata ?? existing.metadata),
    engine
  );

  return getUpdateEngineConfig(engine);
}

// --- Pending Updates ---

export function upsertPendingUpdate(item: PendingUpdateItem): void {
  db.prepare(`
    INSERT INTO update_pending_items (
      id, engine, title, category, summary, changelog, previous_version, target_version,
      risk_level, requires_approval, approval_status, status, source, validation_summary,
      created_at, applied_at, approved_by, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      summary = excluded.summary,
      changelog = excluded.changelog,
      target_version = excluded.target_version,
      risk_level = excluded.risk_level,
      requires_approval = excluded.requires_approval,
      validation_summary = excluded.validation_summary,
      metadata_json = excluded.metadata_json
  `).run(
    item.id,
    item.engine,
    item.title,
    item.category,
    item.summary,
    item.changelog,
    item.previousVersion,
    item.targetVersion,
    item.riskLevel,
    item.requiresApproval ? 1 : 0,
    item.approvalStatus,
    item.status,
    item.source,
    item.validationSummary,
    item.createdAt,
    item.appliedAt,
    item.approvedBy,
    JSON.stringify(item.metadata)
  );
}

export function listPendingUpdates(engine?: UpdateEngineId): PendingUpdateItem[] {
  const rows = (
    engine
      ? db
          .prepare(
            `SELECT * FROM update_pending_items WHERE engine = ? ORDER BY created_at DESC LIMIT 80`
          )
          .all(engine)
      : db.prepare(`SELECT * FROM update_pending_items ORDER BY created_at DESC LIMIT 120`).all()
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    engine: String(r.engine) as UpdateEngineId,
    title: String(r.title),
    category: String(r.category),
    summary: String(r.summary),
    changelog: String(r.changelog),
    previousVersion: String(r.previous_version),
    targetVersion: String(r.target_version),
    riskLevel: String(r.risk_level) as PendingUpdateItem['riskLevel'],
    requiresApproval: Number(r.requires_approval) === 1,
    approvalStatus: String(r.approval_status) as UpdateApprovalStatus,
    status: String(r.status) as UpdatePendingStatus,
    source: String(r.source),
    validationSummary: r.validation_summary ? String(r.validation_summary) : null,
    createdAt: String(r.created_at),
    appliedAt: r.applied_at ? String(r.applied_at) : null,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    metadata: safeDbJsonParse<Record<string, string | number | boolean | null>>(
      r.metadata_json,
      {},
      `pending:${String(r.id)}`
    ),
  }));
}

export function getPendingUpdateById(id: string): PendingUpdateItem | null {
  return listPendingUpdates().find((p) => p.id === id) ?? null;
}

export function updatePendingItemState(
  id: string,
  patch: Partial<{
    approvalStatus: UpdateApprovalStatus;
    status: UpdatePendingStatus;
    validationSummary: string | null;
    appliedAt: string | null;
    approvedBy: string | null;
  }>
): PendingUpdateItem | null {
  const existing = getPendingUpdateById(id);
  if (!existing) return null;

  db.prepare(`
    UPDATE update_pending_items
    SET approval_status = ?,
        status = ?,
        validation_summary = ?,
        applied_at = ?,
        approved_by = ?
    WHERE id = ?
  `).run(
    patch.approvalStatus ?? existing.approvalStatus,
    patch.status ?? existing.status,
    patch.validationSummary !== undefined ? patch.validationSummary : existing.validationSummary,
    patch.appliedAt !== undefined ? patch.appliedAt : existing.appliedAt,
    patch.approvedBy !== undefined ? patch.approvedBy : existing.approvedBy,
    id
  );

  return getPendingUpdateById(id);
}

// --- Permanent Audit / Update History Log ---

export function appendUpdateHistoryLog(
  entry: Omit<UpdateHistoryLogRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
): UpdateHistoryLogRecord {
  const record: UpdateHistoryLogRecord = {
    id: entry.id || `uhist_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    engine: entry.engine,
    action: entry.action,
    actorUserId: entry.actorUserId,
    actorName: entry.actorName,
    previousVersion: entry.previousVersion,
    newVersion: entry.newVersion,
    source: entry.source,
    changesMade: entry.changesMade,
    validationResults: entry.validationResults,
    deploymentResult: entry.deploymentResult,
    rollbackStatus: entry.rollbackStatus,
    errorDetails: entry.errorDetails,
    createdAt: entry.createdAt || new Date().toISOString(),
  };

  db.prepare(`
    INSERT INTO update_history_logs (
      id, engine, action, actor_user_id, actor_name, previous_version, new_version,
      source, changes_made_json, validation_results, deployment_result, rollback_status,
      error_details, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id,
    record.engine,
    record.action,
    record.actorUserId,
    record.actorName,
    record.previousVersion,
    record.newVersion,
    record.source,
    JSON.stringify(record.changesMade),
    record.validationResults,
    record.deploymentResult,
    record.rollbackStatus,
    record.errorDetails,
    record.createdAt
  );

  return record;
}

export function listUpdateHistoryLogs(limit = 60, engine?: UpdateEngineId): UpdateHistoryLogRecord[] {
  const rows = (
    engine
      ? db
          .prepare(
            `SELECT * FROM update_history_logs WHERE engine = ? ORDER BY created_at DESC LIMIT ?`
          )
          .all(engine, limit)
      : db.prepare(`SELECT * FROM update_history_logs ORDER BY created_at DESC LIMIT ?`).all(limit)
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    engine: String(r.engine) as UpdateEngineId,
    action: String(r.action),
    actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
    actorName: String(r.actor_name),
    previousVersion: r.previous_version ? String(r.previous_version) : null,
    newVersion: r.new_version ? String(r.new_version) : null,
    source: String(r.source),
    changesMade: safeDbJsonParse<string[]>(r.changes_made_json, [], `uhist:${String(r.id)}`),
    validationResults: String(r.validation_results),
    deploymentResult: String(r.deployment_result) as UpdateHistoryLogRecord['deploymentResult'],
    rollbackStatus: String(r.rollback_status) as UpdateHistoryLogRecord['rollbackStatus'],
    errorDetails: r.error_details ? String(r.error_details) : null,
    createdAt: String(r.created_at),
  }));
}

// --- Checkpoints ---

export function saveUpdateCheckpointRecord(cp: UpdateBackupCheckpoint): void {
  db.prepare(`
    INSERT INTO update_checkpoints (
      id, engine, label, checkpoint_type, version_tag, backup_file_name, sha256,
      size_bytes, db_integrity_ok, preserved_counts_json, created_by, created_at, restored_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    cp.id,
    cp.engine,
    cp.label,
    cp.checkpointType,
    cp.versionTag,
    cp.backupFileName,
    cp.sha256,
    cp.sizeBytes,
    cp.dbIntegrityOk ? 1 : 0,
    JSON.stringify(cp.preservedCounts),
    cp.createdBy,
    cp.createdAt,
    cp.restoredAt
  );
}

export function listUpdateCheckpoints(limit = 30): UpdateBackupCheckpoint[] {
  const rows = db
    .prepare(`SELECT * FROM update_checkpoints ORDER BY created_at DESC LIMIT ?`)
    .all(limit) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    engine: String(r.engine) as UpdateBackupCheckpoint['engine'],
    label: String(r.label),
    checkpointType: String(r.checkpoint_type) as UpdateBackupCheckpoint['checkpointType'],
    versionTag: String(r.version_tag),
    backupFileName: String(r.backup_file_name),
    sha256: String(r.sha256),
    sizeBytes: Number(r.size_bytes),
    dbIntegrityOk: Number(r.db_integrity_ok) === 1,
    preservedCounts: safeDbJsonParse<Record<string, number>>(
      r.preserved_counts_json,
      {},
      `cp:${String(r.id)}`
    ),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    restoredAt: r.restored_at ? String(r.restored_at) : null,
  }));
}

export function getUpdateCheckpointById(id: string): UpdateBackupCheckpoint | null {
  return listUpdateCheckpoints(100).find((c) => c.id === id) ?? null;
}

export function markCheckpointRestored(id: string): void {
  db.prepare(`UPDATE update_checkpoints SET restored_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    id
  );
}

// --- AI Config Versions ---

export function listAiConfigVersions(): AiConfigVersionRecord[] {
  const rows = db
    .prepare(`SELECT * FROM ai_config_versions ORDER BY is_active DESC, created_at DESC LIMIT 60`)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    versionLabel: String(r.version_label),
    moduleId: String(r.module_id) as AiConfigVersionRecord['moduleId'],
    primaryModel: String(r.primary_model),
    fallbackModel: String(r.fallback_model),
    promptSummary: String(r.prompt_summary),
    validationPassed: Number(r.validation_passed) === 1,
    validationReport: String(r.validation_report),
    isActive: Number(r.is_active) === 1,
    previousVersionId: r.previous_version_id ? String(r.previous_version_id) : null,
    createdAt: String(r.created_at),
    activatedAt: r.activated_at ? String(r.activated_at) : null,
  }));
}

export function saveAiConfigVersion(cfg: AiConfigVersionRecord): void {
  db.prepare(`
    INSERT INTO ai_config_versions (
      id, version_label, module_id, primary_model, fallback_model, prompt_summary,
      validation_passed, validation_report, is_active, previous_version_id, created_at, activated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      validation_passed = excluded.validation_passed,
      validation_report = excluded.validation_report,
      is_active = excluded.is_active,
      activated_at = excluded.activated_at
  `).run(
    cfg.id,
    cfg.versionLabel,
    cfg.moduleId,
    cfg.primaryModel,
    cfg.fallbackModel,
    cfg.promptSummary,
    cfg.validationPassed ? 1 : 0,
    cfg.validationReport,
    cfg.isActive ? 1 : 0,
    cfg.previousVersionId,
    cfg.createdAt,
    cfg.activatedAt
  );
}

export function activateAiConfigVersionInDb(id: string): AiConfigVersionRecord | null {
  const all = listAiConfigVersions();
  const target = all.find((c) => c.id === id);
  if (!target || !target.validationPassed) return null;

  const now = new Date().toISOString();
  db.exec(`BEGIN IMMEDIATE`);
  try {
    db.prepare(`UPDATE ai_config_versions SET is_active = 0 WHERE module_id = ?`).run(
      target.moduleId
    );
    db.prepare(`UPDATE ai_config_versions SET is_active = 1, activated_at = ? WHERE id = ?`).run(
      now,
      target.id
    );
    db.exec(`COMMIT`);
  } catch (err) {
    db.exec(`ROLLBACK`);
    throw err;
  }
  return listAiConfigVersions().find((c) => c.id === id) ?? null;
}

// --- Notification Preferences ---

export function getUpdateNotificationPrefs(userId?: string | null): UpdateNotificationPreferences {
  const scopeId = userId ? `user:${userId}` : '__workspace__';
  const row = db
    .prepare(`SELECT prefs_json FROM update_notification_prefs WHERE scope_id = ?`)
    .get(scopeId) as { prefs_json?: string } | undefined;

  if (!row && userId) {
    // fallback to workspace default if user hasn't customized
    const globalRow = db
      .prepare(`SELECT prefs_json FROM update_notification_prefs WHERE scope_id = '__workspace__'`)
      .get() as { prefs_json?: string } | undefined;
    if (globalRow) {
      return {
        ...DEFAULT_UPDATE_NOTIFICATION_PREFS,
        ...safeDbJsonParse<Partial<UpdateNotificationPreferences>>(
          globalRow.prefs_json,
          {},
          'update_notif_global'
        ),
        criticalSecurityAlertsAlwaysOn: true,
      };
    }
  }

  if (!row) return DEFAULT_UPDATE_NOTIFICATION_PREFS;
  return {
    ...DEFAULT_UPDATE_NOTIFICATION_PREFS,
    ...safeDbJsonParse<Partial<UpdateNotificationPreferences>>(
      row.prefs_json,
      {},
      `update_notif:${scopeId}`
    ),
    criticalSecurityAlertsAlwaysOn: true,
  };
}

export function saveUpdateNotificationPrefs(
  patch: Partial<UpdateNotificationPreferences>,
  userId?: string | null
): UpdateNotificationPreferences {
  const scopeId = userId ? `user:${userId}` : '__workspace__';
  const current = getUpdateNotificationPrefs(userId);
  const merged: UpdateNotificationPreferences = {
    ...current,
    ...patch,
    criticalSecurityAlertsAlwaysOn: true, // non-suppressible security alerts guarantee
  };
  db.prepare(`
    INSERT INTO update_notification_prefs (scope_id, prefs_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(scope_id) DO UPDATE SET
      prefs_json = excluded.prefs_json,
      updated_at = excluded.updated_at
  `).run(scopeId, JSON.stringify(merged), new Date().toISOString());
  return merged;
}
