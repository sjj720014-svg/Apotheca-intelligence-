import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  FlaskConical,
  MessageSquare,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AndroidNotificationChannelId,
  ConnectAiAssistResult,
  ConnectDeepLinkTarget,
  ConnectMessagingPreferences,
  ConnectNotification,
  ConnectNotificationCategory,
  ConnectNotificationPreferences,
  ConnectPushDevice,
  ConnectPushStatus,
} from '../types/apotheca.ts';

interface ConnectNotificationCenterProps {
  notifications: ConnectNotification[];
  dismissedNotifications: ConnectNotification[];
  loading: boolean;
  isAuthenticated: boolean;
  notificationPrefs: ConnectNotificationPreferences;
  messagingPrefs: ConnectMessagingPreferences;
  pushStatus: ConnectPushStatus | null;
  pushDevices: ConnectPushDevice[];
  onRefresh: () => void;
  onMarkRead: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onMarkAllRead: () => void;
  onDismiss: (id: string, permanent?: boolean) => void;
  onRestore: (id: string) => void;
  onClearRead: () => void;
  onOpenDeepLink: (target: ConnectDeepLinkTarget) => void;
  onRunAiOrganize: () => Promise<ConnectAiAssistResult | null>;
  onSavePreferences: (payload: {
    notificationPrefs?: Partial<ConnectNotificationPreferences>;
    messagingPrefs?: Partial<ConnectMessagingPreferences>;
  }) => Promise<void>;
  onRegisterBrowserDevice: () => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
  onRequireSignIn: () => void;
}

type FilterTab =
  | 'all'
  | 'unread'
  | 'important'
  | ConnectNotificationCategory;

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'important', label: 'Important' },
  { id: 'messages', label: 'Messages' },
  { id: 'research_alerts', label: 'Research Alerts' },
  { id: 'ai_activity', label: 'AI Activity' },
  { id: 'scientific_updates', label: 'Science Updates' },
  { id: 'security_alerts', label: 'Security' },
  { id: 'system_updates', label: 'System' },
];

const CHANNEL_LABELS: Record<
  AndroidNotificationChannelId,
  { name: string; description: string; lockable?: boolean }
> = {
  messages: {
    name: 'Messages & Collaboration',
    description: 'Direct messages and research group threads.',
  },
  research_alerts: {
    name: 'Research & Clinical Alerts',
    description: 'Monitored literature, ClinicalTrials.gov, and FDA safety updates.',
  },
  ai_tasks: {
    name: 'AI Research & Reports',
    description: 'Completion notifications for pipelines, discovery dossiers, and exports.',
  },
  system_updates: {
    name: 'System & Connectivity Updates',
    description: 'Offline outbox sync, diagnostics, and platform notices.',
  },
  security_alerts: {
    name: 'Security & Account Alerts',
    description: 'Mandatory sign-in and privacy setting change alerts (always active).',
    lockable: true,
  },
};

function categoryAccent(cat: ConnectNotificationCategory): {
  label: string;
  badgeClass: string;
  icon: typeof Bell;
} {
  switch (cat) {
    case 'messages':
      return {
        label: 'Message',
        badgeClass: 'border-[#39C6E8]/40 bg-[#39C6E8]/15 text-[#0E7490] dark:text-[#39C6E8]',
        icon: MessageSquare,
      };
    case 'research_alerts':
      return {
        label: 'Research Alert',
        badgeClass: 'border-[#247BFA]/40 bg-[#247BFA]/15 text-[#1A68DE] dark:text-[#60A5FA]',
        icon: Bell,
      };
    case 'ai_activity':
      return {
        label: 'AI Activity',
        badgeClass: 'border-[#20B78A]/40 bg-[#20B78A]/15 text-[#158463] dark:text-[#20B78A]',
        icon: Sparkles,
      };
    case 'scientific_updates':
      return {
        label: 'Science Update',
        badgeClass: 'border-[#247BFA]/40 bg-[#247BFA]/10 text-[#247BFA]',
        icon: FlaskConical,
      };
    case 'security_alerts':
      return {
        label: 'Security Alert',
        badgeClass: 'border-[#F5C84C]/60 bg-[#F5C84C]/20 text-amber-800 dark:text-[#F5C84C]',
        icon: ShieldAlert,
      };
    default:
      return {
        label: 'System',
        badgeClass: 'border-[#AAB5C4]/40 bg-[#AAB5C4]/15 text-[#4B5B73] dark:text-[#AAB5C4]',
        icon: Bell,
      };
  }
}

function getDateGroupLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((today - target) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ConnectNotificationCenter({
  notifications,
  dismissedNotifications,
  loading,
  isAuthenticated,
  notificationPrefs,
  messagingPrefs,
  pushStatus,
  pushDevices,
  onRefresh,
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onDismiss,
  onRestore,
  onClearRead,
  onOpenDeepLink,
  onRunAiOrganize,
  onSavePreferences,
  onRegisterBrowserDevice,
  onRemoveDevice,
  onRequireSignIn,
}: ConnectNotificationCenterProps) {
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showDismissed, setShowDismissed] = useState(false);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [aiOrganizing, setAiOrganizing] = useState(false);
  const [aiSummary, setAiSummary] = useState<ConnectAiAssistResult | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsFeedback, setPrefsFeedback] = useState<string | null>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const filtered = useMemo(() => {
    const base = showDismissed ? dismissedNotifications : notifications;
    const q = searchQuery.trim().toLowerCase();
    return base.filter((n) => {
      if (!showDismissed) {
        if (activeTab === 'unread' && n.isRead) return false;
        if (activeTab === 'important' && !n.isImportant && n.severity === 'info') return false;
        if (
          activeTab !== 'all' &&
          activeTab !== 'unread' &&
          activeTab !== 'important' &&
          n.category !== activeTab
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        n.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [notifications, dismissedNotifications, showDismissed, activeTab, searchQuery]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ label: string; items: ConnectNotification[] }> = [];
    for (const item of filtered) {
      const label = getDateGroupLabel(item.createdAt);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [filtered]);

  const handleOrganizeClick = async () => {
    if (!isAuthenticated) {
      onRequireSignIn();
      return;
    }
    setAiOrganizing(true);
    setAiError(null);
    try {
      const res = await onRunAiOrganize();
      setAiSummary(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to organize notifications');
    } finally {
      setAiOrganizing(false);
    }
  };

  const handleRequestBrowserPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPrefsFeedback('This browser environment does not support Web Notifications.');
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      await onSavePreferences({ notificationPrefs: { desktopPushEnabled: true } });
      await onRegisterBrowserDevice();
      setPrefsFeedback('Browser notifications granted and device registered.');
    } else {
      setPrefsFeedback(`Browser notification permission is currently "${permission}".`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#233552] dark:bg-[#15233A]">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              Notification Center
            </h2>
            {unreadCount > 0 && (
              <span className="rounded-lg bg-[#39C6E8]/20 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-[#0E7490] dark:text-[#39C6E8]">
                {unreadCount} unread
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
            Real-time research alerts, completed AI tasks, collaboration messages, and mandatory security notices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOrganizeClick}
            disabled={aiOrganizing || notifications.length === 0}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#39C6E8]/50 bg-[#39C6E8]/10 px-3 py-1.5 text-xs font-semibold text-[#0E7490] hover:bg-[#39C6E8]/20 disabled:opacity-50 dark:text-[#39C6E8]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{aiOrganizing ? 'Organizing...' : 'AI Summary'}</span>
          </button>

          <button
            type="button"
            onClick={onMarkAllRead}
            disabled={unreadCount === 0}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] disabled:opacity-40 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
          >
            <CheckCheck className="h-3.5 w-3.5 text-[#20B78A]" />
            <span>Mark all read</span>
          </button>

          <button
            type="button"
            onClick={onClearRead}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
          >
            <Trash2 className="h-3.5 w-3.5 text-[#6C7D96]" />
            <span>Clear read</span>
          </button>

          <button
            type="button"
            onClick={() => setShowDismissed((v) => !v)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              showDismissed
                ? 'border-[#247BFA] bg-[#247BFA] text-white'
                : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
            }`}
          >
            <ArchiveRestore className="h-3.5 w-3.5" />
            <span>Archived ({dismissedNotifications.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSettingsDrawer((v) => !v)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              showSettingsDrawer
                ? 'border-[#247BFA] bg-[#247BFA] text-white'
                : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Channels &amp; Quiet Hours</span>
          </button>
        </div>
      </div>

      {/* AI Notification Organizer Card (Never hides mandatory security notifications) */}
      {(aiSummary || aiError) && (
        <div className="rounded-2xl border border-[#39C6E8]/40 bg-[#39C6E8]/10 p-4 dark:bg-[#15233A]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                <Sparkles className="h-4 w-4 text-[#39C6E8]" />
                <span>{aiSummary?.title || 'AI Notification Summary'}</span>
              </div>
              {aiError ? (
                <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{aiError}</p>
              ) : (
                aiSummary && (
                  <div className="mt-2 space-y-2 text-xs text-[#101B2D] dark:text-[#F5F7FA]">
                    <p className="leading-relaxed">{aiSummary.summary}</p>
                    {aiSummary.bullets.length > 0 && (
                      <ul className="list-disc space-y-1 pl-4 text-[#4B5B73] dark:text-[#AAB5C4]">
                        {aiSummary.bullets.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}
                    <p className="text-[11px] text-[#6C7D96]">
                      Note: Mandatory security and critical clinical alerts remain pinned and unhidden.
                    </p>
                  </div>
                )
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setAiSummary(null);
                setAiError(null);
              }}
              className="rounded-lg px-2 py-1 text-xs font-medium text-[#4B5B73] hover:bg-white/60 dark:text-[#AAB5C4]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Notification Channels, Quiet Hours & Android Push Config Drawer */}
      {showSettingsDrawer && (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 space-y-5 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
            <div>
              <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Notification Channels, Quiet Hours &amp; Device Push
              </h3>
              <p className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Configure Android notification categories, quiet-hours suppression, and lock-screen privacy.
              </p>
            </div>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={onRequireSignIn}
                className="rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Sign in to save preferences
              </button>
            )}
          </div>

          {prefsFeedback && (
            <div className="rounded-xl border border-[#20B78A]/40 bg-[#20B78A]/10 px-3 py-2 text-xs text-[#158463] dark:text-[#20B78A]">
              {prefsFeedback}
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Global Controls & Quiet Hours */}
            <div className="space-y-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 dark:border-[#233552] dark:bg-[#101B2D]">
              <div className="text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Delivery, Quiet Hours &amp; Privacy
              </div>

              <label className="flex items-center justify-between gap-3 text-xs">
                <span className="text-[#4B5B73] dark:text-[#AAB5C4]">
                  Browser / PWA Desktop Notifications
                </span>
                <input
                  type="checkbox"
                  disabled={!isAuthenticated || prefsSaving}
                  checked={notificationPrefs.desktopPushEnabled}
                  onChange={async (e) => {
                    setPrefsSaving(true);
                    await onSavePreferences({
                      notificationPrefs: { desktopPushEnabled: e.target.checked },
                    });
                    setPrefsSaving(false);
                  }}
                  className="h-4 w-4 accent-[#247BFA]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs">
                <span className="text-[#4B5B73] dark:text-[#AAB5C4]">
                  Hide sensitive preview text on lock screen
                </span>
                <input
                  type="checkbox"
                  disabled={!isAuthenticated || prefsSaving}
                  checked={notificationPrefs.hideSensitivePreviewOnLockScreen}
                  onChange={async (e) => {
                    setPrefsSaving(true);
                    await onSavePreferences({
                      notificationPrefs: { hideSensitivePreviewOnLockScreen: e.target.checked },
                    });
                    setPrefsSaving(false);
                  }}
                  className="h-4 w-4 accent-[#247BFA]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs">
                <span className="text-[#4B5B73] dark:text-[#AAB5C4]">
                  Enable Quiet Hours (never silences Security Alerts)
                </span>
                <input
                  type="checkbox"
                  disabled={!isAuthenticated || prefsSaving}
                  checked={notificationPrefs.quietHoursEnabled}
                  onChange={async (e) => {
                    setPrefsSaving(true);
                    await onSavePreferences({
                      notificationPrefs: { quietHoursEnabled: e.target.checked },
                    });
                    setPrefsSaving(false);
                  }}
                  className="h-4 w-4 accent-[#247BFA]"
                />
              </label>

              {notificationPrefs.quietHoursEnabled && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    Start
                    <input
                      type="time"
                      disabled={!isAuthenticated}
                      value={notificationPrefs.quietHoursStart}
                      onChange={async (e) => {
                        await onSavePreferences({
                          notificationPrefs: { quietHoursStart: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-lg border border-[#DCE3ED] bg-white px-2 py-1 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                    />
                  </label>
                  <label className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    End
                    <input
                      type="time"
                      disabled={!isAuthenticated}
                      value={notificationPrefs.quietHoursEnd}
                      onChange={async (e) => {
                        await onSavePreferences({
                          notificationPrefs: { quietHoursEnd: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-lg border border-[#DCE3ED] bg-white px-2 py-1 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                    />
                  </label>
                </div>
              )}

              <div className="border-t border-[#DCE3ED] pt-3 space-y-2 dark:border-[#233552]">
                <div className="text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Messaging Privacy
                </div>
                <label className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Show online status</span>
                  <input
                    type="checkbox"
                    disabled={!isAuthenticated}
                    checked={messagingPrefs.showOnlineStatus}
                    onChange={(e) =>
                      onSavePreferences({
                        messagingPrefs: { showOnlineStatus: e.target.checked },
                      })
                    }
                    className="h-4 w-4 accent-[#247BFA]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Send read receipts</span>
                  <input
                    type="checkbox"
                    disabled={!isAuthenticated}
                    checked={messagingPrefs.showReadReceipts}
                    onChange={(e) =>
                      onSavePreferences({
                        messagingPrefs: { showReadReceipts: e.target.checked },
                      })
                    }
                    className="h-4 w-4 accent-[#247BFA]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Show typing indicators</span>
                  <input
                    type="checkbox"
                    disabled={!isAuthenticated}
                    checked={messagingPrefs.showTypingIndicators}
                    onChange={(e) =>
                      onSavePreferences({
                        messagingPrefs: { showTypingIndicators: e.target.checked },
                      })
                    }
                    className="h-4 w-4 accent-[#247BFA]"
                  />
                </label>
              </div>
            </div>

            {/* 5 Android Notification Channels & Push Registration */}
            <div className="space-y-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 dark:border-[#233552] dark:bg-[#101B2D]">
              <div className="text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Android Notification Channels
              </div>
              <div className="space-y-2">
                {(Object.keys(CHANNEL_LABELS) as AndroidNotificationChannelId[]).map((chId) => {
                  const meta = CHANNEL_LABELS[chId];
                  const cfg = notificationPrefs.channels[chId];
                  return (
                    <div
                      key={chId}
                      className="flex items-start justify-between gap-3 rounded-lg border border-[#DCE3ED] bg-white p-2.5 text-xs dark:border-[#233552] dark:bg-[#15233A]"
                    >
                      <div>
                        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {meta.name}
                        </div>
                        <div className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          {meta.description}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        disabled={!isAuthenticated || Boolean(meta.lockable)}
                        checked={cfg.enabled}
                        onChange={async (e) => {
                          await onSavePreferences({
                            notificationPrefs: {
                              channels: {
                                ...notificationPrefs.channels,
                                [chId]: { ...cfg, enabled: e.target.checked },
                              },
                            },
                          });
                        }}
                        className="mt-1 h-4 w-4 accent-[#247BFA]"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-[#DCE3ED] pt-3 space-y-2 dark:border-[#233552]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    Push Infrastructure Status
                  </span>
                  {isAuthenticated && (
                    <button
                      type="button"
                      onClick={handleRequestBrowserPermission}
                      className="rounded-lg bg-[#247BFA] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1A68DE]"
                    >
                      Enable This Browser
                    </button>
                  )}
                </div>
                <div
                  className={`rounded-lg border p-2.5 text-[11px] ${
                    pushStatus?.fcmConfigured
                      ? 'border-[#20B78A]/40 bg-[#20B78A]/10 text-[#158463] dark:text-[#20B78A]'
                      : 'border-[#F5C84C]/50 bg-[#F5C84C]/10 text-amber-800 dark:text-[#F5C84C]'
                  }`}
                >
                  {pushStatus?.modeDescription ||
                    'Sign in to inspect FCM push configuration and register devices.'}
                </div>
                {pushDevices.length > 0 && (
                  <div className="space-y-1">
                    {pushDevices.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-[11px] dark:border-[#233552] dark:bg-[#15233A]"
                      >
                        <span className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                          {d.deviceLabel} ({d.platform}) · {d.tokenPreview}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemoveDevice(d.id)}
                          className="text-rose-600 hover:underline dark:text-rose-400"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Search & Category Tabs */}
      <div className="space-y-3 rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6C7D96]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notifications by topic, medication, alert source..."
              className="h-10 w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] pl-9 pr-3 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
            />
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {!showDismissed && (
          <div className="flex flex-wrap gap-1.5">
            {FILTER_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#247BFA] text-white'
                    : 'bg-[#F5F7FA] text-[#4B5B73] hover:text-[#101B2D] dark:bg-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Notification Feed */}
      {loading ? (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center text-xs text-[#4B5B73] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#AAB5C4]">
          Loading notifications...
        </div>
      ) : groupedByDate.length === 0 ? (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-10 text-center dark:border-[#233552] dark:bg-[#15233A]">
          <BellOff className="mx-auto h-8 w-8 text-[#AAB5C4]" />
          <div className="mt-2 font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
            {showDismissed ? 'No archived notifications' : 'All caught up'}
          </div>
          <p className="mt-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
            {showDismissed
              ? 'Dismissed or cleared notifications appear here so you can restore them anytime.'
              : 'Real updates from research pipelines, ClinicalTrials.gov monitors, reports, and messages appear here automatically.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groupedByDate.map((group) => (
            <div key={group.label} className="space-y-2">
              <div className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#6C7D96]">
                {group.label}
              </div>
              <div className="space-y-2">
                {group.items.map((n) => {
                  const accent = categoryAccent(n.category);
                  const CatIcon = accent.icon;
                  return (
                    <div
                      key={n.id}
                      className={`rounded-2xl border p-4 transition-colors ${
                        !n.isRead && !showDismissed
                          ? 'border-[#39C6E8]/60 bg-white shadow-xs dark:border-[#39C6E8]/50 dark:bg-[#15233A]'
                          : 'border-[#DCE3ED] bg-white/80 dark:border-[#233552] dark:bg-[#15233A]/70'
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${accent.badgeClass}`}
                            >
                              <CatIcon className="h-3 w-3" />
                              <span>{accent.label}</span>
                            </span>
                            {n.severity === 'critical' && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-rose-600/15 px-2 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                                <AlertTriangle className="h-3 w-3" />
                                Critical
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-[#6C7D96]">
                              {n.sourceLabel} · {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {!n.isRead && !showDismissed && (
                              <span className="h-2 w-2 rounded-full bg-[#39C6E8]" title="Unread" />
                            )}
                          </div>

                          <div className="text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                            {n.title}
                          </div>
                          <p className="text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                            {n.body}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {n.deepLink && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!n.isRead) onMarkRead(n.id);
                                onOpenDeepLink(n.deepLink!);
                              }}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#247BFA] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1A68DE]"
                            >
                              <span>Open</span>
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          )}

                          {showDismissed ? (
                            <>
                              <button
                                type="button"
                                onClick={() => onRestore(n.id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#DCE3ED] px-2.5 py-1 text-[11px] font-semibold text-[#101B2D] hover:border-[#20B78A] dark:border-[#233552] dark:text-[#F5F7FA]"
                              >
                                <RotateCcw className="h-3 w-3" />
                                <span>Restore</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onDismiss(n.id, true)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-300 px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:border-rose-900 dark:text-rose-400"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => (n.isRead ? onMarkUnread(n.id) : onMarkRead(n.id))}
                                title={n.isRead ? 'Mark unread' : 'Mark read'}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#DCE3ED] px-2.5 py-1 text-[11px] font-medium text-[#4B5B73] hover:border-[#247BFA] hover:text-[#101B2D] dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]"
                              >
                                {n.isRead ? <Clock className="h-3 w-3" /> : <Check className="h-3 w-3" />}
                                <span>{n.isRead ? 'Unread' : 'Read'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onDismiss(n.id, false)}
                                title="Archive notification"
                                className="inline-flex min-h-[32px] items-center justify-center rounded-lg border border-[#DCE3ED] px-2 py-1 text-[#6C7D96] hover:border-rose-400 hover:text-rose-600 dark:border-[#233552]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
