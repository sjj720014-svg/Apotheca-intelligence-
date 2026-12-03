import crypto from 'node:crypto';
import type {
  AndroidNotificationChannelId,
  ConnectAttachment,
  ConnectConversation,
  ConnectConversationMember,
  ConnectConversationType,
  ConnectDeepLinkTarget,
  ConnectMessage,
  ConnectMessageReaction,
  ConnectMessagingPreferences,
  ConnectNotification,
  ConnectNotificationCategory,
  ConnectNotificationPreferences,
  ConnectNotificationSeverity,
  ConnectPushDevice,
  ConnectUserSummary,
} from '../src/types/apotheca.ts';
import { db, safeDbJsonParse } from './db.ts';

export const DEFAULT_NOTIFICATION_PREFS: ConnectNotificationPreferences = {
  desktopPushEnabled: false,
  soundEnabled: true,
  vibrationEnabled: true,
  hideSensitivePreviewOnLockScreen: false,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  aiNotificationOrganizingEnabled: false,
  channels: {
    messages: { enabled: true, sound: true, vibration: true, importance: 'high' },
    research_alerts: { enabled: true, sound: true, vibration: true, importance: 'high' },
    ai_tasks: { enabled: true, sound: true, vibration: false, importance: 'default' },
    system_updates: { enabled: true, sound: false, vibration: false, importance: 'low' },
    security_alerts: { enabled: true, sound: true, vibration: true, importance: 'high' },
  },
};

export const DEFAULT_MESSAGING_PREFS: ConnectMessagingPreferences = {
  showOnlineStatus: true,
  showReadReceipts: true,
  showTypingIndicators: true,
  allowDirectMessagesFrom: 'everyone',
};

// --- Registered Researcher Directory ---

export function listRegisteredUsers(
  excludeUserId?: string,
  searchQuery?: string,
  onlineSet?: ReadonlySet<string>
): ConnectUserSummary[] {
  let sql = `SELECT id, display_name, email, role FROM users WHERE 1=1`;
  const params: Array<string> = [];
  if (excludeUserId) {
    sql += ` AND id != ?`;
    params.push(excludeUserId);
  }
  if (searchQuery && searchQuery.trim()) {
    const q = `%${searchQuery.trim().toLowerCase()}%`;
    sql += ` AND (LOWER(display_name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(role) LIKE ?)`;
    params.push(q, q, q);
  }
  sql += ` ORDER BY display_name ASC LIMIT 60`;
  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const id = String(r.id);
    const prefs = getConnectMessagingPreferences(id);
    return {
      id,
      displayName: String(r.display_name),
      email: String(r.email),
      role: String(r.role) as ConnectUserSummary['role'],
      isOnline: prefs.showOnlineStatus ? Boolean(onlineSet?.has(id)) : false,
      lastSeenAt: null,
    };
  });
}

export function getRegisteredUserSummary(userId: string): ConnectUserSummary | null {
  const r = db
    .prepare(`SELECT id, display_name, email, role FROM users WHERE id = ?`)
    .get(userId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    displayName: String(r.display_name),
    email: String(r.email),
    role: String(r.role) as ConnectUserSummary['role'],
  };
}

// --- Preferences ---

export function getConnectNotificationPreferences(userId: string): ConnectNotificationPreferences {
  const r = db
    .prepare(`SELECT prefs_json FROM connect_notification_prefs WHERE user_id = ?`)
    .get(userId) as { prefs_json?: unknown } | undefined;
  if (!r) return structuredClone(DEFAULT_NOTIFICATION_PREFS);
  const parsed = safeDbJsonParse<Partial<ConnectNotificationPreferences>>(
    r.prefs_json,
    {},
    `notif_prefs:${userId}`
  );
  return {
    ...DEFAULT_NOTIFICATION_PREFS,
    ...parsed,
    channels: {
      messages: { ...DEFAULT_NOTIFICATION_PREFS.channels.messages, ...parsed.channels?.messages },
      research_alerts: {
        ...DEFAULT_NOTIFICATION_PREFS.channels.research_alerts,
        ...parsed.channels?.research_alerts,
      },
      ai_tasks: { ...DEFAULT_NOTIFICATION_PREFS.channels.ai_tasks, ...parsed.channels?.ai_tasks },
      system_updates: {
        ...DEFAULT_NOTIFICATION_PREFS.channels.system_updates,
        ...parsed.channels?.system_updates,
      },
      // Mandatory security notifications cannot be disabled completely
      security_alerts: {
        ...DEFAULT_NOTIFICATION_PREFS.channels.security_alerts,
        ...parsed.channels?.security_alerts,
        enabled: true,
        importance: 'high',
      },
    },
  };
}

