import serverless from 'serverless-http';
import type { ServerlessHandler } from 'serverless-http';

let cachedHandler: ServerlessHandler | null = null;
let initPromise: Promise<ServerlessHandler> | null = null;

async function getHandler(): Promise<ServerlessHandler> {
  if (cachedHandler) {
    return cachedHandler;
  }
  if (!initPromise) {
    initPromise = (async () => {
      // Must be set before server.ts / server/db.ts evaluate
      process.env.APOTHECA_NO_LISTEN = '1';
      process.env.APOTHECA_DISABLE_SCHEDULER = process.env.APOTHECA_DISABLE_SCHEDULER || '1';
      process.env.NETLIFY = process.env.NETLIFY || '1';
      if (!process.env.APOTHECA_DB_PATH) {
        process.env.APOTHECA_DB_PATH = '/tmp/apotheca-data/apotheca.db';
      }

      const { app } = await import('../../server.ts');
      cachedHandler = serverless(app, {
        binary: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.*',
          'application/octet-stream',
          'image/*',
          'video/*',
        ],
      });
      return cachedHandler;
    })();
  }
  return initPromise;
}

export const handler = async (
  event: Record<string, unknown>,
  context: Record<string, unknown>
): Promise<unknown> => {
  const normalizedEvent = { ...event };
  if (typeof normalizedEvent.path === 'string' && normalizedEvent.path.startsWith('/.netlify/functions/api')) {
    const stripped = normalizedEvent.path.slice('/.netlify/functions/api'.length);
    normalizedEvent.path = stripped.startsWith('/api') ? stripped : `/api${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
  }
  if (typeof normalizedEvent.rawPath === 'string' && normalizedEvent.rawPath.startsWith('/.netlify/functions/api')) {
    const stripped = normalizedEvent.rawPath.slice('/.netlify/functions/api'.length);
    normalizedEvent.rawPath = stripped.startsWith('/api') ? stripped : `/api${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
  }
  const fn = await getHandler();
  return fn(normalizedEvent, context);
};
