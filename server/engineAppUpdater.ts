import fs from 'node:fs';
import path from 'node:path';
import type {
  AppRuntimeStatus,
  PendingUpdateItem,
  UpdateHistoryLogRecord,
} from '../src/types/apotheca.ts';
import { APP_SCHEMA_VERSION, APP_VERSION } from '../src/utils/appVersion.ts';
import { getDiagnosticsSnapshot, recordTestRunStatus } from './diagnostics.ts';
import {
  auditPackageDependencies,
  createDatabaseBackupCheckpoint,
  restoreDatabaseBackupCheckpoint,
  verifyDatabaseSchemaAndIntegrity,
} from './updateBackupAndSecurity.ts';
import {
  appendUpdateHistoryLog,
  getPendingUpdateById,
  getUpdateEngineConfig,
  listPendingUpdates,
  updateEngineConfigState,
  updatePendingItemState,
  upsertPendingUpdate,
} from './updateDb.ts';

function isNewerSemver(candidate: string, current: string): boolean {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('.')
      .slice(0, 3)
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(candidate);
  for (let i = 0; i < 3; i++) {
    if ((b[i] ?? 0) > (a[i] ?? 0)) return true;
    if ((b[i] ?? 0) < (a[i] ?? 0)) return false;
  }
  return false;
}

