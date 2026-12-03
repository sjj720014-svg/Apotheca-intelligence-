import crypto from 'node:crypto';
import type {
  AndroidNotificationChannelId,
  ConnectDeepLinkTarget,
  ConnectNotification,
  ConnectNotificationCategory,
  ConnectNotificationPreferences,
  ConnectNotificationSeverity,
  ConnectPushStatus,
} from '../src/types/apotheca.ts';
import {
  createNotification,
  getConnectNotificationPreferences,
  listPushDevices,
} from './connectDb.ts';
import { broadcastToUser } from './connectRealtime.ts';

interface ServiceAccountJson {
  project_id?: string;
  client_email?: string;
  private_key?: string;
}

function getFcmConfig(): { projectId: string; serviceAccount: ServiceAccountJson } | null {
  const rawJson = process.env.FCM_SERVICE_ACCOUNT_JSON;
  const projectIdEnv = process.env.FCM_PROJECT_ID;
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as ServiceAccountJson;
    const projectId = projectIdEnv || parsed.project_id;
    if (!projectId || !parsed.client_email || !parsed.private_key) return null;
    return { projectId, serviceAccount: parsed };
  } catch {
    return null;
  }
}

export function getConnectPushStatus(userId: string): ConnectPushStatus {
  const devices = listPushDevices(userId);
  const fcm = getFcmConfig();
  return {
    fcmConfigured: Boolean(fcm),
    webPushReady: true,
    registeredDevicesCount: devices.length,
    modeDescription: fcm
      ? `FCM HTTP v1 configured for project ${fcm.projectId} + WebSocket/Browser notifications active.`
      : 'Remote FCM server credentials (FCM_SERVICE_ACCOUNT_JSON) are not configured; real-time WebSocket + local Browser/PWA notifications remain active.',
  };
}

export function isWithinQuietHours(
  prefs: ConnectNotificationPreferences,
  nowDate = new Date()
): boolean {
  if (!prefs.quietHoursEnabled) return false;
  const parseHm = (hm: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };

  const start = parseHm(prefs.quietHoursStart);
  const end = parseHm(prefs.quietHoursEnd);
  if (start === null || end === null || start === end) return false;

  const currentMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (start < end) {
    return currentMinutes >= start && currentMinutes < end;
  }
  // Overnight quiet hours (e.g., 22:00 -> 07:00)
  return currentMinutes >= start || currentMinutes < end;
}

export function shouldDispatchExternalPush(
  notification: ConnectNotification,
  prefs: ConnectNotificationPreferences,
  nowDate = new Date()
): { dispatch: boolean; reason: string } {
  // Mandatory security alerts NEVER get suppressed by quiet hours or channel toggles
  if (notification.category === 'security_alerts' || notification.severity === 'critical') {
    return { dispatch: true, reason: 'mandatory_security_or_critical' };
  }
  const ch = prefs.channels[notification.channelId];
  if (ch && !ch.enabled) {
    return { dispatch: false, reason: `channel_${notification.channelId}_disabled` };
  }
  if (isWithinQuietHours(prefs, nowDate)) {
    return { dispatch: false, reason: 'quiet_hours_active' };
  }
  return { dispatch: true, reason: 'allowed' };
}

async function getGoogleAccessToken(sa: ServiceAccountJson): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(sa.private_key!, 'base64url');
  const assertion = `${header}.${claim}.${signature}`;

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!tokenResp.ok) {
    throw new Error(`OAuth token exchange failed (${tokenResp.status})`);
  }
  const data = (await tokenResp.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('Missing access_token in OAuth response');
  return data.access_token;
}

export async function dispatchFcmNotificationIfConfigured(
  userId: string,
  notification: ConnectNotification
): Promise<{
  status: 'unconfigured' | 'no_devices' | 'suppressed_by_preferences' | 'sent' | 'partial_or_failed';
  attempted: number;
  succeeded: number;
  reason?: string;
}> {
  const fcm = getFcmConfig();
  if (!fcm) {
    return { status: 'unconfigured', attempted: 0, succeeded: 0, reason: 'fcm_not_configured' };
  }
  const devices = listPushDevices(userId).filter((d) => d.pushToken.length > 20);
  if (devices.length === 0) {
    return { status: 'no_devices', attempted: 0, succeeded: 0 };
  }

  const prefs = getConnectNotificationPreferences(userId);
  const gate = shouldDispatchExternalPush(notification, prefs);
  if (!gate.dispatch) {
    return { status: 'suppressed_by_preferences', attempted: 0, succeeded: 0, reason: gate.reason };
  }

  const bodyText = prefs.hideSensitivePreviewOnLockScreen
    ? 'New Apotheca Connect update. Open app to view details.'
    : notification.body;

  try {
    const accessToken = await getGoogleAccessToken(fcm.serviceAccount);
    let succeeded = 0;

    for (const dev of devices) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resp = await fetch(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                message: {
                  token: dev.pushToken,
                  notification: {
                    title: notification.title,
                    body: bodyText,
                  },
                  android: {
                    notification: {
                      channel_id: notification.channelId,
                      icon: 'ic_stat_apotheca_connect',
                      color: '#39C6E8',
                    },
                  },
                  data: {
                    notificationId: notification.id,
                    category: notification.category,
                    deepLink: notification.deepLink ? JSON.stringify(notification.deepLink) : '',
                  },
                },
              }),
            }
          );
          if (resp.ok) {
            succeeded += 1;
            break;
          }
        } catch {
          // retry once
        }
      }
    }

    return {
      status: succeeded === devices.length ? 'sent' : 'partial_or_failed',
      attempted: devices.length,
      succeeded,
    };
  } catch (err) {
    return {
      status: 'partial_or_failed',
      attempted: devices.length,
      succeeded: 0,
      reason: err instanceof Error ? err.message : 'FCM dispatch failed',
    };
  }
}

export function emitUserNotification(params: {
  userId: string | null;
  category: ConnectNotificationCategory;
  severity?: ConnectNotificationSeverity;
  channelId: AndroidNotificationChannelId;
  title: string;
  body: string;
  sourceLabel: string;
  deepLink?: ConnectDeepLinkTarget | null;
  dedupeKey?: string;
  isImportant?: boolean;
}): ConnectNotification {
  const { notification, deduplicated } = createNotification(params);
  if (!deduplicated && params.userId) {
    broadcastToUser(params.userId, {
      type: 'notification:created',
      notification,
    });
    void dispatchFcmNotificationIfConfigured(params.userId, notification);
  }
  return notification;
}
