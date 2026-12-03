import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { ResearchProject } from '../src/types/apotheca.ts';

const tmpDbPath = path.join(
  os.tmpdir(),
  `apotheca-connect-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.APOTHECA_NO_LISTEN = '1';
process.env.APOTHECA_DB_PATH = tmpDbPath;

const { app } = await import('../server.ts');
const dbMod = await import('../server/db.ts');
const rtMod = await import('../server/connectRealtime.ts');
const pushMod = await import('../server/pushService.ts');
const connectDbMod = await import('../server/connectDb.ts');

let server: http.Server;
let baseUrl = '';
let wsBaseUrl = '';

async function apiReq(
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, data };
}

function makeMinimalProject(id: string): ResearchProject {
  const now = new Date().toISOString();
  return {
    id,
    title: 'Metformin — Type 2 Diabetes',
    query: 'Metformin AMPK pharmacology',
    medication: 'Metformin',
    disease: 'Type 2 Diabetes',
    drugClass: 'Biguanide',
    createdAt: now,
    updatedAt: now,
    lastVerifiedAt: now,
    version: 1,
    data: {
      query: 'Metformin AMPK pharmacology',
      identifiedEntities: {
        medication: 'Metformin',
        disease: 'Type 2 Diabetes',
        drugClass: 'Biguanide',
        mechanismSummary: 'Inhibits hepatic gluconeogenesis via mitochondrial complex I / AMPK.',
      },
      executiveSummary: 'First-line oral antihyperglycemic agent.',
      evidenceComparison: {
        studies: [],
        agreements: [],
        contradictions: [],
        biasAndQualityAudit: '',
        outdatedFindingsSummary: '',
        establishedFacts: [],
        uncertaintiesAndPreliminary: [],
        intelligentConclusion: '',
        sourcesStatus: [],
      },
      drugStructure: null,
      regulatoryAndSafety: {
        fdaApprovals: [],
        fdaRecalls: [],
        fdaLabelHighlights: null,
        clinicalTrials: [],
        recentGuidelinesAndEmaUpdates: [],
      },
      groundingSources: [],
      sourcesStatus: [],
    },
  };
}

describe('Apotheca Connect — Messaging, Real-Time WebSockets, Notifications & Security', () => {
  let tokenA = '';
  let userAId = '';
  let tokenB = '';
  let userBId = '';
  let tokenC = '';
  let userCId = '';

  before(async () => {
    server = http.createServer(app);
    rtMod.attachConnectWebSocketServer(server);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const regA = await apiReq('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice.connect@example.org', password: 'Password123!', displayName: 'Dr. Alice' },
    });
    assert.equal(regA.status, 201);
    tokenA = regA.data.token;
    userAId = regA.data.user.id;

    const regB = await apiReq('/api/auth/register', {
      method: 'POST',
      body: { email: 'bob.connect@example.org', password: 'Password123!', displayName: 'Dr. Bob', role: 'clinician' },
    });
    assert.equal(regB.status, 201);
    tokenB = regB.data.token;
    userBId = regB.data.user.id;

    const regC = await apiReq('/api/auth/register', {
      method: 'POST',
      body: { email: 'carol.connect@example.org', password: 'Password123!', displayName: 'Prof. Carol', role: 'educator' },
    });
    assert.equal(regC.status, 201);
    tokenC = regC.data.token;
    userCId = regC.data.user.id;
  });

  after(async () => {
    rtMod.closeConnectWebSocketServer();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      fs.unlinkSync(tmpDbPath);
      fs.unlinkSync(`${tmpDbPath}-wal`);
      fs.unlinkSync(`${tmpDbPath}-shm`);
    } catch {
      // ignore cleanup
    }
  });

  it('enforces authentication on /api/connect/* and lists only real registered users', async () => {
    const unauth = await apiReq('/api/connect/conversations');
    assert.equal(unauth.status, 401);

    const dir = await apiReq('/api/connect/users?q=Bob', { token: tokenA });
    assert.equal(dir.status, 200);
    assert.equal(dir.data.users.length, 1);
    assert.equal(dir.data.users[0].id, userBId);
  });

  it('supports DMs, groups, role checks, reply/edit/react/forward/delete, attachments & member isolation', async () => {
    // 1. Direct conversation idempotency
    const dm1 = await apiReq('/api/connect/conversations/direct', {
      method: 'POST',
      token: tokenA,
      body: { targetUserId: userBId },
    });
    assert.equal(dm1.status, 201);
    const dmId = dm1.data.conversation.id as string;

    const dm2 = await apiReq('/api/connect/conversations/direct', {
      method: 'POST',
      token: tokenA,
      body: { targetUserId: userBId },
    });
    assert.equal(dm2.data.conversation.id, dmId);

    // 2. Research Group creation + admin controls
    const grp = await apiReq('/api/connect/conversations/group', {
      method: 'POST',
      token: tokenA,
      body: {
        title: 'Metformin Renal Cohort',
        description: 'Trial review group',
        memberIds: [userBId],
      },
    });
    assert.equal(grp.status, 201);
    const grpId = grp.data.conversation.id as string;

    // Non-member Carol is blocked from reading or posting
    assert.equal(
      (await apiReq(`/api/connect/conversations/${grpId}/messages`, { token: tokenC })).status,
      404
    );
    assert.equal(
      (
        await apiReq(`/api/connect/conversations/${grpId}/messages`, {
          method: 'POST',
          token: tokenC,
          body: { body: 'Unauthorized intrusion' },
        })
      ).status,
      404
    );

    // Regular member Bob cannot rename group (403); Admin Alice can
    assert.equal(
      (
        await apiReq(`/api/connect/conversations/${grpId}`, {
          method: 'PATCH',
          token: tokenB,
          body: { title: 'Hijacked' },
        })
      ).status,
      403
    );
    const renamed = await apiReq(`/api/connect/conversations/${grpId}`, {
      method: 'PATCH',
      token: tokenA,
      body: { title: 'Metformin Renal Outcomes Group' },
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.conversation.title, 'Metformin Renal Outcomes Group');

    // 3. Scientific Project & File attachment + cross-user permission enforcement
    const projA = makeMinimalProject('proj_alice_1');
    dbMod.saveProject(projA, 'Initial', userAId);
    const projC = makeMinimalProject('proj_carol_1');
    dbMod.saveProject(projC, 'Initial', userCId);

    // Alice cannot attach Carol's private project
    const badAttach = await apiReq(`/api/connect/conversations/${grpId}/messages`, {
      method: 'POST',
      token: tokenA,
      body: {
        body: 'Attempting cross-user ref',
        attachments: [{ kind: 'project', referenceId: projC.id, title: 'Carol Proj' }],
      },
    });
    assert.equal(badAttach.status, 400);

    // Alice attaches her own project + valid citation + PNG image
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const msg1 = await apiReq(`/api/connect/conversations/${grpId}/messages`, {
      method: 'POST',
      token: tokenA,
      body: {
        body: 'Please review the updated AMPK dossier and citation.',
        attachments: [
          { kind: 'project', referenceId: projA.id, title: projA.title },
          { kind: 'citation', title: 'PMID:123456', url: 'https://pubmed.ncbi.nlm.nih.gov/123456/' },
          {
            kind: 'image',
            title: 'assay.png',
            mimeType: 'image/png',
            dataUrl: `data:image/png;base64,${tinyPngBase64}`,
          },
        ],
      },
    });
    assert.equal(msg1.status, 201);
    const msg1Id = msg1.data.message.id as string;
    const pngAttId = msg1.data.message.attachments[2].id as string;

    // Member Bob can fetch attachment; Non-member Carol gets 404
    assert.equal((await apiReq(`/api/connect/attachments/${pngAttId}`, { token: tokenB })).status, 200);
    assert.equal((await apiReq(`/api/connect/attachments/${pngAttId}`, { token: tokenC })).status, 404);

    // 4. Reply, React, Search, Edit, Forward, Read Receipt, Delete
    const reply = await apiReq(`/api/connect/conversations/${grpId}/messages`, {
      method: 'POST',
      token: tokenB,
      body: { body: 'Reviewed AMPK figures — looks consistent.', replyToMessageId: msg1Id },
    });
    assert.equal(reply.status, 201);
    assert.equal(reply.data.message.replyToPreview.id, msg1Id);

    const reactRes = await apiReq(`/api/connect/messages/${msg1Id}/reactions`, {
      method: 'POST',
      token: tokenB,
      body: { emoji: '🔬' },
    });
    assert.equal(reactRes.status, 200);
    assert.equal(reactRes.data.reactions[0].emoji, '🔬');

    const searchRes = await apiReq(`/api/connect/conversations/${grpId}/messages?q=AMPK`, {
      token: tokenB,
    });
    assert.equal(searchRes.data.messages.length, 2);

    const edited = await apiReq(`/api/connect/messages/${msg1Id}`, {
      method: 'PATCH',
      token: tokenA,
      body: { body: 'Please review the AMPK dossier (revised).' },
    });
    assert.equal(edited.status, 200);
    assert.ok(edited.data.message.editedAt);

    // Forward reply into Alice<->Bob DM
    const fwd = await apiReq(`/api/connect/conversations/${dmId}/messages`, {
      method: 'POST',
      token: tokenB,
      body: { body: '', forwardedFromMessageId: reply.data.message.id },
    });
    assert.equal(fwd.status, 201);
    assert.equal(fwd.data.message.forwardedFromSenderName, 'Dr. Bob');

    // Mark group read as Bob clears unreadCount
    await apiReq(`/api/connect/conversations/${grpId}/read`, { method: 'POST', token: tokenB });
    const convsB = await apiReq('/api/connect/conversations', { token: tokenB });
    const grpB = convsB.data.conversations.find((c: { id: string }) => c.id === grpId);
    assert.equal(grpB.unreadCount, 0);

    // Delete message clears body & attachments
    const del = await apiReq(`/api/connect/messages/${msg1Id}`, { method: 'DELETE', token: tokenA });
    assert.equal(del.status, 200);
    assert.equal((await apiReq(`/api/connect/attachments/${pngAttId}`, { token: tokenB })).status, 404);
  });

  it('manages Notification Center CRUD, quiet hours, mandatory security enforcement & push status', async () => {
    // Registration emitted initial security notification for Alice
    const notifsA1 = await apiReq('/api/notifications', { token: tokenA });
    assert.equal(notifsA1.status, 200);
    assert.ok(notifsA1.data.notifications.length >= 1);
    const firstNotifId = notifsA1.data.notifications[0].id as string;

    // Cross-user isolation: Bob cannot read/dismiss Alice's notification
    assert.equal(
      (await apiReq(`/api/notifications/${firstNotifId}/read`, { method: 'POST', token: tokenB })).status,
      404
    );

    // Mark read -> unread -> dismiss -> restore
    await apiReq(`/api/notifications/${firstNotifId}/read`, { method: 'POST', token: tokenA });
    await apiReq(`/api/notifications/${firstNotifId}/unread`, { method: 'POST', token: tokenA });
    await apiReq(`/api/notifications/${firstNotifId}`, { method: 'DELETE', token: tokenA });
    const activeAfterDismiss = await apiReq('/api/notifications', { token: tokenA });
    assert.ok(!activeAfterDismiss.data.notifications.some((n: { id: string }) => n.id === firstNotifId));

    await apiReq(`/api/notifications/${firstNotifId}/restore`, { method: 'POST', token: tokenA });
    const activeAfterRestore = await apiReq('/api/notifications', { token: tokenA });
    assert.ok(activeAfterRestore.data.notifications.some((n: { id: string }) => n.id === firstNotifId));

    // Quiet hours + mandatory security alert gate
    const prefsSave = await apiReq('/api/connect/preferences', {
      method: 'PUT',
      token: tokenA,
      body: {
        notificationPrefs: {
          quietHoursEnabled: true,
          quietHoursStart: '00:00',
          quietHoursEnd: '23:59',
          hideSensitivePreviewOnLockScreen: true,
          channels: {
            messages: { enabled: false, sound: false, vibration: false, importance: 'low' },
            security_alerts: { enabled: false, sound: false, vibration: false, importance: 'low' },
          },
        },
      },
    });
    assert.equal(prefsSave.status, 200);
    // Security alerts channel cannot be disabled
    assert.equal(prefsSave.data.notificationPrefs.channels.security_alerts.enabled, true);

    const prefsObj = connectDbMod.getConnectNotificationPreferences(userAId);
    const secGate = pushMod.shouldDispatchExternalPush(
      {
        id: 'n_sec',
        userId: userAId,
        category: 'security_alerts',
        severity: 'important',
        channelId: 'security_alerts',
        title: 'Sign-In',
        body: 'Sign-In detected',
        sourceLabel: 'Auth',
        deepLink: null,
        isRead: false,
        isImportant: true,
        isDismissed: false,
        readAt: null,
        createdAt: new Date().toISOString(),
      },
      prefsObj
    );
    assert.equal(secGate.dispatch, true);

    const msgGate = pushMod.shouldDispatchExternalPush(
      {
        id: 'n_msg',
        userId: userAId,
        category: 'messages',
        severity: 'info',
        channelId: 'messages',
        title: 'Msg',
        body: 'Hi',
        sourceLabel: 'Connect',
        deepLink: null,
        isRead: false,
        isImportant: false,
        isDismissed: false,
        readAt: null,
        createdAt: new Date().toISOString(),
      },
      prefsObj
    );
    assert.equal(msgGate.dispatch, false);

    // Push device registration & honest unconfigured FCM status
    const devReg = await apiReq('/api/connect/push/register', {
      method: 'POST',
      token: tokenA,
      body: {
        platform: 'android_native',
        deviceLabel: 'Pixel 9 Pro',
        pushToken: 'android_fcm_sample_token_1234567890',
      },
    });
    assert.equal(devReg.status, 201);
    assert.equal(devReg.data.pushStatus.fcmConfigured, false);
    assert.equal(devReg.data.pushStatus.registeredDevicesCount, 1);
  });

  it('delivers real-time WebSocket message & notification events between connected users', async () => {
    const dm = await apiReq('/api/connect/conversations/direct', {
      method: 'POST',
      token: tokenA,
      body: { targetUserId: userCId },
    });
    const convId = dm.data.conversation.id as string;

    const wsC = new WebSocket(`${wsBaseUrl}/ws/connect?token=${encodeURIComponent(tokenC)}`);
    const receivedEvents: Array<{ type: string; [k: string]: unknown }> = [];

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS connect timeout')), 4000);
      wsC.on('message', (buf) => {
        const parsed = JSON.parse(buf.toString()) as { type: string; [k: string]: unknown };
        receivedEvents.push(parsed);
        if (parsed.type === 'connected') {
          clearTimeout(timer);
          resolve();
        }
      });
      wsC.on('error', reject);
    });

    const msgRes = await apiReq(`/api/connect/conversations/${convId}/messages`, {
      method: 'POST',
      token: tokenA,
      body: { body: 'Real-time WebSocket verification ping from Alice.' },
    });
    assert.equal(msgRes.status, 201);

    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 3000;
      const poll = () => {
        const hasMsg = receivedEvents.some(
          (e) => e.type === 'message:created' && (e.message as { id?: string })?.id === msgRes.data.message.id
        );
        const hasNotif = receivedEvents.some((e) => e.type === 'notification:created');
        if (hasMsg && hasNotif) {
          resolve();
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error(`Missing WS events; received: ${JSON.stringify(receivedEvents)}`));
          return;
        }
        setTimeout(poll, 30);
      };
      poll();
    });

    wsC.close();
  });
});
