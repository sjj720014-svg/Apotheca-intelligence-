import type {
  MonitorFrequency,
  MonitorTargetType,
  ResearchMonitor,
  ScientificEvidenceTier,
  ScientificUpdateRecord,
} from '../src/types/apotheca.ts';
import {
  createMonitor,
  listAllEnabledMonitors,
  listMonitorAlerts,
  listMonitors,
  listProjects,
} from './db.ts';
import { computeNextRunAt, runMonitorCheck } from './monitorScheduler.ts';
import { checkLiveDatabaseHealth } from './scientificApis.ts';
import { appendUpdateHistoryLog, updateEngineConfigState } from './updateDb.ts';

function inferEvidenceTier(
  sourceName: string,
  studyTypeOrText: string,
  isRetracted: boolean
): ScientificEvidenceTier {
  const combined = `${sourceName} ${studyTypeOrText}`.toLowerCase();
  if (isRetracted) return 'conflicting';
  if (
    /meta-analysis|systematic review|randomized controlled trial|practice guideline|drugs@fda|fda recall/i.test(
      combined
    )
  ) {
    return 'established';
  }
  if (/conflicting|mixed|divergent/i.test(combined)) {
    return 'conflicting';
  }
  if (/hypothesis|computational|in silico|predicted/i.test(combined)) {
    return 'hypothesis';
  }
  if (/clinical trial|phase|observational|cohort|pubmed|europe pmc|clinicaltrials/i.test(combined)) {
    return 'preliminary';
  }
  return 'unverified';
}

export function buildScientificUpdateFeed(userId?: string | null): {
  monitorsCount: number;
  unreadScientificAlerts: number;
  retractionAlertsCount: number;
  recentRecords: ScientificUpdateRecord[];
} {
  const monitors = listMonitors(userId);
  const alerts = listMonitorAlerts(60, userId);
  const projects = listProjects(userId);

  const records: ScientificUpdateRecord[] = [];
  const seenKeys = new Set<string>();

  for (const a of alerts) {
    const isRetracted = /\bretract/i.test(`${a.title} ${a.whatChanged} ${a.updatedSummary}`);
    const isCorrection = /\berratum|\bcorrection|\bcorrigendum/i.test(
      `${a.title} ${a.whatChanged} ${a.updatedSummary}`
    );
    const pmidMatch = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i.exec(a.url);
    const nctMatch = /(NCT\d{8})/i.exec(`${a.title} ${a.url}`);
    const tier = inferEvidenceTier(a.sourceName, `${a.whatChanged} ${a.scientificSignificance}`, isRetracted);

    records.push({
      id: a.id,
      monitorId: a.monitorId,
      targetName: a.targetName,
      sourceName: a.sourceName,
      recordId: pmidMatch?.[1] || nctMatch?.[1] || a.id,
      doi: null,
      pmid: pmidMatch?.[1] ?? null,
      nctId: nctMatch?.[1] ?? null,
      title: a.title,
      summary: a.updatedSummary || a.whatChanged,
      originalUrl: a.url,
      publicationDate: a.publishedDate,
      lastVerifiedAt: a.detectedAt,
      studyType: a.sourceName,
      evidenceLevel:
        tier === 'established'
          ? 'Verified Regulatory / High-Tier Literature'
          : tier === 'preliminary'
            ? 'Emerging Trial / Observational Evidence'
            : tier === 'conflicting'
              ? 'Conflicting or Retracted Signal'
              : 'Requires Independent Review',
      evidenceTier: tier,
      isRetracted,
      isCorrection,
      correctionNote: isCorrection ? a.whatChanged : null,
      limitations: a.scientificSignificance,
      isRead: a.isRead,
    });
    seenKeys.add(a.url);
  }

  for (const proj of projects.slice(0, 6)) {
    for (const st of proj.data.evidenceComparison.studies.slice(0, 3)) {
      if (seenKeys.has(st.url)) continue;
      seenKeys.add(st.url);
      const isRetracted = Boolean(st.isRetracted);
      const tier = inferEvidenceTier(
        st.sourceDatabase || 'PubMed',
        `${st.studyType} ${st.evidenceQuality}`,
        isRetracted
      );
      records.push({
        id: `proj_study_${proj.id}_${st.pmid}`,
        monitorId: null,
        targetName: proj.medication !== 'None' ? proj.medication : proj.title,
        sourceName: st.sourceDatabase || 'PubMed',
        recordId: st.pmid || st.doi || proj.id,
        doi: st.doi,
        pmid: st.pmid || null,
        nctId: null,
        title: st.title,
        summary: st.mainFindings,
        originalUrl: st.url,
        publicationDate: st.publicationDate,
        lastVerifiedAt: proj.lastVerifiedAt,
        studyType: st.studyType,
        evidenceLevel: st.evidenceQuality,
        evidenceTier: tier,
        isRetracted,
        isCorrection: false,
        correctionNote: null,
        limitations: st.limitations || 'Refer to primary publication for full inclusion/exclusion limits.',
        isRead: true,
      });
    }
  }

  const retractionAlertsCount = records.filter((r) => r.isRetracted || r.isCorrection).length;

  return {
    monitorsCount: monitors.length,
    unreadScientificAlerts: alerts.filter((a) => !a.isRead).length,
    retractionAlertsCount,
    recentRecords: records.slice(0, 30),
  };
}

