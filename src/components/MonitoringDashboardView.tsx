import { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  MonitorAlert,
  MonitorFrequency,
  MonitorRunLog,
  MonitorTargetType,
  ResearchMonitor,
} from '../types/apotheca.ts';
import { readApiJson } from '../utils/apiClient.ts';
import { auth } from '../firebase.ts';
import { deleteMonitorFromFirestore, syncMonitorToFirestore } from '../utils/firestoreSync.ts';
import { safeExternalHref } from '../utils/safeUrl.ts';

interface MonitoringDashboardViewProps {
  monitors: ResearchMonitor[];
  alerts: MonitorAlert[];
  runs: MonitorRunLog[];
  authToken?: string | null;
  defaultTopic?: string;
  onRefreshData: () => Promise<void>;
  onResearchTopic?: (topic: string) => void;
}

const TARGET_TYPES: Array<{ value: MonitorTargetType; label: string }> = [
  { value: 'medication', label: 'Medication' },
  { value: 'disease', label: 'Disease' },
  { value: 'drug_class', label: 'Drug Class' },
  { value: 'clinical_trial', label: 'Clinical Trial' },
  { value: 'category', label: 'Pharmaceutical Category' },
  { value: 'topic', label: 'Research Topic' },
];

export function MonitoringDashboardView({
  monitors,
  alerts,
  runs,
  authToken,
  defaultTopic,
  onRefreshData,
  onResearchTopic,
}: MonitoringDashboardViewProps) {
  const [targetName, setTargetName] = useState(
    defaultTopic && defaultTopic.toLowerCase() !== 'none' ? defaultTopic : ''
  );
  const [targetType, setTargetType] = useState<MonitorTargetType>('medication');
  const [query, setQuery] = useState('');
  const [frequency, setFrequency] = useState<MonitorFrequency>('weekly');
  const [creating, setCreating] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = useState<'all' | 'unread' | 'safety' | 'studies'>('all');

  useEffect(() => {
    if (defaultTopic && defaultTopic.toLowerCase() !== 'none') {
      setTargetName((prev) => prev || defaultTopic);
    }
  }, [defaultTopic]);

  const handleCreateMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetName.trim()) {
      setError('Enter a medication, disease, drug class, or clinical trial to monitor.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await fetch('/api/monitors', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          targetName: targetName.trim(),
          targetType,
          query: query.trim() || targetName.trim(),
          frequency,
          runImmediately: true,
        }),
      });
      const json = await readApiJson<{ error?: string; monitor?: ResearchMonitor }>(
        res,
        'Failed to create monitor'
      );
      if (json.error) setError(json.error);
      if (json.monitor && auth.currentUser?.emailVerified) {
        void syncMonitorToFirestore(json.monitor).catch(() => {});
      }
      setTargetName('');
      setQuery('');
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Monitor creation failed');
    } finally {
      setCreating(false);
    }
  };

  const handleRunNow = async (id: string) => {
    setRunningId(id);
    setError(null);
    try {
      const res = await fetch(`/api/monitors/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      await readApiJson(res, 'Monitor check failed');
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual check failed');
    } finally {
      setRunningId(null);
    }
  };

  const handleToggleMonitor = async (m: ResearchMonitor) => {
    setError(null);
    try {
      const res = await fetch(`/api/monitors/${encodeURIComponent(m.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ enabled: !m.enabled }),
      });
      if (!res.ok) throw new Error('Failed to update monitor status');
      if (auth.currentUser?.emailVerified) {
        void syncMonitorToFirestore({ ...m, enabled: !m.enabled }).catch(() => {});
      }
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle monitor');
    }
  };

  const handleFrequencyChange = async (id: string, freq: MonitorFrequency) => {
    setError(null);
    try {
      const res = await fetch(`/api/monitors/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ frequency: freq }),
      });
      if (!res.ok) throw new Error('Failed to update monitor schedule');
      const existing = monitors.find((m) => m.id === id);
      if (existing && auth.currentUser?.emailVerified) {
        void syncMonitorToFirestore({ ...existing, frequency: freq }).catch(() => {});
      }
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update schedule');
    }
  };

  const handleDeleteMonitor = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/monitors/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) throw new Error('Failed to remove monitor');
      if (auth.currentUser?.emailVerified) {
        void deleteMonitorFromFirestore(id).catch(() => {});
      }
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove monitor');
    }
  };

  const handleMarkRead = async (alertId: string | 'all') => {
    setError(null);
    try {
      const res = await fetch('/api/alerts/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ alertId }),
      });
      if (!res.ok) throw new Error('Failed to mark alert read');
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update alert status');
    }
  };

  const filteredAlerts = alerts.filter((a) => {
    if (alertFilter === 'unread') return !a.isRead;
    if (alertFilter === 'safety') return /recall|safety|fda|ema|approval/i.test(a.sourceName);
    if (alertFilter === 'studies') return /pubmed|trial|meta|review|guideline/i.test(a.sourceName);
    return true;
  });

  const formatTs = (ts: string | null) => {
    if (!ts) return 'Never checked';
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return ts;
    }
  };

  return (
    <div className="space-y-6">
      {/* Honest Scheduler Disclosure & Create Watchlist */}
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-col gap-2 border-b border-[#EEF2F7] pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#233552]">
          <div>
            <h2 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              Automatic Pharmaceutical Research Monitoring
            </h2>
            <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
              Backend cron surveillance checks PubMed, ClinicalTrials.gov, OpenFDA approvals & recalls, and clinical guidelines while the server is running. All timestamps reflect actual execution logs.
            </p>
          </div>
          <div className="font-mono text-xs tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
            {monitors.filter((m) => m.enabled).length} active watchlists ·{' '}
            {alerts.filter((a) => !a.isRead).length} unread alerts
          </div>
        </div>

        <form onSubmit={handleCreateMonitor} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
              Target Name
            </label>
            <input
              type="text"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
              placeholder="e.g. Semaglutide"
              className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
              Category
            </label>
            <select
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as MonitorTargetType)}
              className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
            >
              {TARGET_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
              Specific Search Query (optional)
            </label>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. semaglutide heart failure"
              className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
              Schedule
            </label>
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as MonitorFrequency)}
              className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>

          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#247BFA] px-4 text-sm font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>{creating ? 'Checking...' : 'Follow & Check'}</span>
            </button>
          </div>
        </form>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {error}
          </div>
        )}
      </div>

      {/* Active Watchlists Table */}
      <div className="rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
        <div className="border-b border-[#DCE3ED] px-5 py-3.5 dark:border-[#233552]">
          <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
            Monitored Topics, Medications & Clinical Trials
          </h3>
        </div>

        {monitors.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
            No active watchlists yet. Add a medication, disease, drug class, or clinical trial above to establish a baseline and begin automated surveillance.
          </div>
        ) : (
          <div className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
            {monitors.map((m) => (
              <div
                key={m.id}
                className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      {m.targetName}
                    </span>
                    <span className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      · {m.targetType.replace('_', ' ')} ·{' '}
                      <span
                        className={
                          m.lastStatus === 'success'
                            ? 'font-medium text-[#138563] dark:text-[#20B78A]'
                            : m.lastStatus === 'partial'
                              ? 'font-medium text-[#A16207] dark:text-[#F5C84C]'
                              : m.lastStatus === 'failed'
                                ? 'font-medium text-rose-700 dark:text-rose-400'
                                : 'text-[#6C7D96] dark:text-[#AAB5C4]'
                        }
                      >
                        {m.lastStatus === 'never_run'
                          ? 'Pending initial check'
                          : `Status: ${m.lastStatus}`}
                      </span>
                      {!m.enabled && ' · Paused'}
                    </span>
                  </div>

                  <div className="font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                    Last checked: {formatTs(m.lastCheckedAt)} · Last successful update:{' '}
                    {formatTs(m.lastSuccessfulUpdateAt)} · Next scheduled:{' '}
                    {formatTs(m.nextRunAt)}
                  </div>

                  {m.lastError && (
                    <div className="text-xs text-rose-700 dark:text-rose-400">
                      Source alert: {m.lastError}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={m.frequency}
                    onChange={(e) => handleFrequencyChange(m.id, e.target.value as MonitorFrequency)}
                    className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => handleRunNow(m.id)}
                    disabled={runningId === m.id}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-50 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${runningId === m.id ? 'animate-spin' : ''}`} />
                    <span>{runningId === m.id ? 'Checking...' : 'Check Now'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleMonitor(m)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-2.5 py-1.5 text-xs text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                  >
                    {m.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{m.enabled ? 'Pause' : 'Resume'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteMonitor(m.id)}
                    aria-label={`Delete monitor ${m.targetName}`}
                    className="inline-flex items-center rounded-xl border border-[#DCE3ED] p-1.5 text-[#6C7D96] hover:border-rose-300 hover:text-rose-700 dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Research Update Dashboard Feed */}
      <div className="rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-col gap-3 border-b border-[#DCE3ED] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-[#233552]">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#247BFA]" />
            <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              Research Update Dashboard & Change Diffs
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl bg-[#F5F7FA] p-1 dark:bg-[#0D1625]">
              {(
                [
                  ['all', 'All Updates'],
                  ['unread', 'Unread'],
                  ['studies', 'Studies & Trials'],
                  ['safety', 'FDA / Approvals / Recalls'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAlertFilter(k)}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium ${
                    alertFilter === k
                      ? 'bg-white text-[#101B2D] shadow-xs dark:bg-[#247BFA] dark:text-white'
                      : 'text-[#4B5B73] dark:text-[#AAB5C4]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {alerts.some((a) => !a.isRead) && (
              <button
                type="button"
                onClick={() => handleMarkRead('all')}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-2.5 py-1 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>
        </div>

        {filteredAlerts.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
            No detected updates match the selected filter. Run a monitor check to retrieve live PubMed, ClinicalTrials.gov, OpenFDA, and guideline records.
          </div>
        ) : (
          <div className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
            {filteredAlerts.map((a) => (
              <div
                key={a.id}
                className={`p-5 transition-colors ${
                  a.isRead ? 'bg-white dark:bg-[#15233A]' : 'bg-[#247BFA]/5 dark:bg-[#247BFA]/10'
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      <span className="font-semibold text-[#247BFA] dark:text-[#60A5FA]">
                        {a.targetName}
                      </span>{' '}
                      · {a.sourceName} · Published {a.publishedDate} · Detected{' '}
                      <span className="font-mono tabular-nums">{formatTs(a.detectedAt)}</span>
                    </div>
                    <h4 className="text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      {a.title}
                    </h4>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {onResearchTopic && (
                      <button
                        type="button"
                        onClick={() => onResearchTopic(`${a.targetName}: ${a.title}`)}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-2.5 py-1 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                      >
                        <Search className="h-3 w-3" />
                        <span>Research</span>
                      </button>
                    )}
                    {safeExternalHref(a.url) && (
                      <a
                        href={safeExternalHref(a.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-2.5 py-1 text-xs font-medium text-[#247BFA] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#60A5FA] dark:hover:bg-[#101B2D]"
                      >
                        <span>Original Source</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {!a.isRead && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(a.id)}
                        className="whitespace-nowrap rounded-xl border border-[#DCE3ED] px-2.5 py-1 text-xs text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4]"
                      >
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#0D1625]">
                    <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      What Changed
                    </div>
                    <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                      {a.whatChanged}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#0D1625]">
                    <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Scientific Significance
                    </div>
                    <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                      {a.scientificSignificance}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#0D1625]">
                    <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Updated Summary
                    </div>
                    <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                      {a.updatedSummary}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Real Execution Audit Log */}
      {runs.length > 0 && (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
          <div className="border-b border-[#DCE3ED] px-5 py-3.5 dark:border-[#233552]">
            <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              Monitoring Execution & Source Availability Log
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                  <th className="px-4 py-2.5">Completed At</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">New Alerts</th>
                  <th className="px-3 py-2.5">Databases Checked</th>
                  <th className="px-4 py-2.5">Error / Diagnostic</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                {runs.slice(0, 12).map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                      {formatTs(r.finishedAt)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium capitalize text-[#101B2D] dark:text-[#F5F7FA]">
                      {r.status}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                      {r.newItemsCount}
                    </td>
                    <td className="px-3 py-2.5 text-[#4B5B73] dark:text-[#AAB5C4]">
                      {r.sourcesChecked
                        .map((s) => `${s.source}: ${s.status} (${s.count})`)
                        .join(' · ')}
                    </td>
                    <td className="px-4 py-2.5 text-rose-700 dark:text-rose-400">
                      {r.errorMessage || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