export function saveConnectNotificationPreferences(
  userId: string,
  partial: Partial<ConnectNotificationPreferences>
): ConnectNotificationPreferences {
  const existing = getConnectNotificationPreferences(userId);
  const merged: ConnectNotificationPreferences = {
    ...existing,
    ...partial,
    channels: {
      messages: { ...existing.channels.messages, ...partial.channels?.messages },
      research_alerts: {
        ...existing.channels.research_alerts,
        ...partial.channels?.research_alerts,
      },
      ai_tasks: { ...existing.channels.ai_tasks, ...partial.channels?.ai_tasks },
      system_updates: {
        ...existing.channels.system_updates,
        ...partial.channels?.system_updates,
      },
      security_alerts: {
        ...existing.channels.security_alerts,
        ...partial.channels?.security_alerts,
        enabled: true,
        importance: 'high',
      },
    },
  };
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO connect_notification_prefs (user_id, prefs_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at
  `).run(userId, JSON.stringify(merged), now);
  return merged;
}

export function getConnectMessagingPreferences(userId: string): ConnectMessagingPreferences {
  const r = db
    .prepare(`SELECT prefs_json FROM connect_messaging_prefs WHERE user_id = ?`)
    .get(userId) as { prefs_json?: unknown } | undefined;
  if (!r) return { ...DEFAULT_MESSAGING_PREFS };
  const parsed = safeDbJsonParse<Partial<ConnectMessagingPreferences>>(
    r.prefs_json,
    {},
    `msg_prefs:${userId}`
  );
  return { ...DEFAULT_MESSAGING_PREFS, ...parsed };
}

export function saveConnectMessagingPreferences(
  userId: string,
  partial: Partial<ConnectMessagingPreferences>
): ConnectMessagingPreferences {
  const existing = getConnectMessagingPreferences(userId);
  const merged: ConnectMessagingPreferences = { ...existing, ...partial };
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO connect_messaging_prefs (user_id, prefs_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at
  `).run(userId, JSON.stringify(merged), now);
  return merged;
}

// --- Conversations & Membership ---

export function isConversationMember(conversationId: string, userId: string): boolean {
  const r = db
    .prepare(`SELECT 1 FROM connect_members WHERE conversation_id = ? AND user_id = ?`)
    .get(conversationId, userId);
  return Boolean(r);
}

export function isConversationAdmin(conversationId: string, userId: string): boolean {
  const r = db
    .prepare(
      `SELECT role FROM connect_members WHERE conversation_id = ? AND user_id = ?`
    )
    .get(conversationId, userId) as { role?: string } | undefined;
  return r?.role === 'admin';
}

export function getConversationMemberIds(conversationId: string): string[] {
  const rows = db
    .prepare(`SELECT user_id FROM connect_members WHERE conversation_id = ?`)
    .all(conversationId) as Array<{ user_id: string }>;
  return rows.map((r) => String(r.user_id));
}

function listMembersForConversation(
  conversationId: string,
  onlineSet?: ReadonlySet<string>
): ConnectConversationMember[] {
  const rows = db
    .prepare(
      `SELECT m.conversation_id, m.user_id, m.role, m.joined_at, m.last_read_at, m.last_read_message_id, m.muted_until, m.is_pinned, m.is_archived,
              u.display_name, u.email, u.role AS user_role
       FROM connect_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = ?
       ORDER BY m.role ASC, u.display_name ASC`
    )
    .all(conversationId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const uid = String(r.user_id);
    const msgPrefs = getConnectMessagingPreferences(uid);
    return {
      conversationId: String(r.conversation_id),
      userId: uid,
      displayName: String(r.display_name),
      email: String(r.email),
      userRole: String(r.user_role) as ConnectConversationMember['userRole'],
      memberRole: String(r.role) as ConnectConversationMember['memberRole'],
      joinedAt: String(r.joined_at),
      lastReadAt: r.last_read_at ? String(r.last_read_at) : null,
      lastReadMessageId: r.last_read_message_id ? String(r.last_read_message_id) : null,
      mutedUntil: r.muted_until ? String(r.muted_until) : null,
      isPinned: Number(r.is_pinned) === 1,
      isArchived: Number(r.is_archived) === 1,
      isOnline: msgPrefs.showOnlineStatus ? Boolean(onlineSet?.has(uid)) : false,
    };
  });
}

function hydrateConversationForUser(
  row: Record<string, unknown>,
  viewerUserId: string,
  onlineSet?: ReadonlySet<string>
): ConnectConversation {
  const id = String(row.id);
  const type = String(row.type) as ConnectConversationType;
  const members = listMembersForConversation(id, onlineSet);
  const selfMember = members.find((m) => m.userId === viewerUserId);

  let title = String(row.title);
  if (type === 'direct') {
    const peer = members.find((m) => m.userId !== viewerUserId) ?? members[0];
    if (peer) title = peer.displayName;
  }

  const lastReadAt = selfMember?.lastReadAt ?? null;
  const unreadRow = lastReadAt
    ? (db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM connect_messages
           WHERE conversation_id = ? AND sender_id != ? AND deleted_at IS NULL AND created_at > ?`
        )
        .get(id, viewerUserId, lastReadAt) as { cnt?: number } | undefined)
    : (db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM connect_messages
           WHERE conversation_id = ? AND sender_id != ? AND deleted_at IS NULL`
        )
        .get(id, viewerUserId) as { cnt?: number } | undefined);

  const mutedUntil = selfMember?.mutedUntil;
  const isMuted = Boolean(mutedUntil && new Date(mutedUntil).getTime() > Date.now());

  return {
    id,
    type,
    title,
    description: row.description ? String(row.description) : null,
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastMessageAt: row.last_message_at ? String(row.last_message_at) : null,
    lastMessagePreview: row.last_message_preview ? String(row.last_message_preview) : null,
    lastMessageSenderName: row.last_message_sender_name
      ? String(row.last_message_sender_name)
      : null,
    unreadCount: Number(unreadRow?.cnt ?? 0),
    isPinned: Boolean(selfMember?.isPinned),
    isArchived: Boolean(selfMember?.isArchived),
    isMuted,
    members,
  };
}

