import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { recordDbError } from './diagnostics.ts';
import type {
  AcademicStudyPack,
  ChatMessage,
  DatabaseHealthItem,
  GeneratedReport,
  MonitorAlert,
  MonitorFrequency,
  MonitorRunLog,
  MonitorTargetType,
  ProjectSnapshot,
  ReportConfig,
  ResearchMonitor,
  ResearchProject,
  ResearchProjectData,
  RevisionSession,
  RevisionSessionSummary,
  SavedDiscoveryItem,
  SourceStatus,
  UserPreferences,
  UserProfile,
} from '../src/types/apotheca.ts';
import {
  getRevisionCounts,
  normalizeRevisionSession,
  summarizeRevisionSession,
} from '../src/utils/revisionReview.ts';

const IS_SERVERLESS = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_DIR = IS_SERVERLESS
  ? path.join('/tmp', 'apotheca-data')
  : path.resolve(process.cwd(), 'data');
const DB_PATH = process.env.APOTHECA_DB_PATH
  ? path.resolve(process.env.APOTHECA_DB_PATH)
  : path.join(DATA_DIR, 'apotheca.db');
const DB_PARENT = path.dirname(DB_PATH);
if (!fs.existsSync(DB_PARENT)) {
  fs.mkdirSync(DB_PARENT, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);

export function safeDbJsonParse<T>(raw: unknown, fallback: T, context: string): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch (err) {
    recordDbError(`json_parse:${context}`, err);
    return fallback;
  }
}

