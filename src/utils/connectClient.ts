import type {
  ConnectAiAssistAction,
  ConnectAiAssistResult,
  ConnectAttachment,
  ConnectConversation,
  ConnectMessage,
  ConnectMessagingPreferences,
  ConnectNotification,
  ConnectNotificationPreferences,
  ConnectPushDevice,
  ConnectPushStatus,
  ConnectRealtimeEvent,
  ConnectUserSummary,
} from '../types/apotheca.ts';

function buildHeaders(authToken: string | null, hasBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  return headers;
}

async function apiJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const resp = await fetch(url, options);
  const data = (await resp.json().catch(() => ({}))) as { error?: string } & T;
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

// --- Notifications API ---

export function fetchNotifications(
  authToken: string | null,
  includeDismissed = false
): Promise<{ notifications: ConnectNotification[]; unreadCount: number }> {
  return apiJson(`/api/notifications?includeDismissed=${includeDismissed ? '1' : '0'}`, {
    headers: buildHeaders(authToken),
  });
}

export function markNotificationRead(authToken: string | null, id: string): Promise<{ ok: boolean }> {
  return apiJson(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
    headers: buildHeaders(authToken),
  });
}

export function markNotificationUnread(authToken: string | null, id: string): Promise<{ ok: boolean }> {
  return apiJson(`/api/notifications/${encodeURIComponent(id)}/unread`, {
    method: 'POST',
    headers: buildHeaders(authToken),
  });
}

export function dismissNotification(
  authToken: string | null,
  id: string,
  permanent = false
): Promise<{ ok: boolean }> {
  return apiJson(
    `/api/notifications/${encodeURIComponent(id)}${permanent ? '?permanent=1' : ''}`,
    {
      method: 'DELETE',
      headers: buildHeaders(authToken),
    }
  );
}

export function restoreNotification(authToken: string | null, id: string): Promise<{ ok: boolean }> {
  return apiJson(`/api/notifications/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
    headers: buildHeaders(authToken),
  });
}

export function markAllNotificationsReadApi(
  authToken: string | null
): Promise<{ ok: boolean; updatedCount: number }> {
  return apiJson('/api/notifications/read-all', {
    method: 'POST',
    headers: buildHeaders(authToken),
  });
}

export function clearReadNotificationsApi(
  authToken: string | null
): Promise<{ ok: boolean; clearedCount: number }> {
  return apiJson('/api/notifications/clear-read', {
    method: 'POST',
    headers: buildHeaders(authToken),
  });
}

// --- Messaging & Preferences API ---

export function fetchConnectUsers(
  authToken: string,
  query = ''
): Promise<{ users: ConnectUserSummary[] }> {
  return apiJson(`/api/connect/users?q=${encodeURIComponent(query)}`, {
    headers: buildHeaders(authToken),
  });
}

export function fetchShareableArtifacts(authToken: string): Promise<{
  projects: Array<{ id: string; title: string; subtitle: string }>;
  reports: Array<{ id: string; title: string; subtitle: string }>;
  discoveries: Array<{ id: string; title: string; subtitle: string }>;
}> {
  return apiJson('/api/connect/shareable-artifacts', {
    headers: buildHeaders(authToken),
  });
}

export function fetchConversations(
  authToken: string
): Promise<{ conversations: ConnectConversation[] }> {
  return apiJson('/api/connect/conversations', {
    headers: buildHeaders(authToken),
  });
}

export function startDirectConversation(
  authToken: string,
  targetUserId: string
): Promise<{ conversation: ConnectConversation }> {
  return apiJson('/api/connect/conversations/direct', {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify({ targetUserId }),
  });
}

export function createGroupConversationApi(
  authToken: string,
  payload: { title: string; description?: string; type?: 'group' | 'announcement'; memberIds: string[] }
): Promise<{ conversation: ConnectConversation }> {
  return apiJson('/api/connect/conversations/group', {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify(payload),
  });
}

export function updateConversationApi(
  authToken: string,
  conversationId: string,
  updates: {
    title?: string;
    description?: string | null;
    isPinned?: boolean;
    isArchived?: boolean;
    mutedUntil?: string | null;
  }
): Promise<{ conversation: ConnectConversation }> {
  return apiJson(`/api/connect/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'PATCH',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify(updates),
  });
}

