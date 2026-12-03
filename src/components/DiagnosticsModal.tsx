import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  RefreshCw,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { DatabaseHealthItem } from '../types/apotheca.ts';

interface DiagnosticsEventItem {
  id: string;
  timestamp: string;
  category: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  durationMs?: number;
}

interface DiagnosticsPayload {
  databaseOk: boolean;
  pdfUnicodeFontsAvailable: boolean;
  databases: DatabaseHealthItem[];
  diagnostics: {
    startedAt: string;
    uptimeSeconds: number;
    geminiConfigured: boolean;
    aiStats: {
      totalCalls: number;
      fallbacksTriggered: number;
      jsonParseFallbacks: number;
      errors: number;
      avgLatencyMs: number;
      byModel: Record<string, { calls: number; errors: number; avgLatencyMs: number }>;
    };
    apiStats: {
      totalCalls: number;
      retries: number;
      errors: number;
      avgLatencyMs: number;
    };
    exportStats: {
      totalExports: number;
      errors: number;
    };
    dbErrors: number;
    clientErrors: number;
    httpErrors: number;
    lastTestRun: {
      ranAt: string;
      passed: boolean;
      summary: string;
    } | null;
    recentEvents: DiagnosticsEventItem[];
  };
}

interface DiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

export function DiagnosticsModal({ open, onClose }: DiagnosticsModalProps) {
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/diagnostics');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load diagnostics');
      setData(json as DiagnosticsPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch diagnostics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      loadDiagnostics();
    }
  }, [open, loadDiagnostics]);

  const handleRunLiveCheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const res = await fetch('/api/diagnostics/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Live health check failed');
      setData(json as DiagnosticsPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live health check failed');
    } finally {
      setChecking(false);
    }
  };

  if (!open) return null;

  const diag = data?.diagnostics;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D1625]/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Developer Diagnostics"
    >
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#DCE3ED] bg-white p-6 shadow-2xl dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
          <div className="flex items-center gap-2.5">
            <Activity className="h-5 w-5 text-[#247BFA]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Developer Diagnostics & System Telemetry
              </h2>
              <p className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Redacted runtime diagnostics for AI models, SQLite storage, scientific databases, and exports.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRunLiveCheck}
              disabled={checking || loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking...' : 'Run Live Health Check'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close diagnostics"
              className="rounded-xl p-2 text-[#6C7D96] hover:bg-[#F5F7FA] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="py-12 text-center text-xs text-[#6C7D96] dark:text-[#AAB5C4]">Loading diagnostics...</div>
        ) : data && diag ? (
          <div className="mt-5 space-y-5 text-xs">
            {/* Core Subsystem Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#0D1625]">
                <div className="flex items-center justify-between text-[#4B5B73] dark:text-[#AAB5C4]">
                  <span>SQLite Persistence</span>
                  <Database className="h-4 w-4" />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  <CheckCircle2
                    className={`h-4 w-4 ${data.databaseOk ? 'text-[#20B78A]' : 'text-rose-600'}`}
                  />
                  <span>{data.databaseOk ? 'Operational' : 'Error'}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                  DB errors: {diag.dbErrors} · PDF Unicode:{' '}
                  {data.pdfUnicodeFontsAvailable ? 'Ready' : 'Fallback'}
                </div>
              </div>

              <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#0D1625]">
                <div className="flex items-center justify-between text-[#4B5B73] dark:text-[#AAB5C4]">
                  <span>Gemini AI Engine</span>
                  <Server className="h-4 w-4" />
                </div>
                <div className="mt-1.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  {diag.geminiConfigured ? 'Configured' : 'Key Missing'} ·{' '}
                  <span className="font-mono tabular-nums">{diag.aiStats.avgLatencyMs}ms avg</span>
                </div>
                <div className="mt-1 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                  Calls: {diag.aiStats.totalCalls} · Fallbacks: {diag.aiStats.fallbacksTriggered} ·
                  Parse: {diag.aiStats.jsonParseFallbacks}
                </div>
              </div>

              <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#0D1625]">
                <div className="flex items-center justify-between text-[#4B5B73] dark:text-[#AAB5C4]">
                  <span>External Science APIs</span>
                  <Activity className="h-4 w-4" />
                </div>
                <div className="mt-1.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  {diag.apiStats.totalCalls} calls ·{' '}
                  <span className="font-mono tabular-nums">{diag.apiStats.avgLatencyMs}ms avg</span>
                </div>
                <div className="mt-1 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                  Retries: {diag.apiStats.retries} · Errors: {diag.apiStats.errors}
                </div>
              </div>

              <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#0D1625]">
                <div className="flex items-center justify-between text-[#4B5B73] dark:text-[#AAB5C4]">
                  <span>Exports & Runtime</span>
                  <ShieldAlert className="h-4 w-4" />
                </div>
                <div className="mt-1.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Exports: {diag.exportStats.totalExports} ({diag.exportStats.errors} err)
                </div>
                <div className="mt-1 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                  Client errs: {diag.clientErrors} · HTTP 5xx: {diag.httpErrors} · Up{' '}
                  {diag.uptimeSeconds}s
                </div>
              </div>
            </div>

            {diag.lastTestRun && (
              <div
                className={`rounded-xl border px-4 py-3 ${
                  diag.lastTestRun.passed
                    ? 'border-[#20B78A]/30 bg-[#20B78A]/10 text-[#138563] dark:text-[#20B78A]'
                    : 'border-[#F5C84C]/40 bg-[#F5C84C]/10 text-[#946800] dark:text-[#F5C84C]'
                }`}
              >
                <div className="font-semibold">
                  Last Verification Check ({new Date(diag.lastTestRun.ranAt).toLocaleString()})
                </div>
                <div className="mt-0.5 text-[11px]">{diag.lastTestRun.summary}</div>
              </div>
            )}

            {/* Scientific Database Health */}
            <div>
              <h3 className="mb-2 text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Scientific Database Connectors ({data.databases.length})
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {data.databases.map((dbItem) => (
                  <div
                    key={dbItem.id}
                    className="flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-white px-3 py-2 dark:border-[#233552] dark:bg-[#101B2D]"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                        {dbItem.name}
                      </div>
                      <div className="truncate text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">{dbItem.category}</div>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                      <div
                        className={
                          dbItem.status === 'ok'
                            ? 'text-[#138563] dark:text-[#20B78A]'
                            : dbItem.status === 'degraded'
                              ? 'text-[#A16207] dark:text-[#F5C84C]'
                              : 'text-rose-700 dark:text-rose-400'
                        }
                      >
                        {dbItem.status}
                      </div>
                      <div className="text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                        {dbItem.latencyMs !== null ? `${dbItem.latencyMs}ms` : '—'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Redacted Recent Events */}
            <div>
              <h3 className="mb-2 text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Recent Diagnostic Events & Errors ({diag.recentEvents.length})
              </h3>
              {diag.recentEvents.length === 0 ? (
                <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-center text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                  No errors, fallbacks, or warnings recorded in the current session.
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                  <table className="w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                      <tr>
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">Source</th>
                        <th className="px-3 py-2">Level</th>
                        <th className="px-3 py-2">Message</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                      {diag.recentEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[#6C7D96] dark:text-[#AAB5C4]">
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[#101B2D] dark:text-[#F5F7FA]">
                            {ev.source}
                          </td>
                          <td
                            className={`whitespace-nowrap px-3 py-2 font-mono font-semibold uppercase ${
                              ev.level === 'error'
                                ? 'text-rose-700 dark:text-rose-400'
                                : ev.level === 'warn'
                                  ? 'text-[#A16207] dark:text-[#F5C84C]'
                                  : 'text-[#138563] dark:text-[#20B78A]'
                            }`}
                          >
                            {ev.level}
                          </td>
                          <td className="px-3 py-2 text-[#4B5B73] dark:text-[#CBD5E1]">
                            {ev.message}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
