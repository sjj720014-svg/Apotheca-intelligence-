import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BellOff,
  Bot,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FlaskConical,
  Forward,
  Info,
  Link2,
  Paperclip,
  Pin,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ConnectAiAssistAction,
  ConnectAiAssistResult,
  ConnectAttachment,
  ConnectConversation,
  ConnectDeepLinkTarget,
  ConnectMessage,
  ConnectUserSummary,
  UserProfile,
} from '../types/apotheca.ts';
import {
  addGroupMemberApi,
  createGroupConversationApi,
  deleteConnectMessageApi,
  editConnectMessageApi,
  fetchConnectUsers,
  fetchConversationMessages,
  fetchShareableArtifacts,
  markConversationReadApi,
  removeGroupMemberApi,
  runConnectAiAssistApi,
  sendConnectMessageApi,
  startDirectConversation,
  toggleMessageReactionApi,
  updateConversationApi,
  type QueuedConnectMessage,
} from '../utils/connectClient.ts';
import { safeExternalHref } from '../utils/safeUrl.ts';

interface ConnectMessagingWorkspaceProps {
  currentUser: UserProfile | null;
  authToken: string | null;
  isOnline: boolean;
  wsConnected: boolean;
  conversations: ConnectConversation[];
  selectedConversationId: string | null;
  typingByConversation: Record<string, Array<{ userId: string; displayName: string }>>;
  onlineUserIds: Set<string>;
  outboxQueue: QueuedConnectMessage[];
  incomingMessageEvent: { conversationId: string; message: ConnectMessage; seq: number } | null;
  messageMutationEvent: {
    kind: 'updated' | 'deleted' | 'reaction' | 'read';
    conversationId: string;
    messageId?: string;
    message?: ConnectMessage;
    reactions?: ConnectMessage['reactions'];
    userId?: string;
    seq: number;
  } | null;
  onSelectConversation: (conversationId: string | null) => void;
  onConversationsRefresh: () => void;
  onEnqueueOutbox: (item: QueuedConnectMessage) => void;
  onRetryOutboxItem: (clientTempId: string) => void;
  onRemoveOutboxItem: (clientTempId: string) => void;
  onSendTyping: (conversationId: string, isTyping: boolean) => void;
  onOpenDeepLink: (target: ConnectDeepLinkTarget) => void;
  onRequireSignIn: () => void;
}

type ConversationFilter = 'all' | 'direct' | 'group' | 'pinned' | 'archived' | 'unread';
const QUICK_EMOJIS = ['👍', '🔬', '✅', '💡', '⚠️'];