export function addGroupMemberApi(
  authToken: string,
  conversationId: string,
  userId: string,
  role: 'admin' | 'member' = 'member'
): Promise<{ conversation: ConnectConversation }> {
  return apiJson(`/api/connect/conversations/${encodeURIComponent(conversationId)}/members`, {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify({ userId, role }),
  });
}

export function removeGroupMemberApi(
  authToken: string,
  conversationId: string,
  userId: string
): Promise<{ ok: boolean; conversation: ConnectConversation | null }> {
  return apiJson(
    `/api/connect/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      headers: buildHeaders(authToken),
    }
  );
}

export function fetchConversationMessages(
  authToken: string,
  conversationId: string,
  options?: { limit?: number; before?: string; q?: string }
): Promise<{ messages: ConnectMessage[] }> {
  const qs = new URLSearchParams();
  if (options?.limit) qs.set('limit', String(options.limit));
  if (options?.before) qs.set('before', options.before);
  if (options?.q) qs.set('q', options.q);
  const queryStr = qs.toString();
  return apiJson(
    `/api/connect/conversations/${encodeURIComponent(conversationId)}/messages${queryStr ? `?${queryStr}` : ''}`,
    {
      headers: buildHeaders(authToken),
    }
  );
}

export function sendConnectMessageApi(
  authToken: string,
  conversationId: string,
  payload: {
    body: string;
    clientTempId?: string;
    replyToMessageId?: string | null;
    forwardedFromMessageId?: string | null;
    attachments?: ConnectAttachment[];
  }
): Promise<{ message: ConnectMessage }> {
  return apiJson(`/api/connect/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify(payload),
  });
}

export function editConnectMessageApi(
  authToken: string,
  messageId: string,
  body: string
): Promise<{ message: ConnectMessage }> {
  return apiJson(`/api/connect/messages/${encodeURIComponent(messageId)}`, {
    method: 'PATCH',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify({ body }),
  });
}

export function deleteConnectMessageApi(
  authToken: string,
  messageId: string
): Promise<{ ok: boolean }> {
  return apiJson(`/api/connect/messages/${encodeURIComponent(messageId)}`, {
    method: 'DELETE',
    headers: buildHeaders(authToken),
  });
}

export function toggleMessageReactionApi(
  authToken: string,
  messageId: string,
  emoji: string
): Promise<{ reactions: ConnectMessage['reactions'] }> {
  return apiJson(`/api/connect/messages/${encodeURIComponent(messageId)}/reactions`, {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify({ emoji }),
  });
}

export function markConversationReadApi(
  authToken: string,
  conversationId: string,
  messageId?: string | null
): Promise<{ ok: boolean }> {
  return apiJson(`/api/connect/conversations/${encodeURIComponent(conversationId)}/read`, {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify({ messageId }),
  });
}

export function runConnectAiAssistApi(
  authToken: string,
  payload: {
    action: ConnectAiAssistAction;
    conversationId?: string;
    promptText?: string;
    attachmentText?: string;
  }
): Promise<{ result: ConnectAiAssistResult }> {
  return apiJson('/api/connect/ai-assist', {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify(payload),
  });
}

export function fetchConnectPreferences(authToken: string): Promise<{
  notificationPrefs: ConnectNotificationPreferences;
  messagingPrefs: ConnectMessagingPreferences;
  pushStatus: ConnectPushStatus;
  devices: ConnectPushDevice[];
}> {
  return apiJson('/api/connect/preferences', {
    headers: buildHeaders(authToken),
  });
}

export function saveConnectPreferencesApi(
  authToken: string,
  payload: {
    notificationPrefs?: Partial<ConnectNotificationPreferences>;
    messagingPrefs?: Partial<ConnectMessagingPreferences>;
  }
): Promise<{
  notificationPrefs: ConnectNotificationPreferences;
  messagingPrefs: ConnectMessagingPreferences;
}> {
  return apiJson('/api/connect/preferences', {
    method: 'PUT',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify(payload),
  });
}

export function registerPushDeviceApi(
  authToken: string,
  payload: {
    platform: ConnectPushDevice['platform'];
    deviceLabel: string;
    pushToken: string;
  }
): Promise<{ device: ConnectPushDevice; pushStatus: ConnectPushStatus }> {
  return apiJson('/api/connect/push/register', {
    method: 'POST',
    headers: buildHeaders(authToken, true),
    body: JSON.stringify(payload),
  });
}

