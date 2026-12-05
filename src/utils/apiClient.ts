export function isClientAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'AbortError') return true;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return false;
}

export function isGatewayTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export function parseSseChunks(
  buffer: string,
  flushRemaining = false
): { events: string[]; rest: string } {
  const events: string[] = [];
  const parts = buffer.split(/\r?\n\r?\n/);
  const tail = parts.pop() ?? '';

  const pushFrameData = (frame: string) => {
    const trimmedFrame = frame.trim();
    if (!trimmedFrame) return;
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      const joined = dataLines.join('\n').trim();
      if (joined) events.push(joined);
    }
  };

  for (const part of parts) {
    pushFrameData(part);
  }

  if (flushRemaining) {
    pushFrameData(tail);
    return { events, rest: '' };
  }

  return { events, rest: tail };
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
      if (isGatewayTransientStatus(res.status)) {
        throw new Error(
          `${fallbackError} — AI gateway temporarily timed out or is restarting (HTTP ${res.status}). Please retry in a few seconds.`
        );
      }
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
    if (isGatewayTransientStatus(res.status)) {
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
      if (isGatewayTransientStatus(res.status)) {
        throw new Error(
          `${fallbackError} — AI gateway temporarily timed out or is restarting (HTTP ${res.status}). Please retry in a few seconds.`
        );
      }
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
