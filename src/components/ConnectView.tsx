import { Bell, MessageSquare, Wifi, WifiOff } from 'lucide-react';
import type {
  ConnectAiAssistResult,
  ConnectConversation,
  ConnectDeepLinkTarget,
  ConnectMessage,
  ConnectMessagingPreferences,
  ConnectNotification,
  ConnectNotificationPreferences,
  ConnectPushDevice,
  ConnectPushStatus,
  UserProfile,
} from '../types/apotheca.ts';
import type { QueuedConnectMessage } from '../utils/connectClient.ts';
import { ConnectLogo } from './ConnectLogo.tsx';
import { ConnectMessagingWorkspace } from './ConnectMessagingWorkspace.tsx';
import { ConnectNotificationCenter } from './ConnectNotificationCenter.tsx';

export type ConnectSubTab = 'messages' | 'notifications';

interface ConnectViewProps {
  subTab: ConnectSubTab;
  onSubTabChange: (sub: ConnectSubTab) => void;
  currentUser: UserProfile | null;
  authToken: string | null;
  isOnline: boolean;
  wsConnected: boolean;
  notifications: ConnectNotification[];
  dismissedNotifications: ConnectNotification[];
  notificationsLoading: boolean;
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
  notificationPrefs: ConnectNotificationPreferences;
  messagingPrefs: ConnectMessagingPreferences;
  pushStatus: ConnectPushStatus | null;
  pushDevices: ConnectPushDevice[];
  onRefreshNotifications: () => void;
  onMarkNotificationRead: (id: string) => void;
  onMarkNotificationUnread: (id: string) => void;
  onMarkAllNotificationsRead: () => void;
  onDismissNotification: (id: string, permanent?: boolean) => void;
  onRestoreNotification: (id: string) => void;
  onClearReadNotifications: () => void;
  onRunAiOrganizeNotifications: () => Promise<ConnectAiAssistResult | null>;
  onSavePreferences: (payload: {
    notificationPrefs?: Partial<ConnectNotificationPreferences>;
    messagingPrefs?: Partial<ConnectMessagingPreferences>;
  }) => Promise<void>;
  onRegisterBrowserDevice: () => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
  onSelectConversation: (id: string | null) => void;
  onConversationsRefresh: () => void;
  onEnqueueOutbox: (item: QueuedConnectMessage) => void;
  onRetryOutboxItem: (clientTempId: string) => void;
  onRemoveOutboxItem: (clientTempId: string) => void;
  onSendTyping: (conversationId: string, isTyping: boolean) => void;
  onOpenDeepLink: (target: ConnectDeepLinkTarget) => void;
  onRequireSignIn: () => void;
}

export function ConnectView(props: ConnectViewProps) {
  const unreadNotifications = props.notifications.filter((n) => !n.isRead).length;
  const unreadMessages = props.conversations.reduce((sum, c) => sum + c.unreadCount, 0);

  return (
    <div className="space-y-5 animate-apotheca-enter">
      {/* Branded Apotheca Connect Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[#DCE3ED] bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-wrap items-center gap-4">
          <ConnectLogo
            variant="horizontal"
            size={44}
            showTagline
            showParentLink
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-[11px] font-semibold ${
              props.isOnline
                ? props.wsConnected
                  ? 'border-[#20B78A]/40 bg-[#20B78A]/10 text-[#158463] dark:text-[#20B78A]'
                  : 'border-[#39C6E8]/40 bg-[#39C6E8]/10 text-[#0E7490] dark:text-[#39C6E8]'
                : 'border-[#F5C84C]/50 bg-[#F5C84C]/10 text-amber-800 dark:text-[#F5C84C]'
            }`}
          >
            {props.isOnline ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            <span>
              {!props.isOnline
                ? `Offline (${props.outboxQueue.length} queued)`
                : props.wsConnected
                  ? 'Live Sync Active'
                  : props.authToken
                    ? 'REST Sync'
                    : 'Guest Notifications'}
            </span>
          </div>

          <div className="inline-flex rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-1 dark:border-[#233552] dark:bg-[#101B2D]">
            <button
              type="button"
              onClick={() => props.onSubTabChange('messages')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                props.subTab === 'messages'
                  ? 'bg-[#247BFA] text-white'
                  : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>Messages</span>
              {unreadMessages > 0 && (
                <span className="rounded-full bg-[#39C6E8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#101B2D]">
                  {unreadMessages}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => props.onSubTabChange('notifications')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                props.subTab === 'notifications'
                  ? 'bg-[#247BFA] text-white'
                  : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              <span>Notifications</span>
              {unreadNotifications > 0 && (
                <span className="rounded-full bg-[#39C6E8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#101B2D]">
                  {unreadNotifications}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {props.subTab === 'messages' ? (
        <ConnectMessagingWorkspace
          currentUser={props.currentUser}
          authToken={props.authToken}
          isOnline={props.isOnline}
          wsConnected={props.wsConnected}
          conversations={props.conversations}
          selectedConversationId={props.selectedConversationId}
          typingByConversation={props.typingByConversation}
          onlineUserIds={props.onlineUserIds}
          outboxQueue={props.outboxQueue}
          incomingMessageEvent={props.incomingMessageEvent}
          messageMutationEvent={props.messageMutationEvent}
          onSelectConversation={props.onSelectConversation}
          onConversationsRefresh={props.onConversationsRefresh}
          onEnqueueOutbox={props.onEnqueueOutbox}
          onRetryOutboxItem={props.onRetryOutboxItem}
          onRemoveOutboxItem={props.onRemoveOutboxItem}
          onSendTyping={props.onSendTyping}
          onOpenDeepLink={props.onOpenDeepLink}
          onRequireSignIn={props.onRequireSignIn}
        />
      ) : (
        <ConnectNotificationCenter
          notifications={props.notifications}
          dismissedNotifications={props.dismissedNotifications}
          loading={props.notificationsLoading}
          isAuthenticated={Boolean(props.authToken && props.currentUser)}
          notificationPrefs={props.notificationPrefs}
          messagingPrefs={props.messagingPrefs}
          pushStatus={props.pushStatus}
          pushDevices={props.pushDevices}
          onRefresh={props.onRefreshNotifications}
          onMarkRead={props.onMarkNotificationRead}
          onMarkUnread={props.onMarkNotificationUnread}
          onMarkAllRead={props.onMarkAllNotificationsRead}
          onDismiss={props.onDismissNotification}
          onRestore={props.onRestoreNotification}
          onClearRead={props.onClearReadNotifications}
          onOpenDeepLink={props.onOpenDeepLink}
          onRunAiOrganize={props.onRunAiOrganizeNotifications}
          onSavePreferences={props.onSavePreferences}
          onRegisterBrowserDevice={props.onRegisterBrowserDevice}
          onRemoveDevice={props.onRemoveDevice}
          onRequireSignIn={props.onRequireSignIn}
        />
      )}
    </div>
  );
}