export function findDirectConversationBetween(userA: string, userB: string): string | null {
  const r = db
    .prepare(
      `SELECT c.id
       FROM connect_conversations c
       JOIN connect_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
       JOIN connect_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
       WHERE c.type = 'direct'
       LIMIT 1`
    )
    .get(userA, userB) as { id?: string } | undefined;
  return r?.id ? String(r.id) : null;
}

export function canUsersDirectMessage(senderId: string, recipientId: string): boolean {
  const recipientPrefs = getConnectMessagingPreferences(recipientId);
  if (recipientPrefs.allowDirectMessagesFrom === 'everyone') return true;
  // collaborators_only: check whether they already share any group conversation
  const shared = db
    .prepare(
      `SELECT 1 FROM connect_members m1
       JOIN connect_members m2 ON m2.conversation_id = m1.conversation_id
       WHERE m1.user_id = ? AND m2.user_id = ?
       LIMIT 1`
    )
    .get(senderId, recipientId);
  return Boolean(shared);
}

export function listUserConversations(
  userId: string,
  onlineSet?: ReadonlySet<string>
): ConnectConversation[] {
  const rows = db
    .prepare(
      `SELECT c.*
       FROM connect_conversations c
       JOIN connect_members m ON m.conversation_id = c.id
       WHERE m.user_id = ?
       ORDER BY m.is_pinned DESC, COALESCE(c.last_message_at, c.created_at) DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((row) => hydrateConversationForUser(row, userId, onlineSet));
}

export function getConversationForUser(
  conversationId: string,
  userId: string,
  onlineSet?: ReadonlySet<string>
): ConnectConversation | null {
  if (!isConversationMember(conversationId, userId)) return null;
  const row = db
    .prepare(`SELECT * FROM connect_conversations WHERE id = ?`)
    .get(conversationId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return hydrateConversationForUser(row, userId, onlineSet);
}

export function createDirectConversation(
  creatorId: string,
  targetUserId: string,
  onlineSet?: ReadonlySet<string>
): ConnectConversation | null {
  if (creatorId === targetUserId) return null;
  const targetUser = getRegisteredUserSummary(targetUserId);
  if (!targetUser) return null;

  const existingId = findDirectConversationBetween(creatorId, targetUserId);
  if (existingId) {
    return getConversationForUser(existingId, creatorId, onlineSet);
  }

  if (!canUsersDirectMessage(creatorId, targetUserId)) {
    return null;
  }

  const now = new Date().toISOString();
  const id = `conv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(
    `INSERT INTO connect_conversations (id, type, title, description, created_by, created_at, updated_at)
     VALUES (?, 'direct', ?, NULL, ?, ?, ?)`
  ).run(id, targetUser.displayName, creatorId, now, now);

  db.prepare(
    `INSERT INTO connect_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)`
  ).run(id, creatorId, now);
  db.prepare(
    `INSERT INTO connect_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)`
  ).run(id, targetUserId, now);

  return getConversationForUser(id, creatorId, onlineSet);
}

export function createGroupConversation(
  creatorId: string,
  params: {
    type?: 'group' | 'announcement';
    title: string;
    description?: string | null;
    memberIds: string[];
  },
  onlineSet?: ReadonlySet<string>
): ConnectConversation {
  const now = new Date().toISOString();
  const id = `conv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const convType = params.type === 'announcement' ? 'announcement' : 'group';

  db.prepare(
    `INSERT INTO connect_conversations (id, type, title, description, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, convType, params.title.trim().slice(0, 120), params.description?.trim().slice(0, 500) || null, creatorId, now, now);

  db.prepare(
    `INSERT INTO connect_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)`
  ).run(id, creatorId, now);

  const uniqueMembers = Array.from(new Set(params.memberIds.filter((uid) => uid !== creatorId)));
  for (const uid of uniqueMembers) {
    if (getRegisteredUserSummary(uid)) {
      db.prepare(
        `INSERT OR IGNORE INTO connect_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`
      ).run(id, uid, now);
    }
  }

  return getConversationForUser(id, creatorId, onlineSet)!;
}

export function updateGroupConversation(
  conversationId: string,
  actorUserId: string,
  updates: { title?: string; description?: string | null },
  onlineSet?: ReadonlySet<string>
): ConnectConversation | null {
  if (!isConversationAdmin(conversationId, actorUserId)) return null;
  const conv = db
    .prepare(`SELECT * FROM connect_conversations WHERE id = ?`)
    .get(conversationId) as Record<string, unknown> | undefined;
  if (!conv || String(conv.type) === 'direct') return null;

  const title = updates.title?.trim() ? updates.title.trim().slice(0, 120) : String(conv.title);
  const description =
    updates.description !== undefined
      ? updates.description?.trim().slice(0, 500) || null
      : conv.description
        ? String(conv.description)
        : null;

  db.prepare(
    `UPDATE connect_conversations SET title = ?, description = ?, updated_at = ? WHERE id = ?`
  ).run(title, description, new Date().toISOString(), conversationId);

  return getConversationForUser(conversationId, actorUserId, onlineSet);
}

export function addGroupMember(
  conversationId: string,
  actorUserId: string,
  targetUserId: string,
  role: 'admin' | 'member' = 'member',
  onlineSet?: ReadonlySet<string>
): ConnectConversation | null {
  if (!isConversationAdmin(conversationId, actorUserId)) return null;
  const conv = db
    .prepare(`SELECT type FROM connect_conversations WHERE id = ?`)
    .get(conversationId) as { type?: string } | undefined;
  if (!conv || conv.type === 'direct') return null;
  if (!getRegisteredUserSummary(targetUserId)) return null;

  db.prepare(
    `INSERT OR IGNORE INTO connect_members (conversation_id, user_id, role, joined_at)
     VALUES (?, ?, ?, ?)`
  ).run(conversationId, targetUserId, role, new Date().toISOString());

  return getConversationForUser(conversationId, actorUserId, onlineSet);
}

export function removeGroupMember(
  conversationId: string,
  actorUserId: string,
  targetUserId: string,
  onlineSet?: ReadonlySet<string>
): { ok: boolean; conversation: ConnectConversation | null } {
  const conv = db
    .prepare(`SELECT type FROM connect_conversations WHERE id = ?`)
    .get(conversationId) as { type?: string } | undefined;
  if (!conv || conv.type === 'direct') return { ok: false, conversation: null };

  const isSelfLeave = actorUserId === targetUserId;
  if (!isSelfLeave && !isConversationAdmin(conversationId, actorUserId)) {
    return { ok: false, conversation: null };
  }
  if (!isConversationMember(conversationId, targetUserId)) {
    return { ok: false, conversation: null };
  }

  db.prepare(`DELETE FROM connect_members WHERE conversation_id = ? AND user_id = ?`).run(
    conversationId,
    targetUserId
  );

  // Ensure at least one admin remains if members still exist
  const remaining = db
    .prepare(`SELECT user_id, role FROM connect_members WHERE conversation_id = ? ORDER BY joined_at ASC`)
    .all(conversationId) as Array<{ user_id: string; role: string }>;
  if (remaining.length > 0 && !remaining.some((r) => r.role === 'admin')) {
    db.prepare(`UPDATE connect_members SET role = 'admin' WHERE conversation_id = ? AND user_id = ?`).run(
      conversationId,
      remaining[0].user_id
    );
  }

  return {
    ok: true,
    conversation: isSelfLeave
      ? null
      : getConversationForUser(conversationId, actorUserId, onlineSet),
  };
}

export function updateMemberConversationState(
  conversationId: string,
  userId: string,
  updates: { isPinned?: boolean; isArchived?: boolean; mutedUntil?: string | null },
  onlineSet?: ReadonlySet<string>
): ConnectConversation | null {
  if (!isConversationMember(conversationId, userId)) return null;
  if (typeof updates.isPinned === 'boolean') {
    db.prepare(`UPDATE connect_members SET is_pinned = ? WHERE conversation_id = ? AND user_id = ?`).run(
      updates.isPinned ? 1 : 0,
      conversationId,
      userId
    );
  }
  if (typeof updates.isArchived === 'boolean') {
    db.prepare(
      `UPDATE connect_members SET is_archived = ? WHERE conversation_id = ? AND user_id = ?`
    ).run(updates.isArchived ? 1 : 0, conversationId, userId);
  }
  if (updates.mutedUntil !== undefined) {
    db.prepare(
      `UPDATE connect_members SET muted_until = ? WHERE conversation_id = ? AND user_id = ?`
    ).run(updates.mutedUntil, conversationId, userId);
  }
  return getConversationForUser(conversationId, userId, onlineSet);
}

// --- Messages, Reactions & Attachments ---

function getMessageReactions(messageId: string): ConnectMessageReaction[] {
  const rows = db
    .prepare(
      `SELECT r.emoji, r.user_id, r.created_at, u.display_name
       FROM connect_message_reactions r
       JOIN users u ON u.id = r.user_id
       WHERE r.message_id = ?
       ORDER BY r.created_at ASC`
    )
    .all(messageId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    emoji: String(r.emoji),
    userId: String(r.user_id),
    displayName: String(r.display_name),
    createdAt: String(r.created_at),
  }));
}