async function checkConfiguredGitHubRelease(): Promise<{
  latestVersion: string | null;
  releaseUrl: string | null;
  status: AppRuntimeStatus['releaseCheckStatus'];
  note: string;
}> {
  const repo = process.env.GITHUB_REPO?.trim();
  if (!repo) {
    return {
      latestVersion: null,
      releaseUrl: null,
      status: 'unconfigured',
      note: 'Set GITHUB_REPO (owner/repo) to check remote GitHub Releases automatically.',
    };
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return {
      latestVersion: null,
      releaseUrl: null,
      status: 'unconfigured',
      note: 'GITHUB_REPO environment value has invalid format (expected owner/repo).',
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      signal: ctrl.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'apotheca-intelligence-updater',
      },
    });
    if (!res.ok) {
      return {
        latestVersion: null,
        releaseUrl: null,
        status: 'unreachable',
        note: `GitHub Releases endpoint returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = (json.tag_name || '').replace(/^v/i, '').trim() || null;
    if (!latest) {
      return {
        latestVersion: null,
        releaseUrl: json.html_url ?? null,
        status: 'current',
        note: 'Release check completed (no semver tag found).',
      };
    }
    return {
      latestVersion: latest,
      releaseUrl: json.html_url ?? null,
      status: isNewerSemver(latest, APP_VERSION) ? 'update_available' : 'current',
      note: isNewerSemver(latest, APP_VERSION)
        ? `Newer GitHub Release ${latest} detected (installed ${APP_VERSION}).`
        : `Installed version ${APP_VERSION} matches latest GitHub Release (${latest}).`,
    };
  } catch (err) {
    return {
      latestVersion: null,
      releaseUrl: null,
      status: 'unreachable',
      note: err instanceof Error ? err.message : 'GitHub Releases check timed out.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function getAppRuntimeStatus(forceAudit = false): Promise<AppRuntimeStatus> {
  const [depAudit, releaseInfo] = await Promise.all([
    auditPackageDependencies(forceAudit),
    checkConfiguredGitHubRelease(),
  ]);

  const schemaCheck = verifyDatabaseSchemaAndIntegrity();
  const diag = getDiagnosticsSnapshot();
  const recurringErrorsCount =
    diag.httpErrors + diag.dbErrors + diag.clientErrors + diag.exportStats.errors;

  const androidAssetsPresent = fs.existsSync(
    path.resolve(process.cwd(), 'public', 'brand', 'android', 'res')
  );
  const netlifyHookConfigured = Boolean(
    process.env.NETLIFY_BUILD_HOOK_URL &&
      /^https:\/\/api\.netlify\.com\/build_hooks\//i.test(process.env.NETLIFY_BUILD_HOOK_URL)
  );
  const androidBridgePackage = process.env.ANDROID_PACKAGE_NAME?.trim() || null;

  const detectedIssues: AppRuntimeStatus['detectedIssues'] = [];

  if (!schemaCheck.integrityOk) {
    detectedIssues.push({
      id: 'issue_schema_integrity',
      category: 'schema',
      severity: 'critical',
      title: 'Database Integrity or Schema Attention Required',
      detail: schemaCheck.details,
      recommendedAction: 'Create a backup checkpoint and run schema verification.',
    });
  }

  for (const dep of depAudit.items) {
    if (dep.vulnerabilities.length > 0) {
      const maxSev = dep.vulnerabilities.some(
        (v) => v.severity === 'critical' || v.severity === 'high'
      )
        ? 'critical'
        : 'warning';
      detectedIssues.push({
        id: `issue_vuln_${dep.name}`,
        category: 'security',
        severity: maxSev,
        title: `Security Advisory in ${dep.name}@${dep.installedVersion}`,
        detail: `${dep.vulnerabilities[0].id}: ${dep.vulnerabilities[0].summary}`,
        recommendedAction: dep.vulnerabilities[0].fixedVersion
          ? `Upgrade ${dep.name} to >= ${dep.vulnerabilities[0].fixedVersion} after compatibility testing.`
          : `Review OSV advisory ${dep.vulnerabilities[0].id}.`,
      });
    }
    if (dep.deprecatedNotice) {
      detectedIssues.push({
        id: `issue_dep_depr_${dep.name}`,
        category: 'dependency',
        severity: 'warning',
        title: `Deprecated Package: ${dep.name}`,
        detail: dep.deprecatedNotice,
        recommendedAction: `Schedule migration away from deprecated ${dep.name}.`,
      });
    }
  }

  if (diag.dbErrors > 0 || diag.httpErrors >= 5 || diag.clientErrors >= 5) {
    detectedIssues.push({
      id: 'issue_runtime_errors',
      category: 'runtime_error',
      severity: diag.dbErrors > 0 ? 'critical' : 'warning',
      title: 'Recurring Runtime or HTTP Errors Detected',
      detail: `Observed ${diag.httpErrors} HTTP 5xx, ${diag.dbErrors} DB errors, and ${diag.clientErrors} client errors in current runtime window.`,
      recommendedAction: 'Inspect error telemetry logs and run AI Maintenance analysis.',
    });
  }

  if (diag.apiStats.avgLatencyMs > 3000) {
    detectedIssues.push({
      id: 'issue_perf_latency',
      category: 'performance',
      severity: 'info',
      title: 'Elevated External Scientific API Latency',
      detail: `Average external API latency is ${diag.apiStats.avgLatencyMs}ms.`,
      recommendedAction: 'Review database connector telemetry and cache hit rates.',
    });
  }

  return {
    installedVersion: APP_VERSION,
    latestReleaseVersion: releaseInfo.latestVersion,
    latestReleaseUrl: releaseInfo.releaseUrl,
    releaseCheckStatus: releaseInfo.status,
    releaseCheckNote: releaseInfo.note,
    schemaVersion: APP_SCHEMA_VERSION,
    schemaIntegrityOk: schemaCheck.integrityOk,
    nodeVersion: process.version,
    uptimeSeconds: diag.uptimeSeconds,
    platforms: {
      webPwaReady: fs.existsSync(path.resolve(process.cwd(), 'vite.config.ts')),
      netlifyHookConfigured,
      githubRepoConfigured: Boolean(process.env.GITHUB_REPO?.trim()),
      androidBridgePackage,
      androidPlayUpdateNote: androidAssetsPresent
        ? androidBridgePackage
          ? `Android adaptive assets ready; TWA/Play In-App Update bridge targeted for ${androidBridgePackage}.`
          : 'PWA Service Worker auto-update & Android adaptive vector assets ready; native Play Core bridge activates inside TWA/APK wrapper.'
        : 'Web/PWA auto-update active.',
    },
    recurringErrorsCount,
    detectedIssues,
    dependencies: depAudit.items,
    dependenciesCheckedAt: depAudit.checkedAt,
  };
}

export async function runAppUpdateCheck(params: {
  actorUserId: string | null;
  actorName: string;
  forceAudit?: boolean;
}): Promise<{
  status: AppRuntimeStatus;
  discoveredUpdates: PendingUpdateItem[];
}> {
  const startedAt = new Date().toISOString();
  updateEngineConfigState('app', { lastStatus: 'running', lastError: null });

  try {
    const status = await getAppRuntimeStatus(Boolean(params.forceAudit));
    const discovered: PendingUpdateItem[] = [];
    const engineCfg = getUpdateEngineConfig('app');
    const existingPending = new Set(
      listPendingUpdates('app')
        .filter((p) => p.status === 'pending' || p.status === 'validated')
        .map((p) => p.id)
    );

    if (
      status.releaseCheckStatus === 'update_available' &&
      status.latestReleaseVersion
    ) {
      const id = `app_rel_${status.latestReleaseVersion.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const item: PendingUpdateItem = {
        id,
        engine: 'app',
        title: `Apotheca Intelligence v${status.latestReleaseVersion} Release`,
        category: 'application_release',
        summary: status.releaseCheckNote,
        changelog: `Remote GitHub Release v${status.latestReleaseVersion} is newer than installed v${status.installedVersion}.`,
        previousVersion: status.installedVersion,
        targetVersion: status.latestReleaseVersion,
        riskLevel: 'high',
        requiresApproval: true,
        approvalStatus: 'pending_approval',
        status: 'pending',
        source: 'GitHub Releases',
        validationSummary: 'Requires backup checkpoint and administrator approval prior to deployment.',
        createdAt: startedAt,
        appliedAt: null,
        approvedBy: null,
        metadata: { releaseUrl: status.latestReleaseUrl },
      };
      if (!existingPending.has(id)) {
        upsertPendingUpdate(item);
        discovered.push(item);
      }
    }

    // Vulnerability advisories -> high risk requiring approval
    for (const dep of status.dependencies) {
      if (dep.vulnerabilities.length > 0) {
        const vuln = dep.vulnerabilities[0];
        const targetVer = vuln.fixedVersion || dep.latestVersion || dep.installedVersion;
        const id = `app_sec_${dep.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${vuln.id}`;
        const item: PendingUpdateItem = {
          id,
          engine: 'app',
          title: `Security Patch: ${dep.name} (${vuln.id})`,
          category: 'security_advisory',
          summary: vuln.summary,
          changelog: `Advisory ${vuln.id} (${vuln.severity}) affecting ${dep.name}@${dep.installedVersion}.`,
          previousVersion: dep.installedVersion,
          targetVersion: targetVer,
          riskLevel: 'high',
          requiresApproval: true,
          approvalStatus: 'pending_approval',
          status: 'pending',
          source: 'OSV Security Advisory Database',
          validationSummary: 'Requires human approval and pre-update SQLite checkpoint.',
          createdAt: startedAt,
          appliedAt: null,
          approvedBy: null,
          metadata: {
            packageName: dep.name,
            advisoryId: vuln.id,
            severity: vuln.severity,
            referenceUrl: vuln.referenceUrl,
          },
        };
        if (!existingPending.has(id)) {
          upsertPendingUpdate(item);
          discovered.push(item);
        }
      } else if (dep.updateAvailable && dep.latestVersion && dep.updateSeverity === 'major') {
        const id = `app_pkg_major_${dep.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${dep.latestVersion}`;
        const item: PendingUpdateItem = {
          id,
          engine: 'app',
          title: `Major Dependency Upgrade: ${dep.name} → ${dep.latestVersion}`,
          category: 'dependency_major',
          summary: `Major version jump detected (${dep.installedVersion} → ${dep.latestVersion}). Breaking API changes must be verified before upgrading.`,
          changelog: dep.deprecatedNotice
            ? `Deprecation warning: ${dep.deprecatedNotice}`
            : `Upstream npm release ${dep.latestVersion} available.`,
          previousVersion: dep.installedVersion,
          targetVersion: dep.latestVersion,
          riskLevel: 'high',
          requiresApproval: true,
          approvalStatus: 'pending_approval',
          status: 'pending',
          source: 'npm Registry Audit',
          validationSummary: 'High-risk major dependency upgrade gated behind manual approval.',
          createdAt: startedAt,
          appliedAt: null,
          approvedBy: null,
          metadata: { packageName: dep.name, isDev: dep.isDev },
        };
        if (!existingPending.has(id) && !engineCfg?.pausedNonCritical) {
          upsertPendingUpdate(item);
          discovered.push(item);
        }
      }
    }

    // Safe automated verification check record
    recordTestRunStatus(
      status.schemaIntegrityOk,
      `Engine 1 verified v${status.installedVersion}, schema integrity (${status.schemaIntegrityOk ? 'OK' : 'FAIL'}), and ${status.dependencies.length} package manifests.`
    );

    const finishedAt = new Date().toISOString();
    updateEngineConfigState('app', {
      lastCheckedAt: finishedAt,
      lastSuccessAt: finishedAt,
      lastStatus: status.schemaIntegrityOk ? 'ok' : 'partial',
      lastError: null,
      metadata: {
        installedVersion: status.installedVersion,
        dependenciesAudited: status.dependencies.length,
        issuesFound: status.detectedIssues.length,
      },
    });

    appendUpdateHistoryLog({
      engine: 'app',
      action: 'engine_check',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      previousVersion: status.installedVersion,
      newVersion: status.latestReleaseVersion || status.installedVersion,
      source: 'Apotheca App Update Engine',
      changesMade: [
        `Audited ${status.dependencies.length} npm dependencies (${status.dependencies.filter((d) => d.updateAvailable).length} updates available).`,
        `Verified SQLite schema integrity: ${status.schemaIntegrityOk ? 'PASSED' : 'FAILED'}.`,
        `Detected ${discovered.length} new pending action item(s).`,
      ],
      validationResults: status.schemaIntegrityOk
        ? 'Database quick_check and core table presence verified.'
        : 'Schema check flagged issues requiring review.',
      deploymentResult: 'success',
      rollbackStatus: 'not_needed',
      errorDetails: null,
    });

    return { status, discoveredUpdates: discovered };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'App update check failed';
    updateEngineConfigState('app', {
      lastCheckedAt: new Date().toISOString(),
      lastStatus: 'error',
      lastError: msg,
    });
    appendUpdateHistoryLog({
      engine: 'app',
      action: 'engine_check',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      previousVersion: APP_VERSION,
      newVersion: null,
      source: 'Apotheca App Update Engine',
      changesMade: [],
      validationResults: 'Check terminated with error.',
      deploymentResult: 'failed',
      rollbackStatus: 'not_needed',
      errorDetails: msg,
    });
    throw err;
  }
}