export async function runScientificUpdateCheck(params: {
  actorUserId: string | null;
  actorName: string;
  forceDatabaseProbe?: boolean;
  runMonitors?: boolean;
}): Promise<{
  databasesOkCount: number;
  databasesTotalCount: number;
  monitorsChecked: number;
  newAlertsCount: number;
  retractionCount: number;
  errors: string[];
}> {
  updateEngineConfigState('scientific', { lastStatus: 'running', lastError: null });
  const errors: string[] = [];

  try {
    const dbStatuses = await checkLiveDatabaseHealth(Boolean(params.forceDatabaseProbe));
    const okCount = dbStatuses.filter((d) => d.status === 'ok').length;

    let monitorsChecked = 0;
    let newAlertsCount = 0;

    if (params.runMonitors !== false) {
      const enabledMonitors = listAllEnabledMonitors();
      for (const m of enabledMonitors) {
        // Isolate failures per monitor so one failing monitor or source never stops others
        try {
          const res = await runMonitorCheck(m.id, null, true);
          monitorsChecked += 1;
          newAlertsCount += res.newAlertsCount;
        } catch (err) {
          errors.push(`Monitor ${m.targetName}: ${err instanceof Error ? err.message : 'Check failed'}`);
        }
      }
    }

    const feed = buildScientificUpdateFeed(params.actorUserId);
    const finishedAt = new Date().toISOString();
    const statusLabel =
      okCount === 0 && dbStatuses.length > 0
        ? 'error'
        : errors.length > 0 || okCount < dbStatuses.length
          ? 'partial'
          : 'ok';

    updateEngineConfigState('scientific', {
      lastCheckedAt: finishedAt,
      lastSuccessAt: statusLabel !== 'error' ? finishedAt : undefined,
      lastStatus: statusLabel,
      lastError: errors.length > 0 ? errors.join(' | ').slice(0, 300) : null,
      metadata: {
        databasesOk: okCount,
        databasesTotal: dbStatuses.length,
        monitorsChecked,
        newAlertsCount,
        retractionCount: feed.retractionAlertsCount,
      },
    });

    appendUpdateHistoryLog({
      engine: 'scientific',
      action: 'scientific_source_sync',
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      previousVersion: null,
      newVersion: finishedAt.slice(0, 10),
      source: 'PubMed · Europe PMC · Crossref · ClinicalTrials.gov · OpenFDA · DailyMed',
      changesMade: [
        `Verified ${okCount}/${dbStatuses.length} live scientific database connectors.`,
        `Synchronized ${monitorsChecked} active research follow(s); detected ${newAlertsCount} new update alert(s).`,
        `Retraction & correction index count: ${feed.retractionAlertsCount}.`,
      ],
      validationResults:
        errors.length === 0
          ? 'All independent connectors responded within timeout budget.'
          : `Partial completion (${errors.length} non-blocking source warning).`,
      deploymentResult: statusLabel === 'error' ? 'failed' : 'success',
      rollbackStatus: 'not_needed',
      errorDetails: errors.length > 0 ? errors.join(' | ') : null,
    });

    return {
      databasesOkCount: okCount,
      databasesTotalCount: dbStatuses.length,
      monitorsChecked,
      newAlertsCount,
      retractionCount: feed.retractionAlertsCount,
      errors,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Scientific sync failed';
    updateEngineConfigState('scientific', {
      lastCheckedAt: new Date().toISOString(),
      lastStatus: 'error',
      lastError: msg,
    });
    throw err;
  }
}

export async function followScientificTarget(params: {
  targetName: string;
  targetType: MonitorTargetType;
  query?: string;
  frequency?: MonitorFrequency;
  userId: string | null;
}): Promise<{ monitor: ResearchMonitor; newAlertsCount: number }> {
  const now = new Date();
  const frequency: MonitorFrequency = params.frequency ?? 'weekly';
  const monitor: ResearchMonitor = {
    id: `mon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    targetName: params.targetName.trim().slice(0, 200),
    targetType: params.targetType,
    query: (params.query || params.targetName).trim().slice(0, 400),
    frequency,
    enabled: true,
    createdAt: now.toISOString(),
    lastCheckedAt: null,
    lastSuccessfulUpdateAt: null,
    nextRunAt: computeNextRunAt(frequency, now),
    lastStatus: 'never_run',
    lastError: null,
  };

  createMonitor(monitor, undefined, params.userId);
  try {
    const res = await runMonitorCheck(monitor.id, params.userId, false);
    return { monitor: res.monitor, newAlertsCount: res.newAlertsCount };
  } catch {
    return { monitor, newAlertsCount: 0 };
  }
}
