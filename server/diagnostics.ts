export type DiagnosticCategory = 'ai' | 'api' | 'db' | 'export' | 'http' | 'client' | 'test';
export type DiagnosticLevel = 'info' | 'warn' | 'error';

export interface DiagnosticEvent {
  id: string;
  timestamp: string;
  category: DiagnosticCategory;
  level: DiagnosticLevel;
  source: string;
  message: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean | null>;
}

export interface DiagnosticsSnapshot {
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
    byFormat: Record<string, { count: number; errors: number }>;
  };
  dbErrors: number;
  clientErrors: number;
  httpErrors: number;
  lastTestRun: {
    ranAt: string;
    passed: boolean;
    summary: string;
  } | null;
  recentEvents: DiagnosticEvent[];
}

const MAX_EVENTS = 150;
const startedAt = new Date().toISOString();
const startedMs = Date.now();
const events: DiagnosticEvent[] = [];

const aiStatsInternal = {
  totalCalls: 0,
  fallbacksTriggered: 0,
  jsonParseFallbacks: 0,
  errors: 0,
  totalLatencyMs: 0,
  byModel: new Map<string, { calls: number; errors: number; totalLatencyMs: number }>(),
};

const apiStatsInternal = {
  totalCalls: 0,
  retries: 0,
  errors: 0,
  totalLatencyMs: 0,
};

const exportStatsInternal = {
  totalExports: 0,
  errors: 0,
  byFormat: new Map<string, { count: number; errors: number }>(),
};

let dbErrorCount = 0;
let clientErrorCount = 0;
let httpErrorCount = 0;
let lastTestRun: DiagnosticsSnapshot['lastTestRun'] = null;

export function redactSensitiveText(input: string): string {
  if (!input) return '';
  let out = input
    // Google / Gemini API keys
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    // Bearer tokens
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer [REDACTED_TOKEN]')
    // JSON/key-value secrets
    .replace(
      /("(?:password|passwordHash|token|apiKey|secret|authorization|cookie)"\s*:\s*)"[^"]*"/gi,
      '$1"[REDACTED]"'
    )
    .replace(/(password|token|api_key|secret)=([^&\s]+)/gi, '$1=[REDACTED]')
    // Mask email addresses partially while preserving domain shape
    .replace(
      /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
      '$1***@$2'
    );

  if (out.length > 500) {
    out = out.slice(0, 497) + '...';
  }
  return out;
}

function sanitizeMeta(
  meta?: Record<string, unknown>
): Record<string, string | number | boolean | null> | undefined {
  if (!meta) return undefined;
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (/password|token|secret|auth|key|cookie/i.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (typeof val === 'string') {
      clean[key] = redactSensitiveText(val);
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      clean[key] = val;
    } else {
      clean[key] = redactSensitiveText(String(val));
    }
  }
  return clean;
}

function pushEvent(event: Omit<DiagnosticEvent, 'id' | 'timestamp'>): void {
  events.unshift({
    id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...event,
    source: redactSensitiveText(event.source),
    message: redactSensitiveText(event.message),
    meta: sanitizeMeta(event.meta),
  });
  if (events.length > MAX_EVENTS) {
    events.length = MAX_EVENTS;
  }
}

export function recordAiCall(params: {
  model: string;
  durationMs: number;
  success: boolean;
  usedFallback?: boolean;
  requestedModel?: string;
  error?: string;
}): void {
  aiStatsInternal.totalCalls++;
  aiStatsInternal.totalLatencyMs += Math.max(0, Math.round(params.durationMs));
  if (params.usedFallback) aiStatsInternal.fallbacksTriggered++;
  if (!params.success) aiStatsInternal.errors++;

  const entry = aiStatsInternal.byModel.get(params.model) ?? {
    calls: 0,
    errors: 0,
    totalLatencyMs: 0,
  };
  entry.calls++;
  entry.totalLatencyMs += Math.max(0, Math.round(params.durationMs));
  if (!params.success) entry.errors++;
  aiStatsInternal.byModel.set(params.model, entry);

  if (!params.success || params.usedFallback) {
    pushEvent({
      category: 'ai',
      level: params.success ? 'warn' : 'error',
      source: params.model,
      durationMs: Math.round(params.durationMs),
      message: params.success
        ? `Model fallback executed: ${params.requestedModel ?? 'primary'} -> ${params.model}`
        : `AI call failed (${params.model}): ${params.error ?? 'Unknown error'}`,
      meta: {
        usedFallback: Boolean(params.usedFallback),
        requestedModel: params.requestedModel ?? params.model,
      },
    });
  }
}

export function recordJsonParseFallback(context: string, rawSnippet?: string): void {
  aiStatsInternal.jsonParseFallbacks++;
  pushEvent({
    category: 'ai',
    level: 'warn',
    source: context,
    message: `Structured JSON parse fallback triggered in ${context}`,
    meta: rawSnippet ? { preview: rawSnippet.slice(0, 120) } : undefined,
  });
}

export function recordExternalApiCall(params: {
  source: string;
  durationMs: number;
  success: boolean;
  retried?: boolean;
  error?: string;
}): void {
  apiStatsInternal.totalCalls++;
  apiStatsInternal.totalLatencyMs += Math.max(0, Math.round(params.durationMs));
  if (params.retried) apiStatsInternal.retries++;
  if (!params.success) apiStatsInternal.errors++;

  if (!params.success || params.retried) {
    pushEvent({
      category: 'api',
      level: params.success ? 'warn' : 'error',
      source: params.source,
      durationMs: Math.round(params.durationMs),
      message: params.success
        ? `External API succeeded after retry (${params.source})`
        : `External API failed (${params.source}): ${params.error ?? 'Network/HTTP failure'}`,
    });
  }
}

