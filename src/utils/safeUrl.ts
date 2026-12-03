export function safeExternalHref(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function safeImageSrc(rawSrc?: string | null): string | undefined {
  if (!rawSrc || typeof rawSrc !== 'string') return undefined;
  const trimmed = rawSrc.trim();
  if (!trimmed) return undefined;

  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('blob:')) {
    return trimmed;
  }
  return safeExternalHref(trimmed);
}

let lastReportedKey = '';
let lastReportedAt = 0;

export function reportClientError(
  source: string,
  error: unknown,
  extra?: Record<string, unknown>
): void {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
  const key = `${source}:${message}`;
  const now = Date.now();
  if (key === lastReportedKey && now - lastReportedAt < 3000) {
    return;
  }
  lastReportedKey = key;
  lastReportedAt = now;

  if (typeof window === 'undefined' || typeof fetch !== 'function') return;

  fetch('/api/diagnostics/client-error', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: source.slice(0, 120),
      message: message.slice(0, 500),
      url: window.location.pathname,
      extra,
    }),
  }).catch(() => {
    // Non-blocking diagnostic telemetry: never propagate secondary errors
  });
}