export function deletePushDeviceApi(
  authToken: string,
  deviceId: string
): Promise<{ ok: boolean; pushStatus: ConnectPushStatus }> {
  return apiJson(`/api/connect/push/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
    headers: buildHeaders(authToken),
  });
}

// --- Offline Outbox Persistence ---

export interface QueuedConnectMessage {
  clientTempId: string;
  conversationId: string;
  body: string;
  replyToMessageId?: string | null;
  attachments?: ConnectAttachment[];
  createdAt: string;
  status: 'pending' | 'failed';
  errorMessage?: string;
}

function outboxStorageKey(userId: string): string {
  return `apotheca_connect_outbox_${userId}`;
}

export function loadMessageOutbox(userId: string): QueuedConnectMessage[] {
  try {
    const raw = window.localStorage.getItem(outboxStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedConnectMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveMessageOutbox(userId: string, queue: QueuedConnectMessage[]): void {
  try {
    window.localStorage.setItem(outboxStorageKey(userId), JSON.stringify(queue.slice(0, 50)));
  } catch {
    // ignore storage limits
  }
}

// --- WebSocket Connection Manager ---

export class ConnectWebSocketManager {
  private ws: WebSocket | null = null;
  private authToken: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private attempts = 0;
  private manuallyClosed = false;
  private onEvent: (ev: ConnectRealtimeEvent) => void;
  private onConnectionState: (connected: boolean) => void;

  constructor(
    onEvent: (ev: ConnectRealtimeEvent) => void,
    onConnectionState: (connected: boolean) => void
  ) {
    this.onEvent = onEvent;
    this.onConnectionState = onConnectionState;
  }

  connect(token: string | null): void {
    if (this.authToken === token && this.ws && this.ws.readyState <= WebSocket.OPEN) {
      return;
    }
    this.disconnect();
    this.authToken = token;
    if (!token || typeof window === 'undefined') {
      this.onConnectionState(false);
      return;
    }
    this.manuallyClosed = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.manuallyClosed || !this.authToken) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/connect`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.attempts = 0;
        if (this.authToken) {
          ws.send(JSON.stringify({ type: 'auth', token: this.authToken }));
        }
        this.onConnectionState(true);
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as ConnectRealtimeEvent;
          if (parsed && typeof parsed.type === 'string') {
            this.onEvent(parsed);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        this.onConnectionState(false);
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        if (!this.manuallyClosed && this.authToken) {
          const delay = Math.min(15_000, 1000 * Math.pow(1.6, this.attempts));
          this.attempts += 1;
          this.reconnectTimer = setTimeout(() => this.openSocket(), delay);
        }
      };

      ws.onerror = () => {
        // close event will trigger clean backoff reconnect
      };
    } catch {
      this.onConnectionState(false);
    }
  }

  sendTyping(conversationId: string, isTyping: boolean): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'typing', conversationId, isTyping }));
    }
  }

  disconnect(): void {
    this.manuallyClosed = true;
    this.authToken = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.onConnectionState(false);
  }
}

// --- Native Browser / PWA Notification Helper ---

export function isLocalQuietHoursActive(prefs: ConnectNotificationPreferences): boolean {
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
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

export function maybeShowNativeNotification(
  notification: ConnectNotification,
  prefs: ConnectNotificationPreferences,
  onClick?: () => void
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (!prefs.desktopPushEnabled) return;

  const isMandatorySecurity =
    notification.category === 'security_alerts' || notification.severity === 'critical';
  if (!isMandatorySecurity) {
    const ch = prefs.channels[notification.channelId];
    if (ch && !ch.enabled) return;
    if (isLocalQuietHoursActive(prefs)) return;
  }

  const body = prefs.hideSensitivePreviewOnLockScreen
    ? 'New Apotheca Connect update. Open Apotheca Intelligence to inspect.'
    : notification.body;

  try {
    const nativeNotif = new Notification(notification.title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/brand/connect/connect-notification-small.svg',
      tag: notification.id,
    });
    if (onClick) {
      nativeNotif.onclick = () => {
        window.focus();
        onClick();
        nativeNotif.close();
      };
    }
  } catch {
    // ignore environments where direct Notification constructor is restricted
  }
}
