import crypto from 'node:crypto';
import type { Express } from 'express';
import type {
  AndroidNotificationChannelId,
  ConnectAttachment,
  ConnectNotificationCategory,
  ConnectNotificationPreferences,
  ConnectPushDevice,
} from '../src/types/apotheca.ts';
import { createRateLimiter, isSafeHttpUrl, requireAuthMiddleware } from './auth.ts';
import { runConnectAiAssist } from './connectAiService.ts';
import {
  addGroupMember,
  clearReadNotifications,
  createDirectConversation,
  createGroupConversation,
  createConnectMessage,
  deleteConnectMessage,
  deletePushDevice,
  getAuthorizedAttachment,
  getConnectMessagingPreferences,
  getConnectNotificationPreferences,
  getConversationForUser,
  getConversationMemberIds,
  getMessageByIdForUser,
  isConversationAdmin,
  isConversationMember,
  listConversationMessages,
  listNotifications,
  listPushDevices,
  listRegisteredUsers,
  listUserConversations,
  markAllNotificationsRead,
  markConversationRead,
  registerPushDevice,
  removeGroupMember,
  saveConnectMessagingPreferences,
  saveConnectNotificationPreferences,
  toggleMessageReaction,
  updateGroupConversation,
  updateMemberConversationState,
  updateNotificationState,
  editConnectMessage,
} from './connectDb.ts';
import {
  broadcastToConversation,
  broadcastToUser,
  broadcastToUsers,
  getOnlineUserIds,
} from './connectRealtime.ts';
import { getDiscoveryItem, getProject, getReport, listDiscoveryItems, listProjects, listReports } from './db.ts';
import {
  DEFAULT_GEMINI_MODEL,
  formatGeminiError,
  isPaidTierOrLimitZeroError,
  isQuotaOrRateLimitError,
} from './geminiService.ts';
import { emitUserNotification, getConnectPushStatus } from './pushService.ts';

const ALLOWED_ATTACHMENT_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
]);

const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB

function sanitizeAttachments(rawAttachments: unknown, userId: string): ConnectAttachment[] {
  if (!Array.isArray(rawAttachments)) return [];
  const results: ConnectAttachment[] = [];

  for (const item of rawAttachments.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const kind = raw.kind;
    if (
      kind !== 'project' &&
      kind !== 'report' &&
      kind !== 'discovery' &&
      kind !== 'citation' &&
      kind !== 'image' &&
      kind !== 'file'
    ) {
      continue;
    }

    const id = `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const rawTitle = typeof raw.title === 'string' ? raw.title.trim().slice(0, 180) : '';

    if (kind === 'project') {
      const refId = typeof raw.referenceId === 'string' ? raw.referenceId : '';
      const proj = refId ? getProject(refId, userId) : null;
      if (!proj) throw new Error('Referenced research project not found or unauthorized.');
      results.push({
        id,
        kind: 'project',
        title: rawTitle || proj.title,
        subtitle: `${proj.drugClass} · ${proj.disease} · v${proj.version}`,
        referenceId: proj.id,
        metadata: {
          medication: proj.medication,
          disease: proj.disease,
          studiesCount: proj.data.evidenceComparison.studies.length,
        },
      });
      continue;
    }

    if (kind === 'report') {
      const refId = typeof raw.referenceId === 'string' ? raw.referenceId : '';
      const rep = refId ? getReport(refId, userId) : null;
      if (!rep) throw new Error('Referenced scientific report not found or unauthorized.');
      results.push({
        id,
        kind: 'report',
        title: rawTitle || rep.title,
        subtitle: `${rep.config.style} · ${rep.config.citationStyle}`,
        referenceId: rep.id,
        metadata: {
          style: rep.config.style,
          depth: rep.config.depth,
          citationsCount: rep.sections.references.length,
        },
      });
      continue;
    }

    if (kind === 'discovery') {
      const refId = typeof raw.referenceId === 'string' ? raw.referenceId : '';
      const disc = refId ? getDiscoveryItem(refId, userId) : null;
      if (!disc) throw new Error('Referenced discovery profile not found or unauthorized.');
      results.push({
        id,
        kind: 'discovery',
        title: rawTitle || disc.title,
        subtitle: `${disc.categoryOrArea} · ${disc.confidenceLevel}`,
        referenceId: disc.id,
      });
      continue;
    }

    if (kind === 'citation') {
      const url = typeof raw.url === 'string' ? raw.url.trim() : '';
      if (!rawTitle || (url && !isSafeHttpUrl(url))) {
        throw new Error('Citation attachment requires a title and valid http(s) URL.');
      }
      results.push({
        id,
        kind: 'citation',
        title: rawTitle,
        subtitle: typeof raw.subtitle === 'string' ? raw.subtitle.trim().slice(0, 180) : undefined,
        url: url || null,
      });
      continue;
    }

    // kind === 'image' || kind === 'file'
    const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim().toLowerCase() : '';
    const dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl.trim() : '';
    if (!ALLOWED_ATTACHMENT_MIME.has(mimeType)) {
      throw new Error(`Unsupported file type (${mimeType || 'unknown'}). Allowed: PNG, JPEG, WEBP, GIF, PDF, TXT, CSV, JSON.`);
    }
    if (!dataUrl.startsWith(`data:${mimeType};base64,`)) {
      throw new Error('Attachment payload must be a valid base64 data URI matching its MIME type.');
    }
    const base64Part = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const approxBytes = Math.floor((base64Part.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BYTES) {
      throw new Error('Attachment exceeds the 3 MB per-file size limit.');
    }

    results.push({
      id,
      kind,
      title: rawTitle || (kind === 'image' ? 'Scientific Image' : 'Document'),
      mimeType,
      sizeBytes: approxBytes,
      dataUrl,
    });
  }

  return results;
}

const connectWriteLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'connect_write',
});

const connectAiLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  keyPrefix: 'connect_ai',
});

export function registerConnectRoutes(app: Express): void {
  // --- Researcher Directory & Attachable Artifacts ---
  app.get('/api/connect/users', requireAuthMiddleware, (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const users = listRegisteredUsers(req.user!.id, q, getOnlineUserIds());
    res.json({ users });
  });

  app.get('/api/connect/shareable-artifacts', requireAuthMiddleware, (req, res) => {
    const userId = req.user!.id;
    const projects = listProjects(userId).slice(0, 20).map((p) => ({
      id: p.id,
      title: p.title,
      subtitle: `${p.drugClass} · ${p.disease} · v${p.version}`,
    }));
    const reports = listReports(undefined, userId).slice(0, 20).map((r) => ({
      id: r.id,
      title: r.title,
      subtitle: `${r.config.style} · ${r.config.citationStyle}`,
    }));
    const discoveries = listDiscoveryItems(userId).slice(0, 20).map((d) => ({
      id: d.id,
      title: d.title,
      subtitle: `${d.categoryOrArea} · ${d.confidenceLevel}`,
    }));
    res.json({ projects, reports, discoveries });
  });

  // --- Conversations & Groups ---
  app.get('/api/connect/conversations', requireAuthMiddleware, (req, res) => {
    const conversations = listUserConversations(req.user!.id, getOnlineUserIds());
    res.json({ conversations });
  });

  app.post('/api/connect/conversations/direct', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    if (!targetUserId) {
      res.status(400).json({ error: 'Select a valid researcher to start a conversation.' });
      return;
    }
    const conv = createDirectConversation(req.user!.id, targetUserId, getOnlineUserIds());
    if (!conv) {
      res.status(403).json({
        error: 'Unable to open direct conversation (user not found or restricted by messaging privacy settings).',
      });
      return;
    }

    const online = getOnlineUserIds();
    for (const memberId of getConversationMemberIds(conv.id)) {
      const hydrated = getConversationForUser(conv.id, memberId, online);
      if (hydrated) {
        broadcastToUser(memberId, { type: 'conversation:updated', conversation: hydrated });
      }
    }
    res.status(201).json({ conversation: conv });
  });

  app.post('/api/connect/conversations/group', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const type = req.body?.type === 'announcement' ? 'announcement' : 'group';
    const memberIds = Array.isArray(req.body?.memberIds)
      ? req.body.memberIds.map((x: unknown) => String(x).trim()).filter(Boolean)
      : [];

    if (!title || title.length < 2) {
      res.status(400).json({ error: 'Group title must be at least 2 characters.' });
      return;
    }

    const conv = createGroupConversation(
      req.user!.id,
      { type, title, description, memberIds },
      getOnlineUserIds()
    );

    const online = getOnlineUserIds();
    for (const mId of getConversationMemberIds(conv.id)) {
      const hydrated = getConversationForUser(conv.id, mId, online);
      if (hydrated) {
        broadcastToUser(mId, { type: 'conversation:updated', conversation: hydrated });
      }
      if (mId !== req.user!.id) {
        emitUserNotification({
          userId: mId,
          category: 'messages',
          severity: 'info',
          channelId: 'messages',
          title: `Added to "${conv.title}"`,
          body: `${req.user!.displayName} invited you to collaborate in ${conv.title}.`,
          sourceLabel: 'Apotheca Connect',
          deepLink: { type: 'conversation', conversationId: conv.id },
          dedupeKey: `grp_invite:${conv.id}:${mId}`,
        });
      }
    }

    res.status(201).json({ conversation: conv });
  });

  app.patch('/api/connect/conversations/:id', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const convId = req.params.id;
    const actorId = req.user!.id;
    if (!isConversationMember(convId, actorId)) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }

    let updated = getConversationForUser(convId, actorId, getOnlineUserIds());
    // Member-level toggles: pin, archive, mute
    if (
      typeof req.body?.isPinned === 'boolean' ||
      typeof req.body?.isArchived === 'boolean' ||
      req.body?.mutedUntil !== undefined
    ) {
      updated = updateMemberConversationState(
        convId,
        actorId,
        {
          isPinned: typeof req.body?.isPinned === 'boolean' ? req.body.isPinned : undefined,
          isArchived: typeof req.body?.isArchived === 'boolean' ? req.body.isArchived : undefined,
          mutedUntil:
            req.body?.mutedUntil === null || typeof req.body?.mutedUntil === 'string'
              ? req.body.mutedUntil
              : undefined,
        },
        getOnlineUserIds()
      );
    }

    // Group metadata updates require admin role
    if (typeof req.body?.title === 'string' || req.body?.description !== undefined) {
      if (!isConversationAdmin(convId, actorId)) {
        res.status(403).json({ error: 'Only group administrators can rename or edit group details.' });
        return;
      }
      updated = updateGroupConversation(
        convId,
        actorId,
        {
          title: typeof req.body?.title === 'string' ? req.body.title : undefined,
          description:
            typeof req.body?.description === 'string' || req.body?.description === null
              ? req.body.description
              : undefined,
        },
        getOnlineUserIds()
      );
      if (updated) {
        const online = getOnlineUserIds();
        for (const mId of getConversationMemberIds(convId)) {
          const hydrated = getConversationForUser(convId, mId, online);
          if (hydrated) {
            broadcastToUser(mId, { type: 'conversation:updated', conversation: hydrated });
          }
        }
      }
    }

    res.json({ conversation: updated });
  });

  app.post('/api/connect/conversations/:id/members', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    if (!targetUserId) {
      res.status(400).json({ error: 'Valid researcher ID required.' });
      return;
    }
    const updated = addGroupMember(
      req.params.id,
      req.user!.id,
      targetUserId,
      role,
      getOnlineUserIds()
    );
    if (!updated) {
      res.status(403).json({ error: 'Admin permission required or invalid group/member.' });
      return;
    }

    const online = getOnlineUserIds();
    for (const mId of getConversationMemberIds(updated.id)) {
      const hydrated = getConversationForUser(updated.id, mId, online);
      if (hydrated) {
        broadcastToUser(mId, { type: 'conversation:updated', conversation: hydrated });
      }
    }
    res.json({ conversation: updated });
  });

  app.delete('/api/connect/conversations/:id/members/:userId', requireAuthMiddleware, (req, res) => {
    const convId = req.params.id;
    const prevMembers = getConversationMemberIds(convId);
    const result = removeGroupMember(convId, req.user!.id, req.params.userId, getOnlineUserIds());
    if (!result.ok) {
      res.status(403).json({ error: 'Unauthorized or cannot modify direct conversation.' });
      return;
    }

    const online = getOnlineUserIds();
    for (const mId of prevMembers) {
      const hydrated = getConversationForUser(convId, mId, online);
      if (hydrated) {
        broadcastToUser(mId, { type: 'conversation:updated', conversation: hydrated });
      }
    }
    res.json({ ok: true, conversation: result.conversation });
  });

  // --- Messages, Pagination, Search, Reactions, Forwarding & Attachments ---
  app.get('/api/connect/conversations/:id/messages', requireAuthMiddleware, (req, res) => {
    const convId = req.params.id;
    const limit = Number(req.query.limit || 50);
    const before = typeof req.query.before === 'string' ? req.query.before : undefined;
    const searchQuery = typeof req.query.q === 'string' ? req.query.q : undefined;

    const messages = listConversationMessages(convId, req.user!.id, {
      limit,
      beforeCreatedAt: before,
      searchQuery,
    });
    if (!messages) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }
    res.json({ messages });
  });

  app.post('/api/connect/conversations/:id/messages', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const convId = req.params.id;
    const userId = req.user!.id;
    if (!isConversationMember(convId, userId)) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    const clientTempId =
      typeof req.body?.clientTempId === 'string' ? req.body.clientTempId.slice(0, 80) : undefined;
    const replyToMessageId =
      typeof req.body?.replyToMessageId === 'string' ? req.body.replyToMessageId : null;
    const forwardMessageId =
      typeof req.body?.forwardedFromMessageId === 'string' ? req.body.forwardedFromMessageId : null;

    let attachments: ConnectAttachment[] = [];
    try {
      attachments = sanitizeAttachments(req.body?.attachments, userId);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid attachment' });
      return;
    }

    let forwardedFromSenderName: string | null = null;
    let finalBody = body;
    if (forwardMessageId) {
      const orig = getMessageByIdForUser(forwardMessageId, userId);
      if (!orig) {
        res.status(404).json({ error: 'Original message to forward not found or unauthorized.' });
        return;
      }
      forwardedFromSenderName = orig.senderName;
      if (!finalBody) finalBody = orig.body;
      if (attachments.length === 0 && orig.attachments.length > 0) {
        attachments = orig.attachments;
      }
    }

    if (!finalBody && attachments.length === 0) {
      res.status(400).json({ error: 'Enter a message or attach a scientific artifact/file.' });
      return;
    }
    if (finalBody.length > 10_000) {
      res.status(400).json({ error: 'Message text cannot exceed 10,000 characters.' });
      return;
    }

    try {
      const message = createConnectMessage({
        conversationId: convId,
        senderId: userId,
        body: finalBody,
        clientTempId,
        replyToMessageId,
        forwardedFromMessageId: forwardMessageId,
        forwardedFromSenderName,
        attachments,
      });

      if (!message) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      broadcastToConversation(convId, { type: 'message:created', message });
      const online = getOnlineUserIds();
      for (const mId of getConversationMemberIds(convId)) {
        const hydrated = getConversationForUser(convId, mId, online);
        if (hydrated) {
          broadcastToUser(mId, { type: 'conversation:updated', conversation: hydrated });
          if (mId !== userId && !hydrated.isMuted) {
            const prefs = getConnectNotificationPreferences(mId);
            const preview = prefs.hideSensitivePreviewOnLockScreen
              ? 'New Apotheca Connect message received.'
              : message.body.slice(0, 140) || `Shared ${attachments[0]?.title || 'attachment'}`;
            emitUserNotification({
              userId: mId,
              category: 'messages',
              severity: 'info',
              channelId: 'messages',
              title:
                hydrated.type === 'direct'
                  ? `Message from ${req.user!.displayName}`
                  : `${req.user!.displayName} in ${hydrated.title}`,
              body: preview,
              sourceLabel: 'Apotheca Connect',
              deepLink: { type: 'conversation', conversationId: convId, messageId: message.id },
            });
          }
        }
      }

      res.status(201).json({ message });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Unable to send message.',
      });
    }
  });

  app.patch('/api/connect/messages/:id', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 10_000) {
      res.status(400).json({ error: 'Updated message body is required (max 10,000 characters).' });
      return;
    }
    const updated = editConnectMessage(req.params.id, req.user!.id, body);
    if (!updated) {
      res.status(404).json({ error: 'Message not found or you do not have permission to edit it.' });
      return;
    }
    broadcastToConversation(updated.conversationId, { type: 'message:updated', message: updated });
    res.json({ message: updated });
  });

  app.delete('/api/connect/messages/:id', requireAuthMiddleware, (req, res) => {
    const result = deleteConnectMessage(req.params.id, req.user!.id);
    if (!result) {
      res.status(404).json({ error: 'Message not found or unauthorized.' });
      return;
    }
    broadcastToConversation(result.conversationId, {
      type: 'message:deleted',
      conversationId: result.conversationId,
      messageId: req.params.id,
      deletedAt: result.deletedAt,
    });
    res.json({ ok: true });
  });

  app.post('/api/connect/messages/:id/reactions', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
    if (!emoji || emoji.length > 16) {
      res.status(400).json({ error: 'Provide a valid reaction symbol.' });
      return;
    }
    const resObj = toggleMessageReaction(req.params.id, req.user!.id, emoji);
    if (!resObj) {
      res.status(404).json({ error: 'Message not found or unauthorized.' });
      return;
    }
    broadcastToConversation(resObj.conversationId, {
      type: 'message:reaction',
      conversationId: resObj.conversationId,
      messageId: req.params.id,
      reactions: resObj.reactions,
    });
    res.json({ reactions: resObj.reactions });
  });

  app.post('/api/connect/conversations/:id/read', requireAuthMiddleware, (req, res) => {
    const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId : null;
    const result = markConversationRead(req.params.id, req.user!.id, messageId);
    if (!result) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }
    const prefs = getConnectMessagingPreferences(req.user!.id);
    if (prefs.showReadReceipts) {
      broadcastToConversation(
        req.params.id,
        {
          type: 'message:read',
          conversationId: req.params.id,
          userId: req.user!.id,
          lastReadMessageId: result.lastReadMessageId,
          lastReadAt: result.lastReadAt,
        },
        req.user!.id
      );
    }
    res.json({ ok: true, ...result });
  });

  app.get('/api/connect/attachments/:id', requireAuthMiddleware, (req, res) => {
    const att = getAuthorizedAttachment(req.params.id, req.user!.id);
    if (!att) {
      res.status(404).json({ error: 'Attachment not found or unauthorized.' });
      return;
    }
    res.json({ attachment: att });
  });

  // --- AI Communication Assistant ---
  app.post('/api/connect/ai-assist', requireAuthMiddleware, connectAiLimiter, async (req, res) => {
    const action = req.body?.action;
    const allowedActions = new Set([
      'summarize_conversation',
      'summarize_attachment',
      'explain_terminology',
      'extract_tasks',
      'organize_references',
      'search_messages',
      'draft_message',
      'organize_notifications',
    ]);
    if (typeof action !== 'string' || !allowedActions.has(action)) {
      res.status(400).json({ error: 'Unsupported AI assist action.' });
      return;
    }

    const conversationId =
      typeof req.body?.conversationId === 'string' ? req.body.conversationId : '';
    const promptText =
      typeof req.body?.promptText === 'string' ? req.body.promptText.trim().slice(0, 2000) : '';
    const attachmentSummaryText =
      typeof req.body?.attachmentText === 'string'
        ? req.body.attachmentText.trim().slice(0, 8000)
        : '';

    let convTitle: string | undefined;
    let messages = undefined;
    if (conversationId) {
      const conv = getConversationForUser(conversationId, req.user!.id);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found or unauthorized.' });
        return;
      }
      convTitle = conv.title;
      messages = listConversationMessages(conversationId, req.user!.id, { limit: 60 }) ?? [];
    }

    const notifications =
      action === 'organize_notifications' ? listNotifications(req.user!.id) : undefined;

    try {
      const result = await runConnectAiAssist({
        action: action as Parameters<typeof runConnectAiAssist>[0]['action'],
        conversationTitle: convTitle,
        messages,
        notifications,
        promptText,
        attachmentSummaryText,
      });
      res.json({ result });
    } catch (err) {
      const status = isPaidTierOrLimitZeroError(err)
        ? 402
        : isQuotaOrRateLimitError(err)
          ? 429
          : 500;
      res.status(status).json({ error: formatGeminiError(err, DEFAULT_GEMINI_MODEL) });
    }
  });

  // --- Notification Center (Works for both Authenticated & Guest Workspaces) ---
  app.get('/api/notifications', (req, res) => {
    const userId = req.user?.id ?? null;
    const includeDismissed = req.query.includeDismissed === '1';
    const notifications = listNotifications(userId, { includeDismissed });
    const unreadCount = notifications.filter((n) => !n.isRead && !n.isDismissed).length;
    res.json({ notifications, unreadCount });
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    const userId = req.user?.id ?? null;
    const ok = updateNotificationState(req.params.id, userId, 'read');
    if (!ok) {
      res.status(404).json({ error: 'Notification not found or unauthorized.' });
      return;
    }
    if (userId) {
      broadcastToUser(userId, {
        type: 'notification:updated',
        notificationId: req.params.id,
        action: 'read',
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/:id/unread', (req, res) => {
    const userId = req.user?.id ?? null;
    const ok = updateNotificationState(req.params.id, userId, 'unread');
    if (!ok) {
      res.status(404).json({ error: 'Notification not found or unauthorized.' });
      return;
    }
    if (userId) {
      broadcastToUser(userId, {
        type: 'notification:updated',
        notificationId: req.params.id,
        action: 'unread',
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/:id/restore', (req, res) => {
    const userId = req.user?.id ?? null;
    const ok = updateNotificationState(req.params.id, userId, 'restore');
    if (!ok) {
      res.status(404).json({ error: 'Notification not found or unauthorized.' });
      return;
    }
    if (userId) {
      broadcastToUser(userId, {
        type: 'notification:updated',
        notificationId: req.params.id,
        action: 'restored',
      });
    }
    res.json({ ok: true });
  });

  app.delete('/api/notifications/:id', (req, res) => {
    const userId = req.user?.id ?? null;
    const action = req.query.permanent === '1' ? 'delete' : 'dismiss';
    const ok = updateNotificationState(req.params.id, userId, action);
    if (!ok) {
      res.status(404).json({ error: 'Notification not found or unauthorized.' });
      return;
    }
    if (userId) {
      broadcastToUser(userId, {
        type: 'notification:updated',
        notificationId: req.params.id,
        action: 'dismissed',
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', (req, res) => {
    const userId = req.user?.id ?? null;
    const updatedCount = markAllNotificationsRead(userId);
    if (userId) {
      broadcastToUser(userId, { type: 'notifications:bulk_updated', action: 'read_all' });
    }
    res.json({ ok: true, updatedCount });
  });

  app.post('/api/notifications/clear-read', (req, res) => {
    const userId = req.user?.id ?? null;
    const clearedCount = clearReadNotifications(userId);
    if (userId) {
      broadcastToUser(userId, { type: 'notifications:bulk_updated', action: 'clear_read' });
    }
    res.json({ ok: true, clearedCount });
  });

  // --- Notification & Messaging Preferences + Push Device Management ---
  app.get('/api/connect/preferences', requireAuthMiddleware, (req, res) => {
    const userId = req.user!.id;
    res.json({
      notificationPrefs: getConnectNotificationPreferences(userId),
      messagingPrefs: getConnectMessagingPreferences(userId),
      pushStatus: getConnectPushStatus(userId),
      devices: listPushDevices(userId).map(({ pushToken: _t, ...rest }) => rest),
    });
  });

  app.put('/api/connect/preferences', requireAuthMiddleware, (req, res) => {
    const userId = req.user!.id;
    const notifBody = req.body?.notificationPrefs as Partial<ConnectNotificationPreferences> | undefined;
    const msgBody = req.body?.messagingPrefs as Record<string, unknown> | undefined;

    const notificationPrefs = notifBody
      ? saveConnectNotificationPreferences(userId, notifBody)
      : getConnectNotificationPreferences(userId);

    const cleanMsg: Record<string, unknown> = {};
    if (msgBody) {
      if (typeof msgBody.showOnlineStatus === 'boolean') {
        cleanMsg.showOnlineStatus = msgBody.showOnlineStatus;
      }
      if (typeof msgBody.showReadReceipts === 'boolean') {
        cleanMsg.showReadReceipts = msgBody.showReadReceipts;
      }
      if (typeof msgBody.showTypingIndicators === 'boolean') {
        cleanMsg.showTypingIndicators = msgBody.showTypingIndicators;
      }
      if (
        msgBody.allowDirectMessagesFrom === 'everyone' ||
        msgBody.allowDirectMessagesFrom === 'collaborators_only'
      ) {
        cleanMsg.allowDirectMessagesFrom = msgBody.allowDirectMessagesFrom;
      }
    }
    const messagingPrefs = Object.keys(cleanMsg).length
      ? saveConnectMessagingPreferences(userId, cleanMsg)
      : getConnectMessagingPreferences(userId);

    // Emit mandatory security notification when privacy/notification settings change
    emitUserNotification({
      userId,
      category: 'security_alerts',
      severity: 'important',
      channelId: 'security_alerts',
      title: 'Communication & Privacy Preferences Updated',
      body: 'Your Apotheca Connect notification channels, quiet hours, or messaging privacy settings were updated.',
      sourceLabel: 'Account Security',
      deepLink: { type: 'settings', section: 'connect' },
    });

    res.json({ notificationPrefs, messagingPrefs });
  });

  app.post('/api/connect/push/register', requireAuthMiddleware, connectWriteLimiter, (req, res) => {
    const platform: ConnectPushDevice['platform'] =
      req.body?.platform === 'android_native' || req.body?.platform === 'android_pwa'
        ? req.body.platform
        : 'web';
    const deviceLabel =
      typeof req.body?.deviceLabel === 'string' && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim()
        : 'Browser Device';
    const pushToken =
      typeof req.body?.pushToken === 'string' && req.body.pushToken.trim()
        ? req.body.pushToken.trim()
        : '';

    if (pushToken.length < 8) {
      res.status(400).json({ error: 'A valid device registration token is required.' });
      return;
    }

    const device = registerPushDevice({
      userId: req.user!.id,
      platform,
      deviceLabel,
      pushToken,
    });
    res.status(201).json({
      device,
      pushStatus: getConnectPushStatus(req.user!.id),
    });
  });

  app.delete('/api/connect/push/devices/:id', requireAuthMiddleware, (req, res) => {
    const deleted = deletePushDevice(req.params.id, req.user!.id);
    if (!deleted) {
      res.status(404).json({ error: 'Registered device not found.' });
      return;
    }
    res.json({ ok: true, pushStatus: getConnectPushStatus(req.user!.id) });
  });

  // Unused imports guard for TypeScript strictness
  void (undefined as unknown as AndroidNotificationChannelId | ConnectNotificationCategory | typeof broadcastToUsers);
}