export function recordDbError(operation: string, err: unknown): void {
  dbErrorCount++;
  const msg = err instanceof Error ? err.message : String(err);
  pushEvent({
    category: 'db',
    level: 'error',
    source: operation,
    message: `Database error in ${operation}: ${msg}`,
  });
}

export function recordExportEvent(params: {
  format: string;
  durationMs: number;
  success: boolean;
  error?: string;
}): void {
  exportStatsInternal.totalExports++;
  const entry = exportStatsInternal.byFormat.get(params.format) ?? { count: 0, errors: 0 };
  entry.count++;
  if (!params.success) {
    exportStatsInternal.errors++;
    entry.errors++;
  }
  exportStatsInternal.byFormat.set(params.format, entry);

  if (!params.success) {
    pushEvent({
      category: 'export',
      level: 'error',
      source: `export:${params.format}`,
      durationMs: Math.round(params.durationMs),
      message: `Export failed (${params.format}): ${params.error ?? 'Unknown error'}`,
    });
  }
}

export function recordHttpError(method: string, routePath: string, status: number, message: string): void {
  if (status >= 500) {
    httpErrorCount++;
  }
  pushEvent({
    category: 'http',
    level: status >= 500 ? 'error' : 'warn',
    source: `${method} ${routePath}`,
    message: `HTTP ${status}: ${message}`,
    meta: { status },
  });
}

export function recordClientErrorEvent(params: {
  source: string;
  message: string;
  url?: string;
}): void {
  clientErrorCount++;
  pushEvent({
    category: 'client',
    level: 'error',
    source: params.source,
    message: params.message,
    meta: params.url ? { url: params.url } : undefined,
  });
}

export function recordTestRunStatus(passed: boolean, summary: string): void {
  lastTestRun = {
    ranAt: new Date().toISOString(),
    passed,
    summary: redactSensitiveText(summary),
  };
  pushEvent({
    category: 'test',
    level: passed ? 'info' : 'error',
    source: 'verification',
    message: summary,
  });
}

export function getDiagnosticsSnapshot(): DiagnosticsSnapshot {
  const byModel: DiagnosticsSnapshot['aiStats']['byModel'] = {};
  for (const [model, stat] of aiStatsInternal.byModel.entries()) {
    byModel[model] = {
      calls: stat.calls,
      errors: stat.errors,
      avgLatencyMs: stat.calls > 0 ? Math.round(stat.totalLatencyMs / stat.calls) : 0,
    };
  }

  const byFormat: DiagnosticsSnapshot['exportStats']['byFormat'] = {};
  for (const [fmt, stat] of exportStatsInternal.byFormat.entries()) {
    byFormat[fmt] = { count: stat.count, errors: stat.errors };
  }

  return {
    startedAt,
    uptimeSeconds: Math.round((Date.now() - startedMs) / 1000),
    geminiConfigured: Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY' &&
        process.env.GEMINI_API_KEY.trim().length > 8
    ),
    aiStats: {
      totalCalls: aiStatsInternal.totalCalls,
      fallbacksTriggered: aiStatsInternal.fallbacksTriggered,
      jsonParseFallbacks: aiStatsInternal.jsonParseFallbacks,
      errors: aiStatsInternal.errors,
      avgLatencyMs:
        aiStatsInternal.totalCalls > 0
          ? Math.round(aiStatsInternal.totalLatencyMs / aiStatsInternal.totalCalls)
          : 0,
      byModel,
    },
    apiStats: {
      totalCalls: apiStatsInternal.totalCalls,
      retries: apiStatsInternal.retries,
      errors: apiStatsInternal.errors,
      avgLatencyMs:
        apiStatsInternal.totalCalls > 0
          ? Math.round(apiStatsInternal.totalLatencyMs / apiStatsInternal.totalCalls)
          : 0,
    },
    exportStats: {
      totalExports: exportStatsInternal.totalExports,
      errors: exportStatsInternal.errors,
      byFormat,
    },
    dbErrors: dbErrorCount,
    clientErrors: clientErrorCount,
    httpErrors: httpErrorCount,
    lastTestRun,
    recentEvents: events.slice(0, 50),
  };
}

export function resetDiagnosticsForTests(): void {
  events.length = 0;
  aiStatsInternal.totalCalls = 0;
  aiStatsInternal.fallbacksTriggered = 0;
  aiStatsInternal.jsonParseFallbacks = 0;
  aiStatsInternal.errors = 0;
  aiStatsInternal.totalLatencyMs = 0;
  aiStatsInternal.byModel.clear();
  apiStatsInternal.totalCalls = 0;
  apiStatsInternal.retries = 0;
  apiStatsInternal.errors = 0;
  apiStatsInternal.totalLatencyMs = 0;
  exportStatsInternal.totalExports = 0;
  exportStatsInternal.errors = 0;
  exportStatsInternal.byFormat.clear();
  dbErrorCount = 0;
  clientErrorCount = 0;
  httpErrorCount = 0;
  lastTestRun = null;
}