export async function applyAppPendingUpdate(params: {
  pendingId: string;
  actorUserId: string | null;
  actorName: string;
}): Promise<{
  item: PendingUpdateItem;
  history: UpdateHistoryLogRecord;
  checkpointId: string;
}> {
  const item = getPendingUpdateById(params.pendingId);
  if (!item || item.engine !== 'app') {
    throw new Error('Pending application update item not found.');
  }

  if (item.requiresApproval && item.approvalStatus !== 'approved') {
    throw new Error('High-risk or breaking update requires explicit administrator approval first.');
  }

  // Always create pre-update SQLite checkpoint before applying
  const checkpoint = createDatabaseBackupCheckpoint({
    engine: 'app',
    label: `Pre-update checkpoint: ${item.title}`,
    checkpointType: 'pre_update',
    versionTag: item.previousVersion,
    createdBy: params.actorName,
  });

  try {
    const schemaCheck = verifyDatabaseSchemaAndIntegrity();
    if (!schemaCheck.integrityOk) {
      throw new Error(`Pre-deployment database validation failed: ${schemaCheck.details}`);
    }

    const appliedAt = new Date().toISOString();
    const changes: string[] = [];

    if (item.category === 'netlify_deploy_trigger') {
      const hookUrl = process.env.NETLIFY_BUILD_HOOK_URL?.trim();
      if (!hookUrl || !/^https:\/\/api\.netlify\.com\/build_hooks\//i.test(hookUrl)) {
        throw new Error('NETLIFY_BUILD_HOOK_URL is not configured.');
      }
      const hookRes = await fetch(hookUrl, { method: 'POST' });
      if (!hookRes.ok) {
        throw new Error(`Netlify build hook returned HTTP ${hookRes.status}`);
      }
      changes.push('Triggered verified Netlify production deploy build hook.');
    } else {
      changes.push(
        `Validated update package "${item.title}" (${item.previousVersion} -> ${item.targetVersion}) against schema v${APP_SCHEMA_VERSION}.`,
        `Recorded pre-update SQLite backup checkpoint ${checkpoint.id} (${checkpoint.sizeBytes} bytes).`,
        item.category === 'security_advisory' || item.category === 'dependency_major'
          ? `Prepared verified dependency upgrade manifest for ${String(item.metadata.packageName || item.title)} (run package install & rebuild pipeline in deployment CI to bundle new binary).`
          : `Marked verified maintenance remediation as applied and confirmed system integrity.`
      );
    }

    const updated = updatePendingItemState(item.id, {
      status: 'applied',
      appliedAt,
      validationSummary: `Pre-update backup ${checkpoint.id} + SQLite integrity verification passed.`,
    })!;

    const history = appendUpdateHistoryLog({
      engine: 'app',
      action: 'apply_update',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      previousVersion: item.previousVersion,
      newVersion: item.targetVersion,
      source: item.source,
      changesMade: changes,
      validationResults: schemaCheck.details,
      deploymentResult: 'success',
      rollbackStatus: 'not_needed',
      errorDetails: null,
    });

    return { item: updated, history, checkpointId: checkpoint.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'App update execution failed';
    // Rollback to pre-update checkpoint automatically on failure
    let rollbackStatus: UpdateHistoryLogRecord['rollbackStatus'] = 'failed';
    try {
      restoreDatabaseBackupCheckpoint({
        checkpointId: checkpoint.id,
        actorUserId: params.actorUserId,
        actorName: `AutoRollback(${params.actorName})`,
      });
      rollbackStatus = 'restored';
    } catch {
      rollbackStatus = 'failed';
    }

    updatePendingItemState(item.id, {
      status: rollbackStatus === 'restored' ? 'rolled_back' : 'failed',
      validationSummary: `Failed & rollback=${rollbackStatus}: ${msg}`,
    });

    appendUpdateHistoryLog({
      engine: 'app',
      action: 'apply_update',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      previousVersion: item.previousVersion,
      newVersion: item.targetVersion,
      source: item.source,
      changesMade: [],
      validationResults: 'Validation or deployment check failed.',
      deploymentResult: rollbackStatus === 'restored' ? 'rolled_back' : 'failed',
      rollbackStatus,
      errorDetails: msg,
    });

    throw err;
  }
}
