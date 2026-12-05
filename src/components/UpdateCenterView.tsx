import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FlaskConical,
  History,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AiConfigVersionRecord,
  AiMaintenanceAnalysisResult,
  MonitorFrequency,
  MonitorTargetType,
  UpdateCenterOverview,
  UpdateEngineId,
  UpdateNotificationPreferences,
  UpdateScheduleFrequency,
} from '../types/apotheca.ts';
import { APP_VERSION } from '../utils/appVersion.ts';
import {
  applyAppUpdateNow,
  checkForAppUpdatesNow,
  useAppAutoUpdate,
} from '../utils/pwa.ts';
import { safeExternalHref } from '../utils/safeUrl.ts';
import {
  activateAiConfigApi,
  activateWaitingServiceWorker,
  applyPendingUpdateApi,
  approvePendingUpdateApi,
  checkClientServiceWorkerAndAndroidBridge,
  createCheckpointApi,
  fetchUpdateCenterOverview,
  followScientificTargetApi,
  proposeAiConfigApi,
  rejectPendingUpdateApi,
  rollbackCheckpointApi,
  runAiMaintenanceAssistantApi,
  runAllUpdateChecksApi,
  runSingleEngineCheckApi,
  saveUpdateNotificationPrefsApi,
  updateEngineConfigApi,
  type ClientSwStatus,
} from '../utils/updateClient.ts';
import { ResearchCard } from './ui/ApothecaUI.tsx';

type UpdateCenterSubTab = 'overview' | 'app' | 'ai' | 'scientific' | 'audit';

interface UpdateCenterViewProps {
  token: string | null;
  onRequireSignIn: () => void;
  onRefreshMonitoringData?: () => void;
}

