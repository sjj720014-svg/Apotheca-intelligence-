import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  DependencyAuditItem,
  DependencyVulnerability,
  UpdateBackupCheckpoint,
  UpdateEngineId,
} from '../src/types/apotheca.ts';
import { db } from './db.ts';
import { recordDbError } from './diagnostics.ts';
import {
  appendUpdateHistoryLog,
  getUpdateCheckpointById,
  markCheckpointRestored,
  saveUpdateCheckpointRecord,
} from './updateDb.ts';

function getBackupDir(): string {
  const customDbPath = process.env.APOTHECA_DB_PATH
    ? path.resolve(process.env.APOTHECA_DB_PATH)
    : null;
  if (customDbPath) {
    const base = path.basename(customDbPath, path.extname(customDbPath));
    return path.resolve(path.dirname(customDbPath), `${base}-backups`);
  }
  const isServerless = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (isServerless) {
    return path.join('/tmp', 'apotheca-data', 'backups');
  }
  return path.resolve(process.cwd(), 'data', 'backups');
}

export function getResolvedBackupDir(): string {
  const dir = getBackupDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function resolveConfinedBackupFile(fileName: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    throw new Error('Invalid backup filename');
  }
  const baseDir = getResolvedBackupDir();
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Backup path traversal blocked');
  }
  return resolved;
}

function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

const PRESERVED_DATA_TABLES = [
  'users',
  'user_preferences',
  'projects',
  'project_snapshots',
  'monitors',
  'monitor_alerts',
  'monitor_runs',
  'reports',
  'shared_reports',
  'academic_packs',
  'chat_sessions',
  'discovery_profiles',
  'connect_conversations',
  'connect_members',
  'connect_messages',
  'connect_message_reactions',
  'connect_attachments',
  'connect_notifications',
  'connect_notification_prefs',
  'connect_messaging_prefs',
  'connect_push_devices',
  'ai_config_versions',
  'update_engine_configs',
  'update_pending_items',
  'update_notification_prefs',
] as const;

const CORE_COUNT_TABLES = [
  'users',
  'projects',
  'reports',
  'monitors',
  'connect_conversations',
  'connect_messages',
  'discovery_profiles',
  'academic_packs',
] as const;

export function countDatabaseRecords(targetDb: DatabaseSync = db): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tbl of CORE_COUNT_TABLES) {
    try {
      const row = targetDb.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get() as { cnt?: number };
      counts[tbl] = Number(row?.cnt ?? 0);
    } catch {
      counts[tbl] = 0;
    }
  }
  return counts;
}

export function verifyDatabaseSchemaAndIntegrity(): {
  integrityOk: boolean;
  details: string;
  missingTables: string[];
} {
  try {
    const checkRow = db.prepare(`PRAGMA quick_check`).get() as { quick_check?: string } | undefined;
    const integrityOk = checkRow?.quick_check === 'ok';
    const existingRows = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const existingSet = new Set(existingRows.map((r) => r.name));
    const missingTables = CORE_COUNT_TABLES.filter((t) => !existingSet.has(t));
    return {
      integrityOk: integrityOk && missingTables.length === 0,
      details:
        integrityOk && missingTables.length === 0
          ? 'SQLite quick_check OK; all core schema tables verified.'
          : `Integrity=${checkRow?.quick_check || 'unknown'}; missing=[${missingTables.join(', ')}]`,
      missingTables,
    };
  } catch (err) {
    recordDbError('verifyDatabaseSchemaAndIntegrity', err);
    return {
      integrityOk: false,
      details: err instanceof Error ? err.message : 'Schema integrity check failed',
      missingTables: [],
    };
  }
}