export function pingDatabase(): boolean {
  try {
    const row = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch (err) {
    recordDbError('pingDatabase', err);
    return false;
  }
}

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'researcher',
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY,
    prefs_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    query TEXT NOT NULL,
    medication TEXT NOT NULL,
    disease TEXT NOT NULL,
    drug_class TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_verified_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS project_snapshots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    summary TEXT NOT NULL,
    diff_summary TEXT,
    data_json TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monitors (
    id TEXT PRIMARY KEY,
    target_name TEXT NOT NULL,
    target_type TEXT NOT NULL,
    query TEXT NOT NULL,
    frequency TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_checked_at TEXT,
    last_successful_update_at TEXT,
    next_run_at TEXT,
    last_status TEXT NOT NULL DEFAULT 'never_run',
    last_error TEXT,
    baseline_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS monitor_alerts (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL,
    target_name TEXT NOT NULL,
    target_type TEXT NOT NULL,
    source_name TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    published_date TEXT NOT NULL,
    detected_at TEXT NOT NULL,
    what_changed TEXT NOT NULL,
    scientific_significance TEXT NOT NULL,
    updated_summary TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    raw_json TEXT,
    FOREIGN KEY (monitor_id) REFERENCES monitors(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monitor_runs (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    status TEXT NOT NULL,
    sources_checked_json TEXT NOT NULL,
    new_items_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    FOREIGN KEY (monitor_id) REFERENCES monitors(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    project_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    style TEXT NOT NULL,
    length TEXT NOT NULL,
    depth TEXT NOT NULL,
    citation_style TEXT NOT NULL,
    language TEXT NOT NULL,
    created_at TEXT NOT NULL,
    report_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shared_reports (
    share_token TEXT PRIMARY KEY,
    report_id TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS academic_packs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    pack_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS db_telemetry (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    latency_ms INTEGER,
    last_success_at TEXT,
    details TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    project_id TEXT,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    messages_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS discovery_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    category_or_area TEXT NOT NULL,
    confidence_level TEXT NOT NULL,
    created_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS revision_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    document_title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_review',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    session_json TEXT NOT NULL
  );

  -- APOTHECA CONNECT TABLES
  CREATE TABLE IF NOT EXISTS connect_conversations (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL, -- 'direct' | 'group' | 'announcement'
    title TEXT NOT NULL,
    description TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_message_at TEXT,
    last_message_preview TEXT,
    last_message_sender_name TEXT
  );

  CREATE TABLE IF NOT EXISTS connect_members (
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member', -- 'admin' | 'member'
    joined_at TEXT NOT NULL,
    last_read_at TEXT,
    last_read_message_id TEXT,
    muted_until TEXT,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (conversation_id, user_id),
    FOREIGN KEY (conversation_id) REFERENCES connect_conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS connect_messages (
    id TEXT PRIMARY KEY,
    client_temp_id TEXT,
    conversation_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    body TEXT NOT NULL,
    reply_to_message_id TEXT,
    forwarded_from_message_id TEXT,
    forwarded_from_sender_name TEXT,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    delivered_to_json TEXT NOT NULL DEFAULT '[]',
    read_by_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'sent',
    edited_at TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES connect_conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS connect_message_reactions (
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    emoji TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji),
    FOREIGN KEY (message_id) REFERENCES connect_messages(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS connect_attachments (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    uploader_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    mime_type TEXT,
    size_bytes INTEGER,
    reference_id TEXT,
    data_url TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES connect_conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (message_id) REFERENCES connect_messages(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS connect_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    category TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    channel_id TEXT NOT NULL DEFAULT 'system_updates',
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    source_label TEXT NOT NULL,
    deep_link_json TEXT,
    dedupe_key TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    is_important INTEGER NOT NULL DEFAULT 0,
    is_dismissed INTEGER NOT NULL DEFAULT 0,
    read_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connect_notification_prefs (
    user_id TEXT PRIMARY KEY,
    prefs_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS connect_messaging_prefs (
    user_id TEXT PRIMARY KEY,
    prefs_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS connect_push_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    device_label TEXT NOT NULL,
    push_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_active_at TEXT NOT NULL,
    UNIQUE (user_id, push_token),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_connect_messages_conv_created
    ON connect_messages (conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_connect_members_user
    ON connect_members (user_id, conversation_id);
  CREATE INDEX IF NOT EXISTS idx_connect_notifications_user_state
    ON connect_notifications (user_id, is_dismissed, is_read, created_at);
  CREATE INDEX IF NOT EXISTS idx_connect_notifications_dedupe
    ON connect_notifications (user_id, dedupe_key);
`);

// Safe additive migrations for existing SQLite databases
for (const alterSql of [
  `ALTER TABLE projects ADD COLUMN user_id TEXT`,
  `ALTER TABLE monitors ADD COLUMN user_id TEXT`,
  `ALTER TABLE reports ADD COLUMN user_id TEXT`,
  `ALTER TABLE chat_sessions ADD COLUMN user_id TEXT`,
]) {
  try {
    db.exec(alterSql);
  } catch {
    // Column already exists
  }
}

try {
  const repSchema = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'reports'`)
    .get() as { sql?: string } | undefined;
  if (repSchema?.sql && /REFERENCES\s+projects/i.test(repSchema.sql)) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN TRANSACTION;
      CREATE TABLE reports_migrated (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        project_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        style TEXT NOT NULL,
        length TEXT NOT NULL,
        depth TEXT NOT NULL,
        citation_style TEXT NOT NULL,
        language TEXT NOT NULL,
        created_at TEXT NOT NULL,
        report_json TEXT NOT NULL
      );
      INSERT INTO reports_migrated (id, project_id, title, style, length, depth, citation_style, language, created_at, report_json)
      SELECT id, project_id, title, style, length, depth, citation_style, language, created_at, report_json FROM reports;
      DROP TABLE reports;
      ALTER TABLE reports_migrated RENAME TO reports;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }
} catch (migErr) {
  recordDbError('reports_fk_migration', migErr);
  db.exec(`PRAGMA foreign_keys = ON;`);
}

export interface MonitorBaseline {
  pmids: string[];
  nctIds: string[];
  recallNumbers: string[];
  approvalKeys: string[];
  guidelineUrls: string[];
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultMode: 'research',
  defaultModelMode: 'gemini-3.1-flash-lite',
  defaultCitationStyle: 'Vancouver',
  defaultLanguage: 'English',
  darkMode: false,
  humanizerEnabled: true,
  preferredWritingStyle: 'Academic Research',
  autoScientificVerification: true,
  autoReferenceVerification: true,
  showOriginalVsRevised: true,
};

// --- Users & Sessions ---

export interface StoredUserRecord extends UserProfile {
  passwordHash: string;
  passwordSalt: string;
}

export function createUser(user: StoredUserRecord): void {
  db.prepare(`
    INSERT INTO users (id, email, display_name, role, password_hash, password_salt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    user.id,
    user.email.toLowerCase(),
    user.displayName,
    user.role,
    user.passwordHash,
    user.passwordSalt,
    user.createdAt
  );
}

export function getUserByEmail(email: string): StoredUserRecord | null {
  const r = db
    .prepare(
      `SELECT id, email, display_name, role, password_hash, password_salt, created_at
       FROM users WHERE email = ?`
    )
    .get(email.toLowerCase()) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    email: String(r.email),
    displayName: String(r.display_name),
    role: String(r.role) as UserProfile['role'],
    passwordHash: String(r.password_hash),
    passwordSalt: String(r.password_salt),
    createdAt: String(r.created_at),
  };
}

export function getUserById(id: string): UserProfile | null {
  const r = db
    .prepare(`SELECT id, email, display_name, role, created_at FROM users WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    email: String(r.email),
    displayName: String(r.display_name),
    role: String(r.role) as UserProfile['role'],
    createdAt: String(r.created_at),
  };
}

export function saveSession(tokenHash: string, userId: string, expiresAt: string): void {
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, new Date().toISOString(), expiresAt);
}

export function getSessionUser(tokenHash: string): UserProfile | null {
  const r = db
    .prepare(
      `SELECT s.expires_at, u.id, u.email, u.display_name, u.role, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;
  if (!r) return null;

  if (new Date(String(r.expires_at)).getTime() <= Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }

  return {
    id: String(r.id),
    email: String(r.email),
    displayName: String(r.display_name),
    role: String(r.role) as UserProfile['role'],
    createdAt: String(r.created_at),
  };
}

export function deleteSession(tokenHash: string): void {
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
}

export function purgeExpiredSessions(): number {
  try {
    const res = db
      .prepare(`DELETE FROM sessions WHERE expires_at <= ?`)
      .run(new Date().toISOString());
    return Number(res.changes ?? 0);
  } catch (err) {
    recordDbError('purgeExpiredSessions', err);
    return 0;
  }
}

export function getUserPreferences(userId: string): UserPreferences {
  const r = db
    .prepare(`SELECT prefs_json FROM user_preferences WHERE user_id = ?`)
    .get(userId) as Record<string, unknown> | undefined;
  if (!r) return { ...DEFAULT_USER_PREFERENCES };
  try {
    const parsed = JSON.parse(String(r.prefs_json)) as Partial<UserPreferences>;
    return { ...DEFAULT_USER_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveUserPreferences(userId: string, prefs: Partial<UserPreferences>): UserPreferences {
  const merged = { ...getUserPreferences(userId), ...prefs };
  db.prepare(`
    INSERT INTO user_preferences (user_id, prefs_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      prefs_json = excluded.prefs_json,
      updated_at = excluded.updated_at
  `).run(userId, JSON.stringify(merged), new Date().toISOString());
  return merged;
}

// --- Projects & Snapshots ---

export function listProjects(userId?: string | null): ResearchProject[] {
  const rows = userId
    ? (db
        .prepare(
          `SELECT id, title, query, medication, disease, drug_class, created_at, updated_at, last_verified_at, version, data_json
           FROM projects WHERE user_id IS NULL OR user_id = ? ORDER BY updated_at DESC`
        )
        .all(userId) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT id, title, query, medication, disease, drug_class, created_at, updated_at, last_verified_at, version, data_json
           FROM projects WHERE user_id IS NULL ORDER BY updated_at DESC`
        )
        .all() as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    query: String(r.query),
    medication: String(r.medication),
    disease: String(r.disease),
    drugClass: String(r.drug_class),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    lastVerifiedAt: String(r.last_verified_at),
    version: Number(r.version),
    data: safeDbJsonParse<ResearchProjectData>(
      r.data_json,
      {} as ResearchProjectData,
      `project:${String(r.id)}`
    ),
  }));
}

export function getProject(id: string, userId?: string | null): ResearchProject | null {
  const r = db
    .prepare(
      `SELECT id, title, query, medication, disease, drug_class, created_at, updated_at, last_verified_at, version, data_json, user_id
       FROM projects WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;

  if (!r) return null;
  const ownerId = r.user_id ? String(r.user_id) : null;
  if (ownerId && ownerId !== userId) {
    return null;
  }

  return {
    id: String(r.id),
    title: String(r.title),
    query: String(r.query),
    medication: String(r.medication),
    disease: String(r.disease),
    drugClass: String(r.drug_class),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    lastVerifiedAt: String(r.last_verified_at),
    version: Number(r.version),
    data: safeDbJsonParse<ResearchProjectData>(
      r.data_json,
      {} as ResearchProjectData,
      `project:${String(r.id)}`
    ),
  };
}

export function saveProject(
  project: ResearchProject,
  diffSummary: string | null = null,
  userId: string | null = null
): void {
  const insertProj = db.prepare(`
    INSERT INTO projects (id, title, query, medication, disease, drug_class, created_at, updated_at, last_verified_at, version, data_json, user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      query = excluded.query,
      medication = excluded.medication,
      disease = excluded.disease,
      drug_class = excluded.drug_class,
      updated_at = excluded.updated_at,
      last_verified_at = excluded.last_verified_at,
      version = excluded.version,
      data_json = excluded.data_json
  `);

  insertProj.run(
    project.id,
    project.title,
    project.query,
    project.medication,
    project.disease,
    project.drugClass,
    project.createdAt,
    project.updatedAt,
    project.lastVerifiedAt,
    project.version,
    JSON.stringify(project.data),
    userId
  );

  const snapshotId = `${project.id}_v${project.version}_${Date.now()}`;
  db.prepare(`
    INSERT INTO project_snapshots (id, project_id, version, created_at, summary, diff_summary, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    snapshotId,
    project.id,
    project.version,
    project.updatedAt,
    project.data.executiveSummary,
    diffSummary,
    JSON.stringify(project.data)
  );
}

export function deleteProject(id: string, userId?: string | null): boolean {
  const existing = getProject(id, userId);
  if (!existing) return false;
  db.prepare(`DELETE FROM projects WHERE id = ?`).run(id);
  return true;
}

export function listProjectSnapshots(projectId: string): ProjectSnapshot[] {
  const rows = db
    .prepare(
      `SELECT id, project_id, version, created_at, summary, diff_summary, data_json
       FROM project_snapshots WHERE project_id = ? ORDER BY version DESC`
    )
    .all(projectId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    projectId: String(r.project_id),
    version: Number(r.version),
    createdAt: String(r.created_at),
    summary: String(r.summary),
    diffSummary: r.diff_summary ? String(r.diff_summary) : null,
    data: safeDbJsonParse<ResearchProjectData>(
      r.data_json,
      {} as ResearchProjectData,
      `snapshot:${String(r.id)}`
    ),
  }));
}

// --- Monitors & Alerts ---

function mapMonitorRow(r: Record<string, unknown>): ResearchMonitor {
  return {
    id: String(r.id),
    targetName: String(r.target_name),
    targetType: String(r.target_type) as MonitorTargetType,
    query: String(r.query),
    frequency: String(r.frequency) as MonitorFrequency,
    enabled: Boolean(r.enabled),
    createdAt: String(r.created_at),
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
    lastSuccessfulUpdateAt: r.last_successful_update_at ? String(r.last_successful_update_at) : null,
    nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
    lastStatus: String(r.last_status) as ResearchMonitor['lastStatus'],
    lastError: r.last_error ? String(r.last_error) : null,
  };
}

export function listMonitors(userId?: string | null): ResearchMonitor[] {
  const rows = userId
    ? (db
        .prepare(
          `SELECT id, target_name, target_type, query, frequency, enabled, created_at,
                  last_checked_at, last_successful_update_at, next_run_at, last_status, last_error
           FROM monitors WHERE user_id IS NULL OR user_id = ? ORDER BY created_at DESC`
        )
        .all(userId) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT id, target_name, target_type, query, frequency, enabled, created_at,
                  last_checked_at, last_successful_update_at, next_run_at, last_status, last_error
           FROM monitors WHERE user_id IS NULL ORDER BY created_at DESC`
        )
        .all() as Array<Record<string, unknown>>);

  return rows.map(mapMonitorRow);
}

export function listAllEnabledMonitors(): ResearchMonitor[] {
  const rows = db
    .prepare(
      `SELECT id, target_name, target_type, query, frequency, enabled, created_at,
              last_checked_at, last_successful_update_at, next_run_at, last_status, last_error
       FROM monitors WHERE enabled = 1 ORDER BY created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapMonitorRow);
}

export function getMonitorWithBaseline(
  id: string,
  userId?: string | null,
  bypassAuth = false
): (ResearchMonitor & { baseline: MonitorBaseline }) | null {
  const r = db
    .prepare(
      `SELECT id, user_id, target_name, target_type, query, frequency, enabled, created_at,
              last_checked_at, last_successful_update_at, next_run_at, last_status, last_error, baseline_json
       FROM monitors WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!r) return null;

  if (!bypassAuth) {
    const ownerId = r.user_id ? String(r.user_id) : null;
    if (ownerId && ownerId !== userId) {
      return null;
    }
  }

  let baseline: MonitorBaseline = {
    pmids: [],
    nctIds: [],
    recallNumbers: [],
    approvalKeys: [],
    guidelineUrls: [],
  };
  try {
    const parsed = JSON.parse(String(r.baseline_json || '{}')) as Partial<MonitorBaseline>;
    baseline = {
      pmids: parsed.pmids ?? [],
      nctIds: parsed.nctIds ?? [],
      recallNumbers: parsed.recallNumbers ?? [],
      approvalKeys: parsed.approvalKeys ?? [],
      guidelineUrls: parsed.guidelineUrls ?? [],
    };
  } catch {
    // Keep empty baseline
  }

  return {
    ...mapMonitorRow(r),
    baseline,
  };
}

export function getMonitorOwnerId(monitorId: string): string | null {
  const r = db.prepare(`SELECT user_id FROM monitors WHERE id = ?`).get(monitorId) as
    | { user_id?: unknown }
    | undefined;
  return r?.user_id ? String(r.user_id) : null;
}

export function createMonitor(
  monitor: ResearchMonitor,
  baseline?: MonitorBaseline,
  userId: string | null = null
): void {
  db.prepare(`
    INSERT INTO monitors (id, user_id, target_name, target_type, query, frequency, enabled, created_at, last_checked_at, last_successful_update_at, next_run_at, last_status, last_error, baseline_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    monitor.id,
    userId,
    monitor.targetName,
    monitor.targetType,
    monitor.query,
    monitor.frequency,
    monitor.enabled ? 1 : 0,
    monitor.createdAt,
    monitor.lastCheckedAt,
    monitor.lastSuccessfulUpdateAt,
    monitor.nextRunAt,
    monitor.lastStatus,
    monitor.lastError,
    JSON.stringify(
      baseline ?? { pmids: [], nctIds: [], recallNumbers: [], approvalKeys: [], guidelineUrls: [] }
    )
  );
}

export function updateMonitorState(
  id: string,
  updates: {
    enabled?: boolean;
    frequency?: MonitorFrequency;
    lastCheckedAt?: string;
    lastSuccessfulUpdateAt?: string | null;
    nextRunAt?: string | null;
    lastStatus?: ResearchMonitor['lastStatus'];
    lastError?: string | null;
    baseline?: MonitorBaseline;
  },
  userId?: string | null,
  bypassAuth = false
): boolean {
  const existing = getMonitorWithBaseline(id, userId, bypassAuth);
  if (!existing) return false;

  db.prepare(`
    UPDATE monitors SET
      enabled = ?,
      frequency = ?,
      last_checked_at = ?,
      last_successful_update_at = ?,
      next_run_at = ?,
      last_status = ?,
      last_error = ?,
      baseline_json = ?
    WHERE id = ?
  `).run(
    (updates.enabled ?? existing.enabled) ? 1 : 0,
    updates.frequency ?? existing.frequency,
    updates.lastCheckedAt ?? existing.lastCheckedAt,
    updates.lastSuccessfulUpdateAt !== undefined
      ? updates.lastSuccessfulUpdateAt
      : existing.lastSuccessfulUpdateAt,
    updates.nextRunAt !== undefined ? updates.nextRunAt : existing.nextRunAt,
    updates.lastStatus ?? existing.lastStatus,
    updates.lastError !== undefined ? updates.lastError : existing.lastError,
    JSON.stringify(updates.baseline ?? existing.baseline),
    id
  );
  return true;
}

export function deleteMonitor(id: string, userId?: string | null): boolean {
  const existing = getMonitorWithBaseline(id, userId);
  if (!existing) return false;
  db.prepare(`DELETE FROM monitors WHERE id = ?`).run(id);
  return true;
}

export function saveMonitorAlert(alert: MonitorAlert): void {
  db.prepare(`
    INSERT INTO monitor_alerts (id, monitor_id, target_name, target_type, source_name, title, url, published_date, detected_at, what_changed, scientific_significance, updated_summary, is_read, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    alert.id,
    alert.monitorId,
    alert.targetName,
    alert.targetType,
    alert.sourceName,
    alert.title,
    alert.url,
    alert.publishedDate,
    alert.detectedAt,
    alert.whatChanged,
    alert.scientificSignificance,
    alert.updatedSummary,
    alert.isRead ? 1 : 0,
    null
  );
}

export function listMonitorAlerts(limit = 100, userId?: string | null): MonitorAlert[] {
  const rows = userId
    ? (db
        .prepare(
          `SELECT a.id, a.monitor_id, a.target_name, a.target_type, a.source_name, a.title, a.url, a.published_date, a.detected_at, a.what_changed, a.scientific_significance, a.updated_summary, a.is_read
           FROM monitor_alerts a
           JOIN monitors m ON m.id = a.monitor_id
           WHERE m.user_id IS NULL OR m.user_id = ?
           ORDER BY a.detected_at DESC LIMIT ?`
        )
        .all(userId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT a.id, a.monitor_id, a.target_name, a.target_type, a.source_name, a.title, a.url, a.published_date, a.detected_at, a.what_changed, a.scientific_significance, a.updated_summary, a.is_read
           FROM monitor_alerts a
           JOIN monitors m ON m.id = a.monitor_id
           WHERE m.user_id IS NULL
           ORDER BY a.detected_at DESC LIMIT ?`
        )
        .all(limit) as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: String(r.id),
    monitorId: String(r.monitor_id),
    targetName: String(r.target_name),
    targetType: String(r.target_type) as MonitorTargetType,
    sourceName: String(r.source_name),
    title: String(r.title),
    url: String(r.url),
    publishedDate: String(r.published_date),
    detectedAt: String(r.detected_at),
    whatChanged: String(r.what_changed),
    scientificSignificance: String(r.scientific_significance),
    updatedSummary: String(r.updated_summary),
    isRead: Boolean(r.is_read),
  }));
}

export function markAlertRead(alertId: string | 'all', userId?: string | null): boolean {
  if (alertId === 'all') {
    if (userId) {
      db.prepare(
        `UPDATE monitor_alerts SET is_read = 1
         WHERE monitor_id IN (SELECT id FROM monitors WHERE user_id IS NULL OR user_id = ?)`
      ).run(userId);
    } else {
      db.prepare(
        `UPDATE monitor_alerts SET is_read = 1
         WHERE monitor_id IN (SELECT id FROM monitors WHERE user_id IS NULL)`
      ).run();
    }
    return true;
  }

  const row = db
    .prepare(
      `SELECT a.id, m.user_id
       FROM monitor_alerts a
       JOIN monitors m ON m.id = a.monitor_id
       WHERE a.id = ?`
    )
    .get(alertId) as { id: string; user_id: string | null } | undefined;

  if (!row) return false;
  const ownerId = row.user_id ? String(row.user_id) : null;
  if (ownerId && ownerId !== userId) return false;

  db.prepare(`UPDATE monitor_alerts SET is_read = 1 WHERE id = ?`).run(alertId);
  return true;
}

export function saveMonitorRun(run: MonitorRunLog): void {
  db.prepare(`
    INSERT INTO monitor_runs (id, monitor_id, started_at, finished_at, status, sources_checked_json, new_items_count, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    run.id,
    run.monitorId,
    run.startedAt,
    run.finishedAt,
    run.status,
    JSON.stringify(run.sourcesChecked),
    run.newItemsCount,
    run.errorMessage
  );
}

export function listMonitorRuns(limit = 40, userId?: string | null): MonitorRunLog[] {
  const rows = userId
    ? (db
        .prepare(
          `SELECT r.id, r.monitor_id, r.started_at, r.finished_at, r.status, r.sources_checked_json, r.new_items_count, r.error_message
           FROM monitor_runs r
           JOIN monitors m ON m.id = r.monitor_id
           WHERE m.user_id IS NULL OR m.user_id = ?
           ORDER BY r.finished_at DESC LIMIT ?`
        )
        .all(userId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT r.id, r.monitor_id, r.started_at, r.finished_at, r.status, r.sources_checked_json, r.new_items_count, r.error_message
           FROM monitor_runs r
           JOIN monitors m ON m.id = r.monitor_id
           WHERE m.user_id IS NULL
           ORDER BY r.finished_at DESC LIMIT ?`
        )
        .all(limit) as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: String(r.id),
    monitorId: String(r.monitor_id),
    startedAt: String(r.started_at),
    finishedAt: String(r.finished_at),
    status: String(r.status) as MonitorRunLog['status'],
    sourcesChecked: safeDbJsonParse<SourceStatus[]>(
      r.sources_checked_json,
      [],
      `monitor_run:${String(r.id)}`
    ),
    newItemsCount: Number(r.new_items_count),
    errorMessage: r.error_message ? String(r.error_message) : null,
  }));
}

// --- Reports & Share Links ---

export function saveReport(report: GeneratedReport, userId: string | null = null): void {
  db.prepare(`
    INSERT INTO reports (id, user_id, project_id, title, style, length, depth, citation_style, language, created_at, report_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      report_json = excluded.report_json
  `).run(
    report.id,
    userId,
    report.projectId,
    report.title,
    report.config.style,
    report.config.length,
    report.config.depth,
    report.config.citationStyle,
    report.config.language,
    report.createdAt,
    JSON.stringify(report)
  );
}

export function listReports(projectId?: string, userId?: string | null): GeneratedReport[] {
  let sql = `SELECT id, report_json FROM reports WHERE `;
  const params: Array<string> = [];
  if (userId) {
    sql += `(user_id IS NULL OR user_id = ?)`;
    params.push(userId);
  } else {
    sql += `user_id IS NULL`;
  }
  if (projectId) {
    sql += ` AND project_id = ?`;
    params.push(projectId);
  }
  sql += ` ORDER BY created_at DESC`;

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows
    .map((r) =>
      safeDbJsonParse<GeneratedReport | null>(r.report_json, null, `report:${String(r.id)}`)
    )
    .filter((item): item is GeneratedReport => item !== null);
}

export function getReport(id: string, userId?: string | null): GeneratedReport | null {
  const r = db
    .prepare(`SELECT report_json, user_id FROM reports WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  const ownerId = r.user_id ? String(r.user_id) : null;
  if (ownerId && ownerId !== userId) {
    return null;
  }
  return safeDbJsonParse<GeneratedReport | null>(r.report_json, null, `report:${id}`);
}

export function createShareableReportLink(
  shareToken: string,
  reportId: string,
  userId: string | null = null
): { shareToken: string; reportId: string; createdAt: string } {
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO shared_reports (share_token, report_id, created_by, created_at)
    VALUES (?, ?, ?, ?)
  `).run(shareToken, reportId, userId, createdAt);
  return { shareToken, reportId, createdAt };
}

export function getSharedReportByToken(shareToken: string): GeneratedReport | null {
  const r = db
    .prepare(
      `SELECT rep.id, rep.report_json
       FROM shared_reports sr
       JOIN reports rep ON rep.id = sr.report_id
       WHERE sr.share_token = ?`
    )
    .get(shareToken) as Record<string, unknown> | undefined;
  if (!r) return null;
  return safeDbJsonParse<GeneratedReport | null>(
    r.report_json,
    null,
    `shared_report:${String(r.id)}`
  );
}

export function isReportSharedWithToken(reportId: string, shareToken: string): boolean {
  const row = db
    .prepare(`SELECT 1 AS ok FROM shared_reports WHERE report_id = ? AND share_token = ?`)
    .get(reportId, shareToken) as { ok?: number } | undefined;
  return row?.ok === 1;
}

// --- Academic Study Packs ---

export function saveAcademicPack(pack: AcademicStudyPack, userId: string | null = null): void {
  db.prepare(`
    INSERT INTO academic_packs (id, user_id, title, source_type, created_at, pack_json)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      pack_json = excluded.pack_json
  `).run(pack.id, userId, pack.title, pack.sourceType, pack.createdAt, JSON.stringify(pack));
}

export function listAcademicPacks(userId?: string | null): AcademicStudyPack[] {
  const rows = userId
    ? (db
        .prepare(
          `SELECT id, pack_json FROM academic_packs WHERE user_id IS NULL OR user_id = ? ORDER BY created_at DESC LIMIT 30`
        )
        .all(userId) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT id, pack_json FROM academic_packs WHERE user_id IS NULL ORDER BY created_at DESC LIMIT 30`
        )
        .all() as Array<Record<string, unknown>>);
  return rows
    .map((r) =>
      safeDbJsonParse<AcademicStudyPack | null>(r.pack_json, null, `academic_pack:${String(r.id)}`)
    )
    .filter((item): item is AcademicStudyPack => item !== null);
}

export function deleteAcademicPack(id: string, userId?: string | null): boolean {
  const row = db
    .prepare(`SELECT user_id FROM academic_packs WHERE id = ?`)
    .get(id) as { user_id: string | null } | undefined;
  if (!row) return false;
  const ownerId = row.user_id ? String(row.user_id) : null;
  if (ownerId && ownerId !== userId) return false;
  db.prepare(`DELETE FROM academic_packs WHERE id = ?`).run(id);
  return true;
}

// --- Database Telemetry ---

export function recordDbTelemetry(item: DatabaseHealthItem): void {
  db.prepare(`
    INSERT INTO db_telemetry (id, name, category, status, latency_ms, last_success_at, details, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      status = excluded.status,
      latency_ms = excluded.latency_ms,
      last_success_at = COALESCE(excluded.last_success_at, db_telemetry.last_success_at),
      details = excluded.details,
      updated_at = excluded.updated_at
  `).run(
    item.id,
    item.name,
    item.category,
    item.status,
    item.latencyMs,
    item.lastSuccessAt,
    item.details,
    new Date().toISOString()
  );
}

export function listDbTelemetry(): DatabaseHealthItem[] {
  const rows = db
    .prepare(
      `SELECT id, name, category, status, latency_ms, last_success_at, details FROM db_telemetry ORDER BY name ASC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    category: String(r.category),
    status: String(r.status) as DatabaseHealthItem['status'],
    latencyMs: r.latency_ms !== null ? Number(r.latency_ms) : null,
    lastSuccessAt: r.last_success_at ? String(r.last_success_at) : null,
    details: String(r.details),
  }));
}

// --- Chat Sessions ---

function buildChatSessionId(projectId: string | null, userId?: string | null): string {
  const userScope = userId ? `u_${userId}` : 'guest';
  const projScope = projectId ? `p_${projectId}` : 'global';
  return `chat_${userScope}_${projScope}`;
}

export function getChatSession(
  projectId: string | null,
  userId?: string | null
): {
  id: string;
  projectId: string | null;
  model: string;
  messages: ChatMessage[];
} {
  const id = buildChatSessionId(projectId, userId);
  const r = db
    .prepare(`SELECT id, project_id, model, messages_json FROM chat_sessions WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;

  if (!r) {
    return {
      id,
      projectId,
      model: 'gemini-3.1-flash-lite',
      messages: [],
    };
  }

  return {
    id: String(r.id),
    projectId: r.project_id ? String(r.project_id) : null,
    model: String(r.model),
    messages: safeDbJsonParse<ChatMessage[]>(r.messages_json, [], `chat:${id}`),
  };
}

export function saveChatSession(
  projectId: string | null,
  model: string,
  messages: ChatMessage[],
  userId: string | null = null
): void {
  const id = buildChatSessionId(projectId, userId);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO chat_sessions (id, user_id, project_id, model, created_at, updated_at, messages_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      model = excluded.model,
      updated_at = excluded.updated_at,
      messages_json = excluded.messages_json
  `).run(id, userId, projectId, model, now, now, JSON.stringify(messages));
}

// --- Saved Disease, Discovery, Repurposing & Hypothesis Profiles ---

export function saveDiscoveryItem(item: SavedDiscoveryItem, userId: string | null = null): void {
  db.prepare(`
    INSERT INTO discovery_profiles (id, user_id, kind, title, category_or_area, confidence_level, created_at, payload_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      category_or_area = excluded.category_or_area,
      confidence_level = excluded.confidence_level,
      payload_json = excluded.payload_json
  `).run(
    item.id,
    userId,
    item.kind,
    item.title,
    item.categoryOrArea,
    item.confidenceLevel,
    item.createdAt,
    JSON.stringify(item.payload)
  );
}

export function listDiscoveryItems(
  userId?: string | null,
  kind?: SavedDiscoveryItem['kind']
): SavedDiscoveryItem[] {
  let sql = `SELECT id, kind, title, category_or_area, confidence_level, created_at, payload_json FROM discovery_profiles WHERE `;
  const params: Array<string> = [];
  if (userId) {
    sql += `(user_id IS NULL OR user_id = ?)`;
    params.push(userId);
  } else {
    sql += `user_id IS NULL`;
  }
  if (kind) {
    sql += ` AND kind = ?`;
    params.push(kind);
  }
  sql += ` ORDER BY created_at DESC LIMIT 40`;

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    kind: String(r.kind) as SavedDiscoveryItem['kind'],
    title: String(r.title),
    categoryOrArea: String(r.category_or_area),
    confidenceLevel: String(r.confidence_level) as SavedDiscoveryItem['confidenceLevel'],
    createdAt: String(r.created_at),
    payload: safeDbJsonParse<SavedDiscoveryItem['payload']>(
      r.payload_json,
      {} as SavedDiscoveryItem['payload'],
      `discovery:${String(r.id)}`
    ),
  }));
}

