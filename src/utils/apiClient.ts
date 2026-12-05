export function isClientAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'AbortError') return true;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return false;
}

export async function safeParseJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackError = 'Unexpected server response'
): Promise<T> {
  const rawText = await res.text();
  const contentType = res.headers.get('content-type') || '';
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
    return {} as T;
  }

  const looksHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML') ||
    trimmed.startsWith('<');

  if (looksHtml) {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(
        `AI service gateway temporarily timed out or is restarting (HTTP ${res.status}). Please retry in a few seconds.`
      );
    }
    throw new Error(
      `${fallbackError} — server returned an unexpected web page (HTTP ${res.status}). Please verify your connection or refresh the app.`
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status}): ${trimmed.slice(0, 140)}`);
    }
    throw new Error(`${fallbackError}: invalid JSON response from server.`);
  }
}

export async function readApiJson<T = Record<string, unknown>>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const data = await safeParseJsonResponse<T>(res, fallbackError);
  if (!res.ok) {
    const errMsg = (data as { error?: string } | null | undefined)?.error;
    throw new Error(errMsg || `${fallbackError} (HTTP ${res.status})`);
  }
  return data;
}
