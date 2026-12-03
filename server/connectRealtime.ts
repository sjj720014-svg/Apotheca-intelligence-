import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ConnectRealtimeEvent } from '../src/types/apotheca.ts';
import { hashSessionToken } from './auth.ts';
import {
  getConnectMessagingPreferences,
  getConversationMemberIds,
  getRegisteredUserSummary,
  isConversationMember,
} from './connectDb.ts';
import { getSessionUser } from './db.ts';

interface ClientConnection {
  ws: WebSocket;
  userId: string;
  isAlive: boolean;
}

const userSockets = new Map<string, Set<ClientConnection>>();
let wssInstance: WebSocketServer | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

export function getOnlineUserIds(): Set<string> {
  const online = new Set<string>();
  for (const [uid, conns] of userSockets.entries()) {
    if (conns.size > 0) {
      const prefs = getConnectMessagingPreferences(uid);
      if (prefs.showOnlineStatus) {
        online.add(uid);
      }
    }
  }
  return online;
}

function sendJson(ws: WebSocket, event: ConnectRealtimeEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(event));
    } catch {
      // ignore closed socket race
    }
  }
}

export function broadcastToUser(userId: string, event: ConnectRealtimeEvent): void {
  const conns = userSockets.get(userId);
  if (!conns || conns.size === 0) return;
  for (const conn of conns) {
    sendJson(conn.ws, event);
  }
}

export function broadcastToUsers(userIds: Iterable<string>, event: ConnectRealtimeEvent): void {
  const sent = new Set<string>();
  for (const uid of userIds) {
    if (!uid || sent.has(uid)) continue;
    sent.add(uid);
    broadcastToUser(uid, event);
  }
}

export function broadcastToConversation(
  conversationId: string,
  event: ConnectRealtimeEvent,
  excludeUserId?: string
): void {
  const memberIds = getConversationMemberIds(conversationId);
  for (const uid of memberIds) {
    if (excludeUserId && uid === excludeUserId) continue;
    broadcastToUser(uid, event);
  }
}

function broadcastPresence(userId: string, isOnline: boolean): void {
  const prefs = getConnectMessagingPreferences(userId);
  if (!prefs.showOnlineStatus) return;
  const event: ConnectRealtimeEvent = {
    type: 'presence:update',
    userId,
    isOnline,
    timestamp: new Date().toISOString(),
  };
  for (const [targetUid] of userSockets.entries()) {
    if (targetUid !== userId) {
      broadcastToUser(targetUid, event);
    }
  }
}

function authenticateToken(rawToken: string | null): string | null {
  if (!rawToken) return null;
  const user = getSessionUser(hashSessionToken(rawToken));
  return user?.id ?? null;
}

export function attachConnectWebSocketServer(server: HttpServer): void {
  if (wssInstance) return;

  const wss = new WebSocketServer({
    server,
    path: '/ws/connect',
    maxPayload: 256 * 1024,
  });
  wssInstance = wss;

  wss.on('connection', (ws, req) => {
    let boundUserId: string | null = null;
    let clientRecord: ClientConnection | null = null;

    const registerUser = (uid: string) => {
      if (boundUserId === uid && clientRecord) return;
      boundUserId = uid;
      clientRecord = { ws, userId: uid, isAlive: true };
      const set = userSockets.get(uid) ?? new Set<ClientConnection>();
      const wasOffline = set.size === 0;
      set.add(clientRecord);
      userSockets.set(uid, set);

      sendJson(ws, {
        type: 'connected',
        userId: uid,
        onlineUserIds: Array.from(getOnlineUserIds()),
        timestamp: new Date().toISOString(),
      });

      if (wasOffline) {
        broadcastPresence(uid, true);
      }
    };

    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const tokenParam = reqUrl.searchParams.get('token');
      if (tokenParam) {
        const uid = authenticateToken(tokenParam);
        if (!uid) {
          ws.close(4001, 'Unauthorized');
          return;
        }
        registerUser(uid);
      }
    } catch {
      ws.close(4000, 'Bad handshake');
      return;
    }

    const authTimeout = setTimeout(() => {
      if (!boundUserId && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 6000);

    ws.on('pong', () => {
      if (clientRecord) clientRecord.isAlive = true;
    });

    ws.on('message', (rawData) => {
      try {
        const parsed = JSON.parse(rawData.toString()) as {
          type?: string;
          token?: string;
          conversationId?: string;
          isTyping?: boolean;
        };

        if (parsed.type === 'auth' && typeof parsed.token === 'string') {
          const uid = authenticateToken(parsed.token);
          if (!uid) {
            ws.close(4001, 'Invalid session token');
            return;
          }
          clearTimeout(authTimeout);
          registerUser(uid);
          return;
        }

        if (!boundUserId) {
          ws.close(4001, 'Authenticate first');
          return;
        }

        if (parsed.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
          }
          return;
        }

        if (
          parsed.type === 'typing' &&
          typeof parsed.conversationId === 'string' &&
          typeof parsed.isTyping === 'boolean'
        ) {
          if (!isConversationMember(parsed.conversationId, boundUserId)) return;
          const prefs = getConnectMessagingPreferences(boundUserId);
          if (!prefs.showTypingIndicators) return;
          const summary = getRegisteredUserSummary(boundUserId);
          broadcastToConversation(
            parsed.conversationId,
            {
              type: 'typing:state',
              conversationId: parsed.conversationId,
              userId: boundUserId,
              displayName: summary?.displayName || 'Researcher',
              isTyping: parsed.isTyping,
            },
            boundUserId
          );
        }
      } catch {
        // Ignore malformed WS payloads cleanly
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (boundUserId && clientRecord) {
        const set = userSockets.get(boundUserId);
        if (set) {
          set.delete(clientRecord);
          if (set.size === 0) {
            userSockets.delete(boundUserId);
            broadcastPresence(boundUserId, false);
          }
        }
      }
    });
  });

  heartbeatTimer = setInterval(() => {
    for (const [uid, set] of userSockets.entries()) {
      for (const conn of set) {
        if (!conn.isAlive) {
          try {
            conn.ws.terminate();
          } catch {
            // ignore
          }
          set.delete(conn);
          continue;
        }
        conn.isAlive = false;
        try {
          conn.ws.ping();
        } catch {
          // ignore
        }
      }
      if (set.size === 0) {
        userSockets.delete(uid);
        broadcastPresence(uid, false);
      }
    }
  }, 30_000);
}

export function closeConnectWebSocketServer(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (wssInstance) {
    wssInstance.close();
    wssInstance = null;
  }
  userSockets.clear();
}