export function createDatabaseBackupCheckpoint(params: {
  engine: UpdateEngineId | 'all';
  label: string;
  checkpointType: UpdateBackupCheckpoint['checkpointType'];
  versionTag: string;
  createdBy: string;
}): UpdateBackupCheckpoint {
  const id = `cp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const fileName = `apotheca_${params.engine}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}.sqlite`;
  const targetPath = resolveConfinedBackupFile(fileName);

  try {
    db.exec(`PRAGMA wal_checkpoint(TRUNCATE);`);
  } catch {
    // non-fatal if not in WAL mode
  }

  const escapedPath = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escapedPath}';`);

  // Verify backup integrity & core table presence by opening read-only
  let dbIntegrityOk = false;
  let preservedCounts: Record<string, number> = {};
  const verifyDb = new DatabaseSync(targetPath, { readOnly: true });
  try {
    const checkRow = verifyDb.prepare(`PRAGMA integrity_check`).get() as
      | { integrity_check?: string }
      | undefined;
    dbIntegrityOk = checkRow?.integrity_check === 'ok';
    preservedCounts = countDatabaseRecords(verifyDb);
  } finally {
    verifyDb.close();
  }

  const stat = fs.statSync(targetPath);
  const sha256 = computeFileSha256(targetPath);

  const checkpoint: UpdateBackupCheckpoint = {
    id,
    engine: params.engine,
    label: params.label.slice(0, 160),
    checkpointType: params.checkpointType,
    versionTag: params.versionTag,
    backupFileName: fileName,
    sha256,
    sizeBytes: stat.size,
    dbIntegrityOk,
    preservedCounts,
    createdBy: params.createdBy,
    createdAt: new Date().toISOString(),
    restoredAt: null,
  };

  saveUpdateCheckpointRecord(checkpoint);
  return checkpoint;
}