function formatDateSeparator(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((today - target) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ConnectMessagingWorkspace({
  currentUser,
  authToken,
  isOnline,
  wsConnected,
  conversations,
  selectedConversationId,
  typingByConversation,
  onlineUserIds,
  outboxQueue,
  incomingMessageEvent,
  messageMutationEvent,
  onSelectConversation,
  onConversationsRefresh,
  onEnqueueOutbox,
  onRetryOutboxItem,
  onRemoveOutboxItem,
  onSendTyping,
  onOpenDeepLink,
  onRequireSignIn,
}: ConnectMessagingWorkspaceProps) {
  const [filter, setFilter] = useState<ConversationFilter>('all');
  const [listSearch, setListSearch] = useState('');
  const [messages, setMessages] = useState<ConnectMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Composer & Message Actions
  const [composerText, setComposerText] = useState('');
  const [isAiDraftText, setIsAiDraftText] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ConnectAttachment[]>([]);
  const [replyTo, setReplyTo] = useState<ConnectMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<ConnectMessage | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<ConnectMessage | null>(null);
  const [sending, setSending] = useState(false);

  // Modals & Drawers
  const [newChatMode, setNewChatMode] = useState<'direct' | 'group' | null>(null);
  const [directoryUsers, setDirectoryUsers] = useState<ConnectUserSummary[]>([]);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDescription, setGroupDescription] = useState('');
  const [groupType, setGroupType] = useState<'group' | 'announcement'>('group');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  const [rightPanelMode, setRightPanelMode] = useState<'none' | 'info' | 'ai'>('ai');
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [shareableArtifacts, setShareableArtifacts] = useState<{
    projects: Array<{ id: string; title: string; subtitle: string }>;
    reports: Array<{ id: string; title: string; subtitle: string }>;
    discoveries: Array<{ id: string; title: string; subtitle: string }>;
  }>({ projects: [], reports: [], discoveries: [] });
  const [citationTitle, setCitationTitle] = useState('');
  const [citationUrl, setCitationUrl] = useState('');

  // Group Rename / Add Member states
  const [editingGroupMeta, setEditingGroupMeta] = useState(false);
  const [editGroupTitle, setEditGroupTitle] = useState('');
  const [editGroupDesc, setEditGroupDesc] = useState('');
  const [addingMemberOpen, setAddingMemberOpen] = useState(false);

  // AI Communication Assistant
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<ConnectAiAssistResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === selectedConversationId) ?? null,
    [conversations, selectedConversationId]
  );

  // Load messages when activeConversation changes
  useEffect(() => {
    if (!authToken || !selectedConversationId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setMessagesLoading(true);
    setErrorMsg(null);
    fetchConversationMessages(authToken, selectedConversationId, { limit: 50 })
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        setHasMoreHistory(res.messages.length >= 50);
        markConversationReadApi(authToken, selectedConversationId).catch(() => {});
        onConversationsRefresh();
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : 'Failed to load messages');
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authToken, selectedConversationId]);

  // Apply real-time incoming message
  useEffect(() => {
    if (!incomingMessageEvent) return;
    if (incomingMessageEvent.conversationId === selectedConversationId) {
      setMessages((prev) => {
        if (prev.some((m) => m.id === incomingMessageEvent.message.id)) return prev;
        return [...prev, incomingMessageEvent.message];
      });
      if (authToken && incomingMessageEvent.message.senderId !== currentUser?.id) {
        markConversationReadApi(authToken, selectedConversationId, incomingMessageEvent.message.id).catch(
          () => {}
        );
      }
      setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    }
  }, [incomingMessageEvent, selectedConversationId, authToken, currentUser?.id]);

  // Apply real-time message edits / deletes / reactions / read receipts
  useEffect(() => {
    if (!messageMutationEvent || messageMutationEvent.conversationId !== selectedConversationId) {
      return;
    }
    if (messageMutationEvent.kind === 'updated' && messageMutationEvent.message) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageMutationEvent.message!.id ? messageMutationEvent.message! : m))
      );
    } else if (messageMutationEvent.kind === 'deleted' && messageMutationEvent.messageId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageMutationEvent.messageId
            ? {
                ...m,
                body: '[Message deleted]',
                attachments: [],
                reactions: [],
                deletedAt: new Date().toISOString(),
              }
            : m
        )
      );
    } else if (
      messageMutationEvent.kind === 'reaction' &&
      messageMutationEvent.messageId &&
      messageMutationEvent.reactions
    ) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageMutationEvent.messageId
            ? { ...m, reactions: messageMutationEvent.reactions! }
            : m
        )
      );
    } else if (messageMutationEvent.kind === 'read' && messageMutationEvent.userId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.readByUserIds.includes(messageMutationEvent.userId!)
            ? m
            : {
                ...m,
                status: 'read',
                readByUserIds: [...m.readByUserIds, messageMutationEvent.userId!],
              }
        )
      );
    }
  }, [messageMutationEvent, selectedConversationId]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedConversationId]);

  const loadDirectory = async (q = '') => {
    if (!authToken) return;
    try {
      const res = await fetchConnectUsers(authToken, q);
      setDirectoryUsers(res.users);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (newChatMode || addingMemberOpen) {
      void loadDirectory(directoryQuery);
    }
  }, [newChatMode, addingMemberOpen, directoryQuery]);

  if (!currentUser || !authToken) {
    return (
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center dark:border-[#233552] dark:bg-[#15233A]">
        <Users className="mx-auto h-10 w-10 text-[#39C6E8]" />
        <h2 className="mt-3 font-display text-lg font-bold text-[#101B2D] dark:text-[#F5F7FA]">
          Sign in to Collaborate in Apotheca Connect
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
          Direct scientific messaging, research group channels, real-time presence, and shared dossier threads require a verified Apotheca Intelligence researcher account.
        </p>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#247BFA] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1A68DE]"
        >
          <span>Sign In or Create Account</span>
        </button>
      </div>
    );
  }

  const filteredConversations = conversations.filter((c) => {
    if (filter === 'archived') {
      if (!c.isArchived) return false;
    } else {
      if (c.isArchived) return false;
      if (filter === 'direct' && c.type !== 'direct') return false;
      if (filter === 'group' && c.type === 'direct') return false;
      if (filter === 'pinned' && !c.isPinned) return false;
      if (filter === 'unread' && c.unreadCount === 0) return false;
    }
    const q = listSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      (c.lastMessagePreview || '').toLowerCase().includes(q) ||
      c.members.some((m) => m.displayName.toLowerCase().includes(q))
    );
  });

  const activeOutbox = outboxQueue.filter((o) => o.conversationId === selectedConversationId);
  const currentUserMember = activeConversation?.members.find((m) => m.userId === currentUser.id);
  const isCurrentAdmin = currentUserMember?.memberRole === 'admin';
  const activeTypers = selectedConversationId ? typingByConversation[selectedConversationId] ?? [] : [];

  const handleLoadOlder = async () => {
    if (!authToken || !selectedConversationId || messages.length === 0) return;
    const oldest = messages[0].createdAt;
    const res = await fetchConversationMessages(authToken, selectedConversationId, {
      limit: 50,
      before: oldest,
    });
    setHasMoreHistory(res.messages.length >= 50);
    setMessages((prev) => [...res.messages, ...prev]);
  };

  const handleInChatSearch = async (q: string) => {
    setInChatSearchQuery(q);
    if (!authToken || !selectedConversationId) return;
    const res = await fetchConversationMessages(authToken, selectedConversationId, {
      limit: 50,
      q: q.trim() || undefined,
    });
    setMessages(res.messages);
  };

  const handleSendMessage = async () => {
    if (!authToken || !selectedConversationId) return;
    const trimmed = composerText.trim();
    if (!trimmed && pendingAttachments.length === 0) return;

    // Editing an existing message
    if (editingMessage) {
      setSending(true);
      try {
        const res = await editConnectMessageApi(authToken, editingMessage.id, trimmed);
        setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
        setEditingMessage(null);
        setComposerText('');
        setIsAiDraftText(false);
        onConversationsRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to edit message');
      } finally {
        setSending(false);
      }
      return;
    }

    const clientTempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      body: trimmed,
      clientTempId,
      replyToMessageId: replyTo?.id ?? null,
      attachments: pendingAttachments,
    };

    if (!isOnline) {
      onEnqueueOutbox({
        ...payload,
        createdAt: new Date().toISOString(),
        conversationId: selectedConversationId,
        status: 'pending',
      });
      setComposerText('');
      setIsAiDraftText(false);
      setPendingAttachments([]);
      setReplyTo(null);
      return;
    }

    setSending(true);
    setErrorMsg(null);
    onSendTyping(selectedConversationId, false);
    try {
      const res = await sendConnectMessageApi(authToken, selectedConversationId, payload);
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setComposerText('');
      setIsAiDraftText(false);
      setPendingAttachments([]);
      setReplyTo(null);
      onConversationsRefresh();
      setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      // Queue failed message cleanly with Retry option
      onEnqueueOutbox({
        ...payload,
        createdAt: new Date().toISOString(),
        conversationId: selectedConversationId,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Delivery failed',
      });
      setComposerText('');
      setPendingAttachments([]);
      setReplyTo(null);
    } finally {
      setSending(false);
    }
  };

  const handleFileAttach = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.size > 3 * 1024 * 1024) {
      setErrorMsg('File exceeds 3 MB attachment limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const isImg = file.type.startsWith('image/');
      setPendingAttachments((prev) => [
        ...prev,
        {
          id: `att_local_${Date.now()}`,
          kind: isImg ? 'image' : 'file',
          title: file.name,
          mimeType: file.type || 'text/plain',
          sizeBytes: file.size,
          dataUrl,
        },
      ]);
      setAttachModalOpen(false);
    };
    reader.readAsDataURL(file);
  };

  const handleRunAiAssist = async (action: ConnectAiAssistAction) => {
    if (!authToken || !selectedConversationId) return;
    setAiLoading(true);
    setErrorMsg(null);
    try {
      const attachmentContext = messages
        .flatMap((m) => m.attachments)
        .map((a) => `${a.kind}: ${a.title} (${a.subtitle || ''})`)
        .join('\n');
      const res = await runConnectAiAssistApi(authToken, {
        action,
        conversationId: selectedConversationId,
        promptText: aiPrompt,
        attachmentText: attachmentContext,
      });
      setAiResult(res.result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI assistant error');
    } finally {
      setAiLoading(false);
    }
  };

  const sharedArtifactsInThread = messages.flatMap((m) => m.attachments);

  return (
    <div className="space-y-3">
      {errorMsg && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {/* Responsive 1 / 2 / 3 Pane Messaging Shell */}
      <div className="grid min-h-[420px] sm:min-h-[560px] lg:min-h-[620px] grid-cols-1 overflow-hidden rounded-2xl border border-[#DCE3ED] bg-white md:grid-cols-12 dark:border-[#233552] dark:bg-[#15233A]">
        {/* LEFT PANE: Conversations List (Hidden on mobile when a conversation is open) */}
        <aside
          className={`flex flex-col border-r border-[#DCE3ED] dark:border-[#233552] md:col-span-4 xl:col-span-3 ${
            selectedConversationId ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="border-b border-[#DCE3ED] p-3.5 space-y-2.5 dark:border-[#233552]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Conversations
                </span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    wsConnected ? 'bg-[#20B78A]' : 'bg-[#F5C84C]'
                  }`}
                  title={wsConnected ? 'Real-time WebSocket Connected' : 'Reconnecting...'}
                />
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setNewChatMode('direct');
                    setDirectoryQuery('');
                  }}
                  title="New Direct Message"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#247BFA] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1A68DE]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>DM</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewChatMode('group');
                    setDirectoryQuery('');
                    setSelectedMemberIds([]);
                    setGroupTitle('');
                    setGroupDescription('');
                  }}
                  title="New Research Group or Channel"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#39C6E8]/60 bg-[#39C6E8]/15 px-2.5 text-[11px] font-semibold text-[#0E7490] hover:bg-[#39C6E8]/25 dark:text-[#39C6E8]"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Group</span>
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C7D96]" />
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Search threads or researchers..."
                className="h-9 w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] pl-8 pr-3 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['all', 'All'],
                  ['direct', 'Direct'],
                  ['group', 'Groups'],
                  ['pinned', 'Pinned'],
                  ['unread', 'Unread'],
                  ['archived', 'Archived'],
                ] as Array<[ConversationFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`rounded-md px-2 py-1 text-[10px] font-semibold ${
                    filter === id
                      ? 'bg-[#101B2D] text-white dark:bg-[#247BFA]'
                      : 'bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#101B2D] dark:text-[#AAB5C4]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 divide-y divide-[#DCE3ED] overflow-y-auto dark:divide-[#233552]">
            {filteredConversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                No conversations match this filter. Start a DM or create a Research Group above.
              </div>
            ) : (
              filteredConversations.map((c) => {
                const isSelected = c.id === selectedConversationId;
                const peer =
                  c.type === 'direct'
                    ? c.members.find((m) => m.userId !== currentUser.id)
                    : null;
                const peerOnline = peer ? onlineUserIds.has(peer.userId) || peer.isOnline : false;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onSelectConversation(c.id)}
                    className={`flex w-full items-start gap-3 p-3.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#247BFA]/10 border-l-2 border-l-[#247BFA]'
                        : c.unreadCount > 0
                          ? 'bg-[#39C6E8]/5 hover:bg-[#39C6E8]/10'
                          : 'hover:bg-[#F5F7FA] dark:hover:bg-[#101B2D]/70'
                    }`}
                  >
                    <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#101B2D] font-display text-xs font-bold text-[#39C6E8] dark:bg-[#101B2D]">
                      {c.type === 'direct' ? (
                        c.title.slice(0, 2).toUpperCase()
                      ) : (
                        <Users className="h-4 w-4" />
                      )}
                      {peerOnline && (
                        <span
                          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#20B78A] dark:border-[#15233A]"
                          title="Online"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                          {c.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-[#6C7D96]">
                          {c.lastMessageAt
                            ? new Date(c.lastMessageAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          {c.lastMessagePreview || c.description || 'No messages yet'}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {c.isPinned && <Pin className="h-3 w-3 text-[#F5C84C]" />}
                          {c.isMuted && <BellOff className="h-3 w-3 text-[#6C7D96]" />}
                          {c.unreadCount > 0 && (
                            <span className="rounded-full bg-[#39C6E8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#101B2D]">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* CENTER PANE: Active Message Thread */}
        <section
          className={`flex flex-col ${
            rightPanelMode !== 'none' && activeConversation
              ? 'md:col-span-8 xl:col-span-6'
              : 'md:col-span-8 xl:col-span-9'
          } ${!selectedConversationId ? 'hidden md:flex' : 'flex'}`}
        >
          {!activeConversation ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#101B2D] text-[#39C6E8]">
                <Users className="h-7 w-7" />
              </div>
              <h3 className="mt-3 font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Select a Conversation or Start Collaborating
              </h3>
              <p className="mt-1 max-w-sm text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Discuss clinical trials, share verified Apotheca research dossiers, organize citations, and receive AI research summaries.
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] px-4 py-3 dark:border-[#233552]">
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onSelectConversation(null)}
                    aria-label="Back to conversations"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#DCE3ED] text-[#101B2D] md:hidden dark:border-[#233552] dark:text-[#F5F7FA]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                        {activeConversation.title}
                      </h3>
                      <span className="rounded bg-[#F5F7FA] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#4B5B73] dark:bg-[#101B2D] dark:text-[#AAB5C4]">
                        {activeConversation.type}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {activeTypers.length > 0 ? (
                        <span className="font-semibold text-[#39C6E8]">
                          {activeTypers.map((t) => t.displayName).join(', ')} typing...
                        </span>
                      ) : activeConversation.type === 'direct' ? (
                        (() => {
                          const peer = activeConversation.members.find(
                            (m) => m.userId !== currentUser.id
                          );
                          const isPeerOnline =
                            peer && (onlineUserIds.has(peer.userId) || peer.isOnline);
                          return isPeerOnline
                            ? 'Active now'
                            : `${peer?.userRole || 'Researcher'} · ${peer?.email || ''}`;
                        })()
                      ) : (
                        `${activeConversation.members.length} members`
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInChatSearchOpen((v) => !v)}
                    title="Search inside conversation"
                    className={`rounded-lg border p-2 text-xs ${
                      inChatSearchOpen
                        ? 'border-[#247BFA] bg-[#247BFA] text-white'
                        : 'border-[#DCE3ED] text-[#4B5B73] hover:text-[#101B2D] dark:border-[#233552] dark:text-[#AAB5C4]'
                    }`}
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateConversationApi(authToken, activeConversation.id, {
                        isPinned: !activeConversation.isPinned,
                      });
                      onConversationsRefresh();
                    }}
                    title={activeConversation.isPinned ? 'Unpin conversation' : 'Pin conversation'}
                    className={`rounded-lg border p-2 ${
                      activeConversation.isPinned
                        ? 'border-[#F5C84C] bg-[#F5C84C]/15 text-[#F5C84C]'
                        : 'border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]'
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextMute = activeConversation.isMuted
                        ? null
                        : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
                      await updateConversationApi(authToken, activeConversation.id, {
                        mutedUntil: nextMute,
                      });
                      onConversationsRefresh();
                    }}
                    title={activeConversation.isMuted ? 'Unmute notifications' : 'Mute 24h'}
                    className={`rounded-lg border p-2 ${
                      activeConversation.isMuted
                        ? 'border-[#F5C84C] text-[#F5C84C]'
                        : 'border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]'
                    }`}
                  >
                    <BellOff className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateConversationApi(authToken, activeConversation.id, {
                        isArchived: !activeConversation.isArchived,
                      });
                      onConversationsRefresh();
                    }}
                    title={activeConversation.isArchived ? 'Unarchive' : 'Archive'}
                    className="rounded-lg border border-[#DCE3ED] p-2 text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]"
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPanelMode((m) => (m === 'ai' ? 'none' : 'ai'))}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                      rightPanelMode === 'ai'
                        ? 'border-[#39C6E8] bg-[#39C6E8]/15 text-[#0E7490] dark:text-[#39C6E8]'
                        : 'border-[#DCE3ED] text-[#101B2D] dark:border-[#233552] dark:text-[#F5F7FA]'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">AI Assist</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPanelMode((m) => (m === 'info' ? 'none' : 'info'))}
                    title="Conversation Info & Group Controls"
                    className={`rounded-lg border p-2 ${
                      rightPanelMode === 'info'
                        ? 'border-[#247BFA] bg-[#247BFA] text-white'
                        : 'border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]'
                    }`}
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* In-Chat Search Bar */}
              {inChatSearchOpen && (
                <div className="flex items-center gap-2 border-b border-[#DCE3ED] bg-[#F5F7FA] px-4 py-2 dark:border-[#233552] dark:bg-[#101B2D]">
                  <Search className="h-3.5 w-3.5 text-[#6C7D96]" />
                  <input
                    type="text"
                    value={inChatSearchQuery}
                    onChange={(e) => void handleInChatSearch(e.target.value)}
                    placeholder="Search messages in this thread..."
                    className="flex-1 bg-transparent text-xs text-[#101B2D] focus:outline-none dark:text-[#F5F7FA]"
                  />
                  {inChatSearchQuery && (
                    <button
                      type="button"
                      onClick={() => void handleInChatSearch('')}
                      className="text-xs text-[#247BFA]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}

              {/* Scrollable Message Stream */}
              <div className="flex-1 space-y-3 overflow-y-auto bg-[#F5F7FA]/60 p-4 dark:bg-[#0D1625]/60">
                {hasMoreHistory && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={handleLoadOlder}
                      className="rounded-lg border border-[#DCE3ED] bg-white px-3 py-1 text-[11px] font-semibold text-[#247BFA] dark:border-[#233552] dark:bg-[#15233A]"
                    >
                      Load earlier messages
                    </button>
                  </div>
                )}

                {messagesLoading ? (
                  <div className="py-10 text-center text-xs text-[#6C7D96]">
                    Loading thread...
                  </div>
                ) : messages.length === 0 && activeOutbox.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                    Start the scientific discussion below or attach a verified Apotheca project, report, or citation.
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isSelf = m.senderId === currentUser.id;
                    const prev = idx > 0 ? messages[idx - 1] : null;
                    const dateLabel = formatDateSeparator(m.createdAt);
                    const prevDateLabel = prev ? formatDateSeparator(prev.createdAt) : null;
                    const showDate = dateLabel !== prevDateLabel;
                    const isMatchedByAi = aiResult?.matchedMessageIds?.includes(m.id);

                    // Group reactions by emoji
                    const reactionGroups = new Map<string, number>();
                    for (const r of m.reactions) {
                      reactionGroups.set(r.emoji, (reactionGroups.get(r.emoji) ?? 0) + 1);
                    }

                    return (
                      <div key={m.id} className="space-y-2">
                        {showDate && (
                          <div className="flex justify-center">
                            <span className="rounded-full border border-[#DCE3ED] bg-white px-3 py-0.5 font-mono text-[10px] text-[#6C7D96] dark:border-[#233552] dark:bg-[#15233A]">
                              {dateLabel}
                            </span>
                          </div>
                        )}

                        <div className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`group relative max-w-[88%] rounded-2xl px-4 py-2.5 sm:max-w-[75%] ${
                              isMatchedByAi ? 'ring-2 ring-[#39C6E8]' : ''
                            } ${
                              isSelf
                                ? 'bg-[#247BFA] text-white'
                                : 'border border-[#DCE3ED] bg-white text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]'
                            }`}
                          >
                            {!isSelf && (
                              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-[#39C6E8]">
                                <span>{m.senderName}</span>
                                <span className="font-mono text-[10px] font-normal opacity-75">
                                  ({m.senderRole})
                                </span>
                              </div>
                            )}

                            {m.forwardedFromSenderName && (
                              <div className="mb-1.5 flex items-center gap-1 text-[10px] italic opacity-80">
                                <Forward className="h-3 w-3" />
                                <span>Forwarded from {m.forwardedFromSenderName}</span>
                              </div>
                            )}

                            {m.replyToPreview && (
                              <div
                                className={`mb-2 rounded-lg border-l-2 px-2.5 py-1 text-[11px] ${
                                  isSelf
                                    ? 'border-white/60 bg-white/15 text-white/95'
                                    : 'border-[#39C6E8] bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#101B2D] dark:text-[#AAB5C4]'
                                }`}
                              >
                                <div className="font-semibold">{m.replyToPreview.senderName}</div>
                                <div className="truncate">{m.replyToPreview.bodySnippet}</div>
                              </div>
                            )}

                            <div
                              className={`whitespace-pre-wrap text-xs leading-relaxed ${
                                m.deletedAt ? 'italic opacity-75' : ''
                              }`}
                            >
                              {m.body}
                            </div>

                            {/* Attachments */}
                            {m.attachments.length > 0 && (
                              <div className="mt-2 space-y-1.5">
                                {m.attachments.map((att) => (
                                  <div
                                    key={att.id}
                                    className={`rounded-xl border p-2.5 text-xs ${
                                      isSelf
                                        ? 'border-white/25 bg-white/10 text-white'
                                        : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
                                    }`}
                                  >
                                    {att.kind === 'image' && att.dataUrl ? (
                                      <div className="space-y-1">
                                        <img
                                          src={att.dataUrl}
                                          alt={att.title}
                                          className="max-h-52 rounded-lg object-contain"
                                        />
                                        <div className="text-[10px] opacity-80">{att.title}</div>
                                      </div>
                                    ) : (
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 font-semibold">
                                            {att.kind === 'project' || att.kind === 'discovery' ? (
                                              <FlaskConical className="h-3.5 w-3.5 shrink-0" />
                                            ) : att.kind === 'citation' ? (
                                              <Link2 className="h-3.5 w-3.5 shrink-0" />
                                            ) : (
                                              <FileText className="h-3.5 w-3.5 shrink-0" />
                                            )}
                                            <span className="truncate">{att.title}</span>
                                          </div>
                                          {att.subtitle && (
                                            <div className="truncate text-[10px] opacity-80">
                                              {att.subtitle}
                                            </div>
                                          )}
                                        </div>

                                        {att.kind === 'project' && att.referenceId && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onOpenDeepLink({
                                                type: 'project',
                                                projectId: att.referenceId!,
                                              })
                                            }
                                            className="shrink-0 rounded-lg bg-white/20 px-2 py-1 text-[10px] font-semibold hover:bg-white/30"
                                          >
                                            Open
                                          </button>
                                        )}
                                        {att.kind === 'report' && att.referenceId && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onOpenDeepLink({
                                                type: 'report',
                                                reportId: att.referenceId!,
                                              })
                                            }
                                            className="shrink-0 rounded-lg bg-white/20 px-2 py-1 text-[10px] font-semibold hover:bg-white/30"
                                          >
                                            Open
                                          </button>
                                        )}
                                        {att.kind === 'discovery' && att.referenceId && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onOpenDeepLink({
                                                type: 'discovery',
                                                savedId: att.referenceId!,
                                              })
                                            }
                                            className="shrink-0 rounded-lg bg-white/20 px-2 py-1 text-[10px] font-semibold hover:bg-white/30"
                                          >
                                            Open
                                          </button>
                                        )}
                                        {att.kind === 'citation' && att.url && (
                                          <a
                                            href={safeExternalHref(att.url)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/20 px-2 py-1 text-[10px] font-semibold"
                                          >
                                            <span>Source</span>
                                            <ExternalLink className="h-3 w-3" />
                                          </a>
                                        )}
                                        {att.kind === 'file' && att.dataUrl && (
                                          <a
                                            href={att.dataUrl}
                                            download={att.title}
                                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/20 px-2 py-1 text-[10px] font-semibold"
                                          >
                                            <Download className="h-3 w-3" />
                                            <span>Download</span>
                                          </a>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Footer: Timestamp, Edited, Status */}
                            <div
                              className={`mt-1.5 flex items-center justify-end gap-1.5 font-mono text-[10px] ${
                                isSelf ? 'text-white/80' : 'text-[#6C7D96]'
                              }`}
                            >
                              {m.editedAt && <span>edited ·</span>}
                              <span>
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isSelf && !m.deletedAt && (
                                <span title={`Status: ${m.status}`}>
                                  {m.readByUserIds.some((uid) => uid !== currentUser.id) ? (
                                    <CheckCheck className="h-3.5 w-3.5 text-[#39C6E8]" />
                                  ) : m.status === 'delivered' ? (
                                    <CheckCheck className="h-3.5 w-3.5" />
                                  ) : (
                                    <Check className="h-3.5 w-3.5" />
                                  )}
                                </span>
                              )}
                            </div>

                            {/* Quick Hover Action Strip */}
                            {!m.deletedAt && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-black/10 pt-1 text-[10px] opacity-80 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100">
                                {QUICK_EMOJIS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={async () => {
                                      const res = await toggleMessageReactionApi(authToken, m.id, em);
                                      setMessages((prev) =>
                                        prev.map((x) =>
                                          x.id === m.id ? { ...x, reactions: res.reactions } : x
                                        )
                                      );
                                    }}
                                    className="rounded px-1 hover:bg-black/10"
                                  >
                                    {em}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={() => setReplyTo(m)}
                                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-black/10"
                                >
                                  <Reply className="h-3 w-3" />
                                  <span>Reply</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setForwardingMessage(m)}
                                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-black/10"
                                >
                                  <Forward className="h-3 w-3" />
                                  <span>Forward</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => navigator.clipboard?.writeText(m.body)}
                                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-black/10"
                                >
                                  <Copy className="h-3 w-3" />
                                </button>
                                {isSelf && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMessage(m);
                                      setComposerText(m.body);
                                    }}
                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-black/10"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                  </button>
                                )}
                                {(isSelf || isCurrentAdmin) && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await deleteConnectMessageApi(authToken, m.id);
                                      setMessages((prev) =>
                                        prev.map((x) =>
                                          x.id === m.id
                                            ? {
                                                ...x,
                                                body: '[Message deleted]',
                                                attachments: [],
                                                deletedAt: new Date().toISOString(),
                                              }
                                            : x
                                        )
                                      );
                                    }}
                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-rose-500/30"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Rendered Reaction Pills */}
                          {reactionGroups.size > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1 px-1">
                              {Array.from(reactionGroups.entries()).map(([emoji, count]) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={async () => {
                                    const res = await toggleMessageReactionApi(authToken, m.id, emoji);
                                    setMessages((prev) =>
                                      prev.map((x) =>
                                        x.id === m.id ? { ...x, reactions: res.reactions } : x
                                      )
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full border border-[#DCE3ED] bg-white px-2 py-0.5 text-[11px] dark:border-[#233552] dark:bg-[#15233A]"
                                >
                                  <span>{emoji}</span>
                                  <span className="font-mono text-[10px] text-[#4B5B73] dark:text-[#AAB5C4]">
                                    {count}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}

                {/* Pending / Failed Offline Outbox Messages */}
                {activeOutbox.map((q) => (
                  <div key={q.clientTempId} className="flex justify-end">
                    <div className="max-w-[80%] rounded-2xl border border-[#F5C84C]/60 bg-[#101B2D] px-4 py-2.5 text-xs text-[#F5F7FA]">
                      <div className="whitespace-pre-wrap">{q.body}</div>
                      <div className="mt-1.5 flex items-center justify-end gap-2 text-[10px] text-[#F5C84C]">
                        <Clock className="h-3 w-3" />
                        <span>
                          {q.status === 'failed'
                            ? `Failed: ${q.errorMessage || 'Network error'}`
                            : 'Queued offline — will send automatically'}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRetryOutboxItem(q.clientTempId)}
                          className="inline-flex items-center gap-1 rounded bg-[#247BFA] px-2 py-0.5 font-semibold text-white"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                          <span>Retry</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveOutboxItem(q.clientTempId)}
                          className="text-rose-400 hover:underline"
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  </div>
                ))}

                <div ref={threadEndRef} />
              </div>

              {/* Composer Area */}
              <div className="border-t border-[#DCE3ED] bg-white p-3 space-y-2 dark:border-[#233552] dark:bg-[#15233A]">
                {replyTo && (
                  <div className="flex items-center justify-between rounded-xl border-l-2 border-[#39C6E8] bg-[#F5F7FA] px-3 py-1.5 text-xs dark:bg-[#101B2D]">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#39C6E8]">
                        Replying to {replyTo.senderName}:{' '}
                      </span>
                      <span className="truncate text-[#4B5B73] dark:text-[#AAB5C4]">
                        {replyTo.body.slice(0, 80)}
                      </span>
                    </div>
                    <button type="button" onClick={() => setReplyTo(null)} className="text-[#6C7D96]">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {editingMessage && (
                  <div className="flex items-center justify-between rounded-xl border-l-2 border-[#F5C84C] bg-[#F5C84C]/10 px-3 py-1.5 text-xs">
                    <span className="font-semibold text-amber-800 dark:text-[#F5C84C]">
                      Editing message
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMessage(null);
                        setComposerText('');
                      }}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {isAiDraftText && (
                  <div className="flex items-center justify-between rounded-xl border border-[#39C6E8]/40 bg-[#39C6E8]/10 px-3 py-1 text-[11px] text-[#0E7490] dark:text-[#39C6E8]">
                    <span>AI Draft inserted — Review and edit before pressing Send.</span>
                    <button type="button" onClick={() => setIsAiDraftText(false)}>
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {pendingAttachments.map((att) => (
                      <span
                        key={att.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#247BFA]/40 bg-[#247BFA]/10 px-2.5 py-1 text-[11px] font-medium text-[#247BFA]"
                      >
                        <Paperclip className="h-3 w-3" />
                        <span className="max-w-[160px] truncate">{att.title}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAttachments((p) => p.filter((x) => x.id !== att.id))
                          }
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setAttachModalOpen(true);
                      try {
                        const res = await fetchShareableArtifacts(authToken);
                        setShareableArtifacts(res);
                      } catch {
                        // ignore
                      }
                    }}
                    title="Attach Research Project, Report, Citation, or File"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>

                  <textarea
                    rows={1}
                    value={composerText}
                    onChange={(e) => {
                      setComposerText(e.target.value);
                      if (selectedConversationId && e.target.value.trim()) {
                        onSendTyping(selectedConversationId, true);
                        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                        typingTimeoutRef.current = setTimeout(() => {
                          onSendTyping(selectedConversationId, false);
                        }, 2500);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendMessage();
                      }
                    }}
                    placeholder={
                      activeConversation.type === 'announcement' && !isCurrentAdmin
                        ? 'Announcement channel (admins post updates here)'
                        : 'Write a message or press Attach to share a research artifact...'
                    }
                    disabled={activeConversation.type === 'announcement' && !isCurrentAdmin}
                    className="max-h-32 min-h-[40px] flex-1 resize-y rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none disabled:opacity-50 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  />

                  <button
                    type="button"
                    onClick={() => void handleSendMessage()}
                    disabled={
                      sending ||
                      (!composerText.trim() && pendingAttachments.length === 0) ||
                      (activeConversation.type === 'announcement' && !isCurrentAdmin)
                    }
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#247BFA] px-4 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{editingMessage ? 'Save' : 'Send'}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        {/* RIGHT PANE: Contextual Research Info OR AI Communication Assistant */}
        {rightPanelMode !== 'none' && activeConversation && (
          <aside className="flex flex-col border-t border-[#DCE3ED] bg-white p-4 md:col-span-12 md:border-l md:border-t-0 xl:col-span-3 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="mb-3 flex items-center justify-between border-b border-[#DCE3ED] pb-2.5 dark:border-[#233552]">
              <div className="flex items-center gap-2 text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                {rightPanelMode === 'ai' ? (
                  <>
                    <Bot className="h-4 w-4 text-[#39C6E8]" />
                    <span>AI Communication Assistant</span>
                  </>
                ) : (
                  <>
                    <Info className="h-4 w-4 text-[#247BFA]" />
                    <span>Conversation Details</span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setRightPanelMode('none')}
                className="rounded p-1 text-[#6C7D96] hover:text-[#101B2D]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {rightPanelMode === 'ai' ? (
              <div className="flex-1 space-y-3 overflow-y-auto text-xs">
                <p className="text-[11px] leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                  Analyze this thread using Apotheca Intelligence. AI drafts always require your explicit review before sending.
                </p>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['summarize_conversation', 'Summarize Chat'],
                      ['summarize_attachment', 'Summarize Docs'],
                      ['explain_terminology', 'Explain Terms'],
                      ['extract_tasks', 'Extract Tasks'],
                      ['organize_references', 'Organize Refs'],
                      ['search_messages', 'Find Messages'],
                    ] as Array<[ConnectAiAssistAction, string]>
                  ).map(([act, label]) => (
                    <button
                      key={act}
                      type="button"
                      disabled={aiLoading}
                      onClick={() => void handleRunAiAssist(act)}
                      className="rounded-lg border border-[#DCE3ED] bg-[#F5F7FA] px-2 py-1.5 text-left text-[11px] font-semibold text-[#101B2D] hover:border-[#39C6E8] disabled:opacity-40 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5 pt-1">
                  <label className="block text-[11px] font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Topic, Question, or Draft Instruction
                  </label>
                  <textarea
                    rows={2}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="e.g. Draft a concise follow-up asking about renal dosing citations..."
                    className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  />
                  <button
                    type="button"
                    disabled={aiLoading || !aiPrompt.trim()}
                    onClick={() => void handleRunAiAssist('draft_message')}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#101B2D] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#1B2C47] disabled:opacity-40 dark:bg-[#247BFA]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#39C6E8]" />
                    <span>{aiLoading ? 'Analyzing...' : 'Draft Editable Message'}</span>
                  </button>
                </div>

                {aiResult && (
                  <div className="space-y-2 rounded-xl border border-[#39C6E8]/40 bg-[#F5F7FA] p-3 dark:bg-[#101B2D]">
                    <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                      {aiResult.title}
                    </div>
                    <p className="text-[11px] leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                      {aiResult.summary}
                    </p>
                    {aiResult.bullets.length > 0 && (
                      <ul className="list-disc space-y-1 pl-4 text-[11px] text-[#101B2D] dark:text-[#F5F7FA]">
                        {aiResult.bullets.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}
                    {aiResult.extractedTasks && aiResult.extractedTasks.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <div className="text-[10px] font-bold uppercase text-[#39C6E8]">
                          Action Items
                        </div>
                        {aiResult.extractedTasks.map((t, idx) => (
                          <div key={idx} className="rounded bg-white p-1.5 text-[11px] dark:bg-[#15233A]">
                            [{t.priority}] {t.task}
                          </div>
                        ))}
                      </div>
                    )}
                    {aiResult.draftText && (
                      <div className="space-y-1.5 border-t border-[#DCE3ED] pt-2 dark:border-[#233552]">
                        <div className="text-[10px] font-bold text-[#39C6E8]">
                          Editable Draft Preview
                        </div>
                        <div className="rounded-lg border border-[#DCE3ED] bg-white p-2 text-[11px] text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]">
                          {aiResult.draftText}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setComposerText(aiResult.draftText!);
                            setIsAiDraftText(true);
                          }}
                          className="w-full rounded-lg bg-[#247BFA] py-1.5 text-[11px] font-semibold text-white"
                        >
                          Insert into Composer (Review First)
                        </button>
                      </div>
                    )}
                    <div className="text-[10px] text-[#6C7D96]">{aiResult.disclaimer}</div>
                  </div>
                )}
              </div>
            ) : (
              /* CONVERSATION INFO & GROUP MANAGEMENT */
              <div className="flex-1 space-y-4 overflow-y-auto text-xs">
                <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                        {activeConversation.title}
                      </div>
                      <p className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                        {activeConversation.description || 'No description added.'}
                      </p>
                    </div>
                    {activeConversation.type !== 'direct' && isCurrentAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroupMeta((v) => !v);
                          setEditGroupTitle(activeConversation.title);
                          setEditGroupDesc(activeConversation.description || '');
                        }}
                        className="rounded p-1 text-[#247BFA]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {editingGroupMeta && (
                    <div className="mt-2 space-y-2 border-t border-[#DCE3ED] pt-2 dark:border-[#233552]">
                      <input
                        type="text"
                        value={editGroupTitle}
                        onChange={(e) => setEditGroupTitle(e.target.value)}
                        className="w-full rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                      />
                      <textarea
                        rows={2}
                        value={editGroupDesc}
                        onChange={(e) => setEditGroupDesc(e.target.value)}
                        className="w-full rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await updateConversationApi(authToken, activeConversation.id, {
                            title: editGroupTitle,
                            description: editGroupDesc,
                          });
                          setEditingGroupMeta(false);
                          onConversationsRefresh();
                        }}
                        className="rounded-lg bg-[#247BFA] px-3 py-1 text-[11px] font-semibold text-white"
                      >
                        Save Details
                      </button>
                    </div>
                  )}
                </div>

                {/* Members */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                      Members ({activeConversation.members.length})
                    </span>
                    {activeConversation.type !== 'direct' && isCurrentAdmin && (
                      <button
                        type="button"
                        onClick={() => setAddingMemberOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#247BFA]"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>Add</span>
                      </button>
                    )}
                  </div>

                  {addingMemberOpen && (
                    <div className="mb-2 space-y-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2 dark:border-[#233552] dark:bg-[#101B2D]">
                      <input
                        type="text"
                        value={directoryQuery}
                        onChange={(e) => setDirectoryQuery(e.target.value)}
                        placeholder="Search registered researchers..."
                        className="w-full rounded-lg border border-[#DCE3ED] bg-white px-2 py-1 text-[11px] text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                      />
                      <div className="max-h-28 space-y-1 overflow-y-auto">
                        {directoryUsers
                          .filter(
                            (u) => !activeConversation.members.some((m) => m.userId === u.id)
                          )
                          .map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={async () => {
                                await addGroupMemberApi(authToken, activeConversation.id, u.id);
                                setAddingMemberOpen(false);
                                onConversationsRefresh();
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] hover:bg-white dark:hover:bg-[#15233A]"
                            >
                              <span className="truncate font-medium">{u.displayName}</span>
                              <span className="text-[#247BFA]">+ Add</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {activeConversation.members.map((m) => (
                      <div
                        key={m.userId}
                        className="flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[11px] font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                            {m.displayName} {m.userId === currentUser.id ? '(You)' : ''}
                          </div>
                          <div className="font-mono text-[10px] text-[#6C7D96]">
                            {m.userRole} · {m.memberRole}
                          </div>
                        </div>
                        {activeConversation.type !== 'direct' &&
                          (isCurrentAdmin && m.userId !== currentUser.id ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await removeGroupMemberApi(
                                  authToken,
                                  activeConversation.id,
                                  m.userId
                                );
                                onConversationsRefresh();
                              }}
                              className="text-[11px] text-rose-600 hover:underline"
                            >
                              Remove
                            </button>
                          ) : m.userId === currentUser.id ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await removeGroupMemberApi(
                                  authToken,
                                  activeConversation.id,
                                  m.userId
                                );
                                onSelectConversation(null);
                                onConversationsRefresh();
                              }}
                              className="text-[11px] text-rose-600 hover:underline"
                            >
                              Leave
                            </button>
                          ) : null)}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Shared Scientific Artifacts */}
                <div>
                  <div className="mb-2 font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    Shared Science &amp; Media ({sharedArtifactsInThread.length})
                  </div>
                  {sharedArtifactsInThread.length === 0 ? (
                    <p className="text-[11px] text-[#6C7D96]">
                      No shared dossiers, reports, or files in loaded messages.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {sharedArtifactsInThread.slice(0, 10).map((a) => (
                        <div
                          key={a.id}
                          className="rounded-lg border border-[#DCE3ED] bg-[#F5F7FA] p-2 text-[11px] dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="truncate font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            {a.title}
                          </div>
                          <div className="font-mono text-[10px] text-[#6C7D96]">{a.kind}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Modal: New Direct Message or Group */}
      {newChatMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101B2D]/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#DCE3ED] bg-white p-5 shadow-xl dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
              <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                {newChatMode === 'direct' ? 'Start Direct Message' : 'Create Research Group'}
              </h3>
              <button type="button" onClick={() => setNewChatMode(null)}>
                <X className="h-4 w-4 text-[#6C7D96]" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              {newChatMode === 'group' && (
                <>
                  <input
                    type="text"
                    value={groupTitle}
                    onChange={(e) => setGroupTitle(e.target.value)}
                    placeholder="Group name (e.g. Oncology Clinical Trials Team)"
                    className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  />
                  <input
                    type="text"
                    value={groupDescription}
                    onChange={(e) => setGroupDescription(e.target.value)}
                    placeholder="Optional purpose or disease focus..."
                    className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  />
                  <select
                    value={groupType}
                    onChange={(e) =>
                      setGroupType(e.target.value === 'announcement' ? 'announcement' : 'group')
                    }
                    className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  >
                    <option value="group">Collaborative Research Group (all members write)</option>
                    <option value="announcement">Announcement Channel (admins post)</option>
                  </select>
                </>
              )}

              <div>
                <label className="mb-1 block font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Registered Apotheca Researchers
                </label>
                <input
                  type="text"
                  value={directoryQuery}
                  onChange={(e) => setDirectoryQuery(e.target.value)}
                  placeholder="Search registered accounts by name or email..."
                  className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                />
              </div>

              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {directoryUsers.length === 0 ? (
                  <p className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-[11px] text-[#4B5B73] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]">
                    No other registered researcher accounts found yet. Another colleague can register via Account, or you can create a personal Research Group / Announcement Channel right now.
                  </p>
                ) : (
                  directoryUsers.map((u) => {
                    const checked = selectedMemberIds.includes(u.id);
                    return (
                      <div
                        key={u.id}
                        className="flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                            {u.displayName}
                          </div>
                          <div className="truncate text-[10px] text-[#6C7D96]">
                            {u.email} · {u.role}
                          </div>
                        </div>
                        {newChatMode === 'direct' ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await startDirectConversation(authToken, u.id);
                                setNewChatMode(null);
                                onConversationsRefresh();
                                onSelectConversation(res.conversation.id);
                              } catch (err) {
                                setErrorMsg(
                                  err instanceof Error ? err.message : 'Unable to start DM'
                                );
                              }
                            }}
                            className="rounded-lg bg-[#247BFA] px-3 py-1 text-[11px] font-semibold text-white"
                          >
                            Message
                          </button>
                        ) : (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedMemberIds((prev) =>
                                e.target.checked
                                  ? [...prev, u.id]
                                  : prev.filter((id) => id !== u.id)
                              )
                            }
                            className="h-4 w-4 accent-[#247BFA]"
                          />
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {newChatMode === 'group' && (
                <button
                  type="button"
                  disabled={groupTitle.trim().length < 2}
                  onClick={async () => {
                    const res = await createGroupConversationApi(authToken, {
                      title: groupTitle,
                      description: groupDescription,
                      type: groupType,
                      memberIds: selectedMemberIds,
                    });
                    setNewChatMode(null);
                    onConversationsRefresh();
                    onSelectConversation(res.conversation.id);
                  }}
                  className="w-full rounded-xl bg-[#247BFA] py-2.5 font-semibold text-white disabled:opacity-40"
                >
                  Create {groupType === 'announcement' ? 'Announcement Channel' : 'Research Group'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Forward Message */}
      {forwardingMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101B2D]/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-[#DCE3ED] bg-white p-5 shadow-xl dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-2.5 dark:border-[#233552]">
              <span className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Forward Message To...
              </span>
              <button type="button" onClick={() => setForwardingMessage(null)}>
                <X className="h-4 w-4 text-[#6C7D96]" />
              </button>
            </div>
            <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto text-xs">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={async () => {
                    await sendConnectMessageApi(authToken, c.id, {
                      body: forwardingMessage.body,
                      forwardedFromMessageId: forwardingMessage.id,
                    });
                    setForwardingMessage(null);
                    onConversationsRefresh();
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-left hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                >
                  <span className="truncate font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    {c.title}
                  </span>
                  <span className="text-[#247BFA]">Forward</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Attach Scientific Artifact / Citation / File */}
      {attachModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101B2D]/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-[#DCE3ED] bg-white p-5 shadow-xl dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
              <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Attach Scientific Research, Report, Citation or File
              </h3>
              <button type="button" onClick={() => setAttachModalOpen(false)}>
                <X className="h-4 w-4 text-[#6C7D96]" />
              </button>
            </div>

            <div className="mt-4 max-h-[70vh] space-y-4 overflow-y-auto text-xs">
              {/* Upload Local Image / Document */}
              <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Upload Image or Document (max 3 MB)
                </div>
                <p className="mt-0.5 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                  Supports PNG, JPEG, WEBP, GIF, PDF, TXT, CSV, JSON.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.csv,.json"
                  onChange={(e) => handleFileAttach(e.target.files)}
                  className="mt-2 block w-full text-[11px] text-[#4B5B73] file:mr-3 file:rounded-lg file:border-0 file:bg-[#247BFA] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                />
              </div>

              {/* Add Scientific Citation URL */}
              <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 space-y-2 dark:border-[#233552] dark:bg-[#101B2D]">
                <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Share PubMed / DOI / ClinicalTrials Citation
                </div>
                <input
                  type="text"
                  value={citationTitle}
                  onChange={(e) => setCitationTitle(e.target.value)}
                  placeholder="Citation label (e.g. PMID: 34473842 — Semaglutide STEP 1)"
                  className="w-full rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                />
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={citationUrl}
                    onChange={(e) => setCitationUrl(e.target.value)}
                    placeholder="https://pubmed.ncbi.nlm.nih.gov/..."
                    className="flex-1 rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                  />
                  <button
                    type="button"
                    disabled={!citationTitle.trim()}
                    onClick={() => {
                      setPendingAttachments((p) => [
                        ...p,
                        {
                          id: `att_cit_${Date.now()}`,
                          kind: 'citation',
                          title: citationTitle.trim(),
                          url: citationUrl.trim() || null,
                        },
                      ]);
                      setCitationTitle('');
                      setCitationUrl('');
                      setAttachModalOpen(false);
                    }}
                    className="rounded-lg bg-[#247BFA] px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                  >
                    Attach
                  </button>
                </div>
              </div>

              {/* Share Saved Projects */}
              {shareableArtifacts.projects.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    Your Research Projects
                  </div>
                  {shareableArtifacts.projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPendingAttachments((prev) => [
                          ...prev,
                          {
                            id: `att_proj_${p.id}_${Date.now()}`,
                            kind: 'project',
                            title: p.title,
                            subtitle: p.subtitle,
                            referenceId: p.id,
                          },
                        ]);
                        setAttachModalOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-left hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{p.title}</div>
                        <div className="truncate text-[10px] text-[#6C7D96]">{p.subtitle}</div>
                      </div>
                      <span className="shrink-0 text-[#247BFA]">+ Attach</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Share Generated Reports */}
              {shareableArtifacts.reports.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    Your Academic &amp; Discovery Reports
                  </div>
                  {shareableArtifacts.reports.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setPendingAttachments((prev) => [
                          ...prev,
                          {
                            id: `att_rep_${r.id}_${Date.now()}`,
                            kind: 'report',
                            title: r.title,
                            subtitle: r.subtitle,
                            referenceId: r.id,
                          },
                        ]);
                        setAttachModalOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-left hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{r.title}</div>
                        <div className="truncate text-[10px] text-[#6C7D96]">{r.subtitle}</div>
                      </div>
                      <span className="shrink-0 text-[#247BFA]">+ Attach</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Share Discovery Profiles */}
              {shareableArtifacts.discoveries.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    Disease &amp; Discovery Dossiers
                  </div>
                  {shareableArtifacts.discoveries.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setPendingAttachments((prev) => [
                          ...prev,
                          {
                            id: `att_disc_${d.id}_${Date.now()}`,
                            kind: 'discovery',
                            title: d.title,
                            subtitle: d.subtitle,
                            referenceId: d.id,
                          },
                        ]);
                        setAttachModalOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-left hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{d.title}</div>
                        <div className="truncate text-[10px] text-[#6C7D96]">{d.subtitle}</div>
                      </div>
                      <span className="shrink-0 text-[#247BFA]">+ Attach</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