function hydrateMessageRow(row: Record<string, unknown>): ConnectMessage {
  const id = String(row.id);
  const replyId = row.reply_to_message_id ? String(row.reply_to_message_id) : null;
  let replyPreview: ConnectMessage['replyToPreview'] = null;
  if (replyId) {
    const rep = db
      .prepare(
        `SELECT m.id, m.body, m.deleted_at, u.display_name
         FROM connect_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(replyId) as Record<string, unknown> | undefined;
    if (rep) {
      replyPreview = {
        id: String(rep.id),
        senderName: String(rep.display_name),
        bodySnippet: rep.deleted_at
          ? '[Message deleted]'
          : String(rep.body).slice(0, 120),
      };
    }
  }

  const deletedAt = row.deleted_at ? String(row.deleted_at) : null;
  return {
    id,
    clientTempId: row.client_temp_id ? String(row.client_temp_id) : undefined,
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    senderName: String(row.sender_name || 'Researcher'),
    senderRole: (row.sender_role as ConnectMessage['senderRole']) || 'researcher',
    body: deletedAt ? '[Message deleted]' : String(row.body),
    replyToMessageId: replyId,
    replyToPreview: replyPreview,
    forwardedFromMessageId: row.forwarded_from_message_id
      ? String(row.forwarded_from_message_id)
      : null,
    forwardedFromSenderName: row.forwarded_from_sender_name
      ? String(row.forwarded_from_sender_name)
      : null,
    attachments: deletedAt
      ? []
      : safeDbJsonParse<ConnectAttachment[]>(row.attachments_json, [], `msg_att:${id}`),
    reactions: deletedAt ? [] : getMessageReactions(id),
    readByUserIds: safeDbJsonParse<string[]>(row.read_by_json, [], `msg_read:${id}`),
    deliveredToUserIds: safeDbJsonParse<string[]>(row.delivered_to_json, [], `msg_deliv:${id}`),
    status: String(row.status) as ConnectMessage['status'],
    editedAt: row.edited_at ? String(row.edited_at) : null,
    deletedAt,
    createdAt: String(row.created_at),
  };
}

export function listConversationMessages(
  conversationId: string,
  userId: string,
  options?: { limit?: number; beforeCreatedAt?: string; searchQuery?: string }
): ConnectMessage[] | null {
  if (!isConversationMember(conversationId, userId)) return null;
  const limit = Math.max(1, Math.min(100, options?.limit ?? 50));

  let sql = `
    SELECT m.*, u.display_name AS sender_name, u.role AS sender_role
    FROM connect_messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.conversation_id = ?`;
  const params: Array<string | number> = [conversationId];

  if (options?.beforeCreatedAt) {
    sql += ` AND m.created_at < ?`;
    params.push(options.beforeCreatedAt);
  }
  if (options?.searchQuery && options.searchQuery.trim()) {
    sql += ` AND m.deleted_at IS NULL AND LOWER(m.body) LIKE ?`;
    params.push(`%${options.searchQuery.trim().toLowerCase()}%`);
  }

  sql += ` ORDER BY m.created_at DESC LIMIT ?`;
  params.push(limit);

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.reverse().map(hydrateMessageRow);
}

export function getMessageByIdForUser(messageId: string, userId: string): ConnectMessage | null {
  const row = db
    .prepare(
      `SELECT m.*, u.display_name AS sender_name, u.role AS sender_role
       FROM connect_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.id = ?`
    )
    .get(messageId) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (!isConversationMember(String(row.conversation_id), userId)) return null;
  return hydrateMessageRow(row);
}

export function createConnectMessage(params: {
  conversationId: string;
  senderId: string;
  body: string;
  clientTempId?: string;
  replyToMessageId?: string | null;
  forwardedFromMessageId?: string | null;
  forwardedFromSenderName?: string | null;
  attachments?: ConnectAttachment[];
}): ConnectMessage | null {
  if (!isConversationMember(params.conversationId, params.senderId)) return null;

  const conv = db
    .prepare(`SELECT type FROM connect_conversations WHERE id = ?`)
    .get(params.conversationId) as { type?: string } | undefined;
  if (!conv) return null;
  if (conv.type === 'announcement' && !isConversationAdmin(params.conversationId, params.senderId)) {
    throw new Error('Only group admins can post in announcement channels.');
  }

  const now = new Date().toISOString();
  const id = `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const cleanAttachments = (params.attachments ?? []).slice(0, 6);

  // Verify reply target belongs to the same conversation
  let replyToMessageId: string | null = null;
  if (params.replyToMessageId) {
    const rep = db
      .prepare(`SELECT conversation_id FROM connect_messages WHERE id = ?`)
      .get(params.replyToMessageId) as { conversation_id?: string } | undefined;
    if (rep?.conversation_id === params.conversationId) {
      replyToMessageId = params.replyToMessageId;
    }
  }

  const sender = getRegisteredUserSummary(params.senderId);
  const memberIds = getConversationMemberIds(params.conversationId);
  const deliveredTo = [params.senderId];
  const readBy = [params.senderId];
  const status: ConnectMessage['status'] = memberIds.length > 1 ? 'delivered' : 'sent';

  db.prepare(
    `INSERT INTO connect_messages (
       id, client_temp_id, conversation_id, sender_id, body,
       reply_to_message_id, forwarded_from_message_id, forwarded_from_sender_name,
       attachments_json, delivered_to_json, read_by_json, status, edited_at, deleted_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`
  ).run(
    id,
    params.clientTempId || null,
    params.conversationId,
    params.senderId,
    params.body,
    replyToMessageId,
    params.forwardedFromMessageId || null,
    params.forwardedFromSenderName || null,
    JSON.stringify(cleanAttachments),
    JSON.stringify(deliveredTo),
    JSON.stringify(readBy),
    status,
    now
  );

  for (const att of cleanAttachments) {
    db.prepare(
      `INSERT INTO connect_attachments (
         id, conversation_id, message_id, uploader_id, kind, title, mime_type, size_bytes, reference_id, data_url, metadata_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      att.id || `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      params.conversationId,
      id,
      params.senderId,
      att.kind,
      att.title,
      att.mimeType || null,
      att.sizeBytes ?? null,
      att.referenceId || null,
      att.dataUrl || null,
      att.metadata ? JSON.stringify(att.metadata) : null,
      now
    );
  }

  const previewText = params.body.trim()
    ? params.body.trim().slice(0, 120)
    : cleanAttachments.length > 0
      ? `Shared attachment: ${cleanAttachments[0].title}`
      : '';

  db.prepare(
    `UPDATE connect_conversations
     SET updated_at = ?, last_message_at = ?, last_message_preview = ?, last_message_sender_name = ?
     WHERE id = ?`
  ).run(now, now, previewText, sender?.displayName || 'Researcher', params.conversationId);

  // Mark sender's own read cursor
  db.prepare(
    `UPDATE connect_members SET last_read_at = ?, last_read_message_id = ? WHERE conversation_id = ? AND user_id = ?`
  ).run(now, id, params.conversationId, params.senderId);

  return getMessageByIdForUser(id, params.senderId);
}

export function editConnectMessage(
  messageId: string,
  actorUserId: string,
  newBody: string
): ConnectMessage | null {
  const existing = db
    .prepare(`SELECT sender_id, conversation_id, deleted_at FROM connect_messages WHERE id = ?`)
    .get(messageId) as { sender_id?: string; conversation_id?: string; deleted_at?: string | null } | undefined;
  if (!existing || existing.sender_id !== actorUserId || existing.deleted_at) {
    return null;
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE connect_messages SET body = ?, edited_at = ? WHERE id = ?`).run(
    newBody,
    now,
    messageId
  );

  // Update preview if this is the latest message
  const latest = db
    .prepare(
      `SELECT id FROM connect_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1`
    )
    .get(String(existing.conversation_id)) as { id?: string } | undefined;
  if (latest?.id === messageId) {
    db.prepare(`UPDATE connect_conversations SET last_message_preview = ?, updated_at = ? WHERE id = ?`).run(
      newBody.trim().slice(0, 120),
      now,
      String(existing.conversation_id)
    );
  }

  return getMessageByIdForUser(messageId, actorUserId);
}

export function deleteConnectMessage(
  messageId: string,
  actorUserId: string
): { conversationId: string; deletedAt: string } | null {
  const existing = db
    .prepare(`SELECT sender_id, conversation_id FROM connect_messages WHERE id = ?`)
    .get(messageId) as { sender_id?: string; conversation_id?: string } | undefined;
  if (!existing || !existing.conversation_id) return null;

  const canDelete =
    existing.sender_id === actorUserId ||
    isConversationAdmin(String(existing.conversation_id), actorUserId);
  if (!canDelete) return null;

  const deletedAt = new Date().toISOString();
  db.prepare(
    `UPDATE connect_messages SET deleted_at = ?, body = '[Message deleted]', attachments_json = '[]' WHERE id = ?`
  ).run(deletedAt, messageId);
  db.prepare(`DELETE FROM connect_attachments WHERE message_id = ?`).run(messageId);

  return { conversationId: String(existing.conversation_id), deletedAt };
}

export function toggleMessageReaction(
  messageId: string,
  userId: string,
  emoji: string
): { conversationId: string; reactions: ConnectMessageReaction[] } | null {
  const msg = getMessageByIdForUser(messageId, userId);
  if (!msg || msg.deletedAt) return null;

  const existing = db
    .prepare(
      `SELECT 1 FROM connect_message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?`
    )
    .get(messageId, userId, emoji);

  if (existing) {
    db.prepare(
      `DELETE FROM connect_message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?`
    ).run(messageId, userId, emoji);
  } else {
    db.prepare(
      `INSERT INTO connect_message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)`
    ).run(messageId, userId, emoji.slice(0, 16), new Date().toISOString());
  }

  return { conversationId: msg.conversationId, reactions: getMessageReactions(messageId) };
}

export function markConversationRead(
  conversationId: string,
  userId: string,
  messageId?: string | null
): { lastReadAt: string; lastReadMessageId: string | null } | null {
  if (!isConversationMember(conversationId, userId)) return null;
  const now = new Date().toISOString();

  const latest = messageId
    ? (db
        .prepare(`SELECT id FROM connect_messages WHERE id = ? AND conversation_id = ?`)
        .get(messageId, conversationId) as { id?: string } | undefined)
    : (db
        .prepare(
          `SELECT id FROM connect_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1`
        )
        .get(conversationId) as { id?: string } | undefined);

  const lastReadMessageId = latest?.id ? String(latest.id) : null;
  db.prepare(
    `UPDATE connect_members SET last_read_at = ?, last_read_message_id = ? WHERE conversation_id = ? AND user_id = ?`
  ).run(now, lastReadMessageId, conversationId, userId);

  const prefs = getConnectMessagingPreferences(userId);
  if (prefs.showReadReceipts) {
    const unreadMsgs = db
      .prepare(
        `SELECT id, read_by_json, status FROM connect_messages
         WHERE conversation_id = ? AND sender_id != ? AND deleted_at IS NULL`
      )
      .all(conversationId, userId) as Array<{ id: string; read_by_json: string; status: string }>;

    for (const row of unreadMsgs) {
      const readBy = safeDbJsonParse<string[]>(row.read_by_json, [], `read_by:${row.id}`);
      if (!readBy.includes(userId)) {
        readBy.push(userId);
        db.prepare(`UPDATE connect_messages SET read_by_json = ?, status = 'read' WHERE id = ?`).run(
          JSON.stringify(readBy),
          row.id
        );
      }
    }
  }

  return { lastReadAt: now, lastReadMessageId };
}

export function getAuthorizedAttachment(
  attachmentId: string,
  userId: string
): ConnectAttachment | null {
  const row = db
    .prepare(`SELECT * FROM connect_attachments WHERE id = ?`)
    .get(attachmentId) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (!isConversationMember(String(row.conversation_id), userId)) return null;

  return {
    id: String(row.id),
    kind: String(row.kind) as ConnectAttachment['kind'],
    title: String(row.title),
    mimeType: row.mime_type ? String(row.mime_type) : undefined,
    sizeBytes: row.size_bytes !== null && row.size_bytes !== undefined ? Number(row.size_bytes) : null,
    referenceId: row.reference_id ? String(row.reference_id) : null,
    dataUrl: row.data_url ? String(row.data_url) : null,
    metadata: row.metadata_json
      ? safeDbJsonParse<Record<string, string | number | boolean | null>>(
          row.metadata_json,
          {},
          `att_meta:${attachmentId}`
        )
      : undefined,
  };
}

// --- Notifications ---

function mapNotificationRow(r: Record<string, unknown>): ConnectNotification {
  const id = String(r.id);
  return {
    id,
    userId: r.user_id ? String(r.user_id) : 'guest',
    category: String(r.category) as ConnectNotificationCategory,
    severity: String(r.severity) as ConnectNotificationSeverity,
    channelId: String(r.channel_id) as AndroidNotificationChannelId,
    title: String(r.title),
    body: String(r.body),
    sourceLabel: String(r.source_label),
    deepLink: r.deep_link_json
      ? safeDbJsonParse<ConnectDeepLinkTarget | null>(r.deep_link_json, null, `notif_dl:${id}`)
      : null,
    isRead: Number(r.is_read) === 1,
    isImportant: Number(r.is_important) === 1,
    isDismissed: Number(r.is_dismissed) === 1,
    readAt: r.read_at ? String(r.read_at) : null,
    createdAt: String(r.created_at),
  };
}

export function createNotification(params: {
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
}): { notification: ConnectNotification; deduplicated: boolean } {
  if (params.dedupeKey) {
    const existing = params.userId
      ? (db
          .prepare(
            `SELECT * FROM connect_notifications WHERE user_id = ? AND dedupe_key = ? ORDER BY created_at DESC LIMIT 1`
          )
          .get(params.userId, params.dedupeKey) as Record<string, unknown> | undefined)
      : (db
          .prepare(
            `SELECT * FROM connect_notifications WHERE user_id IS NULL AND dedupe_key = ? ORDER BY created_at DESC LIMIT 1`
          )
          .get(params.dedupeKey) as Record<string, unknown> | undefined);

    if (existing) {
      return { notification: mapNotificationRow(existing), deduplicated: true };
    }
  }

  const now = new Date().toISOString();
  const id = `notif_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const severity: ConnectNotificationSeverity = params.severity ?? 'info';
  const isImportant =
    params.isImportant ?? (severity === 'important' || severity === 'critical');

  db.prepare(
    `INSERT INTO connect_notifications (
       id, user_id, category, severity, channel_id, title, body, source_label,
       deep_link_json, dedupe_key, is_read, is_important, is_dismissed, read_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, NULL, ?)`
  ).run(
    id,
    params.userId,
    params.category,
    severity,
    params.channelId,
    params.title.slice(0, 180),
    params.body.slice(0, 600),
    params.sourceLabel.slice(0, 80),
    params.deepLink ? JSON.stringify(params.deepLink) : null,
    params.dedupeKey || null,
    isImportant ? 1 : 0,
    now
  );

  const row = db
    .prepare(`SELECT * FROM connect_notifications WHERE id = ?`)
    .get(id) as Record<string, unknown>;
  return { notification: mapNotificationRow(row), deduplicated: false };
}

export function listNotifications(
  userId: string | null,
  options?: { includeDismissed?: boolean; limit?: number }
): ConnectNotification[] {
  const limit = Math.max(1, Math.min(200, options?.limit ?? 100));
  const includeDismissed = Boolean(options?.includeDismissed);

  let sql = `SELECT * FROM connect_notifications WHERE `;
  const params: Array<string | number> = [];
  if (userId) {
    sql += `user_id = ?`;
    params.push(userId);
  } else {
    sql += `user_id IS NULL`;
  }
  if (!includeDismissed) {
    sql += ` AND is_dismissed = 0`;
  }
  sql += ` ORDER BY created_at DESC LIMIT ?`;
  params.push(limit);

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapNotificationRow);
}

export function updateNotificationState(
  notificationId: string,
  userId: string | null,
  action: 'read' | 'unread' | 'dismiss' | 'restore' | 'delete'
): boolean {
  const row = db
    .prepare(`SELECT user_id FROM connect_notifications WHERE id = ?`)
    .get(notificationId) as { user_id?: unknown } | undefined;
  if (!row) return false;
  const owner = row.user_id ? String(row.user_id) : null;
  if (owner !== userId) return false;

  const now = new Date().toISOString();
  if (action === 'read') {
    db.prepare(`UPDATE connect_notifications SET is_read = 1, read_at = ? WHERE id = ?`).run(
      now,
      notificationId
    );
  } else if (action === 'unread') {
    db.prepare(`UPDATE connect_notifications SET is_read = 0, read_at = NULL WHERE id = ?`).run(
      notificationId
    );
  } else if (action === 'dismiss') {
    db.prepare(`UPDATE connect_notifications SET is_dismissed = 1 WHERE id = ?`).run(
      notificationId
    );
  } else if (action === 'restore') {
    db.prepare(`UPDATE connect_notifications SET is_dismissed = 0 WHERE id = ?`).run(
      notificationId
    );
  } else if (action === 'delete') {
    db.prepare(`DELETE FROM connect_notifications WHERE id = ?`).run(notificationId);
  }
  return true;
}

export function markAllNotificationsRead(userId: string | null): number {
  const now = new Date().toISOString();
  if (userId) {
    const res = db
      .prepare(
        `UPDATE connect_notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND is_read = 0 AND is_dismissed = 0`
      )
      .run(now, userId);
    return Number(res.changes ?? 0);
  }
  const res = db
    .prepare(
      `UPDATE connect_notifications SET is_read = 1, read_at = ? WHERE user_id IS NULL AND is_read = 0 AND is_dismissed = 0`
    )
    .run(now);
  return Number(res.changes ?? 0);
}

export function clearReadNotifications(userId: string | null): number {
  if (userId) {
    const res = db
      .prepare(
        `UPDATE connect_notifications SET is_dismissed = 1 WHERE user_id = ? AND is_read = 1 AND is_dismissed = 0`
      )
      .run(userId);
    return Number(res.changes ?? 0);
  }
  const res = db
    .prepare(
      `UPDATE connect_notifications SET is_dismissed = 1 WHERE user_id IS NULL AND is_read = 1 AND is_dismissed = 0`
    )
    .run();
  return Number(res.changes ?? 0);
}

// --- Push Devices ---

export function registerPushDevice(params: {
  userId: string;
  platform: ConnectPushDevice['platform'];
  deviceLabel: string;
  pushToken: string;
}): ConnectPushDevice {
  const now = new Date().toISOString();
  const id = `dev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(
    `INSERT INTO connect_push_devices (id, user_id, platform, device_label, push_token, created_at, last_active_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, push_token) DO UPDATE SET
       platform = excluded.platform,
       device_label = excluded.device_label,
       last_active_at = excluded.last_active_at`
  ).run(
    id,
    params.userId,
    params.platform,
    params.deviceLabel.slice(0, 80),
    params.pushToken.slice(0, 512),
    now,
    now
  );

  const r = db
    .prepare(
      `SELECT id, platform, device_label, push_token, created_at, last_active_at
       FROM connect_push_devices WHERE user_id = ? AND push_token = ?`
    )
    .get(params.userId, params.pushToken.slice(0, 512)) as Record<string, unknown>;

  const rawTok = String(r.push_token);
  return {
    id: String(r.id),
    platform: String(r.platform) as ConnectPushDevice['platform'],
    deviceLabel: String(r.device_label),
    tokenPreview:
      rawTok.length > 12 ? `${rawTok.slice(0, 6)}...${rawTok.slice(-4)}` : 'registered',
    createdAt: String(r.created_at),
    lastActiveAt: String(r.last_active_at),
  };
}

export function listPushDevices(userId: string): Array<ConnectPushDevice & { pushToken: string }> {
  const rows = db
    .prepare(
      `SELECT id, platform, device_label, push_token, created_at, last_active_at
       FROM connect_push_devices WHERE user_id = ? ORDER BY last_active_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const rawTok = String(r.push_token);
    return {
      id: String(r.id),
      platform: String(r.platform) as ConnectPushDevice['platform'],
      deviceLabel: String(r.device_label),
      tokenPreview:
        rawTok.length > 12 ? `${rawTok.slice(0, 6)}...${rawTok.slice(-4)}` : 'registered',
      pushToken: rawTok,
      createdAt: String(r.created_at),
      lastActiveAt: String(r.last_active_at),
    };
  });
}

export function deletePushDevice(deviceId: string, userId: string): boolean {
  const res = db
    .prepare(`DELETE FROM connect_push_devices WHERE id = ? AND user_id = ?`)
    .run(deviceId, userId);
  return Number(res.changes ?? 0) > 0;
}