export function restoreDatabaseBackupCheckpoint(params: {
  checkpointId: string;
  actorUserId: string | null;
  actorName: string;
}): {
  restoredCheckpoint: UpdateBackupCheckpoint;
  safetyCheckpoint: UpdateBackupCheckpoint;
  restoredCounts: Record<string, number>;
} {
  const targetCp = getUpdateCheckpointById(params.checkpointId);
  if (!targetCp) {
    throw new Error('Backup checkpoint not found.');
  }

  const backupPath = resolveConfinedBackupFile(targetCp.backupFileName);
  if (!fs.existsSync(backupPath)) {
    throw new Error('Backup archive file is missing on disk.');
  }

  const actualHash = computeFileSha256(backupPath);
  if (actualHash !== targetCp.sha256) {
    throw new Error('Backup SHA-256 checksum mismatch; restore aborted for safety.');
  }

  // Validate backup file integrity & schema before touching live DB
  const verifyDb = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const check = verifyDb.prepare(`PRAGMA integrity_check`).get() as
      | { integrity_check?: string }
      | undefined;
    if (check?.integrity_check !== 'ok') {
      throw new Error('Backup SQLite integrity verification failed; restore aborted.');
    }
    const tableRows = verifyDb
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const existingSet = new Set(tableRows.map((r) => r.name));
    if (!existingSet.has('users') || !existingSet.has('projects') || !existingSet.has('reports')) {
      throw new Error('Backup is missing required core Apotheca schema tables.');
    }
  } finally {
    verifyDb.close();
  }

  // Create automatic safety checkpoint of current state prior to rollback
  const safetyCheckpoint = createDatabaseBackupCheckpoint({
    engine: targetCp.engine,
    label: `Pre-rollback safety snapshot (before restoring ${targetCp.label})`,
    checkpointType: 'pre_update',
    versionTag: targetCp.versionTag,
    createdBy: params.actorName,
  });

  const escapedBackupPath = backupPath.replace(/'/g, "''");
  db.exec(`ATTACH DATABASE '${escapedBackupPath}' AS restore_src;`);
  try {
    const srcTablesRows = db
      .prepare(`SELECT name FROM restore_src.sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const srcTableSet = new Set(srcTablesRows.map((r) => r.name));

    const mainTablesRows = db
      .prepare(`SELECT name FROM main.sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const mainTableSet = new Set(mainTablesRows.map((r) => r.name));

    db.exec(`PRAGMA foreign_keys = OFF;`);
    db.exec(`BEGIN IMMEDIATE;`);
    try {
      for (const tbl of PRESERVED_DATA_TABLES) {
        if (!srcTableSet.has(tbl) || !mainTableSet.has(tbl)) continue;
        const mainCols = (
          db.prepare(`PRAGMA main.table_info(${tbl})`).all() as Array<{ name: string }>
        ).map((c) => c.name);
        const srcCols = new Set(
          (db.prepare(`PRAGMA restore_src.table_info(${tbl})`).all() as Array<{ name: string }>).map(
            (c) => c.name
          )
        );
        const commonCols = mainCols.filter((c) => srcCols.has(c));
        if (commonCols.length === 0) continue;

        const colList = commonCols.map((c) => `"${c}"`).join(', ');
        db.exec(`DELETE FROM main."${tbl}";`);
        db.exec(
          `INSERT INTO main."${tbl}" (${colList}) SELECT ${colList} FROM restore_src."${tbl}";`
        );
      }
      db.exec(`COMMIT;`);
    } catch (err) {
      db.exec(`ROLLBACK;`);
      throw err;
    } finally {
      db.exec(`PRAGMA foreign_keys = ON;`);
    }
  } finally {
    db.exec(`DETACH DATABASE restore_src;`);
  }

  markCheckpointRestored(targetCp.id);
  const restoredCounts = countDatabaseRecords(db);
  const updatedCp = getUpdateCheckpointById(targetCp.id)!;

  appendUpdateHistoryLog({
    engine: targetCp.engine === 'all' ? 'app' : targetCp.engine,
    action: 'rollback_checkpoint',
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    previousVersion: targetCp.versionTag,
    newVersion: targetCp.versionTag,
    source: `Checkpoint ${targetCp.id}`,
    changesMade: [
      `Restored SQLite workspace checkpoint "${targetCp.label}" (${targetCp.backupFileName})`,
      `Verified records preserved: users=${restoredCounts.users ?? 0}, projects=${restoredCounts.projects ?? 0}, reports=${restoredCounts.reports ?? 0}, messages=${restoredCounts.connect_messages ?? 0}`,
    ],
    validationResults: 'SHA-256 checksum & SQLite PRAGMA integrity_check passed.',
    deploymentResult: 'rolled_back',
    rollbackStatus: 'restored',
    errorDetails: null,
  });

  return {
    restoredCheckpoint: updatedCp,
    safetyCheckpoint,
    restoredCounts,
  };
}

// --- Real Dependency, Deprecation & OSV Vulnerability Audit ---

let depAuditCache: { checkedAt: string; items: DependencyAuditItem[] } | null = null;
let depAuditCachedAtMs = 0;
const DEP_AUDIT_CACHE_TTL_MS = 20 * 60 * 1000;

function normalizeSemver(raw: string): string {
  const cleaned = raw.trim().replace(/^[~^>=<\s]+/, '');
  const match = /\d+\.\d+\.\d+/.exec(cleaned);
  return match ? match[0] : cleaned;
}

function compareSemverUpdateType(
  installedRaw: string,
  latestRaw: string | null
): DependencyAuditItem['updateSeverity'] {
  if (!latestRaw) return 'unknown';
  const a = normalizeSemver(installedRaw).split('.').map(Number);
  const b = normalizeSemver(latestRaw).split('.').map(Number);
  if (a.length < 3 || b.length < 3 || a.some(Number.isNaN) || b.some(Number.isNaN)) {
    return installedRaw === latestRaw ? 'current' : 'unknown';
  }
  if (b[0] > a[0]) return 'major';
  if (b[0] === a[0] && b[1] > a[1]) return 'minor';
  if (b[0] === a[0] && b[1] === a[1] && b[2] > a[2]) return 'patch';
  return 'current';
}

async function fetchNpmPackageMeta(pkgName: string): Promise<{
  latestVersion: string | null;
  deprecatedNotice: string | null;
  ok: boolean;
}> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const url = `https://registry.npmjs.org/${encodeURIComponent(pkgName).replace(/%40/g, '@').replace(/%2F/g, '/')}`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/vnd.npm.install-v1+json' },
    });
    if (!res.ok) return { latestVersion: null, deprecatedNotice: null, ok: false };
    const json = (await res.json()) as {
      'dist-tags'?: { latest?: string };
      versions?: Record<string, { deprecated?: string }>;
    };
    const latest = json['dist-tags']?.latest ?? null;
    const deprecated =
      latest && json.versions?.[latest]?.deprecated ? String(json.versions[latest].deprecated) : null;
    return { latestVersion: latest, deprecatedNotice: deprecated, ok: true };
  } catch {
    return { latestVersion: null, deprecatedNotice: null, ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOsvBatch(
  packages: Array<{ name: string; version: string }>
): Promise<Map<string, DependencyVulnerability[]>> {
  const resultMap = new Map<string, DependencyVulnerability[]>();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch('https://api.osv.dev/v1/querybatch', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queries: packages.map((p) => ({
          version: normalizeSemver(p.version),
          package: { name: p.name, ecosystem: 'npm' },
        })),
      }),
    });
    if (!res.ok) return resultMap;
    const json = (await res.json()) as {
      results?: Array<{
        vulns?: Array<{
          id?: string;
          summary?: string;
          details?: string;
          references?: Array<{ url?: string }>;
          database_specific?: { severity?: string };
          affected?: Array<{
            ranges?: Array<{ events?: Array<{ fixed?: string }> }>;
          }>;
        }>;
      }>;
    };

    const list = json.results ?? [];
    packages.forEach((pkg, idx) => {
      const vulns = list[idx]?.vulns ?? [];
      if (vulns.length > 0) {
        resultMap.set(
          pkg.name,
          vulns.slice(0, 5).map((v) => {
            const rawSev = (v.database_specific?.severity || '').toLowerCase();
            const sev: DependencyVulnerability['severity'] =
              rawSev === 'critical' || rawSev === 'high' || rawSev === 'moderate' || rawSev === 'low'
                ? rawSev
                : 'unknown';
            const fixed =
              v.affected?.[0]?.ranges?.[0]?.events?.find((e) => e.fixed)?.fixed ?? null;
            return {
              id: v.id || 'OSV-ADVISORY',
              summary: (v.summary || v.details || 'Security advisory reported in OSV database').slice(
                0,
                220
              ),
              severity: sev,
              fixedVersion: fixed,
              referenceUrl: v.references?.[0]?.url ?? (v.id ? `https://osv.dev/vulnerability/${v.id}` : null),
            };
          })
        );
      }
    });
  } catch {
    // offline or timeout — return empty map gracefully
  } finally {
    clearTimeout(timer);
  }
  return resultMap;
}

