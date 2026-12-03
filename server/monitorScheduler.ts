import cron from 'node-cron';
import type {
  MonitorFrequency,
  MonitorRunLog,
  ResearchMonitor,
  SourceStatus,
} from '../src/types/apotheca.ts';
import {
  getMonitorOwnerId,
  getMonitorWithBaseline,
  listAllEnabledMonitors,
  purgeExpiredSessions,
  saveMonitorAlert,
  saveMonitorRun,
  updateMonitorState,
  type MonitorBaseline,
} from './db.ts';
import { analyzeMonitorDiff, fetchGroundedGuidelinesAndUpdates } from './geminiService.ts';
import { emitUserNotification } from './pushService.ts';
import { fetchOpenFdaData, searchClinicalTrials, searchPubMed } from './scientificApis.ts';

function computeNextRunAt(frequency: MonitorFrequency, fromDate = new Date()): string {
  const next = new Date(fromDate.getTime());
  if (frequency === 'daily') {
    next.setDate(next.getDate() + 1);
  } else if (frequency === 'weekly') {
    next.setDate(next.getDate() + 7);
  } else {
    next.setMonth(next.getMonth() + 1);
  }
  return next.toISOString();
}

export async function runMonitorCheck(
  monitorId: string,
  expectedUserId?: string | null,
  bypassAuth = false
): Promise<{
  monitor: ResearchMonitor;
  runLog: MonitorRunLog;
  newAlertsCount: number;
}> {
  const monitor = getMonitorWithBaseline(monitorId, expectedUserId, bypassAuth);
  if (!monitor) {
    throw new Error(`Monitor ${monitorId} not found`);
  }

  const startedAt = new Date().toISOString();
  const sourcesChecked: SourceStatus[] = [];
  const errors: string[] = [];

  const initialPubmedQuery =
    monitor.targetType === 'clinical_trial'
      ? monitor.query
      : `${monitor.query} AND (randomized controlled trial OR meta-analysis OR systematic review OR guideline)`;

  let [pubmedRes, trialsRes, fdaRes, guidelinesRes] = await Promise.all([
    searchPubMed(initialPubmedQuery, 6),
    searchClinicalTrials(monitor.query, 5),
    fetchOpenFdaData(monitor.targetName),
    fetchGroundedGuidelinesAndUpdates(monitor.targetName, monitor.query, monitor.query),
  ]);

  if (pubmedRes.studies.length === 0 && initialPubmedQuery !== monitor.query) {
    const fallbackPubmed = await searchPubMed(monitor.query, 6);
    if (fallbackPubmed.studies.length > 0) pubmedRes = fallbackPubmed;
  }

  sourcesChecked.push(pubmedRes.status, trialsRes.status, fdaRes.status, guidelinesRes.status);
  for (const s of sourcesChecked) {
    if (s.status === 'error') {
      errors.push(`${s.source}: ${s.message || 'Request failed'}`);
    }
  }

  const prev: MonitorBaseline = monitor.baseline;
  const isFirstBaseline =
    prev.pmids.length === 0 &&
    prev.nctIds.length === 0 &&
    prev.recallNumbers.length === 0 &&
    prev.approvalKeys.length === 0 &&
    prev.guidelineUrls.length === 0;

  const candidateItems: Array<{
    sourceName: string;
    title: string;
    url: string;
    publishedDate: string;
    snippet: string;
  }> = [];

  for (const st of pubmedRes.studies) {
    if (!prev.pmids.includes(st.pmid)) {
      candidateItems.push({
        sourceName: `PubMed (${st.studyType})`,
        title: st.title,
        url: st.url,
        publishedDate: st.publicationDate,
        snippet: st.abstract.slice(0, 400),
      });
    }
  }

  for (const tr of trialsRes.trials) {
    if (!prev.nctIds.includes(tr.nctId)) {
      candidateItems.push({
        sourceName: `ClinicalTrials.gov (${tr.status})`,
        title: `${tr.nctId}: ${tr.title}`,
        url: tr.url,
        publishedDate: tr.lastUpdateDate,
        snippet: `Phases: ${tr.phases.join(', ') || 'N/A'}; Enrollment: ${tr.enrollment ?? 'N/A'}`,
      });
    }
  }

  for (const rec of fdaRes.recalls) {
    if (!prev.recallNumbers.includes(rec.recallNumber)) {
      candidateItems.push({
        sourceName: `OpenFDA Recall (${rec.classification})`,
        title: `FDA Recall ${rec.recallNumber}: ${rec.recallingFirm}`,
        url: `https://api.fda.gov/drug/enforcement.json?search=recall_number:"${encodeURIComponent(
          rec.recallNumber
        )}"`,
        publishedDate: rec.reportDate,
        snippet: rec.reasonForRecall,
      });
    }
  }

  for (const app of fdaRes.approvals) {
    const key = `${app.applicationNumber}_${app.latestSubmissionDate}`;
    if (!prev.approvalKeys.includes(key)) {
      candidateItems.push({
        sourceName: 'OpenFDA Drugs@FDA Approval',
        title: `${app.applicationNumber} (${app.brandNames.join(', ') || monitor.targetName}) — ${
          app.submissionType
        }`,
        url: `https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=${app.applicationNumber.replace(
          /\D/g,
          ''
        )}`,
        publishedDate: app.latestSubmissionDate,
        snippet: `Sponsor: ${app.sponsorName}; Status: ${app.submissionStatus}`,
      });
    }
  }

  for (const upd of guidelinesRes.updates) {
    if (upd.url && !prev.guidelineUrls.includes(upd.url)) {
      candidateItems.push({
        sourceName: upd.source || 'Regulatory / Clinical Guideline',
        title: upd.title,
        url: upd.url,
        publishedDate: upd.date || startedAt.slice(0, 10),
        snippet: upd.summary,
      });
    }
  }

  // On initial baseline establishment, keep top 3 most recent real findings as initial surveillance items
  // and store the full baseline so future runs detect only true deltas!
  const itemsToAlert = isFirstBaseline ? candidateItems.slice(0, 3) : candidateItems.slice(0, 6);
  let newAlertsCount = 0;

  if (itemsToAlert.length > 0) {
    try {
      const diffs = await analyzeMonitorDiff(
        monitor.targetName,
        monitor.targetType,
        itemsToAlert,
        prev.pmids.length + prev.nctIds.length + prev.recallNumbers.length + prev.approvalKeys.length
      );
      const diffMap = new Map(diffs.map((d) => [d.url, d]));

      for (const item of itemsToAlert) {
        const diff = diffMap.get(item.url);
        saveMonitorAlert({
          id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          monitorId: monitor.id,
          targetName: monitor.targetName,
          targetType: monitor.targetType,
          sourceName: item.sourceName,
          title: item.title,
          url: item.url,
          publishedDate: item.publishedDate,
          detectedAt: new Date().toISOString(),
          whatChanged:
            diff?.whatChanged ||
            (isFirstBaseline
              ? 'Initial verified surveillance record captured as monitoring baseline.'
              : `New record detected in ${item.sourceName}.`),
          scientificSignificance:
            diff?.scientificSignificance ||
            'Requires clinician/researcher review relative to existing evidence.',
          updatedSummary: diff?.updatedSummary || item.snippet,
          isRead: false,
        });
        newAlertsCount += 1;
      }
    } catch (err) {
      errors.push(`Diff synthesis: ${err instanceof Error ? err.message : 'Failed'}`);
      // Still record raw detected changes without faking AI prose
      for (const item of itemsToAlert) {
        saveMonitorAlert({
          id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          monitorId: monitor.id,
          targetName: monitor.targetName,
          targetType: monitor.targetType,
          sourceName: item.sourceName,
          title: item.title,
          url: item.url,
          publishedDate: item.publishedDate,
          detectedAt: new Date().toISOString(),
          whatChanged: `Detected directly from ${item.sourceName}.`,
          scientificSignificance: 'AI significance synthesis unavailable; inspect primary source.',
          updatedSummary: item.snippet,
          isRead: false,
        });
        newAlertsCount += 1;
      }
    }
  }

  if (newAlertsCount > 0) {
    const ownerId = expectedUserId ?? getMonitorOwnerId(monitor.id);
    emitUserNotification({
      userId: ownerId,
      category: 'research_alerts',
      severity: 'important',
      channelId: 'research_alerts',
      title: `${monitor.targetName}: ${newAlertsCount} New Scientific Update${newAlertsCount === 1 ? '' : 's'}`,
      body: `Detected verified changes across monitored literature, ClinicalTrials.gov, or FDA regulatory feeds.`,
      sourceLabel: 'Research Monitor',
      deepLink: { type: 'monitoring', monitorId: monitor.id },
      dedupeKey: `mon_run_${monitor.id}_${startedAt.slice(0, 13)}_${newAlertsCount}`,
    });
  }

  const nextBaseline: MonitorBaseline = {
    pmids: Array.from(new Set([...prev.pmids, ...pubmedRes.studies.map((s) => s.pmid)])),
    nctIds: Array.from(new Set([...prev.nctIds, ...trialsRes.trials.map((t) => t.nctId)])),
    recallNumbers: Array.from(
      new Set([...prev.recallNumbers, ...fdaRes.recalls.map((r) => r.recallNumber)])
    ),
    approvalKeys: Array.from(
      new Set([
        ...prev.approvalKeys,
        ...fdaRes.approvals.map((a) => `${a.applicationNumber}_${a.latestSubmissionDate}`),
      ])
    ),
    guidelineUrls: Array.from(
      new Set([...prev.guidelineUrls, ...guidelinesRes.updates.map((u) => u.url).filter(Boolean)])
    ),
  };

  const finishedAt = new Date().toISOString();
  const okSources = sourcesChecked.filter((s) => s.status === 'ok').length;
  const runStatus: MonitorRunLog['status'] =
    okSources === 0 ? 'failed' : errors.length > 0 ? 'partial' : 'success';

  const nextRunAt = computeNextRunAt(monitor.frequency, new Date(finishedAt));

  updateMonitorState(
    monitor.id,
    {
      lastCheckedAt: finishedAt,
      lastSuccessfulUpdateAt: runStatus !== 'failed' ? finishedAt : monitor.lastSuccessfulUpdateAt,
      nextRunAt,
      lastStatus: runStatus,
      lastError: errors.length > 0 ? errors.join(' | ') : null,
      baseline: nextBaseline,
    },
    expectedUserId,
    bypassAuth
  );

  const runLog: MonitorRunLog = {
    id: `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    monitorId: monitor.id,
    startedAt,
    finishedAt,
    status: runStatus,
    sourcesChecked,
    newItemsCount: newAlertsCount,
    errorMessage: errors.length > 0 ? errors.join(' | ') : null,
  };
  saveMonitorRun(runLog);

  const updated = getMonitorWithBaseline(monitor.id, expectedUserId, bypassAuth)!;
  return {
    monitor: updated,
    runLog,
    newAlertsCount,
  };
}

let schedulerTask: ReturnType<typeof cron.schedule> | null = null;

export function startMonitorScheduler(): void {
  if (schedulerTask) return;

  // Check every hour on the hour for any enabled monitors whose nextRunAt has passed
  schedulerTask = cron.schedule('0 * * * *', async () => {
    purgeExpiredSessions();
    const now = Date.now();
    const monitors = listAllEnabledMonitors();
    for (const m of monitors) {
      if (!m.enabled) continue;
      const due = !m.nextRunAt || new Date(m.nextRunAt).getTime() <= now;
      if (due) {
        try {
          await runMonitorCheck(m.id, null, true);
        } catch (err) {
          console.error(`Scheduled monitor check failed for ${m.id}:`, err);
        }
      }
    }
  });
}

export function stopMonitorScheduler(): void {
  if (schedulerTask) {
    schedulerTask.stop();
    schedulerTask = null;
  }
}

export { computeNextRunAt };
