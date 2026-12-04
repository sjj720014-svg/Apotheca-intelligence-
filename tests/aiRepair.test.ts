import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';

const tmpDbPath = path.join(
  os.tmpdir(),
  `apotheca-ai-repair-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.APOTHECA_NO_LISTEN = '1';
process.env.APOTHECA_DISABLE_SCHEDULER = '1';
process.env.APOTHECA_DB_PATH = tmpDbPath;
const prevKey = process.env.GEMINI_API_KEY;
delete process.env.GEMINI_API_KEY;

const { app } = await import('../server.ts');
const geminiMod = await import('../server/geminiService.ts');
const netlifyMod = await import('../netlify/functions/api.ts');

let server: http.Server;
let baseUrl = '';

describe('Apotheca AI — AI System Repair, Model Routing & Netlify Wrapper', () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    geminiMod.clearModelCooldown();
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(`${tmpDbPath}${suffix}`)) {
          fs.unlinkSync(`${tmpDbPath}${suffix}`);
        }
      } catch {
        // ignore temp cleanup errors
      }
    }
  });

  it('defaults to gemini-3.1-flash-lite and builds clean fallback chains terminating on flash-lite or hydrogen', () => {
    assert.equal(geminiMod.DEFAULT_GEMINI_MODEL, 'gemini-3.1-flash-lite');
    assert.deepEqual(geminiMod.getFallbackChain('gemini-4-carbon'), [
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
    ]);
    assert.deepEqual(geminiMod.getFallbackChain('gemini-4-neon'), [
      'gemini-4-neon',
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
    ]);
    assert.deepEqual(geminiMod.getFallbackChain('gemini-4-hydrogen'), [
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
    ]);
    assert.deepEqual(geminiMod.getFallbackChain('gemini-3.1-flash-lite'), [
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ]);
  });

  it('strips prohibited sampling and thinkingBudget params from Gemini 4 configs while keeping thinkingConfig', () => {
    const cfg4 = geminiMod.buildModelConfig('gemini-4-carbon', 'System prompt', {
      temperature: 0.4,
      topP: 0.9,
      topK: 40,
      candidateCount: 1,
      maxOutputTokens: 2048,
      thinkingConfig: { thinkingBudget: 512, thinkingLevel: 'HIGH' },
    });

    assert.equal(cfg4.systemInstruction, 'System prompt');
    assert.equal(cfg4.temperature, undefined);
    assert.equal(cfg4.topP, undefined);
    assert.equal(cfg4.topK, undefined);
    assert.equal(cfg4.candidateCount, undefined);
    assert.equal(cfg4.maxOutputTokens, undefined);
    assert.ok(cfg4.thinkingConfig && typeof cfg4.thinkingConfig === 'object');
    assert.equal((cfg4.thinkingConfig as Record<string, unknown>).thinkingBudget, undefined);
    assert.equal((cfg4.thinkingConfig as Record<string, unknown>).thinkingLevel, 'HIGH');

    const cfgLite = geminiMod.buildModelConfig('gemini-3.1-flash-lite', 'System prompt', {
      temperature: 0.2,
    });
    assert.equal(cfgLite.temperature, 0.2);
  });

  it('classifies and formats limit:0, 404, 429, AbortError, and missing API key errors cleanly', () => {
    const paidErr = new Error(
      '{"error":{"code":429,"message":"Quota exceeded for metric free_tier_requests, limit: 0"}}'
    );
    assert.equal(geminiMod.isPaidTierOrLimitZeroError(paidErr), true);
    const paidFormatted = geminiMod.formatGeminiError(paidErr, 'gemini-4-hydrogen');
    assert.ok(paidFormatted.includes('Settings > Secrets'));
    assert.ok(paidFormatted.includes('gemini-3.1-flash-lite'));

    const notFoundErr = new Error('404 NOT_FOUND: models/gemini-bad is not found for API version v1beta');
    assert.equal(geminiMod.isModelNotFoundError(notFoundErr), true);
    assert.ok(geminiMod.formatGeminiError(notFoundErr, 'gemini-bad').includes('unavailable'));

    const quotaErr = new Error('429 RESOURCE_EXHAUSTED: Rate limit exceeded');
    assert.equal(geminiMod.isQuotaOrRateLimitError(quotaErr), true);
    assert.ok(geminiMod.formatGeminiError(quotaErr, 'gemini-3.1-flash-lite').includes('rate limit'));

    const abortErr = new Error('Request cancelled by user.');
    abortErr.name = 'AbortError';
    assert.equal(geminiMod.isAbortError(abortErr), true);
    assert.ok(geminiMod.formatGeminiError(abortErr).includes('stopped by researcher'));
  });

  it('tracks model cooldowns in getAiProviderHealth and resets via clearModelCooldown', async () => {
    process.env.GEMINI_API_KEY = 'test-fake-key-for-cooldown-test-123456';
    try {
      geminiMod.clearModelCooldown();
      let attemptedModels: string[] = [];
      const res = await geminiMod.runWithModelFallbackDetailed(
        'gemini-4-hydrogen',
        async (model) => {
          attemptedModels.push(model);
          if (model === 'gemini-4-hydrogen') {
            throw new Error('Quota exceeded limit: 0 on free_tier');
          }
          return 'ok-from-flash-lite';
        }
      );
      assert.equal(res.result, 'ok-from-flash-lite');
      assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
      assert.equal(res.usedFallback, true);
      assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);

      const health = geminiMod.getAiProviderHealth();
      assert.equal(health.geminiConfigured, true);
      const hydrogenEntry = health.models.find((m) => m.modelId === 'gemini-4-hydrogen');
      assert.ok(hydrogenEntry);
      assert.equal(hydrogenEntry.status, 'paid_tier_required');
      assert.ok(hydrogenEntry.cooldownSecondsRemaining > 0);

      // Next call automatically skips cooled-down gemini-4-hydrogen
      attemptedModels = [];
      const res2 = await geminiMod.runWithModelFallbackDetailed(
        'gemini-4-hydrogen',
        async (model) => {
          attemptedModels.push(model);
          return `fast-route-${model}`;
        }
      );
      assert.equal(res2.result, 'fast-route-gemini-3.1-flash-lite');
      assert.deepEqual(attemptedModels, ['gemini-3.1-flash-lite']);
    } finally {
      geminiMod.clearModelCooldown();
      delete process.env.GEMINI_API_KEY;
    }
  });

  it('exposes /api/ai/health, /api/ai/self-test, and /api/chat/stream SSE error framing cleanly without key', async () => {
    const healthRes = await fetch(`${baseUrl}/api/ai/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      geminiConfigured: boolean;
      defaultModel: string;
      models: Array<{ modelId: string; status: string }>;
    };
    assert.equal(healthJson.geminiConfigured, false);
    assert.equal(healthJson.defaultModel, 'gemini-3.1-flash-lite');
    assert.ok(healthJson.models.some((m) => m.modelId === 'gemini-3.1-flash-lite'));

    const selfTestRes = await fetch(`${baseUrl}/api/ai/self-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeMediaProbe: false }),
    });
    assert.equal(selfTestRes.status, 503);
    const selfTestJson = (await selfTestRes.json()) as {
      ok: boolean;
      checks: Array<{ id: string; status: string }>;
    };
    assert.equal(selfTestJson.ok, false);
    assert.ok(
      selfTestJson.checks.some(
        (c) => c.id === 'provider_key' && c.status === 'configuration_required'
      )
    );

    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Summarize metformin pharmacology' }),
    });
    assert.equal(streamRes.status, 200);
    assert.ok((streamRes.headers.get('content-type') || '').includes('text/event-stream'));
    const bodyText = await streamRes.text();
    assert.ok(bodyText.includes('"type":"error"'));
    assert.ok(bodyText.includes('Settings > Secrets'));
  });

  it('serves Express API endpoints cleanly through netlify/functions/api.ts serverless handler', async () => {
    const result = (await netlifyMod.handler(
      {
        httpMethod: 'GET',
        path: '/api/ai/health',
        headers: { host: 'apotheca.netlify.app' },
        queryStringParameters: {},
        body: null,
        isBase64Encoded: false,
      },
      {}
    )) as { statusCode: number; body: string };

    assert.equal(result.statusCode, 200);
    const parsed = JSON.parse(result.body) as { defaultModel: string; models: unknown[] };
    assert.equal(parsed.defaultModel, 'gemini-3.1-flash-lite');
    assert.ok(Array.isArray(parsed.models) && parsed.models.length >= 6);
  });
});
