import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Atom,
  BarChart2,
  Bell,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Compass,
  ExternalLink,
  FilePenLine,
  Files,
  FileText,
  FlaskConical,
  GitFork,
  GraduationCap,
  LayoutDashboard,
  LayoutGrid,
  Menu,
  MessageSquare,
  MessageSquareText,
  Microscope,
  Moon,
  Pill,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  Trash2,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import { auth } from './firebase.ts';
import {
  deleteProjectFromFirestore,
  ensureUserProfileDoc,
  loadMonitorsFromFirestore,
  loadPreferencesFromFirestore,
  loadProjectsFromFirestore,
  loadReportsFromFirestore,
  syncMonitorToFirestore,
  syncProjectToFirestore,
  syncReportToFirestore,
} from './utils/firestoreSync.ts';
import { AcademicModeView } from './components/AcademicModeView.tsx';
import { AppUpdateButton } from './components/AppUpdateButton.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { ClinicalModulesView } from './components/ClinicalModulesView.tsx';
import { ConnectView, type ConnectSubTab } from './components/ConnectView.tsx';
import { DashboardView, type DashboardNavigationTarget } from './components/DashboardView.tsx';
import { DiagnosticsModal } from './components/DiagnosticsModal.tsx';
import { DiseaseDiscoveryCenterView } from './components/DiseaseDiscoveryCenterView.tsx';
import { DrugStructureView } from './components/DrugStructureView.tsx';
import { EvidenceComparisonView } from './components/EvidenceComparisonView.tsx';
import { HumanizerStudioView } from './components/HumanizerStudioView.tsx';
import { KnowledgeGraphView } from './components/KnowledgeGraphView.tsx';
import { MolecularALogo } from './components/MolecularALogo.tsx';
import { MonitoringDashboardView } from './components/MonitoringDashboardView.tsx';
import { PharmacologyChatDrawer } from './components/PharmacologyChatDrawer.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { ReportGeneratorView } from './components/ReportGeneratorView.tsx';
import { SettingsAboutView, type SettingsSectionId } from './components/SettingsAboutView.tsx';
import { SplashScreen } from './components/SplashScreen.tsx';
import {
  clearReadNotificationsApi,
  ConnectWebSocketManager,
  deletePushDeviceApi,
  dismissNotification,
  fetchConnectPreferences,
  fetchConversations,
  fetchNotifications,
  loadMessageOutbox,
  markAllNotificationsReadApi,
  markNotificationRead,
  markNotificationUnread,
  maybeShowNativeNotification,
  registerPushDeviceApi,
  restoreNotification,
  runConnectAiAssistApi,
  saveConnectPreferencesApi,
  saveMessageOutbox,
  sendConnectMessageApi,
  type QueuedConnectMessage,
} from './utils/connectClient.ts';
import {
  isClientAbortError,
  isGatewayTransientStatus,
  parseSseChunks,
  readApiJson,
  safeParseJsonResponse,
} from './utils/apiClient.ts';
import {
  applyAppUpdateNow,
  checkForAppUpdatesNow,
  setAppAutoUpdateBusy,
  useAppAutoUpdate,
  useOnlineStatus,
  type AppAutoUpdateState,
} from './utils/pwa.ts';
import { reportClientError, safeExternalHref } from './utils/safeUrl.ts';
import type {
  ConnectConversation,
  ConnectDeepLinkTarget,
  ConnectMessage,
  ConnectMessagingPreferences,
  ConnectNotification,
  ConnectNotificationPreferences,
  ConnectPushDevice,
  ConnectPushStatus,
  ConnectRealtimeEvent,
  DrugStructureData,
  EvidenceComparisonResult,
  GeminiModelMode,
  GeneratedReport,
  MonitorAlert,
  MonitorRunLog,
  ProjectSnapshot,
  ResearchMonitor,
  ResearchProgressEvent,
  ResearchProject,
  ResearchWorkflowStage,
  UserPreferences,
  UserProfile,
  WorkingMode,
} from './types/apotheca.ts';

type WorkspaceTab =
  | 'dashboard'
  | 'assistant'
  | 'research'
  | 'disease'
  | 'discovery'
  | 'structure'
  | 'trials'
  | 'clinical'
  | 'evidence'
  | 'humanizer'
  | 'reports'
  | 'connect'
  | 'academic'
  | 'monitoring'
  | 'settings';

const EXAMPLE_QUERIES = [
  'Research the mechanism, clinical effectiveness, and recent developments of Semaglutide',
  'Compare Apixaban vs Warfarin in non-valvular atrial fibrillation',
  'Osimertinib pharmacology, chemical structure, resistance, and recent clinical trials',
];

const WORKFLOW_STAGES: Array<{ id: ResearchWorkflowStage; short: string }> = [
  { id: 'planning', short: 'Planning' },
  { id: 'searching', short: 'Searching DBs' },
  { id: 'retrieving', short: 'Retrieving' },
  { id: 'analyzing', short: 'Analyzing' },
  { id: 'verifying', short: 'Verifying' },
  { id: 'generating', short: 'Knowledge Graph' },
  { id: 'auditing', short: 'Critic QA' },
  { id: 'completed', short: 'Completed' },
];

interface AppHistoryState {
  tab: WorkspaceTab;
  mode: WorkingMode;
  projectId: string | null;
  chatOpen: boolean;
  mobileNavOpen: boolean;
  depth: number;
}

const PRIMARY_NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'assistant', label: 'AI Assistant', icon: BrainCircuit },
  { id: 'research', label: 'Drug Research', icon: Pill },
  { id: 'disease', label: 'Disease Research', icon: Microscope },
  { id: 'discovery', label: 'Drug Discovery', icon: FlaskConical },
  { id: 'structure', label: 'Molecular Analysis', icon: Atom },
  { id: 'trials', label: 'Clinical Trials', icon: ClipboardList },
  { id: 'humanizer', label: 'Humanizer AI', icon: FilePenLine },
  { id: 'reports', label: 'Reports', icon: Files },
  { id: 'connect', label: 'Apotheca Connect', icon: MessageSquare },
  { id: 'settings', label: 'Settings', icon: Settings2 },
];

