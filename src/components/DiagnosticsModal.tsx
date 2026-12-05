import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { DatabaseHealthItem } from '../types/apotheca.ts';
import { readApiJson, safeParseJsonResponse } from '../utils/apiClient.ts';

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

interface AiModelHealthItem {
  modelId: string;
  category: 'text' | 'image' | 'video';
  status: 'available' | 'cooldown' | 'paid_tier_required' | 'unconfigured';
  cooldownSecondsRemaining: number;
  lastReason: string | null;
  fallbackChain?: string[];
}

interface AiHealthPayload {
  geminiConfigured: boolean;
  defaultModel: string;
  models: AiModelHealthItem[];
  checkedAt?: string;
}

interface SelfTestCheckItem {
  id: string;
  label: string;
  status: 'operational' | 'partial' | 'configuration_required' | 'failed';
  latencyMs: number;
  modelUsed: string | null;
  usedFallback?: boolean;
  detail: string;
}

interface AiSelfTestPayload {
  ok: boolean;
  ranAt: string;
  totalDurationMs: number;
  checks: SelfTestCheckItem[];
  databases: DatabaseHealthItem[];
  health: AiHealthPayload;
}

interface DiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

export function DiagnosticsModal({ open, onClose }: DiagnosticsModalProps) {
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [aiHealth, setAiHealth] = useState<AiHealthPayload | null>(null);
  const [selfTest, setSelfTest] = useState<AiSelfTestPayload | null>(null);
  const [includeMediaProbe, setIncludeMediaProbe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [diagRes, aiRes] = await Promise.all([
        fetch('/api/diagnostics'),
        fetch('/api/ai/health'),
      ]);
      const json = await readApiJson<DiagnosticsPayload & { error?: string }>(
        diagRes,
        'Failed to load diagnostics'
      );
      setData(json);

      if (aiRes.ok) {
        const aiJson = await safeParseJsonResponse<AiHealthPayload>(aiRes, 'Failed to load AI health');
        setAiHealth(aiJson);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch diagnostics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadDiagnostics();
    }
  }, [open, loadDiagnostics]);

  const handleRunLiveCheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const [checkRes, aiRes] = await Promise.all([
        fetch('/api/diagnostics/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: true }),
        }),
        fetch('/api/ai/health'),
      ]);
      const json = await readApiJson<DiagnosticsPayload & { error?: string }>(
        checkRes,
        'Live health check failed'
      );
      setData(json);
      if (aiRes.ok) {
        setAiHealth(
          await safeParseJsonResponse<AiHealthPayload>(aiRes, 'Failed to load AI health')
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live health check failed');
    } finally {
      setChecking(false);
    }
  };

  const handleRunAiSelfTest = async () => {
    setTestingAi(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/self-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeMediaProbe }),
      });
      const json = await safeParseJsonResponse<AiSelfTestPayload & { error?: string }>(
        res,
        'AI Self-Test failed'
      );
      if (!res.ok && !Array.isArray(json.checks)) {
        throw new Error(json.error || 'AI Self-Test failed');
      }
      setSelfTest(json);
      if (json.health) {
        setAiHealth(json.health);
      }
      await loadDiagnostics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Self-Test failed');
    } finally {
      setTestingAi(false);
    }
  };

  if (!open) return null;

  const diag = data?.diagnostics;

  const modelBadgeStyle = (status: AiModelHealthItem['status']) => {
    if (status === 'available') {
      return 'bg-[#20B78A]/15 text-[#138563] dark:text-[#20B78A]';
    }
    if (status === 'paid_tier_required') {
      return 'bg-amber-500/15 text-amber-800 dark:text-[#F5C84C]';
    }
    if (status === 'cooldown') {
      return 'bg-orange-500/15 text-orange-700 dark:text-orange-300';
    }
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-400';
  };

  const checkBadgeStyle = (status: SelfTestCheckItem['status']) => {
    if (status === 'operational') return 'text-[#138563] dark:text-[#20B78A]';
    if (status === 'partial' || status === 'configuration_required') {
      return 'text-[#A16207] dark:text-[#F5C84C]';
    }
    return 'text-rose-700 dark:text-rose-400';
  };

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
                Developer Diagnostics & Live AI Telemetry
              </h2>
              <p className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Redacted runtime diagnostics for Gemini routing, SQLite storage, scientific databases, and exports.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunLiveCheck}
              disabled={checking || loading || testingAi}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] disabled:opacity-50 dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking DBs...' : 'Check DBs'}</span>
            </button>
            <button
              type="button"
              onClick={handleRunAiSelfTest}
              disabled={testingAi || loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <Sparkles className={`h-3.5 w-3.5 ${testingAi ? 'animate-pulse' : ''}`} />
              <span>{testingAi ? 'Testing Live AI...' : 'Run Live AI Self-Test'}</span>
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
                  {diag.geminiConfigured ? 'Configured (Secrets)' : 'Key Missing'} ·{' '}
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

            {/* Live AI Self-Test Runner & Results */}
            <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 dark:border-[#233552] dark:bg-[#0D1625]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  <Cpu className="h-4 w-4 text-[#247BFA]" />
                  <span>Live AI Provider & Capability Self-Test</span>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                  <input
                    type="checkbox"
                    checked={includeMediaProbe}
                    onChange={(e) => setIncludeMediaProbe(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#DCE3ED] accent-[#247BFA]"
                  />
                  <span>Include Paid-Tier Image Media Probe</span>
                </label>
              </div>

              {selfTest ? (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    <span>
                      Completed at {new Date(selfTest.ranAt).toLocaleTimeString()} · Total duration{' '}
                      <span className="font-mono font-semibold">{selfTest.totalDurationMs}ms</span>
                    </span>
                    <span
                      className={`font-mono font-bold uppercase ${
                        selfTest.ok ? 'text-[#20B78A]' : 'text-[#A16207] dark:text-[#F5C84C]'
                      }`}
                    >
                      {selfTest.ok ? 'Core AI Operational' : 'Attention Required'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {selfTest.checks.map((chk) => (
                      <div
                        key={chk.id}
                        className="rounded-xl border border-[#DCE3ED] bg-white p-3 dark:border-[#233552] dark:bg-[#15233A]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            {chk.label}
                          </span>
                          <span
                            className={`font-mono text-[10px] font-bold uppercase ${checkBadgeStyle(chk.status)}`}
                          >
                            {chk.status.replace(/_/g, ' ')} · {chk.latencyMs}ms
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          {chk.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                  Click &ldquo;Run Live AI Self-Test&rdquo; above to run live end-to-end verification of structured JSON reasoning, Google Search grounding, and Humanizer invariant preservation against the configured server key.
                </p>
              )}
            </div>

            {/* Per-Model Health & Routing Fallback Matrix */}
            {aiHealth && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Gemini Model Routing & Availability (Default: {aiHealth.defaultModel})
                  </h3>
                  <span className="font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                    {aiHealth.geminiConfigured ? 'Key configured via Settings > Secrets' : 'Unconfigured'}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {aiHealth.models.map((m) => {
                    const stats = diag.aiStats.byModel[m.modelId];
                    return (
                      <div
                        key={m.modelId}
                        className="rounded-xl border border-[#DCE3ED] bg-white p-3 dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            {m.modelId}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${modelBadgeStyle(m.status)}`}
                          >
                            {m.status.replace(/_/g, ' ')}
                            {m.cooldownSecondsRemaining > 0 ? ` (${m.cooldownSecondsRemaining}s)` : ''}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          <span>
                            {m.category.toUpperCase()}
                            {m.fallbackChain && m.fallbackChain.length > 1
                              ? ` · Chain: ${m.fallbackChain.join(' -> ')}`
                              : ''}
                          </span>
                          {stats && (
                            <span className="font-mono tabular-nums">
                              {stats.calls} calls · {stats.errors} err · {stats.avgLatencyMs}ms
                            </span>
                          )}
                        </div>
                        {m.lastReason && (
                          <div className="mt-1 truncate text-[10px] text-amber-700 dark:text-[#F5C84C]">
                            {m.lastReason}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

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