export function UpdateCenterView({
  token,
  onRequireSignIn,
  onRefreshMonitoringData,
}: UpdateCenterViewProps) {
  const [subTab, setSubTab] = useState<UpdateCenterSubTab>('overview');
  const [overview, setOverview] = useState<UpdateCenterOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const autoUpdate = useAppAutoUpdate();
  const [swStatus, setSwStatus] = useState<ClientSwStatus | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<AiMaintenanceAnalysisResult | null>(null);
  const [assistantQuestion, setAssistantQuestion] = useState('');

  // Engine 2 candidate config form
  const [cfgModule, setCfgModule] =
    useState<AiConfigVersionRecord['moduleId']>('platform_default');
  const [cfgVersionLabel, setCfgVersionLabel] = useState('v2.5.1-tuned');
  const [cfgPrimaryModel, setCfgPrimaryModel] = useState('gemini-3.1-flash-lite');
  const [cfgFallbackModel, setCfgFallbackModel] = useState('gemini-4-hydrogen');
  const [cfgSummary, setCfgSummary] = useState(
    'Verified clinical citation grounding with fast fallback.'
  );

  // Engine 3 follow target form
  const [followName, setFollowName] = useState('');
  const [followType, setFollowType] = useState<MonitorTargetType>('medication');
  const [followFreq, setFollowFreq] = useState<MonitorFrequency>('weekly');

  // Checkpoint form & Notification prefs draft
  const [checkpointLabel, setCheckpointLabel] = useState('');
  const [notifDraft, setNotifDraft] = useState<UpdateNotificationPreferences | null>(null);

  const loadOverview = useCallback(
    async (force = false) => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchUpdateCenterOverview(token, force);
        setOverview(data);
        setNotifDraft(data.notificationPrefs);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Update Center.');
      } finally {
        setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void loadOverview(false);
    void checkClientServiceWorkerAndAndroidBridge().then(setSwStatus);
  }, [loadOverview]);

  const requireSignedInToken = (): string | null => {
    if (!token) {
      setError('Sign in to your researcher account to run, approve, configure, or roll back updates.');
      onRequireSignIn();
      return null;
    }
    return token;
  };

  const handleGlobalCheck = async (testLiveAi = false) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction('global_check');
    setError(null);
    setNotice(null);
    try {
      const res = await runAllUpdateChecksApi(t, { force: true, testLiveAi });
      setOverview(res.overview);
      setNotifDraft(res.overview.notificationPrefs);
      void checkForAppUpdatesNow(true);
      void checkClientServiceWorkerAndAndroidBridge().then(setSwStatus);
      setNotice('All three autonomous update engines completed an isolated verification cycle.');
      onRefreshMonitoringData?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Global update check failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEngineCheck = async (engine: UpdateEngineId, testLiveAi = false) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`check_${engine}`);
    setError(null);
    setNotice(null);
    try {
      const res = await runSingleEngineCheckApi(t, engine, { force: true, testLiveAi });
      setOverview(res.overview);
      setNotice(`Completed verification check for ${engine.toUpperCase()} Update Engine.`);
      if (engine === 'app') {
        void checkForAppUpdatesNow(true);
        void checkClientServiceWorkerAndAndroidBridge().then(setSwStatus);
      }
      if (engine === 'scientific') onRefreshMonitoringData?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Check failed for ${engine} engine.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleEngineConfigPatch = async (
    engine: UpdateEngineId,
    patch: { enabled?: boolean; pausedNonCritical?: boolean; frequency?: UpdateScheduleFrequency }
  ) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`cfg_${engine}`);
    setError(null);
    try {
      await updateEngineConfigApi(t, engine, patch);
      await loadOverview(false);
      setNotice(`Updated schedule & policy for ${engine.toUpperCase()} engine.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update engine configuration.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprovePending = async (id: string) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`approve_${id}`);
    setError(null);
    try {
      await approvePendingUpdateApi(t, id);
      await loadOverview(false);
      setNotice('Update approved and ready for validated deployment.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectPending = async (id: string) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`reject_${id}`);
    setError(null);
    try {
      await rejectPendingUpdateApi(t, id);
      await loadOverview(false);
      setNotice('Pending update rejected and logged to audit history.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyPending = async (id: string) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`apply_${id}`);
    setError(null);
    try {
      const res = await applyPendingUpdateApi(t, id);
      await loadOverview(false);
      setNotice(`Update applied cleanly with pre-update backup checkpoint ${res.checkpointId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply update.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleProposeAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction('propose_ai');
    setError(null);
    try {
      const res = await proposeAiConfigApi(t, {
        moduleId: cfgModule,
        versionLabel: cfgVersionLabel,
        primaryModel: cfgPrimaryModel,
        fallbackModel: cfgFallbackModel,
        promptSummary: cfgSummary,
      });
      await loadOverview(false);
      if (res.config.validationPassed) {
        setNotice(`Candidate config ${res.config.versionLabel} passed validation and is ready to activate.`);
      } else {
        setError(`Validation rejected candidate config: ${res.config.validationReport}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to validate AI configuration.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivateAiConfig = async (configId: string) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`act_ai_${configId}`);
    setError(null);
    try {
      const res = await activateAiConfigApi(t, configId);
      await loadOverview(false);
      setNotice(`Activated AI config ${res.config.versionLabel} (${res.config.primaryModel}) with safety checkpoint.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFollowTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followName.trim()) {
      setError('Enter a drug, disease, compound, trial, or topic to follow.');
      return;
    }
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction('follow_sci');
    setError(null);
    try {
      const res = await followScientificTargetApi(t, {
        targetName: followName.trim(),
        targetType: followType,
        frequency: followFreq,
      });
      setFollowName('');
      await loadOverview(false);
      onRefreshMonitoringData?.();
      setNotice(`Now following "${followName.trim()}" (${res.newAlertsCount} baseline records indexed).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to follow scientific target.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction('create_cp');
    setError(null);
    try {
      const res = await createCheckpointApi(
        t,
        checkpointLabel.trim() || `Manual Checkpoint (${new Date().toLocaleTimeString()})`
      );
      setCheckpointLabel('');
      await loadOverview(false);
      setNotice(`Verified SQLite backup ${res.checkpoint.backupFileName} created (${res.checkpoint.sha256.slice(0, 10)}...).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create checkpoint.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollbackCheckpoint = async (id: string) => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction(`rb_${id}`);
    setError(null);
    try {
      const res = await rollbackCheckpointApi(t, id);
      await loadOverview(false);
      setNotice(`Workspace rolled back to checkpoint "${res.restoredCheckpoint.label}" safely.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveNotifPrefs = async () => {
    if (!notifDraft) return;
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction('save_notif');
    setError(null);
    try {
      const res = await saveUpdateNotificationPrefsApi(t, notifDraft);
      setNotifDraft(res.preferences);
      setNotice('Update Center & Connect notification preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save notification preferences.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunAiAssistant = async () => {
    const t = requireSignedInToken();
    if (!t) return;
    setBusyAction('ai_assistant');
    setError(null);
    try {
      const res = await runAiMaintenanceAssistantApi(t, {
        focusEngine: 'all',
        question: assistantQuestion.trim() || undefined,
      });
      setAiAnalysis(res.analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Maintenance Assistant failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const pendingActive = (overview?.pendingUpdates ?? []).filter(
    (p) => p.status === 'pending' || p.status === 'validated'
  );

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="rounded-2xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold tracking-[0.18em] text-[#39C6E8]">
              <span>APOTHECA INTELLIGENCE UPDATE CENTER</span>
              <span className="font-mono text-[#AAB5C4]">v{APP_VERSION}</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold sm:text-xl">
              Three Independent Update Engines · One Governed Platform
            </h2>
            <p className="mt-1 text-xs text-[#AAB5C4]">
              Isolated execution for Application & Security, Gemini AI Configurations, and Verified Scientific Knowledge with pre-update checkpoints and permanent audit logs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!token && (
              <button
                type="button"
                onClick={onRequireSignIn}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#F5C84C]/60 bg-[#15233A] px-3.5 py-2 text-xs font-semibold text-[#F5C84C] hover:bg-[#1B2C47]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Sign In to Manage</span>
              </button>
            )}
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleGlobalCheck(false)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${busyAction === 'global_check' ? 'animate-spin' : ''}`}
              />
              <span>{busyAction === 'global_check' ? 'Checking All...' : 'Check All Updates'}</span>
            </button>
          </div>
        </div>

        {/* Sub-navigation bar */}
        <div className="mt-5 flex flex-wrap gap-1.5 border-t border-[#233552] pt-4">
          {(
            [
              { id: 'overview', label: 'Overview', icon: Activity },
              { id: 'app', label: 'Engine 1: App & Deps', icon: Server },
              { id: 'ai', label: 'Engine 2: AI Models', icon: Cpu },
              { id: 'scientific', label: 'Engine 3: Scientific', icon: FlaskConical },
              { id: 'audit', label: 'Maintenance AI & Backups', icon: Wrench },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#247BFA] text-white'
                    : 'bg-[#15233A] text-[#AAB5C4] hover:bg-[#1B2C47] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-[#20B78A]/40 bg-[#20B78A]/10 px-4 py-3 text-xs text-[#105E47] dark:text-[#20B78A]">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {loading && !overview ? (
        <ResearchCard>
          <div className="py-12 text-center text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
            Loading Update Center telemetry across all three engines...
          </div>
        </ResearchCard>
      ) : overview ? (
        <>
          {/* ================= OVERVIEW TAB ================= */}
          {subTab === 'overview' && (
            <div className="space-y-6">
              {/* Summary Metrics Strip */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="text-[11px] font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                    Platform Health
                  </div>
                  <div className="mt-1 font-display text-base font-bold capitalize text-[#101B2D] dark:text-[#F5F7FA]">
                    {overview.overallStatus.replace(/_/g, ' ')}
                  </div>
                  <div className="mt-1 font-mono text-[11px] tabular-nums text-[#20B78A]">
                    App v{overview.appStatus.installedVersion}
                    {autoUpdate.updateReadyToReload ? ' · New build ready' : ' · Auto-Update Active'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="text-[11px] font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                    Pending Approvals & Patches
                  </div>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                    {pendingActive.length}
                  </div>
                  <div className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    {pendingActive.filter((p) => p.requiresApproval && p.approvalStatus === 'pending_approval').length} awaiting sign-off
                  </div>
                </div>

                <div className="rounded-xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="text-[11px] font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                    AI Modules & Safety
                  </div>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                    {overview.aiStatus.modules.length} Active
                  </div>
                  <div className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    {overview.aiStatus.deprecatedModelsDetected.length} deprecated flagged
                  </div>
                </div>

                <div className="rounded-xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="text-[11px] font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                    Scientific Feeds & Retractions
                  </div>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                    {overview.scientificStatus.monitorsCount} Follows
                  </div>
                  <div className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    {overview.scientificStatus.retractionAlertsCount} retraction/correction alert(s)
                  </div>
                </div>
              </div>

              {/* Three Independent Engine Control Cards */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {overview.engines.map((eng) => {
                  const isBusy = busyAction === `check_${eng.engine}` || busyAction === `cfg_${eng.engine}`;
                  return (
                    <div
                      key={eng.engine}
                      className="flex flex-col justify-between rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#247BFA]">
                              Engine · {eng.engine}
                            </div>
                            <h3 className="mt-0.5 font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                              {eng.name}
                            </h3>
                          </div>
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                              eng.lastStatus === 'ok'
                                ? 'bg-[#20B78A]/15 text-[#138563] dark:text-[#20B78A]'
                                : eng.lastStatus === 'error'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                  : 'bg-[#247BFA]/10 text-[#247BFA]'
                            }`}
                          >
                            {eng.lastStatus.replace(/_/g, ' ')}
                          </span>
                        </div>

                        <p className="mt-2 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                          {eng.description}
                        </p>

                        <div className="mt-3 space-y-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 font-mono text-[11px] tabular-nums dark:border-[#233552] dark:bg-[#101B2D]">
                          <div className="flex justify-between">
                            <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Last Check:</span>
                            <span className="text-[#101B2D] dark:text-[#F5F7FA]">
                              {eng.lastCheckedAt
                                ? new Date(eng.lastCheckedAt).toLocaleString()
                                : 'Never'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Schedule:</span>
                            <span className="text-[#101B2D] dark:text-[#F5F7FA]">
                              {eng.pausedNonCritical ? 'Paused (Non-Critical)' : eng.frequency}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-2 pt-3">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleEngineCheck(eng.engine, false)}
                          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                          <span>Check Now</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleEngineConfigPatch(eng.engine, {
                              pausedNonCritical: !eng.pausedNonCritical,
                            })
                          }
                          title={
                            eng.pausedNonCritical
                              ? 'Resume non-critical updates'
                              : 'Pause non-critical updates (critical security remains active)'
                          }
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                        >
                          {eng.pausedNonCritical ? (
                            <Play className="h-3.5 w-3.5 text-[#20B78A]" />
                          ) : (
                            <Pause className="h-3.5 w-3.5 text-[#F5C84C]" />
                          )}
                          <span>{eng.pausedNonCritical ? 'Resume' : 'Pause'}</span>
                        </button>

                        <select
                          aria-label={`${eng.name} schedule frequency`}
                          value={eng.frequency}
                          onChange={(e) =>
                            handleEngineConfigPatch(eng.engine, {
                              frequency: e.target.value as UpdateScheduleFrequency,
                            })
                          }
                          className="min-h-[36px] rounded-xl border border-[#DCE3ED] bg-white px-2 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                        >
                          <option value="hourly">Hourly</option>
                          <option value="daily">Daily</option>
                          <option value="weekly">Weekly</option>
                          <option value="manual">Manual</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pending Update Queue (Approval Gate + Safe Apply) */}
              <ResearchCard
                title="Pending Updates & Approval Queue"
                subtitle="Safe patches validate automatically with SQLite checkpoints; high-risk or breaking upgrades require explicit approval."
              >
                {pendingActive.length === 0 ? (
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-5 text-center text-xs text-[#4B5B73] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]">
                    No pending updates queued. Click &ldquo;Check All Updates&rdquo; to inspect dependencies, AI routing, and scientific feeds.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingActive.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold uppercase">
                              <span className="text-[#247BFA]">{item.engine} engine</span>
                              <span
                                className={
                                  item.riskLevel === 'high'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : item.riskLevel === 'moderate'
                                      ? 'text-amber-600 dark:text-[#F5C84C]'
                                      : 'text-[#20B78A]'
                                }
                              >
                                Risk: {item.riskLevel}
                              </span>
                              <span className="text-[#4B5B73] dark:text-[#AAB5C4]">
                                {item.previousVersion} → {item.targetVersion}
                              </span>
                            </div>
                            <h4 className="mt-1 text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                              {item.title}
                            </h4>
                            <p className="mt-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                              {item.summary}
                            </p>
                            {item.validationSummary && (
                              <p className="mt-1 text-[11px] font-medium text-[#20B78A]">
                                {item.validationSummary}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            {item.requiresApproval && item.approvalStatus === 'pending_approval' && (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => handleApprovePending(item.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#20B78A] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Approve</span>
                              </button>
                            )}
                            {(!item.requiresApproval || item.approvalStatus === 'approved') && (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => handleApplyPending(item.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE]"
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" />
                                <span>Apply Safely</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => handleRejectPending(item.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 text-xs font-semibold text-[#4B5B73] hover:text-rose-600 dark:border-[#233552] dark:bg-[#15233A] dark:text-[#AAB5C4]"
                            >
                              <X className="h-3.5 w-3.5" />
                              <span>Dismiss</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </ResearchCard>
            </div>
          )}

          {/* ================= ENGINE 1: APP & DEPENDENCIES ================= */}
          {subTab === 'app' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <ResearchCard
                  title="Runtime Version, Channels & Integrity"
                  action={
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleEngineCheck('app')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Audit App & Deps</span>
                    </button>
                  }
                >
                  <div className="space-y-2.5 text-xs">
                    <div className="flex justify-between border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                      <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Installed Version</span>
                      <span className="font-mono font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                        v{overview.appStatus.installedVersion}
                      </span>
                    </div>
                    <div className="flex justify-between border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                      <span className="text-[#4B5B73] dark:text-[#AAB5C4]">SQLite Schema Integrity</span>
                      <span
                        className={`font-semibold ${
                          overview.appStatus.schemaIntegrityOk
                            ? 'text-[#20B78A]'
                            : 'text-rose-600'
                        }`}
                      >
                        {overview.appStatus.schemaIntegrityOk
                          ? `Verified (v${overview.appStatus.schemaVersion})`
                          : 'Attention Needed'}
                      </span>
                    </div>
                    <div className="flex justify-between border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                      <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Release Channel</span>
                      <span className="text-right text-[#101B2D] dark:text-[#F5F7FA]">
                        {overview.appStatus.releaseCheckNote}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Android / PWA Readiness</span>
                      <span className="text-right text-[#101B2D] dark:text-[#F5F7FA]">
                        {overview.appStatus.platforms.androidPlayUpdateNote}
                      </span>
                    </div>

                    <div className="flex justify-between border-t border-[#DCE3ED] pt-2 dark:border-[#233552]">
                      <span className="text-[#4B5B73] dark:text-[#AAB5C4]">Web Auto-Updater</span>
                      <span className="text-right font-mono text-[11px] text-[#101B2D] dark:text-[#F5F7FA]">
                        {autoUpdate.checking
                          ? 'Checking...'
                          : autoUpdate.updateReadyToReload
                            ? 'Update ready to apply'
                            : `Up to date${autoUpdate.latestBuildId ? ` · ${autoUpdate.latestBuildId.slice(0, 12)}` : ''}`}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        disabled={autoUpdate.checking}
                        onClick={() => {
                          void checkForAppUpdatesNow(true);
                          void checkClientServiceWorkerAndAndroidBridge().then(setSwStatus);
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] disabled:opacity-50 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${autoUpdate.checking ? 'animate-spin' : ''}`} />
                        <span>Check Web Build</span>
                      </button>

                      {(swStatus?.updateWaiting || autoUpdate.updateReadyToReload) && (
                        <button
                          type="button"
                          onClick={() => {
                            void activateWaitingServiceWorker();
                            void applyAppUpdateNow();
                          }}
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#20B78A] px-4 py-1.5 text-xs font-semibold text-white"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>New Web App Build Ready — Reload Now</span>
                        </button>
                      )}
                    </div>
                  </div>
                </ResearchCard>

                <ResearchCard title="Detected Diagnostics & Issue Signals">
                  {overview.appStatus.detectedIssues.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-xl border border-[#20B78A]/30 bg-[#20B78A]/10 p-4 text-xs text-[#138563] dark:text-[#20B78A]">
                      <ShieldCheck className="h-4 w-4 shrink-0" />
                      <span>Zero schema, vulnerability, or recurring error issues detected.</span>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {overview.appStatus.detectedIssues.map((iss) => (
                        <div
                          key={iss.id}
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="flex items-center justify-between font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            <span>{iss.title}</span>
                            <span
                              className={`font-mono text-[10px] uppercase ${
                                iss.severity === 'critical'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-[#F5C84C]'
                              }`}
                            >
                              {iss.severity}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                            {iss.detail}
                          </p>
                          <p className="mt-1 text-[11px] font-medium text-[#247BFA]">
                            {iss.recommendedAction}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </ResearchCard>
              </div>

              <ResearchCard
                title={`Package Dependency, Deprecation & OSV Vulnerability Audit (${overview.appStatus.dependencies.length})`}
                subtitle="Live inspection of installed libraries against npm Registry dist-tags and OSV.dev vulnerability advisories."
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#DCE3ED] text-[11px] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]">
                      <tr>
                        <th className="py-2 pr-3">Package</th>
                        <th className="py-2 pr-3">Installed</th>
                        <th className="py-2 pr-3">Latest</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Advisories / Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                      {overview.appStatus.dependencies.map((dep) => (
                        <tr key={dep.name}>
                          <td className="py-2 pr-3 font-mono font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            {dep.name}
                          </td>
                          <td className="py-2 pr-3 font-mono tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
                            {dep.installedVersion}
                          </td>
                          <td className="py-2 pr-3 font-mono tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                            {dep.latestVersion || '—'}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px]">
                            <span
                              className={
                                dep.vulnerabilities.length > 0
                                  ? 'font-bold text-rose-600 dark:text-rose-400'
                                  : dep.updateSeverity === 'major'
                                    ? 'font-semibold text-amber-600 dark:text-[#F5C84C]'
                                    : dep.updateAvailable
                                      ? 'text-[#247BFA]'
                                      : 'text-[#20B78A]'
                              }
                            >
                              {dep.vulnerabilities.length > 0
                                ? `${dep.vulnerabilities.length} CVE`
                                : dep.updateSeverity}
                            </span>
                          </td>
                          <td className="py-2 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                            {dep.vulnerabilities.length > 0
                              ? `${dep.vulnerabilities[0].id}: ${dep.vulnerabilities[0].summary}`
                              : dep.deprecatedNotice || (dep.auditStatus === 'offline_or_skipped' ? 'Network check deferred' : 'Clean')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ResearchCard>
            </div>
          )}

          {/* ================= ENGINE 2: AI MODELS & CONFIGS ================= */}
          {subTab === 'ai' && (
            <div className="space-y-6">
              <ResearchCard
                title="AI Module Fleet (All 10 Apotheca AI Capabilities)"
                subtitle={
                  overview.aiStatus.geminiConfigured
                    ? 'Gemini API configured server-side. Real latency, fallback rate, and deprecated-model guards are active.'
                    : 'GEMINI_API_KEY not configured on server; registry & schema contracts verified cleanly without fabricating live calls.'
                }
                action={
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleEngineCheck('ai', true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Run AI Compatibility Probe</span>
                  </button>
                }
              >
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {overview.aiStatus.modules.map((mod) => (
                    <div
                      key={mod.moduleId}
                      className="flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
                    >
                      <div className="min-w-0 pr-3">
                        <div className="truncate font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {mod.moduleName}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          {mod.activeModel} · fb: {mod.fallbackModel} · {mod.promptVersion}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                        <div
                          className={
                            mod.health === 'healthy'
                              ? 'font-semibold text-[#20B78A]'
                              : mod.health === 'degraded'
                                ? 'font-semibold text-rose-600'
                                : 'font-semibold text-amber-600 dark:text-[#F5C84C]'
                          }
                        >
                          {mod.health}
                        </div>
                        <div className="text-[#6C7D96]">
                          {mod.totalCalls} calls · {mod.avgLatencyMs}ms
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </ResearchCard>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <ResearchCard
                  title="Model Registry & Compatibility Results"
                  className="lg:col-span-7"
                >
                  <div className="space-y-2.5">
                    {overview.aiStatus.compatibilityTests.map((t) => (
                      <div
                        key={t.modelId}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                            {t.modelId}
                          </span>
                          <div className="flex items-center gap-2 font-mono text-[10px]">
                            {t.deprecatedFlag ? (
                              <span className="font-bold text-rose-600">DEPRECATED</span>
                            ) : (
                              <span className="font-bold text-[#20B78A]">APPROVED</span>
                            )}
                            {t.liveReachable !== null && (
                              <span>
                                {t.liveReachable ? `LIVE ${t.latencyMs}ms` : 'PROBE FAILED'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          {t.roleLabel} — {t.recommendation}
                        </div>
                      </div>
                    ))}
                  </div>
                </ResearchCard>

                <ResearchCard
                  title="Versioned AI Configurations & Rollback"
                  subtitle="Validate new model routing before activation. Deprecated model IDs are automatically blocked."
                  className="lg:col-span-5"
                >
                  <form onSubmit={handleProposeAiConfig} className="space-y-2.5 text-xs">
                    <select
                      aria-label="Target AI Module"
                      value={cfgModule}
                      onChange={(e) =>
                        setCfgModule(e.target.value as AiConfigVersionRecord['moduleId'])
                      }
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    >
                      <option value="platform_default">Platform Default</option>
                      <option value="drug_discovery">Drug Discovery</option>
                      <option value="apotheca_connect_ai">Apotheca Connect AI</option>
                      <option value="reports_studio">Reports Studio</option>
                    </select>
                    <input
                      type="text"
                      value={cfgVersionLabel}
                      onChange={(e) => setCfgVersionLabel(e.target.value)}
                      placeholder="Config Version Label"
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Primary Model"
                        value={cfgPrimaryModel}
                        onChange={(e) => setCfgPrimaryModel(e.target.value)}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                      >
                        <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                        <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                        <option value="gemini-4-neon">gemini-4-neon</option>
                        <option value="gemini-4-carbon">gemini-4-carbon</option>
                      </select>
                      <select
                        aria-label="Fallback Model"
                        value={cfgFallbackModel}
                        onChange={(e) => setCfgFallbackModel(e.target.value)}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                      >
                        <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                        <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={cfgSummary}
                      onChange={(e) => setCfgSummary(e.target.value)}
                      placeholder="Prompt & routing policy summary"
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    />
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-3 py-1.5 font-semibold text-white hover:bg-[#1A68DE]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Validate Candidate Config</span>
                    </button>
                  </form>

                  <div className="mt-4 space-y-2">
                    {overview.aiStatus.configVersions.slice(0, 6).map((cfg) => (
                      <div
                        key={cfg.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 text-[11px] dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            {cfg.versionLabel} ({cfg.moduleId})
                          </div>
                          <div className="truncate text-[#4B5B73] dark:text-[#AAB5C4]">
                            {cfg.primaryModel} → fb {cfg.fallbackModel}
                          </div>
                        </div>
                        {cfg.isActive ? (
                          <span className="shrink-0 font-mono font-bold text-[#20B78A]">ACTIVE</span>
                        ) : cfg.validationPassed ? (
                          <button
                            type="button"
                            onClick={() => handleActivateAiConfig(cfg.id)}
                            className="shrink-0 rounded-lg bg-[#247BFA] px-2.5 py-1 font-semibold text-white"
                          >
                            Activate / Rollback
                          </button>
                        ) : (
                          <span className="shrink-0 font-mono text-rose-600">INVALID</span>
                        )}
                      </div>
                    ))}
                  </div>
                </ResearchCard>
              </div>
            </div>
          )}

          {/* ================= ENGINE 3: SCIENTIFIC UPDATES ================= */}
          {subTab === 'scientific' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <ResearchCard
                  title="Follow Drugs, Diseases, Trials & Research Topics"
                  subtitle="Continuously checks authorized PubMed, Europe PMC, Crossref DOI, ClinicalTrials.gov v2, and OpenFDA feeds while preserving original historical records."
                  className="lg:col-span-5"
                  action={
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleEngineCheck('scientific')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Sync Now</span>
                    </button>
                  }
                >
                  <form onSubmit={handleFollowTarget} className="space-y-3 text-xs">
                    <input
                      type="text"
                      value={followName}
                      onChange={(e) => setFollowName(e.target.value)}
                      placeholder="e.g., Semaglutide, Alzheimer's disease, NCT045..., EGFR"
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Follow target category"
                        value={followType}
                        onChange={(e) => setFollowType(e.target.value as MonitorTargetType)}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                      >
                        <option value="medication">Medication / Compound</option>
                        <option value="disease">Disease / Condition</option>
                        <option value="drug_class">Therapeutic Area / Class</option>
                        <option value="clinical_trial">Clinical Trial</option>
                        <option value="topic">Topic / Author / Publication</option>
                      </select>
                      <select
                        aria-label="Follow frequency"
                        value={followFreq}
                        onChange={(e) => setFollowFreq(e.target.value as MonitorFrequency)}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#20B78A] px-4 py-2 font-semibold text-white hover:opacity-95"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Follow Research Target</span>
                    </button>
                  </form>
                </ResearchCard>

                <ResearchCard
                  title={`Authorized Source Verification (${overview.scientificStatus.databases.length} Connectors)`}
                  className="lg:col-span-7"
                >
                  {overview.scientificStatus.databases.length === 0 ? (
                    <div className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                      Click &ldquo;Sync Now&rdquo; to probe PubMed, Europe PMC, Crossref, ClinicalTrials.gov, OpenFDA, and ChEMBL.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {overview.scientificStatus.databases.map((dbItem) => (
                        <div
                          key={dbItem.id}
                          className="flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="min-w-0 pr-2">
                            <div className="truncate font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                              {dbItem.name}
                            </div>
                            <div className="truncate text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                              {dbItem.category}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[11px] font-semibold ${
                              dbItem.status === 'ok'
                                ? 'text-[#20B78A]'
                                : dbItem.status === 'degraded'
                                  ? 'text-amber-600 dark:text-[#F5C84C]'
                                  : 'text-rose-600'
                            }`}
                          >
                            {dbItem.status} {dbItem.latencyMs !== null ? `${dbItem.latencyMs}ms` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </ResearchCard>
              </div>

              <ResearchCard
                title="Verified Scientific Updates, Evidence Grading & Retraction Feed"
                subtitle="Distinguishes Established Evidence from Preliminary Findings and Hypotheses; flags retracted or corrected literature explicitly."
              >
                {overview.scientificStatus.recentRecords.length === 0 ? (
                  <div className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                    Follow a medication/disease or run a research project to populate verified updates.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {overview.scientificStatus.recentRecords.map((rec) => {
                      const href = safeExternalHref(rec.originalUrl);
                      return (
                        <div
                          key={rec.id}
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold uppercase">
                              <span className="text-[#247BFA]">{rec.sourceName}</span>
                              <span className="text-[#4B5B73] dark:text-[#AAB5C4]">
                                Target: {rec.targetName}
                              </span>
                              <span
                                className={
                                  rec.evidenceTier === 'established'
                                    ? 'text-[#20B78A]'
                                    : rec.evidenceTier === 'conflicting'
                                      ? 'text-rose-600'
                                      : 'text-amber-600 dark:text-[#F5C84C]'
                                }
                              >
                                Tier: {rec.evidenceTier}
                              </span>
                              {rec.isRetracted && (
                                <span className="text-rose-600 dark:text-rose-400">
                                  RETRACTED
                                </span>
                              )}
                              {rec.isCorrection && (
                                <span className="text-amber-600 dark:text-[#F5C84C]">
                                  CORRECTION
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-[#6C7D96]">
                              Pub: {rec.publicationDate} · Verified:{' '}
                              {new Date(rec.lastVerifiedAt).toLocaleDateString()}
                            </div>
                          </div>

                          <h4 className="mt-1.5 text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                            {rec.title}
                          </h4>
                          <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                            {rec.summary}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#6C7D96] dark:text-[#AAB5C4]">
                              Limitations: {rec.limitations}
                            </span>
                            {href && (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-[#247BFA] hover:underline"
                              >
                                <span>Primary Record ({rec.pmid ? `PMID:${rec.pmid}` : rec.nctId || rec.doi || 'Source'})</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </ResearchCard>
            </div>
          )}

          {/* ================= MAINTENANCE AI, BACKUPS, HISTORY & PREFS ================= */}
          {subTab === 'audit' && (
            <div className="space-y-6">
              {/* Internal AI Maintenance Assistant */}
              <ResearchCard
                title="Internal AI Maintenance & Diagnostic Assistant"
                subtitle="Grounded strictly in real server telemetry, dependency checks, test runs, and error logs — never fabricates fixes or unverified claims."
              >
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="text"
                    value={assistantQuestion}
                    onChange={(e) => setAssistantQuestion(e.target.value)}
                    placeholder="Ask for a full system health audit, vulnerability triage, or fallback analysis..."
                    className="flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleRunAiAssistant}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
                  >
                    <Bot className="h-4 w-4" />
                    <span>
                      {busyAction === 'ai_assistant' ? 'Analyzing Telemetry...' : 'Run Maintenance Analysis'}
                    </span>
                  </button>
                </div>

                {aiAnalysis && (
                  <div className="mt-4 space-y-4 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs dark:border-[#233552] dark:bg-[#101B2D]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                      <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        {aiAnalysis.overallHealthSummary}
                      </span>
                      <span className="font-mono text-[10px] text-[#247BFA]">
                        {aiAnalysis.modelUsed || 'Deterministic Telemetry Engine'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div>
                        <div className="font-semibold text-[#20B78A]">Verified System Facts</div>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#4B5B73] dark:text-[#AAB5C4]">
                          {aiAnalysis.verifiedSystemFacts.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="font-semibold text-[#247BFA]">Automated Check Observations</div>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#4B5B73] dark:text-[#AAB5C4]">
                          {aiAnalysis.automatedTestObservations.map((o, i) => (
                            <li key={i}>{o}</li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {aiAnalysis.prioritizedRecommendations.length > 0 && (
                      <div>
                        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          Prioritized Recommendations
                        </div>
                        <div className="mt-1.5 space-y-2">
                          {aiAnalysis.prioritizedRecommendations.map((rec, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg border border-[#DCE3ED] bg-white p-2.5 dark:border-[#233552] dark:bg-[#15233A]"
                            >
                              <div className="flex items-center justify-between font-semibold">
                                <span>{rec.title}</span>
                                <span className="font-mono text-[10px] text-[#247BFA]">
                                  {rec.priority} · {rec.engine}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                                {rec.rationale}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <p className="text-[11px] italic text-[#6C7D96]">{aiAnalysis.disclaimer}</p>
                  </div>
                )}
              </ResearchCard>

              {/* Backups & Rollback Checkpoints + Notification Prefs */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <ResearchCard
                  title="SQLite Backup Checkpoints & Validated Rollback"
                  subtitle="Restores user accounts, projects, reports, Connect messages, and discovery dossiers with SHA-256 + integrity verification."
                  className="lg:col-span-7"
                >
                  <form onSubmit={handleCreateCheckpoint} className="mb-4 flex gap-2 text-xs">
                    <input
                      type="text"
                      value={checkpointLabel}
                      onChange={(e) => setCheckpointLabel(e.target.value)}
                      placeholder="Checkpoint label (e.g., Pre-migration snapshot)"
                      className="flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    />
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#20B78A] px-3.5 py-1.5 font-semibold text-white"
                    >
                      <Database className="h-3.5 w-3.5" />
                      <span>Create Backup</span>
                    </button>
                  </form>

                  <div className="space-y-2">
                    {overview.checkpoints.length === 0 ? (
                      <div className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                        No checkpoints yet. Create a manual checkpoint or run an update step.
                      </div>
                    ) : (
                      overview.checkpoints.map((cp) => (
                        <div
                          key={cp.id}
                          className="flex flex-col gap-2 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-[#233552] dark:bg-[#101B2D]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                              {cp.label}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
                              {cp.versionTag} · {Math.round(cp.sizeBytes / 1024)} KB · sha256:{cp.sha256.slice(0, 10)} · Projects:{cp.preservedCounts.projects ?? 0} Users:{cp.preservedCounts.users ?? 0}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleRollbackCheckpoint(cp.id)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-[#F5C84C]" />
                            <span>{cp.restoredAt ? 'Restore Again' : 'Rollback'}</span>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </ResearchCard>

                <ResearchCard
                  title="Update & Connect Alert Preferences"
                  subtitle="Controls Connect feed delivery. Critical security and drug retraction alerts cannot be silenced."
                  className="lg:col-span-5"
                >
                  {notifDraft && (
                    <div className="space-y-3 text-xs">
                      {(
                        [
                          ['connectFeedEnabled', 'Send Update Alerts to Apotheca Connect'],
                          ['notifyOnAppUpdates', 'Application & Release Updates'],
                          ['notifyOnAiUpdates', 'AI Configuration & Model Alerts'],
                          ['notifyOnScientificUpdates', 'Monitored Scientific Topic Updates'],
                          ['notifyOnRetractions', 'Retraction & Correction Notices'],
                        ] as const
                      ).map(([key, label]) => (
                        <label key={key} className="flex items-center justify-between gap-2">
                          <span className="text-[#4B5B73] dark:text-[#AAB5C4]">{label}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(notifDraft[key])}
                            onChange={(e) =>
                              setNotifDraft({ ...notifDraft, [key]: e.target.checked })
                            }
                            className="h-4 w-4 accent-[#247BFA]"
                          />
                        </label>
                      ))}

                      <div className="flex items-center justify-between rounded-xl border border-[#20B78A]/30 bg-[#20B78A]/10 px-3 py-2 text-[11px] font-semibold text-[#138563] dark:text-[#20B78A]">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Critical Security & Drug Safety Alerts
                        </span>
                        <span>Always Active</span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <select
                          aria-label="Notification digest frequency"
                          value={notifDraft.frequency}
                          onChange={(e) =>
                            setNotifDraft({
                              ...notifDraft,
                              frequency: e.target.value as UpdateNotificationPreferences['frequency'],
                            })
                          }
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                        >
                          <option value="realtime">Real-Time</option>
                          <option value="daily_digest">Daily Digest</option>
                          <option value="weekly_digest">Weekly Digest</option>
                        </select>
                        <select
                          aria-label="Minimum notification priority"
                          value={notifDraft.minPriority}
                          onChange={(e) =>
                            setNotifDraft({
                              ...notifDraft,
                              minPriority: e.target.value as UpdateNotificationPreferences['minPriority'],
                            })
                          }
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                        >
                          <option value="all">All Priorities</option>
                          <option value="important">Important+</option>
                          <option value="critical">Critical Only</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleSaveNotifPrefs}
                        className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-4 py-2 font-semibold text-white"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Save Alert Preferences</span>
                      </button>
                    </div>
                  )}
                </ResearchCard>
              </div>

              {/* Permanent Audit Log */}
              <ResearchCard
                title={`Permanent Update History & Audit Log (${overview.history.length})`}
                subtitle="Append-only record of every check, approval, deployment, validation result, and rollback."
                action={<History className="h-4 w-4 text-[#247BFA]" />}
              >
                {overview.history.length === 0 ? (
                  <div className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                    No update history recorded yet.
                  </div>
                ) : (
                  <div className="max-h-80 overflow-y-auto overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]">
                        <tr>
                          <th className="py-2 pr-3">Time</th>
                          <th className="py-2 pr-3">Engine</th>
                          <th className="py-2 pr-3">Action</th>
                          <th className="py-2 pr-3">Result</th>
                          <th className="py-2">Validation & Changes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                        {overview.history.map((h) => (
                          <tr key={h.id}>
                            <td className="whitespace-nowrap py-2 pr-3 font-mono text-[#6C7D96]">
                              {new Date(h.createdAt).toLocaleString()}
                            </td>
                            <td className="whitespace-nowrap py-2 pr-3 font-mono font-semibold uppercase text-[#247BFA]">
                              {h.engine}
                            </td>
                            <td className="whitespace-nowrap py-2 pr-3 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                              {h.action} ({h.actorName})
                            </td>
                            <td className="whitespace-nowrap py-2 pr-3 font-mono">
                              <span
                                className={
                                  h.deploymentResult === 'success'
                                    ? 'text-[#20B78A]'
                                    : h.deploymentResult === 'failed'
                                      ? 'text-rose-600'
                                      : 'text-amber-600 dark:text-[#F5C84C]'
                                }
                              >
                                {h.deploymentResult}
                              </span>
                            </td>
                            <td className="py-2 text-[#4B5B73] dark:text-[#AAB5C4]">
                              <div>{h.validationResults}</div>
                              {h.changesMade.length > 0 && (
                                <div className="mt-0.5 text-[10px] text-[#6C7D96]">
                                  {h.changesMade.join(' · ')}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ResearchCard>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