export async function auditPackageDependencies(force = false): Promise<{
  checkedAt: string | null;
  items: DependencyAuditItem[];
}> {
  if (!force && depAuditCache && Date.now() - depAuditCachedAtMs < DEP_AUDIT_CACHE_TTL_MS) {
    return depAuditCache;
  }

  const pkgPath = path.resolve(process.cwd(), 'package.json');
  const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  const entries: Array<{ name: string; version: string; isDev: boolean }> = [
    ...Object.entries(raw.dependencies ?? {}).map(([name, version]) => ({
      name,
      version,
      isDev: false,
    })),
    ...Object.entries(raw.devDependencies ?? {}).map(([name, version]) => ({
      name,
      version,
      isDev: true,
    })),
  ];

  const skipNetwork = process.env.APOTHECA_SKIP_NETWORK_AUDIT === '1';
  if (skipNetwork) {
    return {
      checkedAt: new Date().toISOString(),
      items: entries.map((e) => ({
        name: e.name,
        installedVersion: normalizeSemver(e.version),
        latestVersion: null,
        isDev: e.isDev,
        deprecatedNotice: null,
        updateAvailable: false,
        updateSeverity: 'unknown',
        vulnerabilities: [],
        auditStatus: 'offline_or_skipped',
      })),
    };
  }

  // Run OSV batch query + concurrency-capped npm registry lookups
  const osvPromise = fetchOsvBatch(entries.map((e) => ({ name: e.name, version: e.version })));

  const npmMetaMap = new Map<
    string,
    { latestVersion: string | null; deprecatedNotice: string | null; ok: boolean }
  >();
  const concurrency = 6;
  for (let i = 0; i < entries.length; i += concurrency) {
    const slice = entries.slice(i, i + concurrency);
    const settled = await Promise.all(slice.map((s) => fetchNpmPackageMeta(s.name)));
    slice.forEach((s, idx) => {
      npmMetaMap.set(s.name, settled[idx]);
    });
  }

  const osvMap = await osvPromise;
  const items: DependencyAuditItem[] = entries.map((e) => {
    const installed = normalizeSemver(e.version);
    const npmMeta = npmMetaMap.get(e.name);
    const latest = npmMeta?.latestVersion ?? null;
    const sev = compareSemverUpdateType(installed, latest);
    const vulns = osvMap.get(e.name) ?? [];
    return {
      name: e.name,
      installedVersion: installed,
      latestVersion: latest,
      isDev: e.isDev,
      deprecatedNotice: npmMeta?.deprecatedNotice ?? null,
      updateAvailable: sev === 'patch' || sev === 'minor' || sev === 'major',
      updateSeverity: sev,
      vulnerabilities: vulns,
      auditStatus: npmMeta?.ok ? 'verified' : 'offline_or_skipped',
    };
  });

  const checkedAt = new Date().toISOString();
  depAuditCache = { checkedAt, items };
  depAuditCachedAtMs = Date.now();
  return depAuditCache;
}