export function getDiscoveryItem(id: string, userId?: string | null): SavedDiscoveryItem | null {
  const r = db
    .prepare(
      `SELECT id, user_id, kind, title, category_or_area, confidence_level, created_at, payload_json
       FROM discovery_profiles WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  const ownerId = r.user_id ? String(r.user_id) : null;
  if (ownerId && ownerId !== userId) return null;
  return {
    id: String(r.id),
    kind: String(r.kind) as SavedDiscoveryItem['kind'],
    title: String(r.title),
    categoryOrArea: String(r.category_or_area),
    confidenceLevel: String(r.confidence_level) as SavedDiscoveryItem['confidenceLevel'],
    createdAt: String(r.created_at),
    payload: safeDbJsonParse<SavedDiscoveryItem['payload']>(
      r.payload_json,
      {} as SavedDiscoveryItem['payload'],
      `discovery:${id}`
    ),
  };
}

export function deleteDiscoveryItem(id: string, userId?: string | null): boolean {
  const existing = getDiscoveryItem(id, userId);
  if (!existing) return false;
  db.prepare(`DELETE FROM discovery_profiles WHERE id = ?`).run(id);
  return true;
}

export function saveRevisionSession(
  session: RevisionSession,
  userId?: string | null
): RevisionSession {
  const existingRow = db
    .prepare(`SELECT user_id FROM revision_sessions WHERE id = ?`)
    .get(session.id) as { user_id?: string | null } | undefined;

  if (existingRow) {
    const existingOwner = existingRow.user_id ? String(existingRow.user_id) : null;
    if (existingOwner !== (userId ?? null)) {
      throw new Error('Unauthorized revision session modification.');
    }
  }

  const normalized = normalizeRevisionSession(session);
  const counts = getRevisionCounts(normalized.paragraphs);
  const status = counts.isComplete ? 'completed' : 'in_review';

  db.prepare(
    `INSERT INTO revision_sessions (id, user_id, document_title, status, created_at, updated_at, version, session_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       document_title = excluded.document_title,
       status = excluded.status,
       updated_at = excluded.updated_at,
       version = excluded.version,
       session_json = excluded.session_json`
  ).run(
    normalized.id,
    userId ?? null,
    normalized.documentTitle,
    status,
    normalized.createdAt,
    normalized.updatedAt,
    normalized.version,
    JSON.stringify(normalized)
  );

  return normalized;
}

export function getRevisionSession(
  id: string,
  userId?: string | null
): RevisionSession | null {
  const r = db
    .prepare(`SELECT user_id, session_json FROM revision_sessions WHERE id = ?`)
    .get(id) as { user_id?: string | null; session_json?: unknown } | undefined;
  if (!r) return null;
  const ownerId = r.user_id ? String(r.user_id) : null;
  if (ownerId !== (userId ?? null)) {
    return null;
  }
  const parsed = safeDbJsonParse<RevisionSession | null>(
    r.session_json,
    null,
    `revision_session:${id}`
  );
  return parsed ? normalizeRevisionSession(parsed) : null;
}

export function listRevisionSessions(
  userId?: string | null,
  limit = 20
): RevisionSessionSummary[] {
  const rows = userId
    ? (db
        .prepare(
          `SELECT id, session_json FROM revision_sessions
           WHERE user_id = ?
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(userId, limit) as Array<{ id: string; session_json: unknown }>)
    : (db
        .prepare(
          `SELECT id, session_json FROM revision_sessions
           WHERE user_id IS NULL
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(limit) as Array<{ id: string; session_json: unknown }>);

  const out: RevisionSessionSummary[] = [];
  for (const r of rows) {
    const parsed = safeDbJsonParse<RevisionSession | null>(
      r.session_json,
      null,
      `revision_session_list:${r.id}`
    );
    if (parsed) {
      out.push(summarizeRevisionSession(normalizeRevisionSession(parsed)));
    }
  }
  return out;
}

export function deleteRevisionSession(id: string, userId?: string | null): boolean {
  const existing = getRevisionSession(id, userId);
  if (!existing) return false;
  db.prepare(`DELETE FROM revision_sessions WHERE id = ?`).run(id);
  return true;
}

export type { ReportConfig };