export default function App() {
  const [activeMode, setActiveMode] = useState<WorkingMode>('research');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [structureSubTab, setStructureSubTab] = useState<'3d' | 'graph'>('3d');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [assistantSeedPrompt, setAssistantSeedPrompt] = useState<string | undefined>(undefined);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('workspace');

  // Splash Screen & Configurable Attribution State
  const [splashDismissed, setSplashDismissed] = useState(false);
  const [appReady, setAppReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [developerAttribution, setDeveloperAttribution] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('apotheca_developer_attribution');
      if (saved !== null) return saved;
    } catch {
      // ignore storage failure in private frames
    }
    return ((import.meta.env.VITE_DEVELOPER_ATTRIBUTION as string | undefined) || '').trim();
  });

  const handleUpdateDeveloperAttribution = useCallback((nextValue: string) => {
    const trimmed = nextValue.trim();
    setDeveloperAttribution(trimmed);
    try {
      window.localStorage.setItem('apotheca_developer_attribution', trimmed);
    } catch {
      // ignore storage failure
    }
  }, []);

  // In-memory auth session token & Firebase Auth state
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>({
    defaultMode: 'research',
    defaultModelMode: 'gemini-3.1-flash-lite',
    defaultCitationStyle: 'Vancouver',
    defaultLanguage: 'English',
    darkMode: false,
    humanizerEnabled: true,
    preferredWritingStyle: 'Academic Research',
    autoScientificVerification: true,
    autoReferenceVerification: true,
    showOriginalVsRevised: true,
  });

  // Read-only shared report mode (?share=<token>)
  const [sharedToken, setSharedToken] = useState<string | null>(null);
  const [sharedReport, setSharedReport] = useState<GeneratedReport | null>(null);
  const [sharedError, setSharedError] = useState<string | null>(null);

  const [modelMode, setModelMode] = useState<GeminiModelMode>('gemini-3.1-flash-lite');
  const [queryInput, setQueryInput] = useState('');
  const [researchLoading, setResearchLoading] = useState(false);
  const [progressEvent, setProgressEvent] = useState<ResearchProgressEvent | null>(null);
  const [refreshingProject, setRefreshingProject] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);
  const [diffBanner, setDiffBanner] = useState<string | null>(null);

  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeProject, setActiveProject] = useState<ResearchProject | null>(null);
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[]>([]);
  const [moleculeSnapshotDataUrl, setMoleculeSnapshotDataUrl] = useState<string | null>(null);

  const [monitors, setMonitors] = useState<ResearchMonitor[]>([]);
  const [alerts, setAlerts] = useState<MonitorAlert[]>([]);
  const [monitorRuns, setMonitorRuns] = useState<MonitorRunLog[]>([]);
  const [reports, setReports] = useState<GeneratedReport[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const [humanizerSeedText, setHumanizerSeedText] = useState<string>('');
  const [humanizerSeedTitle, setHumanizerSeedTitle] = useState<string>('');

  const [standaloneStructure, setStandaloneStructure] = useState<DrugStructureData | null>(null);
  const [standaloneComparison, setStandaloneComparison] =
    useState<EvidenceComparisonResult | null>(null);

  const isOnline = useOnlineStatus();
  const autoUpdate = useAppAutoUpdate();
  const [manualUpdateNotice, setManualUpdateNotice] = useState<string | null>(null);
  const manualUpdateTimerRef = useRef<number | null>(null);

  const handleManualUpdateChecked = useCallback((state: AppAutoUpdateState) => {
    if (manualUpdateTimerRef.current !== null) {
      window.clearTimeout(manualUpdateTimerRef.current);
      manualUpdateTimerRef.current = null;
    }
    if (state.updateReadyToReload || state.error) {
      setManualUpdateNotice(null);
      return;
    }
    const ver = state.serverVersion || state.clientVersion;
    setManualUpdateNotice(`Apotheca Intelligence v${ver} is up to date.`);
    manualUpdateTimerRef.current = window.setTimeout(() => {
      setManualUpdateNotice(null);
      manualUpdateTimerRef.current = null;
    }, 6000);
  }, []);

  // --- Apotheca Connect State ---
  const [connectSubTab, setConnectSubTab] = useState<ConnectSubTab>('messages');
  const [connectNotifications, setConnectNotifications] = useState<ConnectNotification[]>([]);
  const [dismissedConnectNotifications, setDismissedConnectNotifications] = useState<
    ConnectNotification[]
  >([]);
  const [connectNotificationsLoading, setConnectNotificationsLoading] = useState(false);
  const [connectConversations, setConnectConversations] = useState<ConnectConversation[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [typingByConversation, setTypingByConversation] = useState<
    Record<string, Array<{ userId: string; displayName: string }>>
  >({});
  const [outboxQueue, setOutboxQueue] = useState<QueuedConnectMessage[]>([]);
  const [incomingMessageEvent, setIncomingMessageEvent] = useState<{
    conversationId: string;
    message: ConnectMessage;
    seq: number;
  } | null>(null);
  const [messageMutationEvent, setMessageMutationEvent] = useState<{
    kind: 'updated' | 'deleted' | 'reaction' | 'read';
    conversationId: string;
    messageId?: string;
    message?: ConnectMessage;
    reactions?: ConnectMessage['reactions'];
    userId?: string;
    seq: number;
  } | null>(null);
  const [connectNotifPrefs, setConnectNotifPrefs] = useState<ConnectNotificationPreferences>({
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
  });
  const [connectMsgPrefs, setConnectMsgPrefs] = useState<ConnectMessagingPreferences>({
    showOnlineStatus: true,
    showReadReceipts: true,
    showTypingIndicators: true,
    allowDirectMessagesFrom: 'everyone',
  });
  const [connectPushStatus, setConnectPushStatus] = useState<ConnectPushStatus | null>(null);
  const [connectPushDevices, setConnectPushDevices] = useState<ConnectPushDevice[]>([]);
  const wsManagerRef = useRef<ConnectWebSocketManager | null>(null);
  const eventSeqRef = useRef(0);
  const connectNotifPrefsRef = useRef(connectNotifPrefs);
  connectNotifPrefsRef.current = connectNotifPrefs;

  // History stack depth & refs for safe in-app / Android hardware Back & stream cancellation
  const [historyDepth, setHistoryDepth] = useState(0);
  const navDepthRef = useRef(0);
  const didAutoSelectRef = useRef(false);
  const authModalOpenRef = useRef(false);
  const diagnosticsOpenRef = useRef(false);
  const authTokenRef = useRef<string | null>(null);
  const researchAbortRef = useRef<AbortController | null>(null);
  const activeResearchJobIdRef = useRef<string | null>(null);
  const projectsRef = useRef<ResearchProject[]>([]);
  const activeProjectRef = useRef<ResearchProject | null>(null);
  const navStateRef = useRef<Omit<AppHistoryState, 'depth'>>({
    tab: 'dashboard',
    mode: 'research',
    projectId: null,
    chatOpen: false,
    mobileNavOpen: false,
  });

  authModalOpenRef.current = authModalOpen;
  diagnosticsOpenRef.current = diagnosticsOpen;
  authTokenRef.current = authToken;
  projectsRef.current = projects;
  activeProjectRef.current = activeProject;
  navStateRef.current = {
    tab: activeTab,
    mode: activeMode,
    projectId: activeProject?.id ?? null,
    chatOpen,
    mobileNavOpen,
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    setAppAutoUpdateBusy(researchLoading || refreshingProject);
  }, [researchLoading, refreshingProject]);

  useEffect(() => {
    return () => {
      researchAbortRef.current?.abort();
    };
  }, []);

  // Check for read-only ?share=<token> parameter on boot
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareToken = params.get('share');
    if (shareToken) {
      setSplashDismissed(true);
      setSharedToken(shareToken);
      fetch(`/api/shared/${encodeURIComponent(shareToken)}`)
        .then((r) => readApiJson<{ report: GeneratedReport }>(r, 'Shared report not found'))
        .then((json) => {
          setSharedReport(json.report);
        })
        .catch((err) => {
          setSharedError(err instanceof Error ? err.message : 'Unable to load shared report');
        });
    }
  }, []);

  const navigate = useCallback(
    (
      partial: Partial<Omit<AppHistoryState, 'depth'>> & { project?: ResearchProject | null },
      options?: { replace?: boolean }
    ) => {
      const cur = navStateRef.current;
      const nextTab = partial.tab ?? cur.tab;
      const nextMode = partial.mode ?? cur.mode;
      const nextChat = partial.chatOpen ?? cur.chatOpen;
      const nextMobile = partial.mobileNavOpen ?? cur.mobileNavOpen;

      let nextProject = activeProjectRef.current;
      let nextProjectId = cur.projectId;

      if ('project' in partial) {
        nextProject = partial.project ?? null;
        nextProjectId = nextProject?.id ?? null;
      } else if ('projectId' in partial) {
        nextProjectId = partial.projectId ?? null;
        nextProject =
          nextProjectId === null
            ? null
            : projectsRef.current.find((p) => p.id === nextProjectId) ?? activeProjectRef.current;
      }

      const unchanged =
        nextTab === cur.tab &&
        nextMode === cur.mode &&
        nextProjectId === cur.projectId &&
        nextChat === cur.chatOpen &&
        nextMobile === cur.mobileNavOpen;

      if (!unchanged || options?.replace) {
        setActiveTab(nextTab);
        setActiveMode(nextMode);
        setChatOpen(nextChat);
        setMobileNavOpen(nextMobile);

        if ('project' in partial || 'projectId' in partial) {
          setActiveProject(nextProject ?? null);
          setQueryInput(nextProject ? nextProject.query : '');
          setDiffBanner(null);
          setResearchError(null);
          setMoleculeSnapshotDataUrl(null);
        }

        if (options?.replace) {
          const state: AppHistoryState = {
            tab: nextTab,
            mode: nextMode,
            projectId: nextProjectId,
            chatOpen: nextChat,
            mobileNavOpen: nextMobile,
            depth: navDepthRef.current,
          };
          window.history.replaceState(state, '');
        } else {
          const nextDepth = navDepthRef.current + 1;
          navDepthRef.current = nextDepth;
          setHistoryDepth(nextDepth);
          const state: AppHistoryState = {
            tab: nextTab,
            mode: nextMode,
            projectId: nextProjectId,
            chatOpen: nextChat,
            mobileNavOpen: nextMobile,
            depth: nextDepth,
          };
          window.history.pushState(state, '');
        }
      }
    },
    []
  );

  const handleGoBack = useCallback(() => {
    if (diagnosticsOpen) {
      setDiagnosticsOpen(false);
      return;
    }
    if (authModalOpen) {
      setAuthModalOpen(false);
      return;
    }
    if (navDepthRef.current > 0) {
      window.history.back();
      return;
    }
    if (chatOpen) {
      setChatOpen(false);
      return;
    }
    if (mobileNavOpen) {
      setMobileNavOpen(false);
      return;
    }
    if (activeTab !== 'dashboard') {
      setActiveTab('dashboard');
    }
  }, [activeTab, authModalOpen, chatOpen, diagnosticsOpen, mobileNavOpen]);

  useEffect(() => {
    const initialState: AppHistoryState = {
      tab: 'dashboard',
      mode: 'research',
      projectId: null,
      chatOpen: false,
      mobileNavOpen: false,
      depth: 0,
    };
    window.history.replaceState(initialState, '');

    const onPopState = (event: PopStateEvent) => {
      const st = event.state as AppHistoryState | null;
      if (!st) return;

      const restoredDepth = typeof st.depth === 'number' ? st.depth : 0;
      navDepthRef.current = restoredDepth;
      setHistoryDepth(restoredDepth);

      setActiveTab(st.tab || 'dashboard');
      setActiveMode(st.mode || 'research');
      setChatOpen(Boolean(st.chatOpen));
      setMobileNavOpen(Boolean(st.mobileNavOpen));

      if (st.projectId === null) {
        setActiveProject(null);
        setQueryInput('');
        setDiffBanner(null);
        setResearchError(null);
        setMoleculeSnapshotDataUrl(null);
      } else {
        const matched = projectsRef.current.find((p) => p.id === st.projectId);
        if (matched) {
          setActiveProject(matched);
          setQueryInput(matched.query);
          setDiffBanner(null);
          setResearchError(null);
          setMoleculeSnapshotDataUrl(null);
        } else {
          const token = authTokenRef.current;
          fetch(`/api/projects/${encodeURIComponent(st.projectId)}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          })
            .then((r) => (r.ok ? safeParseJsonResponse<{ project?: ResearchProject }>(r) : null))
            .then((d) => {
              if (d?.project) {
                setActiveProject(d.project);
                setQueryInput(d.project.query);
              }
            })
            .catch((err) => {
              reportClientError('App.onPopState', err);
            });
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (diagnosticsOpenRef.current) {
          setDiagnosticsOpen(false);
          return;
        }
        if (authModalOpenRef.current) {
          setAuthModalOpen(false);
          return;
        }
        if (navStateRef.current.chatOpen || navStateRef.current.mobileNavOpen) {
          if (navDepthRef.current > 0) {
            window.history.back();
          } else {
            setChatOpen(false);
            setMobileNavOpen(false);
          }
        }
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const loadMonitoringData = useCallback(async () => {
    try {
      const res = await fetch('/api/monitors', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) return;
      const json = await safeParseJsonResponse<{
        monitors?: ResearchMonitor[];
        alerts?: MonitorAlert[];
        runs?: MonitorRunLog[];
      }>(res, 'Failed to load monitors');
      const backendMonitors = json.monitors ?? [];
      if (auth.currentUser?.emailVerified) {
        const cloudMonitors = await loadMonitorsFromFirestore().catch(() => []);
        const byId = new Map(backendMonitors.map((m) => [m.id, m]));
        for (const cm of cloudMonitors) {
          if (!byId.has(cm.id)) byId.set(cm.id, cm);
        }
        setMonitors(Array.from(byId.values()));
      } else {
        setMonitors(backendMonitors);
      }
      setAlerts(json.alerts ?? []);
      setMonitorRuns(json.runs ?? []);
    } catch (err) {
      reportClientError('App.loadMonitoringData', err);
    }
  }, [authToken]);

  const loadProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/projects', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      const json = await readApiJson<{ projects?: ResearchProject[] }>(
        res,
        'Unable to load research projects'
      );
      const list = json.projects ?? [];
      setProjects(list);
      if (list.length > 0 && !didAutoSelectRef.current) {
        didAutoSelectRef.current = true;
        setActiveProject(list[0]);
        setQueryInput(list[0].query);
      }
    } catch (err) {
      reportClientError('App.loadProjects', err);
      throw err;
    }
  }, [authToken]);

  const loadAllReports = useCallback(async () => {
    try {
      const res = await fetch('/api/reports', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) return;
      const json = await safeParseJsonResponse<{ reports?: GeneratedReport[] }>(
        res,
        'Failed to load reports'
      );
      setReports(json.reports ?? []);
    } catch (err) {
      reportClientError('App.loadAllReports', err);
    }
  }, [authToken]);

  const loadConnectNotifications = useCallback(async () => {
    setConnectNotificationsLoading(true);
    try {
      const [activeRes, allRes] = await Promise.all([
        fetchNotifications(authToken, false),
        fetchNotifications(authToken, true),
      ]);
      setConnectNotifications(activeRes.notifications);
      setDismissedConnectNotifications(allRes.notifications.filter((n) => n.isDismissed));
    } catch (err) {
      reportClientError('App.loadConnectNotifications', err);
    } finally {
      setConnectNotificationsLoading(false);
    }
  }, [authToken]);

  const loadConnectConversations = useCallback(async () => {
    if (!authToken) {
      setConnectConversations([]);
      return;
    }
    try {
      const res = await fetchConversations(authToken);
      setConnectConversations(res.conversations);
    } catch (err) {
      reportClientError('App.loadConnectConversations', err);
    }
  }, [authToken]);

  const loadConnectPrefs = useCallback(async () => {
    if (!authToken) {
      setConnectPushStatus(null);
      setConnectPushDevices([]);
      return;
    }
    try {
      const res = await fetchConnectPreferences(authToken);
      setConnectNotifPrefs(res.notificationPrefs);
      setConnectMsgPrefs(res.messagingPrefs);
      setConnectPushStatus(res.pushStatus);
      setConnectPushDevices(res.devices);
    } catch (err) {
      reportClientError('App.loadConnectPrefs', err);
    }
  }, [authToken]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setFirebaseAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser || !firebaseUser.emailVerified) return;
    let cancelled = false;
    (async () => {
      try {
        const profile = await ensureUserProfileDoc(firebaseUser);
        if (cancelled) return;
        if (profile) {
          setCurrentUser((prev) => prev ?? profile);
        }
        const [cloudPrefs, cloudProjects, cloudMonitors, cloudReports] = await Promise.all([
          loadPreferencesFromFirestore(),
          loadProjectsFromFirestore(),
          loadMonitorsFromFirestore(),
          loadReportsFromFirestore(),
        ]);
        if (cancelled) return;
        if (cloudPrefs) {
          setPreferences(cloudPrefs);
          setModelMode(cloudPrefs.defaultModelMode);
          setDarkMode(cloudPrefs.darkMode);
          setActiveMode(cloudPrefs.defaultMode);
        }
        if (cloudProjects.length > 0) {
          setProjects((prev) => {
            const byId = new Map(prev.map((p) => [p.id, p]));
            for (const cp of cloudProjects) byId.set(cp.id, cp);
            return Array.from(byId.values()).sort(
              (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
            );
          });
        }
        if (cloudMonitors.length > 0) {
          setMonitors((prev) => {
            const byId = new Map(prev.map((m) => [m.id, m]));
            for (const cm of cloudMonitors) byId.set(cm.id, cm);
            return Array.from(byId.values());
          });
        }
        if (cloudReports.length > 0) {
          setReports((prev) => {
            const byId = new Map(prev.map((r) => [r.id, r]));
            for (const cr of cloudReports) byId.set(cr.id, cr);
            return Array.from(byId.values()).sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
          });
        }
      } catch (err) {
        reportClientError('App.firebaseHydrate', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firebaseAuthReady, firebaseUser?.uid]);

  useEffect(() => {
    Promise.allSettled([
      loadProjects(),
      loadMonitoringData(),
      loadAllReports(),
      loadConnectNotifications(),
      loadConnectConversations(),
      loadConnectPrefs(),
    ]).then((results) => {
      const projRejected = results[0].status === 'rejected';
      if (projRejected) {
        setInitError('Unable to reach workspace backend on startup');
      } else {
        setInitError(null);
      }
      setAppReady(true);
    });
  }, [
    loadProjects,
    loadMonitoringData,
    loadAllReports,
    loadConnectNotifications,
    loadConnectConversations,
    loadConnectPrefs,
  ]);

  // Load persisted offline outbox per user
  useEffect(() => {
    if (currentUser?.id) {
      setOutboxQueue(loadMessageOutbox(currentUser.id));
    } else {
      setOutboxQueue([]);
    }
  }, [currentUser?.id]);

  // Real-time WebSocket Manager lifecycle
  useEffect(() => {
    const handleRealtimeEvent = (ev: ConnectRealtimeEvent) => {
      eventSeqRef.current += 1;
      const seq = eventSeqRef.current;

      if (ev.type === 'connected') {
        setOnlineUserIds(new Set(ev.onlineUserIds));
      } else if (ev.type === 'presence:update') {
        setOnlineUserIds((prev) => {
          const next = new Set(prev);
          if (ev.isOnline) next.add(ev.userId);
          else next.delete(ev.userId);
          return next;
        });
      } else if (ev.type === 'typing:state') {
        setTypingByConversation((prev) => {
          const cur = prev[ev.conversationId] ?? [];
          const filtered = cur.filter((x) => x.userId !== ev.userId);
          return {
            ...prev,
            [ev.conversationId]: ev.isTyping
              ? [...filtered, { userId: ev.userId, displayName: ev.displayName }]
              : filtered,
          };
        });
      } else if (ev.type === 'conversation:updated') {
        setConnectConversations((prev) => {
          const exists = prev.some((c) => c.id === ev.conversation.id);
          const next = exists
            ? prev.map((c) => (c.id === ev.conversation.id ? ev.conversation : c))
            : [ev.conversation, ...prev];
          return next.sort(
            (a, b) =>
              Number(b.isPinned) - Number(a.isPinned) ||
              new Date(b.lastMessageAt || b.createdAt).getTime() -
                new Date(a.lastMessageAt || a.createdAt).getTime()
          );
        });
      } else if (ev.type === 'message:created') {
        setIncomingMessageEvent({
          conversationId: ev.message.conversationId,
          message: ev.message,
          seq,
        });
      } else if (ev.type === 'message:updated') {
        setMessageMutationEvent({
          kind: 'updated',
          conversationId: ev.message.conversationId,
          message: ev.message,
          seq,
        });
      } else if (ev.type === 'message:deleted') {
        setMessageMutationEvent({
          kind: 'deleted',
          conversationId: ev.conversationId,
          messageId: ev.messageId,
          seq,
        });
      } else if (ev.type === 'message:reaction') {
        setMessageMutationEvent({
          kind: 'reaction',
          conversationId: ev.conversationId,
          messageId: ev.messageId,
          reactions: ev.reactions,
          seq,
        });
      } else if (ev.type === 'message:read') {
        setMessageMutationEvent({
          kind: 'read',
          conversationId: ev.conversationId,
          userId: ev.userId,
          seq,
        });
      } else if (ev.type === 'notification:created') {
        setConnectNotifications((prev) =>
          prev.some((n) => n.id === ev.notification.id) ? prev : [ev.notification, ...prev]
        );
        maybeShowNativeNotification(ev.notification, connectNotifPrefsRef.current, () => {
          if (ev.notification.deepLink) {
            handleConnectDeepLink(ev.notification.deepLink);
          } else {
            setConnectSubTab('notifications');
            navigate({ tab: 'connect' });
          }
        });
      } else if (ev.type === 'notification:updated' || ev.type === 'notifications:bulk_updated') {
        void loadConnectNotifications();
      }
    };

    if (!wsManagerRef.current) {
      wsManagerRef.current = new ConnectWebSocketManager(handleRealtimeEvent, setWsConnected);
    }
    wsManagerRef.current.connect(authToken);

    return () => {
      if (!authToken) wsManagerRef.current?.disconnect();
    };
  }, [authToken]);

  useEffect(() => {
    return () => {
      wsManagerRef.current?.disconnect();
    };
  }, []);

  // Serverless / offline-WS polling fallback so Connect remains synchronized when WebSocket is unavailable
  useEffect(() => {
    if (!authToken || !isOnline || wsConnected) return;
    const timer = window.setInterval(() => {
      void loadConnectNotifications();
      void loadConnectConversations();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [authToken, isOnline, wsConnected, loadConnectNotifications, loadConnectConversations]);

  // Automatically flush queued offline messages when connectivity is restored
  useEffect(() => {
    if (!isOnline || !authToken || !currentUser || outboxQueue.length === 0) return;
    const pendingItems = outboxQueue.filter((q) => q.status === 'pending');
    if (pendingItems.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const item of pendingItems) {
        if (cancelled) break;
        try {
          await sendConnectMessageApi(authToken, item.conversationId, {
            body: item.body,
            clientTempId: item.clientTempId,
            replyToMessageId: item.replyToMessageId,
            attachments: item.attachments,
          });
          setOutboxQueue((prev) => {
            const next = prev.filter((x) => x.clientTempId !== item.clientTempId);
            saveMessageOutbox(currentUser.id, next);
            return next;
          });
          void loadConnectConversations();
        } catch (err) {
          setOutboxQueue((prev) => {
            const next = prev.map((x) =>
              x.clientTempId === item.clientTempId
                ? {
                    ...x,
                    status: 'failed' as const,
                    errorMessage: err instanceof Error ? err.message : 'Retry failed',
                  }
                : x
            );
            saveMessageOutbox(currentUser.id, next);
            return next;
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOnline, authToken, currentUser, outboxQueue.length]);

  useEffect(() => {
    if (activeProject) {
      fetch(`/api/projects/${activeProject.id}`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      })
        .then((r) => (r.ok ? safeParseJsonResponse<{ snapshots?: ProjectSnapshot[] }>(r) : null))
        .then((d) => {
          if (d && Array.isArray(d.snapshots)) setSnapshots(d.snapshots);
        })
        .catch((err) => {
          reportClientError('App.loadSnapshots', err);
        });
    } else {
      setSnapshots([]);
    }
  }, [activeProject, authToken]);

  const cancelActiveResearchRequest = useCallback(() => {
    const jobId = activeResearchJobIdRef.current;
    activeResearchJobIdRef.current = null;
    researchAbortRef.current?.abort();
    researchAbortRef.current = null;
    if (jobId) {
      void fetch(`/api/research/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        keepalive: true,
        headers: authTokenRef.current ? { Authorization: `Bearer ${authTokenRef.current}` } : undefined,
      }).catch(() => {});
    }
  }, []);

  // SSE Live Streaming Research Pipeline with Async Job & Non-Streaming Fallback
  const handleRunUnifiedResearch = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const targetQuery = (overrideQuery ?? queryInput).trim();
    if (!targetQuery) {
      setResearchError('Enter a medication, clinical question, or disease topic to research.');
      return;
    }

    cancelActiveResearchRequest();
    const controller = new AbortController();
    researchAbortRef.current = controller;

    setResearchLoading(true);
    setResearchError(null);
    setDiffBanner(null);
    setMoleculeSnapshotDataUrl(null);
    setProgressEvent({
      stage: 'planning',
      label: 'Initializing Scientific Pipeline',
      detail: 'Connecting to unified multi-database engine...',
      progressPercent: 5,
      timestamp: new Date().toISOString(),
    });

    const sleepAbortable = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (controller.signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const timer = setTimeout(() => {
          controller.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });

    const runBlockingResearchFallback = async (): Promise<{
      project: ResearchProject;
      snapshots: ProjectSnapshot[];
    }> => {
      setProgressEvent({
        stage: 'analyzing',
        label: 'Completing Multi-Database Synthesis',
        detail: 'Running direct research fallback endpoint...',
        progressPercent: 55,
        timestamp: new Date().toISOString(),
      });
      for (let attempt = 1; attempt <= 2; attempt++) {
        const fallbackRes = await fetch('/api/research/run', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({ query: targetQuery, modelMode }),
        });
        if (isGatewayTransientStatus(fallbackRes.status) && attempt === 1) {
          await sleepAbortable(900);
          continue;
        }
        const json = await readApiJson<{ project: ResearchProject; snapshots?: ProjectSnapshot[] }>(
          fallbackRes,
          'Unified research pipeline failed'
        );
        if (!json.project) {
          throw new Error('Research execution did not return a project.');
        }
        return {
          project: json.project,
          snapshots: json.snapshots ?? [],
        };
      }
      throw new Error('Unified research pipeline timed out. Please retry.');
    };

    const pollResearchJob = async (
      jobId: string
    ): Promise<{
      project: ResearchProject;
      snapshots: ProjectSnapshot[];
    }> => {
      activeResearchJobIdRef.current = jobId;
      let consecutiveTransient = 0;

      while (!controller.signal.aborted) {
        await sleepAbortable(1000);
        let statusRes: Response;
        try {
          statusRes = await fetch(`/api/research/jobs/${encodeURIComponent(jobId)}`, {
            method: 'GET',
            signal: controller.signal,
            cache: 'no-store',
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          });
        } catch (netErr) {
          if (isClientAbortError(netErr)) throw netErr;
          consecutiveTransient++;
          if (consecutiveTransient >= 4) throw netErr;
          continue;
        }

        if (isGatewayTransientStatus(statusRes.status)) {
          consecutiveTransient++;
          if (consecutiveTransient >= 4) {
            await readApiJson(statusRes, 'Unified research pipeline failed');
          }
          continue;
        }
        if (statusRes.status === 404) {
          // Server restarted or job expired mid-flight: recover transparently
          return runBlockingResearchFallback();
        }
        consecutiveTransient = 0;
        const statusJson = await readApiJson<{
          status: 'running' | 'completed' | 'failed' | 'cancelled';
          progress?: ResearchProgressEvent;
          project?: ResearchProject;
          snapshots?: ProjectSnapshot[];
          error?: string;
        }>(statusRes, 'Unified research pipeline failed');

        if (statusJson.progress) {
          setProgressEvent(statusJson.progress);
        }
        if (statusJson.status === 'completed' && statusJson.project) {
          return {
            project: statusJson.project,
            snapshots: statusJson.snapshots ?? [],
          };
        }
        if (statusJson.status === 'failed') {
          throw new Error(statusJson.error || 'Unified research pipeline failed');
        }
        if (statusJson.status === 'cancelled') {
          throw new DOMException('Aborted', 'AbortError');
        }
      }
      throw new DOMException('Aborted', 'AbortError');
    };

    const runResilientFallback = async (
      knownJobId: string | null
    ): Promise<{
      project: ResearchProject;
      snapshots: ProjectSnapshot[];
    }> => {
      if (knownJobId) {
        return pollResearchJob(knownJobId);
      }
      try {
        const startJobRes = await fetch('/api/research/jobs', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({ query: targetQuery, modelMode }),
        });
        if (startJobRes.ok) {
          const jobStartJson = await safeParseJsonResponse<{
            serverlessMode?: boolean;
            jobId?: string;
            progress?: ResearchProgressEvent;
          }>(startJobRes, 'Unified research pipeline failed');
          if (!jobStartJson.serverlessMode && jobStartJson.jobId) {
            if (jobStartJson.progress) {
              setProgressEvent(jobStartJson.progress);
            }
            return pollResearchJob(jobStartJson.jobId);
          }
        } else if (
          startJobRes.status === 400 ||
          startJobRes.status === 401 ||
          startJobRes.status === 402 ||
          startJobRes.status === 429
        ) {
          await readApiJson(startJobRes, 'Unified research pipeline failed');
        }
      } catch (err) {
        if (isClientAbortError(err)) throw err;
        // Fall through to direct non-streaming execution
      }
      return runBlockingResearchFallback();
    };

    try {
      let finalProject: ResearchProject | null = null;
      let finalSnapshots: ProjectSnapshot[] = [];
      let streamJobId: string | null = null;

      let res: Response | null = null;
      try {
        res = await fetch('/api/research/stream', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({ query: targetQuery, modelMode }),
        });
      } catch (streamNetErr) {
        if (isClientAbortError(streamNetErr)) throw streamNetErr;
        res = null;
      }

      const contentType = res?.headers.get('content-type') || '';
      if (!res || !res.ok || !res.body || !contentType.includes('text/event-stream')) {
        if (
          res &&
          (res.status === 400 || res.status === 401 || res.status === 402 || res.status === 404 || res.status === 429)
        ) {
          await readApiJson(res, 'Unified research pipeline failed');
        }
        const fallback = await runResilientFallback(null);
        finalProject = fallback.project;
        finalSnapshots = fallback.snapshots;
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let terminalStreamError = false;

        const processEvents = (events: string[]) => {
          for (const jsonStr of events) {
            let parsed: {
              type: 'job' | 'progress' | 'complete' | 'error';
              jobId?: string;
              event?: ResearchProgressEvent;
              project?: ResearchProject;
              snapshots?: ProjectSnapshot[];
              error?: string;
            };
            try {
              parsed = JSON.parse(jsonStr);
            } catch {
              continue;
            }
            if (parsed.type === 'job' && parsed.jobId) {
              streamJobId = parsed.jobId;
              activeResearchJobIdRef.current = parsed.jobId;
            } else if (parsed.type === 'progress' && parsed.event) {
              setProgressEvent(parsed.event);
            } else if (parsed.type === 'error') {
              terminalStreamError = true;
              throw new Error(parsed.error || 'Research execution failed');
            } else if (parsed.type === 'complete' && parsed.project) {
              finalProject = parsed.project;
              finalSnapshots = parsed.snapshots ?? [];
            }
          }
        };

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              const flushed = parseSseChunks(buffer + decoder.decode(), true);
              processEvents(flushed.events);
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            const parsedChunks = parseSseChunks(buffer, false);
            buffer = parsedChunks.rest;
            processEvents(parsedChunks.events);
          }
        } catch (streamErr) {
          if (isClientAbortError(streamErr) || terminalStreamError) throw streamErr;
          if (!finalProject) {
            const recovered = await runResilientFallback(streamJobId);
            finalProject = recovered.project;
            finalSnapshots = recovered.snapshots;
          }
        }

        if (!finalProject) {
          const fallback = await runResilientFallback(streamJobId);
          finalProject = fallback.project;
          finalSnapshots = fallback.snapshots;
        }
      }

      didAutoSelectRef.current = true;
      setProjects((prev) => [finalProject!, ...prev.filter((p) => p.id !== finalProject!.id)]);
      setSnapshots(finalSnapshots);
      setStandaloneStructure(null);
      setStandaloneComparison(null);
      if (auth.currentUser?.emailVerified) {
        void syncProjectToFirestore(finalProject!).catch((err) =>
          reportClientError('Firestore.syncProject', err)
        );
      }
      navigate({ tab: 'research', mode: 'research', project: finalProject });
    } catch (err) {
      if (isClientAbortError(err)) {
        return;
      }
      setResearchError(err instanceof Error ? err.message : 'Research execution failed');
    } finally {
      activeResearchJobIdRef.current = null;
      if (researchAbortRef.current === controller) {
        researchAbortRef.current = null;
        setResearchLoading(false);
      }
    }
  };

  const handleRefreshProject = async () => {
    if (!activeProject) return;
    setRefreshingProject(true);
    setResearchError(null);
    setDiffBanner(null);
    try {
      const res = await fetch(`/api/projects/${activeProject.id}/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ modelMode }),
      });
      const json = await readApiJson<{
        project: ResearchProject;
        snapshots?: ProjectSnapshot[];
        diffSummary?: string;
      }>(res, 'Project refresh failed');
      const updated = json.project;
      setActiveProject(updated);
      setSnapshots(json.snapshots ?? []);
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setDiffBanner(json.diffSummary || 'Project refreshed against live scientific databases.');
      if (auth.currentUser?.emailVerified) {
        void syncProjectToFirestore(updated).catch((err) =>
          reportClientError('Firestore.refreshProject', err)
        );
      }
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Refresh failed');
    } finally {
      setRefreshingProject(false);
    }
  };

  const handleSelectProject = (proj: ResearchProject) => {
    setStandaloneStructure(null);
    setStandaloneComparison(null);
    navigate({ tab: 'research', mode: 'research', project: proj, mobileNavOpen: false });
  };

  const handleDeleteProject = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const res = await fetch(`/api/projects/${id}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      await readApiJson<{ ok: boolean }>(res, 'Failed to delete project');
      setProjects((prev) => prev.filter((p) => p.id !== id));
      if (auth.currentUser?.emailVerified) {
        void deleteProjectFromFirestore(id).catch((err) =>
          reportClientError('Firestore.deleteProject', err)
        );
      }
      if (activeProject?.id === id) {
        navigate({ tab: 'research', project: null });
      }
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Failed to delete project');
    }
  };

  const handleQuickMonitorFollow = async () => {
    if (!activeProject) return;
    const target =
      activeProject.medication && activeProject.medication.toLowerCase() !== 'none'
        ? activeProject.medication
        : activeProject.title;
    try {
      const res = await fetch('/api/monitors', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          targetName: target,
          targetType: 'medication',
          query: activeProject.query,
          frequency: 'weekly',
          runImmediately: true,
        }),
      });
      const created = await readApiJson<{ monitor?: ResearchMonitor }>(
        res,
        'Failed to add research monitor'
      );
      if (created?.monitor && auth.currentUser?.emailVerified) {
        void syncMonitorToFirestore(created.monitor).catch((err) =>
          reportClientError('Firestore.syncMonitor', err)
        );
      }
      await loadMonitoringData();
      navigate({ tab: 'monitoring' });
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Failed to add monitor');
    }
  };

  const switchWorkingMode = (mode: WorkingMode) => {
    if (mode === 'research') {
      navigate({ mode: 'research', tab: activeProject ? 'research' : 'dashboard' });
    } else if (mode === 'discovery') {
      navigate({ mode: 'discovery', tab: 'discovery' });
    } else if (mode === 'clinical') {
      navigate({ mode: 'clinical', tab: 'trials' });
    } else {
      navigate({ mode: 'academic', tab: 'academic' });
    }
  };

  const handleOpenHumanizerWithText = (text: string, title?: string) => {
    setHumanizerSeedText(text);
    setHumanizerSeedTitle(title ?? 'Scientific Manuscript Draft');
    navigate({ tab: 'humanizer' });
  };

  const handleDashboardNavigate = (target: DashboardNavigationTarget) => {
    if (target === 'research') {
      setStandaloneStructure(null);
      setStandaloneComparison(null);
      navigate({ tab: 'research', mode: 'research', project: null });
    } else if (target === 'disease') {
      navigate({ tab: 'disease', mode: 'discovery' });
    } else if (target === 'discovery') {
      navigate({ tab: 'discovery', mode: 'discovery' });
    } else if (target === 'trials' || target === 'clinical') {
      navigate({ tab: target, mode: 'clinical' });
    } else if (target === 'academic') {
      navigate({ tab: 'academic', mode: 'academic' });
    } else {
      navigate({ tab: target });
    }
  };

  const handleConnectDeepLink = (target: ConnectDeepLinkTarget) => {
    if (target.type === 'project') {
      const matched = projectsRef.current.find((p) => p.id === target.projectId);
      if (matched) {
        handleSelectProject(matched);
        return;
      }
      fetch(`/api/projects/${encodeURIComponent(target.projectId)}`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      })
        .then((r) => (r.ok ? safeParseJsonResponse<{ project?: ResearchProject }>(r) : null))
        .then((d) => {
          if (d?.project) handleSelectProject(d.project);
        })
        .catch((err) => reportClientError('App.deepLinkProject', err));
    } else if (target.type === 'report') {
      setSelectedReportId(target.reportId);
      navigate({ tab: 'reports', mobileNavOpen: false });
    } else if (target.type === 'conversation') {
      setSelectedConversationId(target.conversationId);
      setConnectSubTab('messages');
      navigate({ tab: 'connect', mobileNavOpen: false });
    } else if (target.type === 'monitoring') {
      navigate({ tab: 'monitoring', mobileNavOpen: false });
    } else if (target.type === 'discovery') {
      navigate({ tab: 'discovery', mode: 'discovery', mobileNavOpen: false });
    } else if (target.type === 'settings') {
      if (
        target.section === 'updates' ||
        target.section === 'about' ||
        target.section === 'brand' ||
        target.section === 'workspace'
      ) {
        setSettingsSection(target.section);
      } else {
        setSettingsSection('workspace');
      }
      navigate({ tab: 'settings', mobileNavOpen: false });
    } else {
      navigate({ tab: 'dashboard', mobileNavOpen: false });
    }
  };

  const unreadAlertsCount = alerts.filter((a) => !a.isRead).length;
  const unreadConnectNotificationsCount = connectNotifications.filter((n) => !n.isRead).length;
  const unreadConnectMessagesCount = connectConversations.reduce(
    (acc, c) => acc + c.unreadCount,
    0
  );
  const totalUnreadBellCount = unreadConnectNotificationsCount + unreadAlertsCount;

  // Read-Only Shared Report View
  if (sharedReport || sharedError) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] text-[#101B2D] dark:bg-[#101B2D] dark:text-[#F5F7FA]">
        <header className="no-print border-b border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between px-6 py-3">
            <div className="flex items-center gap-2.5">
              <MolecularALogo size={28} variant="app-icon" presentation="dark" />
              <span className="font-display text-base font-bold">
                Apotheca Intelligence · Shared Read-Only Report
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                window.history.replaceState({}, '', window.location.pathname);
                setSharedReport(null);
                setSharedError(null);
              }}
              className="rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
            >
              Open Full Workspace
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] p-6">
          {sharedError ? (
            <div className="rounded-2xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-800">
              {sharedError}
            </div>
          ) : (
            <ReportGeneratorView
              project={null}
              reports={[]}
              moleculeSnapshotDataUrl={null}
              modelMode={modelMode}
              sharedReportOnly={sharedReport}
              sharedToken={sharedToken}
              onReportGenerated={() => {}}
            />
          )}
        </main>
      </div>
    );
  }

  // Strictly <= 5 Top Bar nav links to honor the 3-Zone Top Bar Contract
  const topNavItems: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'dashboard', label: 'Home' },
    { id: 'research', label: 'Drug Research' },
    { id: 'discovery', label: 'Discovery' },
    { id: 'connect', label: 'Connect' },
    { id: 'reports', label: 'Reports' },
  ];

  const activeStageIdx = progressEvent
    ? WORKFLOW_STAGES.findIndex((s) => s.id === progressEvent.stage)
    : -1;

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#F4F7FC] via-[#F7FAFF] to-[#EDF3FC] pb-mobile-dock text-[#101B2D] dark:from-[#101B2D] dark:via-[#101B2D] dark:to-[#0D1625] dark:text-[#F5F7FA]">
      {!splashDismissed && (
        <SplashScreen
          ready={appReady}
          initError={initError}
          developerAttribution={developerAttribution}
          onDismiss={() => setSplashDismissed(true)}
        />
      )}

      {/* Branded Responsive Header (Mockup Concept on Mobile + 3-Zone Contract on Desktop) */}
      <header className="no-print sticky top-0 z-40 border-b border-[#DCE5F2] bg-white/95 backdrop-blur-md pt-safe dark:border-[#233552] dark:bg-[#15233A]/95">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-6 lg:gap-8">
          {/* Zone 1: Brand Emblem + Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              navigate({ tab: 'dashboard', mobileNavOpen: false });
            }}
            className="flex min-w-0 items-center gap-2 sm:gap-2.5 font-display text-[15px] font-bold tracking-tight text-[#101B2D] sm:text-base dark:text-[#F5F7FA]"
          >
            <MolecularALogo size={30} variant="app-icon" presentation="dark" />
            <span className="truncate">Apotheca Intelligence</span>
          </a>

          {/* Zone 2: Concise Single-Line Navigation Links (Desktop) */}
          <nav className="hidden items-center gap-6 lg:flex" aria-label="Primary sections">
            {topNavItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate({ tab: item.id, mobileNavOpen: false })}
                className={`whitespace-nowrap shrink-0 border-b-2 py-1 text-sm font-medium transition-colors ${
                  activeTab === item.id
                    ? 'border-[#247BFA] text-[#247BFA]'
                    : 'border-transparent text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Connect Messaging Shortcut + Primary CTA */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => {
                setConnectSubTab('messages');
                navigate({ tab: 'connect', mobileNavOpen: false });
              }}
              aria-label={
                unreadConnectMessagesCount > 0
                  ? `Open Apotheca Connect (${unreadConnectMessagesCount} unread messages)`
                  : 'Open Apotheca Connect'
              }
              title="Open Apotheca Connect"
              className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                activeTab === 'connect' && connectSubTab === 'messages'
                  ? 'bg-[#247BFA]/10 text-[#247BFA]'
                  : 'text-[#101B2D] hover:bg-[#F4F7FC] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]'
              }`}
            >
              <MessageSquareText className="h-[21px] w-[21px] stroke-[1.85]" />
              {unreadConnectMessagesCount > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EF4444] px-1 font-mono text-[10px] font-bold leading-none tabular-nums text-white shadow-sm">
                  {unreadConnectMessagesCount > 99 ? '99+' : unreadConnectMessagesCount}
                </span>
              )}
            </button>

            <AppUpdateButton headerStyle onCheckComplete={handleManualUpdateChecked} />

            <button
              type="button"
              onClick={() => {
                setStandaloneStructure(null);
                setStandaloneComparison(null);
                navigate({ tab: 'research', mode: 'research', project: null, mobileNavOpen: false });
              }}
              className="inline-flex min-h-[38px] shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-[#247BFA] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(36,123,250,0.28)] transition-colors hover:bg-[#1A68DE] sm:px-4"
            >
              New Research
            </button>
          </div>
        </div>
      </header>

      {/* Secondary Workspace Context Ribbon (Always on Desktop; shown on Mobile when inside views or history > 0) */}
      <div
        className={`no-print border-b border-[#DCE3ED] bg-[#EEF2F7]/85 dark:border-[#233552] dark:bg-[#0D1625] ${
          activeTab === 'dashboard' && historyDepth === 0 ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleGoBack}
              disabled={
                historyDepth === 0 && !chatOpen && !mobileNavOpen && activeTab === 'dashboard'
              }
              aria-label="Go back"
              title="Go back to previous view without leaving Apotheca Intelligence"
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-medium text-[#101B2D] hover:border-[#247BFA] disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={() => navigate({ mobileNavOpen: !mobileNavOpen })}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-medium text-[#101B2D] hover:border-[#247BFA] lg:hidden dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              <Menu className="h-3.5 w-3.5 text-[#247BFA]" />
              <span>Modules</span>
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="hidden min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-medium text-[#101B2D] hover:border-[#247BFA] lg:inline-flex dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronLeft className="h-3.5 w-3.5" />
              )}
              <span>{sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}</span>
            </button>

            <button
              type="button"
              onClick={() => navigate({ tab: 'evidence' })}
              className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                activeTab === 'evidence'
                  ? 'border-[#247BFA] bg-[#247BFA] text-white'
                  : 'border-[#DCE3ED] bg-white text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Evidence Matrix</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="hidden items-center gap-1.5 text-[#4B5B73] sm:flex dark:text-[#AAB5C4]">
              <span className="hidden xl:inline">Engine:</span>
              <select
                value={modelMode}
                onChange={(e) => setModelMode(e.target.value as GeminiModelMode)}
                className="h-[34px] rounded-lg border border-[#DCE3ED] bg-white px-2.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
              >
                <option value="gemini-3.1-flash-lite">Fast Extraction · Grounded Default</option>
                <option value="gemini-4-hydrogen">Standard · Auto-Fallback</option>
                <option value="gemini-4-neon">Complex Interactive · Auto-Fallback</option>
                <option value="gemini-4-carbon">High Thinking · Auto-Fallback</option>
              </select>
            </label>

            <button
              type="button"
              onClick={() => {
                setConnectSubTab('notifications');
                navigate({ tab: 'connect' });
              }}
              aria-label="Apotheca Connect Notifications"
              className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                activeTab === 'connect' && connectSubTab === 'notifications'
                  ? 'border-[#39C6E8] bg-[#39C6E8]/15 text-[#0E7490] dark:text-[#39C6E8]'
                  : 'border-[#DCE3ED] bg-white text-[#101B2D] hover:border-[#39C6E8] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]'
              }`}
            >
              <Bell className="h-3.5 w-3.5 text-[#39C6E8]" />
              <span className="font-mono tabular-nums">
                {totalUnreadBellCount > 0 ? `${totalUnreadBellCount} Alerts` : 'Notifications'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-medium text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              <User className="h-3.5 w-3.5 text-[#247BFA]" />
              <span className="max-w-[110px] truncate">
                {currentUser ? currentUser.displayName : 'Account'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDiagnosticsOpen(true)}
              aria-label="Developer Diagnostics"
              title="Developer Diagnostics & System Telemetry"
              className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-medium text-[#101B2D] hover:border-[#20B78A] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              <Activity className="h-3.5 w-3.5 text-[#20B78A]" />
              <span className="hidden md:inline">Status</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle Light/Dark theme"
              className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-[#DCE3ED] bg-white p-1.5 text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5 text-[#F5C84C]" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <AppUpdateButton compact onCheckComplete={handleManualUpdateChecked} />

            <PWAInstallButton compact />

            {activeTab !== 'assistant' && (
              <button
                type="button"
                onClick={() => navigate({ chatOpen: true })}
                className="hidden min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#101B2D] px-3 py-1 font-semibold text-white hover:bg-[#1B2C47] sm:inline-flex dark:bg-[#247BFA] dark:hover:bg-[#1A68DE]"
              >
                <BrainCircuit className="h-3.5 w-3.5" />
                <span>Quick Chat</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Split Shell: Collapsible Sidebar + Content Viewport */}
      <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
        {/* Desktop Collapsible Sidebar */}
        <aside
          aria-label="Workspace Navigation"
          className={`no-print hidden shrink-0 flex-col border-r border-[#DCE3ED] bg-white transition-[width] duration-200 lg:flex lg:min-h-[calc(100vh-98px)] dark:border-[#233552] dark:bg-[#15233A] ${
            sidebarCollapsed ? 'w-[76px] px-2.5 py-4' : 'w-[260px] p-4'
          }`}
        >
          {/* 10 Official Navigation Modules */}
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <div className="px-2 pb-1.5 text-[11px] font-semibold text-[#6C7D96]">
                Platform Navigation
              </div>
            )}
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                activeTab === item.id ||
                (item.id === 'trials' && activeTab === 'clinical');
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => navigate({ tab: item.id })}
                  className={`flex min-h-[40px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    sidebarCollapsed ? 'justify-center px-0' : ''
                  } ${
                    isActive
                      ? 'bg-[#247BFA] text-white'
                      : 'text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-[#F5F7FA]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </div>

          {/* Secondary Research Utilities */}
          {!sidebarCollapsed && (
            <>
              <div className="mt-5 space-y-1 border-t border-[#DCE3ED] pt-4 dark:border-[#233552]">
                <div className="px-2 pb-1 text-[11px] font-semibold text-[#6C7D96]">
                  Research Utilities
                </div>
                <button
                  type="button"
                  onClick={() => navigate({ tab: 'evidence' })}
                  className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-3 py-1.5 text-xs font-medium ${
                    activeTab === 'evidence'
                      ? 'bg-[#247BFA]/15 text-[#247BFA]'
                      : 'text-[#4B5B73] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>Evidence Comparison</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ tab: 'academic', mode: 'academic' })}
                  className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-3 py-1.5 text-xs font-medium ${
                    activeTab === 'academic'
                      ? 'bg-[#247BFA]/15 text-[#247BFA]'
                      : 'text-[#4B5B73] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <GraduationCap className="h-3.5 w-3.5" />
                    <span>Academic Study Packs</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ tab: 'monitoring' })}
                  className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-3 py-1.5 text-xs font-medium ${
                    activeTab === 'monitoring'
                      ? 'bg-[#247BFA]/15 text-[#247BFA]'
                      : 'text-[#4B5B73] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Bell className="h-3.5 w-3.5" />
                    <span>Research Monitoring</span>
                  </span>
                  {unreadAlertsCount > 0 && (
                    <span className="font-mono text-[11px] font-bold tabular-nums text-[#F5C84C]">
                      {unreadAlertsCount}
                    </span>
                  )}
                </button>
              </div>

              {/* Saved Research Projects */}
              <div className="mt-5 flex-1 border-t border-[#DCE3ED] pt-4 dark:border-[#233552]">
                <div className="flex items-center justify-between px-2 pb-2">
                  <h2 className="text-[11px] font-semibold text-[#6C7D96]">
                    Saved Research Projects
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-[#6C7D96]">
                    {projects.length}
                  </span>
                </div>

                {projects.length === 0 ? (
                  <p className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-[11px] leading-relaxed text-[#4B5B73] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]">
                    Completed research inquiries persist across sessions so you can reopen, verify, and compare updates.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {projects.map((p) => {
                      const selected = activeProject?.id === p.id && activeTab === 'research';
                      return (
                        <div
                          key={p.id}
                          onClick={() => handleSelectProject(p)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') handleSelectProject(p);
                          }}
                          className={`group flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-2.5 text-left transition-colors ${
                            selected
                              ? 'border-[#247BFA] bg-[#247BFA]/10'
                              : 'border-[#DCE3ED] bg-[#F5F7FA]/60 hover:border-[#247BFA]/50 dark:border-[#233552] dark:bg-[#101B2D]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                              {p.title}
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
                              v{p.version} · {new Date(p.lastVerifiedAt).toLocaleDateString()} ·{' '}
                              {p.data.evidenceComparison.studies.length} studies
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteProject(p.id, e)}
                            aria-label={`Delete project ${p.title}`}
                            className="rounded p-1 text-[#6C7D96] opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {activeProject && snapshots.length > 0 && (
                  <div className="mt-4 border-t border-[#DCE3ED] pt-3 dark:border-[#233552]">
                    <div className="px-1 text-[11px] font-semibold text-[#6C7D96]">
                      Verification Snapshots
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {snapshots.slice(0, 3).map((snap) => (
                        <div
                          key={snap.id}
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 text-[11px] dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="flex items-center justify-between font-mono text-[#101B2D] dark:text-[#F5F7FA]">
                            <span>v{snap.version}</span>
                            <span>{new Date(snap.createdAt).toLocaleDateString()}</span>
                          </div>
                          {snap.diffSummary && (
                            <p className="mt-1 line-clamp-2 leading-snug text-[#4B5B73] dark:text-[#AAB5C4]">
                              {snap.diffSummary}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </aside>

        {/* Primary Intelligence Stage */}
        <main className="min-w-0 flex-1 p-3.5 sm:p-6">
          {(autoUpdate.updateReadyToReload || autoUpdate.error || manualUpdateNotice) && (
            <div
              role="status"
              className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs ${
                autoUpdate.updateReadyToReload
                  ? 'border-[#20B78A]/40 bg-[#20B78A]/10 text-[#105E47] dark:border-[#20B78A]/50 dark:bg-[#15233A] dark:text-[#20B78A]'
                  : autoUpdate.error
                    ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200'
                    : 'border-[#DCE3ED] bg-white text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]'
              }`}
            >
              <div className="flex items-center gap-2">
                {autoUpdate.updateReadyToReload || autoUpdate.error ? (
                  <RefreshCw
                    className={`h-3.5 w-3.5 shrink-0 ${autoUpdate.checking ? 'animate-spin' : ''}`}
                  />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#20B78A]" />
                )}
                <span>
                  {autoUpdate.updateReadyToReload
                    ? autoUpdate.autoReloadDeferred
                      ? 'New Apotheca Intelligence update ready — applying automatically once current research finishes.'
                      : 'New Apotheca Intelligence update ready — refreshing app automatically...'
                    : autoUpdate.error
                      ? `Auto-update check warning: ${autoUpdate.error}`
                      : manualUpdateNotice}
                </span>
              </div>
              {autoUpdate.updateReadyToReload ? (
                <button
                  type="button"
                  onClick={() => void applyAppUpdateNow()}
                  className="inline-flex min-h-[30px] items-center gap-1.5 rounded-xl bg-[#20B78A] px-3 py-1 text-[11px] font-semibold text-white hover:opacity-95"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Reload Now</span>
                </button>
              ) : autoUpdate.error ? (
                <button
                  type="button"
                  onClick={() => void checkForAppUpdatesNow(true)}
                  className="inline-flex min-h-[30px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#1A68DE]"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry Check</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsSection('updates');
                      setManualUpdateNotice(null);
                      navigate({ tab: 'settings', mobileNavOpen: false });
                    }}
                    className="inline-flex min-h-[30px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1 text-[11px] font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  >
                    <span>Update Center</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualUpdateNotice(null)}
                    aria-label="Dismiss update status"
                    className="rounded-lg p-1 text-[#6C7D96] hover:text-[#101B2D] dark:text-[#AAB5C4]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              user={currentUser}
              authToken={authToken}
              projects={projects}
              reports={reports}
              alerts={alerts}
              darkMode={darkMode}
              unreadNotificationsCount={totalUnreadBellCount}
              onSelectProject={handleSelectProject}
              onStartNewResearch={(initialQ) => {
                setStandaloneStructure(null);
                setStandaloneComparison(null);
                navigate({ tab: 'research', mode: 'research', project: null });
                if (initialQ) {
                  setQueryInput(initialQ);
                  handleRunUnifiedResearch(undefined, initialQ);
                }
              }}
              onLaunchAssistant={(initialPrompt) => {
                if (initialPrompt) setAssistantSeedPrompt(initialPrompt);
                navigate({ tab: 'assistant' });
              }}
              onSwitchMode={switchWorkingMode}
              onNavigateTarget={handleDashboardNavigate}
              onOpenAccount={() => setAuthModalOpen(true)}
              onToggleDarkMode={() => setDarkMode((d) => !d)}
              onOpenNotifications={() => {
                setConnectSubTab('notifications');
                navigate({ tab: 'connect' });
              }}
              onOpenAllModules={() => navigate({ mobileNavOpen: true })}
              onUpdateCheckComplete={handleManualUpdateChecked}
            />
          )}

          {activeTab === 'assistant' && (
            <PharmacologyChatDrawer
              open={true}
              variant="embedded"
              onClose={() => handleGoBack()}
              projectId={activeProject?.id ?? null}
              projectTitle={activeProject?.title}
              authToken={authToken}
              modelMode={modelMode}
              initialPrompt={assistantSeedPrompt}
              onInitialPromptConsumed={() => setAssistantSeedPrompt(undefined)}
            />
          )}

          {(activeTab === 'disease' || activeTab === 'discovery') && (
            <DiseaseDiscoveryCenterView
              modelMode={modelMode}
              authToken={authToken}
              preferences={preferences}
              initialSubTab={activeTab === 'disease' ? 'disease' : 'discovery'}
              onReportGenerated={(rep) => {
                setReports((prev) => [rep, ...prev.filter((r) => r.id !== rep.id)]);
                setSelectedReportId(rep.id);
                if (auth.currentUser?.emailVerified) {
                  void syncReportToFirestore(rep).catch((err) =>
                    reportClientError('Firestore.syncReport', err)
                  );
                }
              }}
              onOpenReport={(rep) => {
                setSelectedReportId(rep.id);
                navigate({ tab: 'reports' });
              }}
              onOpenHumanizerWithText={handleOpenHumanizerWithText}
            />
          )}

          {activeTab === 'humanizer' && (
            <HumanizerStudioView
              modelMode={modelMode}
              authToken={authToken}
              preferences={preferences}
              initialText={humanizerSeedText}
              initialTitle={humanizerSeedTitle}
            />
          )}

          {activeTab === 'research' && (
            <div className="space-y-6 animate-apotheca-enter">
              {/* Unified Research Command Bar */}
              <form
                onSubmit={(e) => handleRunUnifiedResearch(e)}
                className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="unified-query"
                      className="block font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]"
                    >
                      Unified Multi-Database Drug Research Center
                    </label>
                    <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                      Parallel synthesis across PubMed, Europe PMC, Crossref DOI, PubChem 3D, ClinicalTrials.gov v2, OpenFDA, and DailyMed with Citation Integrity & Critic QA.
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                  <input
                    id="unified-query"
                    type="text"
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    placeholder="e.g. Research the mechanism, clinical effectiveness, and recent developments of Semaglutide"
                    className="h-11 flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-4 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA] dark:focus:bg-[#15233A]"
                  />
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="submit"
                      disabled={researchLoading}
                      className="inline-flex h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#247BFA] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50 sm:flex-initial"
                    >
                      <Search className="h-4 w-4" />
                      <span>{researchLoading ? 'Running Pipeline...' : 'Run Full Research'}</span>
                    </button>
                    {researchLoading && (
                      <button
                        type="button"
                        onClick={() => {
                          cancelActiveResearchRequest();
                          setResearchLoading(false);
                        }}
                        className="inline-flex h-11 items-center justify-center rounded-xl border border-[#DCE3ED] px-4 text-xs font-semibold text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA]"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                {/* Real SSE 8-Stage Progress Stepper */}
                {researchLoading && progressEvent && (
                  <div className="mt-4 space-y-3 rounded-xl border border-[#247BFA]/30 bg-[#247BFA]/5 p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        {progressEvent.label}
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#247BFA]">
                        {progressEvent.progressPercent}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#DCE3ED] dark:bg-[#101B2D]">
                      <div
                        className="h-full bg-[#247BFA] transition-all duration-300"
                        style={{ width: `${progressEvent.progressPercent}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {progressEvent.detail}
                    </p>
                    <div className="grid grid-cols-4 gap-1.5 pt-1 sm:grid-cols-8">
                      {WORKFLOW_STAGES.map((st, idx) => {
                        const done = idx < activeStageIdx;
                        const active = idx === activeStageIdx;
                        return (
                          <div
                            key={st.id}
                            className={`rounded-lg border px-1.5 py-1 text-center font-mono text-[10px] ${
                              done
                                ? 'border-[#20B78A]/40 bg-[#20B78A]/10 text-[#158463] dark:text-[#20B78A]'
                                : active
                                  ? 'border-[#247BFA] bg-white font-semibold text-[#247BFA] dark:bg-[#101B2D]'
                                  : 'border-[#DCE3ED] text-[#6C7D96] dark:border-[#233552]'
                            }`}
                          >
                            {st.short}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-[#6C7D96]">Examples:</span>
                  {EXAMPLE_QUERIES.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => {
                        setQueryInput(ex);
                        handleRunUnifiedResearch(undefined, ex);
                      }}
                      className="rounded-lg border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1 text-left text-[11px] text-[#4B5B73] transition-colors hover:border-[#247BFA] hover:text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]"
                    >
                      {ex}
                    </button>
                  ))}
                </div>

                {researchError && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{researchError}</span>
                    </div>
                    {queryInput.trim().length >= 3 && (
                      <button
                        type="button"
                        onClick={() => void handleRunUnifiedResearch(undefined, queryInput)}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-800"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Retry</span>
                      </button>
                    )}
                  </div>
                )}
              </form>

              {!activeProject ? (
                <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
                  <div className="flex flex-col justify-between rounded-2xl border border-[#DCE3ED] bg-white p-6 lg:col-span-7 dark:border-[#233552] dark:bg-[#15233A]">
                    <div className="space-y-4">
                      <h1 className="font-display text-2xl font-bold tracking-tight text-[#101B2D] sm:text-3xl dark:text-[#F5F7FA]">
                        Integrated Pharmaceutical Intelligence & Evidence Synthesis
                      </h1>
                      <p className="text-sm leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        Apotheca Intelligence unifies real-time scientific database retrieval across PubMed, Europe PMC, Crossref, PubChem, ClinicalTrials.gov, OpenFDA, and DailyMed into one traceable academic workspace.
                      </p>

                      <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
                        {[
                          {
                            title: '01. Evidence Comparison & Integrity',
                            desc: 'Ranks RCTs & meta-analyses with PICO extraction, Crossref DOI checks, and confidence classifications.',
                            tab: 'evidence' as WorkspaceTab,
                          },
                          {
                            title: '02. 3D Structure & Knowledge Graph',
                            desc: 'Interactive Three.js 3D conformers from PubChem plus grounded drug-target-CYP-ADR networks.',
                            tab: 'structure' as WorkspaceTab,
                          },
                          {
                            title: '03. Clinical Pharmacology & Trials',
                            desc: 'Monographs, multi-drug comparisons, ClinicalTrials.gov v2 inspector, PK/PD curves & Toxicology.',
                            tab: 'trials' as WorkspaceTab,
                          },
                          {
                            title: '04. Academic Publishing & Studio',
                            desc: 'Critic-audited manuscripts with PDF, DOCX, Excel (.xlsx), Print, Share links & Lecture Study Packs.',
                            tab: 'reports' as WorkspaceTab,
                          },
                        ].map((card) => (
                          <button
                            key={card.title}
                            type="button"
                            onClick={() => navigate({ tab: card.tab })}
                            className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-left transition-colors hover:border-[#247BFA] hover:bg-white dark:border-[#233552] dark:bg-[#101B2D] dark:hover:border-[#247BFA]"
                          >
                            <div>
                              <div className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                                {card.title}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                                {card.desc}
                              </p>
                            </div>
                            <span className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#247BFA]">
                              <span>Open module</span>
                              <ChevronRight className="h-3 w-3" />
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-rows-2 gap-4 lg:col-span-5">
                    <div className="overflow-hidden rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
                      <img
                        src="/src/assets/images/pharma_crystallography_1796214046355.jpg"
                        alt="Pharmaceutical crystal lattice and microfluidic synthesis apparatus"
                        referrerPolicy="no-referrer"
                        className="h-48 w-full object-cover lg:h-full"
                      />
                    </div>
                    <div className="overflow-hidden rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
                      <img
                        src="/src/assets/images/laboratory_spectrometry_1796214047206.jpg"
                        alt="Analytical pharmacology chromatography laboratory bench"
                        referrerPolicy="no-referrer"
                        className="h-48 w-full object-cover lg:h-full"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* Unified Project Dossier */
                <>
                  {diffBanner && (
                    <div className="rounded-xl border border-[#247BFA]/30 bg-[#247BFA]/10 px-4 py-3 text-xs font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                      {diffBanner}
                    </div>
                  )}

                  {/* Project Header & Action Strip */}
                  <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="space-y-1.5">
                        <div className="font-mono text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                          {activeProject.drugClass} · {activeProject.disease} · Version{' '}
                          {activeProject.version}
                        </div>
                        <h1 className="font-display text-2xl font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                          {activeProject.title}
                        </h1>
                        <p className="max-w-3xl text-sm text-[#4B5B73] dark:text-[#AAB5C4]">
                          {activeProject.data.identifiedEntities.mechanismSummary}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleRefreshProject}
                          disabled={refreshingProject}
                          className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] disabled:opacity-50 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${refreshingProject ? 'animate-spin' : ''}`}
                          />
                          <span>
                            {refreshingProject ? 'Refreshing...' : 'Refresh & Verify'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleQuickMonitorFollow}
                          className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-xs font-semibold text-[#101B2D] hover:border-[#F5C84C] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                        >
                          <Bell className="h-3.5 w-3.5 text-[#F5C84C]" />
                          <span>Follow Updates</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigate({ tab: 'reports' })}
                          className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>Publish Report</span>
                        </button>
                      </div>
                    </div>

                    {/* Real Source Verification Telemetry Strip */}
                    <div className="mt-4 grid grid-cols-1 gap-2 border-t border-[#DCE3ED] pt-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#233552]">
                      {activeProject.data.sourcesStatus.map((st) => (
                        <div
                          key={st.source}
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                            {st.source}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
                            <span
                              className={
                                st.status === 'ok'
                                  ? 'text-[#158463] dark:text-[#20B78A]'
                                  : st.status === 'unavailable'
                                    ? 'text-amber-700 dark:text-[#F5C84C]'
                                    : 'text-rose-700 dark:text-rose-400'
                              }
                            >
                              {st.status.toUpperCase()}
                            </span>
                            <span className="text-[#6C7D96]">{st.count} records</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* AI Research Critic QA Disclosure Strip */}
                  {activeProject.data.criticAudit && (
                    <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          <ShieldCheck className="h-4 w-4 text-[#20B78A]" />
                          <span>
                            AI Research Critic QA Audit: {activeProject.data.criticAudit.qualityScore}/100 (
                            {activeProject.data.criticAudit.overallVerdict.toUpperCase()})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-[#6C7D96]">
                          Audited {new Date(activeProject.data.criticAudit.auditedAt).toLocaleString()}
                        </span>
                      </div>
                      {activeProject.data.criticAudit.unresolvedDisclosures.length > 0 && (
                        <ul className="mt-2 space-y-1 text-amber-800 dark:text-[#F5C84C]">
                          {activeProject.data.criticAudit.unresolvedDisclosures.map((d, i) => (
                            <li key={i}>• Disclosure: {d}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* Executive Synthesis + Regulatory & Clinical Trials Summary */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-7 dark:border-[#233552] dark:bg-[#15233A]">
                      <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        Executive Scientific Synthesis
                      </h2>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        {activeProject.data.executiveSummary}
                      </p>
                      <div className="mt-4 flex flex-wrap gap-4 border-t border-[#DCE3ED] pt-4 dark:border-[#233552]">
                        <button
                          type="button"
                          onClick={() => navigate({ tab: 'evidence' })}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#247BFA] hover:underline"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>
                            Inspect {activeProject.data.evidenceComparison.studies.length} Ranked Studies
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStructureSubTab('3d');
                            navigate({ tab: 'structure' });
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#247BFA] hover:underline"
                        >
                          <span>3D Structure & SAR</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStructureSubTab('graph');
                            navigate({ tab: 'structure' });
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#247BFA] hover:underline"
                        >
                          <GitFork className="h-3.5 w-3.5" />
                          <span>Drug Knowledge Graph</span>
                        </button>
                      </div>
                    </div>

                    {/* Regulatory & Clinical Trials Summary */}
                    <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-5 dark:border-[#233552] dark:bg-[#15233A]">
                      <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        Regulatory Status, Safety & Active Trials
                      </h2>

                      <div className="mt-3 space-y-3 text-xs">
                        {activeProject.data.regulatoryAndSafety.fdaLabelHighlights?.boxedWarning && (
                          <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                            <div className="font-semibold">FDA Boxed Warning</div>
                            <p className="mt-1 line-clamp-3 leading-relaxed">
                              {activeProject.data.regulatoryAndSafety.fdaLabelHighlights.boxedWarning}
                            </p>
                          </div>
                        )}

                        <div>
                          <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            FDA Approvals ({activeProject.data.regulatoryAndSafety.fdaApprovals.length}) · Recalls (
                            {activeProject.data.regulatoryAndSafety.fdaRecalls.length})
                          </div>
                          {activeProject.data.regulatoryAndSafety.fdaApprovals.slice(0, 2).map((app) => (
                            <div
                              key={app.applicationNumber}
                              className="mt-1 font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]"
                            >
                              {app.applicationNumber} · {app.brandNames.join(', ') || activeProject.medication} ·{' '}
                              {app.sponsorName} ({app.latestSubmissionDate})
                            </div>
                          ))}
                        </div>

                        <div className="border-t border-[#DCE3ED] pt-2.5 dark:border-[#233552]">
                          <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            Recent ClinicalTrials.gov Records (
                            {activeProject.data.regulatoryAndSafety.clinicalTrials.length})
                          </div>
                          <div className="mt-1.5 space-y-1.5">
                            {activeProject.data.regulatoryAndSafety.clinicalTrials
                              .slice(0, 3)
                              .map((tr) => (
                                <a
                                  key={tr.nctId}
                                  href={safeExternalHref(tr.url)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-start justify-between gap-2 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                                      {tr.title}
                                    </div>
                                    <div className="font-mono text-[10px] text-[#6C7D96]">
                                      {tr.nctId} · {tr.status} · {tr.phases.join(', ') || tr.studyType}
                                    </div>
                                  </div>
                                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-[#247BFA]" />
                                </a>
                              ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Grounded EMA/Guideline Updates */}
                  {activeProject.data.regulatoryAndSafety.recentGuidelinesAndEmaUpdates.length >
                    0 && (
                    <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                      <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        Recent Guidelines, EMA/FDA Updates & Discoveries
                      </h2>
                      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                        {activeProject.data.regulatoryAndSafety.recentGuidelinesAndEmaUpdates.map(
                          (u, idx) => (
                            <a
                              key={idx}
                              href={safeExternalHref(u.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 transition-colors hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                            >
                              <div>
                                <div className="font-mono text-[11px] text-[#6C7D96]">
                                  {u.source} · {u.date}
                                </div>
                                <div className="mt-1 text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                                  {u.title}
                                </div>
                                <p className="mt-1.5 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                                  {u.summary}
                                </p>
                              </div>
                              <div className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#247BFA]">
                                <span>Verify Source</span>
                                <ExternalLink className="h-3 w-3" />
                              </div>
                            </a>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'evidence' && (
            <EvidenceComparisonView
              comparison={standaloneComparison ?? activeProject?.data.evidenceComparison ?? null}
              activeTopic={activeProject?.query}
              projectId={activeProject?.id}
              snapshots={snapshots}
              modelMode={modelMode}
              authToken={authToken}
              onComparisonCreated={(res) => setStandaloneComparison(res)}
              onIntegrityUpdated={(integrity) => {
                if (activeProject) {
                  setActiveProject({
                    ...activeProject,
                    data: {
                      ...activeProject.data,
                      evidenceComparison: {
                        ...activeProject.data.evidenceComparison,
                        citationIntegrity: integrity,
                      },
                    },
                  });
                }
              }}
            />
          )}

          {activeTab === 'structure' && (
            <div className="space-y-4 animate-apotheca-enter">
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#DCE3ED] bg-white p-2 dark:border-[#233552] dark:bg-[#15233A]">
                <button
                  type="button"
                  onClick={() => setStructureSubTab('3d')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                    structureSubTab === '3d'
                      ? 'bg-[#247BFA] text-white'
                      : 'text-[#4B5B73] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>3D Molecular Structure & SAR Chemistry</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStructureSubTab('graph')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                    structureSubTab === 'graph'
                      ? 'bg-[#247BFA] text-white'
                      : 'text-[#4B5B73] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]'
                  }`}
                >
                  <GitFork className="h-3.5 w-3.5" />
                  <span>Interactive Drug Knowledge Graph</span>
                </button>
              </div>

              {structureSubTab === '3d' ? (
                <DrugStructureView
                  structure={standaloneStructure ?? activeProject?.data.drugStructure ?? null}
                  modelMode={modelMode}
                  authToken={authToken}
                  onStructureLoaded={(st) => setStandaloneStructure(st)}
                  onSnapshotCaptured={(dataUrl) => setMoleculeSnapshotDataUrl(dataUrl)}
                />
              ) : (
                <KnowledgeGraphView
                  project={activeProject}
                  authToken={authToken}
                  modelMode={modelMode}
                  onGraphUpdated={(graph) => {
                    if (activeProject) {
                      setActiveProject({
                        ...activeProject,
                        data: { ...activeProject.data, knowledgeGraph: graph },
                      });
                    }
                  }}
                />
              )}
            </div>
          )}

          {(activeTab === 'trials' || activeTab === 'clinical') && (
            <ClinicalModulesView
              defaultDrugName={
                activeProject?.medication && activeProject.medication.toLowerCase() !== 'none'
                  ? activeProject.medication
                  : undefined
              }
              initialSubTab={activeTab === 'trials' ? 'trials' : 'monograph'}
              modelMode={modelMode}
              authToken={authToken}
            />
          )}

          {activeTab === 'academic' && (
            <AcademicModeView modelMode={modelMode} authToken={authToken} />
          )}

          {activeTab === 'monitoring' && (
            <MonitoringDashboardView
              monitors={monitors}
              alerts={alerts}
              runs={monitorRuns}
              authToken={authToken}
              defaultTopic={activeProject?.medication}
              onRefreshData={loadMonitoringData}
              onResearchTopic={(topic) => {
                setQueryInput(topic);
                handleRunUnifiedResearch(undefined, topic);
              }}
            />
          )}

          {activeTab === 'reports' && (
            <ReportGeneratorView
              project={activeProject}
              reports={reports}
              moleculeSnapshotDataUrl={moleculeSnapshotDataUrl}
              modelMode={modelMode}
              authToken={authToken}
              preferences={preferences}
              initialSelectedReportId={selectedReportId}
              onReportGenerated={(rep) => {
                setReports((prev) => [rep, ...prev.filter((r) => r.id !== rep.id)]);
                setSelectedReportId(rep.id);
                if (auth.currentUser?.emailVerified) {
                  void syncReportToFirestore(rep).catch((err) =>
                    reportClientError('Firestore.syncReport', err)
                  );
                }
                void loadConnectNotifications();
              }}
              onOpenHumanizer={handleOpenHumanizerWithText}
            />
          )}

          {activeTab === 'connect' && (
            <ConnectView
              subTab={connectSubTab}
              onSubTabChange={setConnectSubTab}
              currentUser={currentUser}
              authToken={authToken}
              isOnline={isOnline}
              wsConnected={wsConnected}
              notifications={connectNotifications}
              dismissedNotifications={dismissedConnectNotifications}
              notificationsLoading={connectNotificationsLoading}
              conversations={connectConversations}
              selectedConversationId={selectedConversationId}
              typingByConversation={typingByConversation}
              onlineUserIds={onlineUserIds}
              outboxQueue={outboxQueue}
              incomingMessageEvent={incomingMessageEvent}
              messageMutationEvent={messageMutationEvent}
              notificationPrefs={connectNotifPrefs}
              messagingPrefs={connectMsgPrefs}
              pushStatus={connectPushStatus}
              pushDevices={connectPushDevices}
              onRefreshNotifications={loadConnectNotifications}
              onMarkNotificationRead={async (id) => {
                await markNotificationRead(authToken, id);
                void loadConnectNotifications();
              }}
              onMarkNotificationUnread={async (id) => {
                await markNotificationUnread(authToken, id);
                void loadConnectNotifications();
              }}
              onMarkAllNotificationsRead={async () => {
                await markAllNotificationsReadApi(authToken);
                void loadConnectNotifications();
              }}
              onDismissNotification={async (id, permanent) => {
                await dismissNotification(authToken, id, permanent);
                void loadConnectNotifications();
              }}
              onRestoreNotification={async (id) => {
                await restoreNotification(authToken, id);
                void loadConnectNotifications();
              }}
              onClearReadNotifications={async () => {
                await clearReadNotificationsApi(authToken);
                void loadConnectNotifications();
              }}
              onRunAiOrganizeNotifications={async () => {
                if (!authToken) return null;
                const res = await runConnectAiAssistApi(authToken, {
                  action: 'organize_notifications',
                });
                return res.result;
              }}
              onSavePreferences={async (payload) => {
                if (!authToken) return;
                const res = await saveConnectPreferencesApi(authToken, payload);
                setConnectNotifPrefs(res.notificationPrefs);
                setConnectMsgPrefs(res.messagingPrefs);
                void loadConnectNotifications();
              }}
              onRegisterBrowserDevice={async () => {
                if (!authToken) return;
                const devToken = `web_${currentUser?.id || 'u'}_${navigator.userAgent.slice(0, 32)}`;
                const res = await registerPushDeviceApi(authToken, {
                  platform: window.matchMedia('(display-mode: standalone)').matches
                    ? 'android_pwa'
                    : 'web',
                  deviceLabel: navigator.platform || 'Web Browser',
                  pushToken: devToken,
                });
                setConnectPushStatus(res.pushStatus);
                setConnectPushDevices((prev) => [
                  res.device,
                  ...prev.filter((d) => d.id !== res.device.id),
                ]);
              }}
              onRemoveDevice={async (deviceId) => {
                if (!authToken) return;
                const res = await deletePushDeviceApi(authToken, deviceId);
                setConnectPushStatus(res.pushStatus);
                setConnectPushDevices((prev) => prev.filter((d) => d.id !== deviceId));
              }}
              onSelectConversation={setSelectedConversationId}
              onConversationsRefresh={loadConnectConversations}
              onEnqueueOutbox={(item) => {
                if (!currentUser) return;
                setOutboxQueue((prev) => {
                  const next = [...prev, item];
                  saveMessageOutbox(currentUser.id, next);
                  return next;
                });
              }}
              onRetryOutboxItem={async (clientTempId) => {
                if (!authToken || !currentUser) return;
                const item = outboxQueue.find((q) => q.clientTempId === clientTempId);
                if (!item) return;
                try {
                  await sendConnectMessageApi(authToken, item.conversationId, {
                    body: item.body,
                    clientTempId: item.clientTempId,
                    replyToMessageId: item.replyToMessageId,
                    attachments: item.attachments,
                  });
                  setOutboxQueue((prev) => {
                    const next = prev.filter((x) => x.clientTempId !== clientTempId);
                    saveMessageOutbox(currentUser.id, next);
                    return next;
                  });
                  void loadConnectConversations();
                } catch (err) {
                  setOutboxQueue((prev) => {
                    const next = prev.map((x) =>
                      x.clientTempId === clientTempId
                        ? {
                            ...x,
                            status: 'failed' as const,
                            errorMessage: err instanceof Error ? err.message : 'Retry failed',
                          }
                        : x
                    );
                    saveMessageOutbox(currentUser.id, next);
                    return next;
                  });
                }
              }}
              onRemoveOutboxItem={(clientTempId) => {
                if (!currentUser) return;
                setOutboxQueue((prev) => {
                  const next = prev.filter((x) => x.clientTempId !== clientTempId);
                  saveMessageOutbox(currentUser.id, next);
                  return next;
                });
              }}
              onSendTyping={(conversationId, isTyping) => {
                wsManagerRef.current?.sendTyping(conversationId, isTyping);
              }}
              onOpenDeepLink={handleConnectDeepLink}
              onRequireSignIn={() => setAuthModalOpen(true)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsAboutView
              user={currentUser}
              preferences={preferences}
              token={authToken}
              darkMode={darkMode}
              developerAttribution={developerAttribution}
              initialSection={settingsSection}
              onUpdateDeveloperAttribution={handleUpdateDeveloperAttribution}
              onToggleDarkMode={setDarkMode}
              onOpenDiagnostics={() => setDiagnosticsOpen(true)}
              onRequireSignIn={() => setAuthModalOpen(true)}
              onRefreshMonitoringData={() => {
                void loadMonitoringData();
              }}
              onAuthSuccess={(token, user, prefs) => {
                didAutoSelectRef.current = false;
                setActiveProject(null);
                setSelectedReportId(null);
                setAuthToken(token || null);
                setCurrentUser(user);
                setPreferences(prefs);
                setModelMode(prefs.defaultModelMode);
                setDarkMode(prefs.darkMode);
                setActiveMode(prefs.defaultMode);
              }}
              onLogout={async () => {
                if (authToken) {
                  await fetch('/api/auth/logout', {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${authToken}` },
                  }).catch((err) => reportClientError('App.onLogout', err));
                }
                if (auth.currentUser) {
                  await signOut(auth).catch((err) => reportClientError('App.firebaseSignOut', err));
                }
                didAutoSelectRef.current = false;
                setActiveProject(null);
                setSelectedReportId(null);
                setAuthToken(null);
                setCurrentUser(null);
              }}
              onPreferencesUpdated={(prefs) => {
                setPreferences(prefs);
                setModelMode(prefs.defaultModelMode);
                setDarkMode(prefs.darkMode);
              }}
            />
          )}
        </main>
      </div>

      {/* Mobile / Android Bottom Dock: 4-Tab Navigation + Dedicated Reserved Netlify Badge Area */}
      <div className="no-print fixed bottom-0 left-0 right-0 z-40 border-t border-[#DCE5F2] bg-white/95 backdrop-blur-md lg:hidden dark:border-[#233552] dark:bg-[#15233A]/95">
        <nav aria-label="Mobile Navigation" className="mobile-bottom-nav-row grid grid-cols-4 items-stretch">
          {(
            [
              { id: 'dashboard', label: 'Home', icon: LayoutGrid },
              { id: 'research', label: 'Research', icon: Compass },
              { id: 'connect', label: 'Connect', icon: MessageSquareText },
              { id: 'reports', label: 'Reports', icon: BarChart2 },
            ] as Array<{ id: WorkspaceTab; label: string; icon: typeof LayoutGrid }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active =
              activeTab === tab.id ||
              (tab.id === 'research' &&
                [
                  'disease',
                  'discovery',
                  'structure',
                  'trials',
                  'clinical',
                  'evidence',
                  'humanizer',
                  'academic',
                ].includes(activeTab));
            const connectBadge =
              tab.id === 'connect'
                ? unreadConnectMessagesCount + unreadConnectNotificationsCount
                : 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigate({ tab: tab.id, mobileNavOpen: false })}
                className={`relative flex min-h-[44px] flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#247BFA]' : 'text-[#3E4C63] dark:text-[#AAB5C4]'
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon className="h-[22px] w-[22px] stroke-[1.85]" />
                  {connectBadge > 0 && (
                    <span
                      className={`absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold leading-none tabular-nums ${
                        unreadConnectMessagesCount > 0
                          ? 'bg-[#EF4444] text-white'
                          : 'bg-[#39C6E8] text-[#101B2D]'
                      }`}
                    >
                      {connectBadge > 99 ? '99+' : connectBadge}
                    </span>
                  )}
                </span>
                <span className="leading-none">{tab.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 h-[2.5px] w-14 rounded-t-full bg-[#247BFA]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Dedicated Reserved Area Beneath Bottom Navigation for Netlify Badge & Android System Navigation */}
        <div
          aria-hidden="true"
          className="netlify-badge-reserve pointer-events-none w-full border-t border-[#EEF2F7] bg-[#F8FAFD] dark:border-[#1E2E4A] dark:bg-[#0F1B2E]"
        />
      </div>

      {/* Mobile Bottom Sheet Navigation Drawer */}
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end bg-[#101B2D]/60 backdrop-blur-sm lg:hidden"
          onClick={() => handleGoBack()}
        >
          <div
            className="max-h-[82vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#DCE3ED] bg-white p-5 pb-8 dark:border-[#233552] dark:bg-[#15233A]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[#DCE3ED] dark:bg-[#233552]" />
            <div className="mb-3 flex items-center justify-between">
              <span className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                All Apotheca Intelligence Modules
              </span>
              <button
                type="button"
                onClick={() => handleGoBack()}
                aria-label="Close menu"
                className="rounded-lg p-1.5 text-[#4B5B73] dark:text-[#AAB5C4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                ...PRIMARY_NAV_ITEMS,
                { id: 'evidence' as WorkspaceTab, label: 'Evidence Matrix', icon: BookOpen },
                { id: 'academic' as WorkspaceTab, label: 'Academic Mode', icon: GraduationCap },
                { id: 'monitoring' as WorkspaceTab, label: 'Monitoring', icon: Bell },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate({ tab: item.id, mobileNavOpen: false })}
                    className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-semibold ${
                      active
                        ? 'border-[#247BFA] bg-[#247BFA] text-white'
                        : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setSettingsSection('updates');
                  navigate({ tab: 'settings', mobileNavOpen: false });
                }}
                className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-semibold ${
                  activeTab === 'settings' && settingsSection === 'updates'
                    ? 'border-[#247BFA] bg-[#247BFA] text-white'
                    : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
                }`}
              >
                <RefreshCw className="h-4 w-4 shrink-0 text-[#20B78A]" />
                <span className="truncate">Update Center</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-intrusive Offline Banner */}
      {!isOnline && (
        <div className="no-print fixed bottom-28 left-4 z-40 flex items-center gap-2 rounded-xl border border-[#F5C84C]/50 bg-[#101B2D] px-3.5 py-2 text-xs font-medium text-[#F5C84C] shadow-lg lg:bottom-16">
          <WifiOff className="h-3.5 w-3.5" />
          <span>Offline Mode · Cached assets active</span>
        </div>
      )}

      {/* Quick Slide-Over Pharmacology Assistant Chat Drawer (when not on dedicated AI Assistant tab) */}
      {activeTab !== 'assistant' && (
        <PharmacologyChatDrawer
          open={chatOpen}
          variant="drawer"
          onClose={() => {
            if (navDepthRef.current > 0) {
              window.history.back();
            } else {
              navigate({ chatOpen: false }, { replace: true });
            }
          }}
          projectId={activeProject?.id ?? null}
          projectTitle={activeProject?.title}
          authToken={authToken}
          modelMode={modelMode}
        />
      )}

      {/* Quick Researcher Account & Preferences Modal */}
      <AuthModal
        open={authModalOpen}
        user={currentUser}
        preferences={preferences}
        token={authToken}
        onClose={() => setAuthModalOpen(false)}
        onOpenDiagnostics={() => {
          setAuthModalOpen(false);
          setDiagnosticsOpen(true);
        }}
        onAuthSuccess={(token, user, prefs) => {
          didAutoSelectRef.current = false;
          setActiveProject(null);
          setSelectedReportId(null);
          setAuthToken(token || null);
          setCurrentUser(user);
          setPreferences(prefs);
          setModelMode(prefs.defaultModelMode);
          setDarkMode(prefs.darkMode);
          setActiveMode(prefs.defaultMode);
          setAuthModalOpen(false);
        }}
        onLogout={async () => {
          if (authToken) {
            await fetch('/api/auth/logout', {
              method: 'POST',
              headers: { Authorization: `Bearer ${authToken}` },
            }).catch((err) => reportClientError('App.onLogout', err));
          }
          if (auth.currentUser) {
            await signOut(auth).catch((err) => reportClientError('App.firebaseSignOut', err));
          }
          didAutoSelectRef.current = false;
          setActiveProject(null);
          setSelectedReportId(null);
          setAuthToken(null);
          setCurrentUser(null);
          setAuthModalOpen(false);
        }}
        onPreferencesUpdated={(prefs) => {
          setPreferences(prefs);
          setModelMode(prefs.defaultModelMode);
          setDarkMode(prefs.darkMode);
          setAuthModalOpen(false);
        }}
      />

      {/* Developer Diagnostics & Live Telemetry Modal */}
      <DiagnosticsModal open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
    </div>
  );
}
