import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';

const tmpDbPath = path.join(
  os.tmpdir(),
  `apotheca-auto-update-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.APOTHECA_NO_LISTEN = '1';
process.env.APOTHECA_DISABLE_SCHEDULER = '1';
process.env.APOTHECA_SKIP_NETWORK_AUDIT = '1';
process.env.APOTHECA_DB_PATH = tmpDbPath;
const prevKey = process.env.GEMINI_API_KEY;
delete process.env.GEMINI_API_KEY;

const { app } = await import('../server.ts');
const geminiMod = await import('../server/geminiService.ts');
const apiClientMod = await import('../src/utils/apiClient.ts');
const updateDbMod = await import('../server/updateDb.ts');
const orchestratorMod = await import('../server/updateOrchestrator.ts');
const backupMod = await import('../server/updateBackupAndSecurity.ts');
const netlifyMod = await import('../netlify/functions/api.ts');
const versionMod = await import('../src/utils/appVersion.ts');

let server: http.Server;
let baseUrl = '';

describe('Apotheca Intelligence — Website AI Resilience & Full Auto-Update System', () => {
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
    const backupDir = backupMod.getResolvedBackupDir();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(`${tmpDbPath}${suffix}`)) {
          fs.unlinkSync(`${tmpDbPath}${suffix}`);
        }
      } catch {
        // ignore cleanup error
      }
    }
    if (fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });

  it('tracks Google Search tool cooldown and resets cleanly via clearModelCooldown', () => {
    geminiMod.clearModelCooldown();
    assert.equal(geminiMod.isGoogleSearchAvailable(), true);
    geminiMod.markGoogleSearchCooldown(5_000);
    assert.equal(geminiMod.isGoogleSearchAvailable(), false);
    geminiMod.clearModelCooldown();
    assert.equal(geminiMod.isGoogleSearchAvailable(), true);
  });

  it('safeParseJsonResponse and readApiJson handle valid JSON, HTML gateway pages, and empty bodies cleanly', async () => {
    const okRes = new Response(JSON.stringify({ ok: true, answer: 42 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    const parsed = await apiClientMod.readApiJson<{ ok: boolean; answer: number }>(
      okRes,
      'fallback'
    );
    assert.equal(parsed.ok, true);
    assert.equal(parsed.answer, 42);

    const htmlGatewayRes = new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', {
      status: 502,
      headers: { 'Content-Type': 'text/html' },
    });
    await assert.rejects(
      () => apiClientMod.readApiJson(htmlGatewayRes, 'AI request failed'),
      (err: Error) => err.message.includes('HTTP 502') && !err.message.includes('Unexpected token')
    );

    const emptyRes = new Response('', { status: 500 });
    await assert.rejects(
      () => apiClientMod.safeParseJsonResponse(emptyRes, 'Empty response fallback'),
      (err: Error) => err.message.includes('Empty response fallback')
    );

    const jsonErrRes = new Response(JSON.stringify({ error: 'Rate limit reached' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(
      () => apiClientMod.readApiJson(jsonErrRes, 'fallback'),
      (err: Error) => err.message === 'Rate limit reached'
    );

    const abortErr = new DOMException('Aborted', 'AbortError');
    assert.equal(apiClientMod.isClientAbortError(abortErr), true);
    assert.equal(apiClientMod.isClientAbortError(new Error('Network error')), false);
  });

  it('serves GET /api/version with no-store headers and returns 404 JSON for unknown /api routes', async () => {
    const verRes = await fetch(`${baseUrl}/api/version`);
    assert.equal(verRes.status, 200);
    assert.equal(verRes.headers.get('cache-control'), 'no-store');
    const verJson = (await verRes.json()) as {
      version: string;
      schemaVersion: number;
      buildId: string;
      channel: string;
    };
    assert.equal(verJson.version, versionMod.APP_VERSION);
    assert.equal(typeof verJson.buildId, 'string');
    assert.ok(verJson.buildId.length > 0);
    assert.equal(verJson.schemaVersion, versionMod.APP_SCHEMA_VERSION);

    const missingRes = await fetch(`${baseUrl}/api/nonexistent-endpoint`);
    assert.equal(missingRes.status, 404);
    assert.ok((missingRes.headers.get('content-type') || '').includes('application/json'));
    const missingJson = (await missingRes.json()) as { error: string };
    assert.equal(missingJson.error, 'API endpoint not found.');
  });

  it('normalizes /.netlify/functions/api prefix in Netlify serverless wrapper', async () => {
    const prevNetlify = process.env.NETLIFY;
    try {
      const result = (await netlifyMod.handler(
        {
          httpMethod: 'GET',
          path: '/.netlify/functions/api/version',
          rawUrl: 'https://example.netlify.app/.netlify/functions/api/version',
          headers: {},
        } as unknown as Parameters<typeof netlifyMod.handler>[0],
        {} as Parameters<typeof netlifyMod.handler>[1]
      )) as { statusCode: number; body: string };

      assert.equal(result.statusCode, 200);
      const body = JSON.parse(result.body) as { version: string; buildId: string };
      assert.equal(body.version, versionMod.APP_VERSION);
      assert.ok(body.buildId.length > 0);
    } finally {
      if (prevNetlify === undefined) {
        delete process.env.NETLIFY;
      } else {
        process.env.NETLIFY = prevNetlify;
      }
    }
  });

  it('autoApplySafePendingUpdates applies safe patches with checkpoints while leaving high-risk updates approval-gated', async () => {
    const now = new Date().toISOString();
    updateDbMod.upsertPendingUpdate({
      id: 'safe_patch_test_1',
      engine: 'app',
      category: 'ui_improvement',
      title: 'Safe UI telemetry patch',
      summary: 'Non-breaking client patch',
      changelog: 'Non-breaking client telemetry update.',
      previousVersion: '2.5.0',
      targetVersion: '2.5.1',
      riskLevel: 'safe',
      requiresApproval: false,
      approvalStatus: 'not_required',
      approvedBy: null,
      status: 'pending',
      source: 'Test Suite',
      validationSummary: null,
      metadata: {},
      createdAt: now,
      appliedAt: null,
    });

    updateDbMod.upsertPendingUpdate({
      id: 'high_risk_test_1',
      engine: 'app',
      category: 'security_advisory',
      title: 'Major framework upgrade',
      summary: 'Requires manual review',
      changelog: 'Breaking major dependency upgrade.',
      previousVersion: '2.5.0',
      targetVersion: '3.0.0',
      riskLevel: 'high',
      requiresApproval: true,
      approvalStatus: 'pending_approval',
      approvedBy: null,
      status: 'pending',
      source: 'Test Suite',
      validationSummary: null,
      metadata: {},
      createdAt: now,
      appliedAt: null,
    });

    const outcome = await orchestratorMod.autoApplySafePendingUpdates({
      engine: 'app',
      actorName: 'Test Auto-Updater',
    });

    assert.ok(outcome.appliedIds.includes('safe_patch_test_1'));
    assert.equal(outcome.appliedIds.includes('high_risk_test_1'), false);

    const safeItem = updateDbMod.getPendingUpdateById('safe_patch_test_1');
    const highItem = updateDbMod.getPendingUpdateById('high_risk_test_1');
    assert.equal(safeItem?.status, 'applied');
    assert.equal(highItem?.status, 'pending');
  });

  it('parseSseChunks handles CRLF framing, keepalive comments, and final buffer flush without dropping events', async () => {
    const raw =
      ': stream-open\r\n\r\n' +
      'data: {"type":"job","jobId":"rjob_1"}\r\n\r\n' +
      ': keepalive\n\n' +
      'data: {"type":"complete","ok":true}';
    const step1 = apiClientMod.parseSseChunks(raw, false);
    assert.equal(step1.events.length, 1);
    assert.equal(JSON.parse(step1.events[0]).jobId, 'rjob_1');

    const step2 = apiClientMod.parseSseChunks(step1.rest, true);
    assert.equal(step2.events.length, 1);
    assert.equal(JSON.parse(step2.events[0]).type, 'complete');
    assert.equal(step2.rest, '');

    const empty502 = new Response('', { status: 502 });
    await assert.rejects(
      () => apiClientMod.readApiJson(empty502, 'Unified research pipeline failed'),
      (err: Error) => err.message.includes('HTTP 502') && err.message.includes('gateway')
    );
  });

  it('supports background /api/research/jobs lifecycle (validation, 202 acceptance, polling, cancel)', async () => {
    const badRes = await fetch(`${baseUrl}/api/research/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'ab' }),
    });
    assert.equal(badRes.status, 400);

    const startRes = await fetch(`${baseUrl}/api/research/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Ibuprofen mechanism', modelMode: 'gemini-3.1-flash-lite' }),
    });
    assert.equal(startRes.status, 202);
    const startJson = (await startRes.json()) as {
      jobId: string;
      status: string;
      progress: { stage: string };
    };
    assert.ok(startJson.jobId.startsWith('rjob_'));

    const pollRes = await fetch(`${baseUrl}/api/research/jobs/${encodeURIComponent(startJson.jobId)}`);
    assert.equal(pollRes.status, 200);
    const pollJson = (await pollRes.json()) as { jobId: string; status: string };
    assert.equal(pollJson.jobId, startJson.jobId);

    const cancelRes = await fetch(
      `${baseUrl}/api/research/jobs/${encodeURIComponent(startJson.jobId)}/cancel`,
      { method: 'POST' }
    );
    assert.equal(cancelRes.status, 200);

    const missingPoll = await fetch(`${baseUrl}/api/research/jobs/rjob_does_not_exist`);
    assert.equal(missingPoll.status, 404);
  });
});
