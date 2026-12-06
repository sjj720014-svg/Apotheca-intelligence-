import { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  Activity,
  Atom,
  BrainCircuit,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  FilePenLine,
  Files,
  FlaskConical,
  Info,
  LayoutDashboard,
  LogOut,
  Microscope,
  Monitor,
  Moon,
  Palette,
  Pill,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sun,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase.ts';
import {
  ensureUserProfileDoc,
  loadPreferencesFromFirestore,
  savePreferencesToFirestore,
} from '../utils/firestoreSync.ts';
import type {
  CitationStyle,
  GeminiModelMode,
  HumanizerStyle,
  UserPreferences,
  UserProfile,
  WorkingMode,
} from '../types/apotheca.ts';
import { APP_VERSION } from '../utils/appVersion.ts';
import { readApiJson } from '../utils/apiClient.ts';
import { useOnlineStatus, usePWAInstall } from '../utils/pwa.ts';
import { ConnectLogo, ConnectSymbol } from './ConnectLogo.tsx';
import { MolecularALogo } from './MolecularALogo.tsx';
import { ResearchCard, SegmentedTabs } from './ui/ApothecaUI.tsx';
import { UpdateCenterView } from './UpdateCenterView.tsx';

export type SettingsSectionId = 'workspace' | 'updates' | 'about' | 'brand';

interface SettingsAboutViewProps {
  user: UserProfile | null;
  preferences: UserPreferences;
  token: string | null;
  darkMode: boolean;
  developerAttribution: string;
  initialSection?: SettingsSectionId;
  onUpdateDeveloperAttribution: (next: string) => void;
  onToggleDarkMode: (next: boolean) => void;
  onOpenDiagnostics: () => void;
  onRequireSignIn?: () => void;
  onRefreshMonitoringData?: () => void;
  onAuthSuccess: (token: string, user: UserProfile, preferences: UserPreferences) => void;
  onLogout: () => void;
  onPreferencesUpdated: (prefs: UserPreferences) => void;
}

const WRITING_STYLES: HumanizerStyle[] = [
  'Academic Research',
  'Professional Scientific',
  'University Student',
  'Clinical Research',
  'Simple Educational',
  'Formal Technical',
];

const OFFICIAL_PALETTE = [
  { name: 'Deep Navy', hex: '#101B2D', purpose: 'Main brand background & dark surface', darkText: false },
  { name: 'Electric Blue', hex: '#247BFA', purpose: 'AI & primary interactions', darkText: false },
  { name: 'Connect Cyan', hex: '#39C6E8', purpose: 'Apotheca Connect identity accent', darkText: true },
  { name: 'Emerald Green', hex: '#20B78A', purpose: 'Validation, delivery & active status', darkText: false },
  { name: 'Silver Gray', hex: '#AAB5C4', purpose: 'Secondary labels & hairline rules', darkText: true },
  { name: 'Cloud White', hex: '#F5F7FA', purpose: 'Light-mode scientific canvas', darkText: true },
  { name: 'Soft Gold', hex: '#F5C84C', purpose: 'Rare discovery & important alerts', darkText: true },
];

const OFFICIAL_NAV_ICONS = [
  { name: 'Home', iconName: 'layout-dashboard', Icon: LayoutDashboard },
  { name: 'AI Assistant', iconName: 'brain-circuit', Icon: BrainCircuit },
  { name: 'Drug Research', iconName: 'pill', Icon: Pill },
  { name: 'Disease Research', iconName: 'microscope', Icon: Microscope },
  { name: 'Drug Discovery', iconName: 'flask-conical', Icon: FlaskConical },
  { name: 'Molecular Analysis', iconName: 'atom', Icon: Atom },
  { name: 'Clinical Trials', iconName: 'clipboard-list', Icon: ClipboardList },
  { name: 'Humanizer AI', iconName: 'file-pen-line', Icon: FilePenLine },
  { name: 'Reports', iconName: 'files', Icon: Files },
  { name: 'Settings', iconName: 'settings-2', Icon: Settings2 },
];

export function SettingsAboutView({
  user,
  preferences,
  token,
  darkMode,
  developerAttribution,
  initialSection,
  onUpdateDeveloperAttribution,
  onToggleDarkMode,
  onOpenDiagnostics,
  onRequireSignIn,
  onRefreshMonitoringData,
  onAuthSuccess,
  onLogout,
  onPreferencesUpdated,
}: SettingsAboutViewProps) {
  const [sectionTab, setSectionTab] = useState<SettingsSectionId>(initialSection || 'workspace');
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserProfile['role']>('researcher');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefMessage, setPrefMessage] = useState<string | null>(null);
  const [localPrefs, setLocalPrefs] = useState<UserPreferences>(preferences);
  const [attrDraft, setAttrDraft] = useState(developerAttribution);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [emblem3dFailed, setEmblem3dFailed] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  useEffect(() => {
    if (initialSection) {
      setSectionTab(initialSection);
    }
  }, [initialSection]);

  useEffect(() => {
    setLocalPrefs(preferences);
  }, [preferences]);

  useEffect(() => {
    setAttrDraft(developerAttribution);
  }, [developerAttribution]);

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const endpoint = authTab === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        authTab === 'login' ? { email, password } : { email, password, displayName, role };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await readApiJson<{ token: string; user: UserProfile; preferences: UserPreferences }>(
        res,
        'Authentication failed'
      );
      onAuthSuccess(json.token, json.user, json.preferences);
      setLocalPrefs(json.preferences);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      const profile = await ensureUserProfileDoc(credential.user);
      if (!profile) {
        throw new Error('A verified Google email address is required for cloud sync.');
      }
      const cloudPrefs = (await loadPreferencesFromFirestore()) ?? { ...localPrefs, darkMode };
      setLocalPrefs(cloudPrefs);
      onAuthSuccess('', profile, cloudPrefs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setPrefMessage(null);
    setError(null);
    onUpdateDeveloperAttribution(attrDraft);
    const merged: UserPreferences = { ...localPrefs, darkMode };
    const hasFirebaseUser = Boolean(auth.currentUser?.emailVerified);
    if (!token && !hasFirebaseUser) {
      onPreferencesUpdated(merged);
      setPrefMessage('Workspace, attribution, and appearance defaults applied for this session.');
      return;
    }
    setLoading(true);
    try {
      let nextPrefs = merged;
      if (token) {
        const res = await fetch('/api/preferences', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(merged),
        });
        const json = await readApiJson<{ preferences: UserPreferences }>(
          res,
          'Failed to save preferences'
        );
        nextPrefs = json.preferences;
      }
      if (hasFirebaseUser) {
        nextPrefs = await savePreferencesToFirestore(nextPrefs);
      }
      onPreferencesUpdated(nextPrefs);
      setPrefMessage('Preferences and attribution saved cleanly.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyHex = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex);
      setCopiedHex(hex);
      window.setTimeout(() => setCopiedHex((c) => (c === hex ? null : c)), 1600);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <div className="space-y-6 animate-apotheca-enter">
      {/* Header Banner */}
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-6 dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <MolecularALogo size={54} variant="app-icon" presentation="dark" />
            <div>
              <div className="font-display text-xs font-bold tracking-[0.22em] text-[#247BFA]">
                APOTHECA INTELLIGENCE
              </div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#101B2D] dark:text-[#F5F7FA]">
                Settings, Brand System & About Platform
              </h1>
              <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Intelligence Across Every Science · Credentials, themes, Android readiness, Molecular A asset kit, and diagnostics.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedTabs
              activeId={sectionTab}
              onChange={setSectionTab}
              items={[
                { id: 'workspace', label: 'Settings', icon: <Settings2 className="h-3.5 w-3.5" /> },
                { id: 'updates', label: 'Update Center', icon: <RefreshCw className="h-3.5 w-3.5" /> },
                { id: 'about', label: 'About', icon: <Info className="h-3.5 w-3.5" /> },
                { id: 'brand', label: 'Brand Kit', icon: <Palette className="h-3.5 w-3.5" /> },
              ]}
            />
            <button
              type="button"
              onClick={onOpenDiagnostics}
              className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-1.5 text-xs font-semibold text-[#101B2D] transition-colors hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
            >
              <Activity className="h-3.5 w-3.5 text-[#20B78A]" />
              <span>Diagnostics</span>
            </button>
          </div>
        </div>
      </div>

      {/* TAB: AUTONOMOUS UPDATE CENTER */}
      {sectionTab === 'updates' && (
        <UpdateCenterView
          token={token}
          onRequireSignIn={onRequireSignIn || (() => {})}
          onRefreshMonitoringData={onRefreshMonitoringData}
        />
      )}

      {/* TAB 1: WORKSPACE SETTINGS & ACCOUNT */}
      {sectionTab === 'workspace' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Account + Workspace Defaults */}
          <div className="space-y-6 lg:col-span-7">
            <section className="rounded-2xl border border-[#DCE3ED] bg-white p-6 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-[#247BFA]" />
                  <h2 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Researcher Account
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#20B78A]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>In-memory session token</span>
                </span>
              </div>

              {!user ? (
                <div className="mt-4 space-y-4">
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-4 py-2 text-xs font-semibold text-[#101B2D] transition-colors hover:border-[#247BFA] hover:bg-white disabled:opacity-50 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA] dark:hover:border-[#247BFA]"
                  >
                    <ShieldCheck className="h-4 w-4 text-[#247BFA]" />
                    <span>Continue with Google (Cloud Sync)</span>
                  </button>

                  <div className="inline-flex rounded-xl bg-[#F5F7FA] p-1 dark:bg-[#101B2D]">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('login');
                        setError(null);
                      }}
                      className={`min-h-[36px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
                        authTab === 'login'
                          ? 'bg-[#247BFA] text-white'
                          : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-white'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('register');
                        setError(null);
                      }}
                      className={`min-h-[36px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
                        authTab === 'register'
                          ? 'bg-[#247BFA] text-white'
                          : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-white'
                      }`}
                    >
                      Create Account
                    </button>
                  </div>

                  <form onSubmit={handleSubmitAuth} className="space-y-3 text-xs">
                    {authTab === 'register' && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                            Display Name
                          </label>
                          <input
                            type="text"
                            required
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            placeholder="Dr. Elena Rostova"
                            className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                            Primary Role
                          </label>
                          <select
                            value={role}
                            onChange={(e) => setRole(e.target.value as UserProfile['role'])}
                            className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                          >
                            <option value="researcher">Pharmaceutical Researcher</option>
                            <option value="clinician">Clinical Pharmacologist</option>
                            <option value="educator">Academic Educator / Student</option>
                          </select>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                          Email Address
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="researcher@institution.edu"
                          className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                          Password (min. 8 chars)
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                        />
                      </div>
                    </div>

                    {error && (
                      <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                        {error}
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="submit"
                        disabled={loading}
                        className="min-h-[40px] rounded-xl bg-[#247BFA] px-5 py-2 font-semibold text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50"
                      >
                        {loading
                          ? 'Authenticating...'
                          : authTab === 'login'
                            ? 'Sign In'
                            : 'Create Account'}
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs dark:border-[#233552] dark:bg-[#101B2D]">
                  <div>
                    <div className="text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      {user.displayName}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {user.email} · {user.role}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3.5 py-1.5 font-semibold text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </section>

            {/* Preferences Form */}
            <section className="rounded-2xl border border-[#DCE3ED] bg-white p-6 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-center gap-2 border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
                <Settings2 className="h-4 w-4 text-[#247BFA]" />
                <h2 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Appearance, Attribution & Scientific Defaults
                </h2>
              </div>

              <form onSubmit={handleSavePrefs} className="mt-4 space-y-5 text-xs">
                <div>
                  <div className="mb-2 font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                    Interface Theme
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        onToggleDarkMode(false);
                        setLocalPrefs((p) => ({ ...p, darkMode: false }));
                      }}
                      className={`flex min-h-[48px] items-center gap-2.5 rounded-xl border px-4 py-2.5 text-left transition-colors ${
                        !darkMode
                          ? 'border-[#247BFA] bg-[#247BFA]/10 text-[#101B2D] dark:text-[#F5F7FA]'
                          : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#4B5B73] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]'
                      }`}
                    >
                      <Sun className="h-4 w-4 text-[#F5C84C]" />
                      <div>
                        <div className="font-semibold">Cloud White</div>
                        <div className="text-[11px] opacity-80">Daylight clinical precision</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleDarkMode(true);
                        setLocalPrefs((p) => ({ ...p, darkMode: true }));
                      }}
                      className={`flex min-h-[48px] items-center gap-2.5 rounded-xl border px-4 py-2.5 text-left transition-colors ${
                        darkMode
                          ? 'border-[#247BFA] bg-[#247BFA]/15 text-[#F5F7FA]'
                          : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#4B5B73] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]'
                      }`}
                    >
                      <Moon className="h-4 w-4 text-[#247BFA]" />
                      <div>
                        <div className="font-semibold">Deep Navy</div>
                        <div className="text-[11px] opacity-80">Low-glare laboratory dark</div>
                      </div>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                    Configurable Developer / Organization Attribution (Splash & About)
                  </label>
                  <input
                    type="text"
                    value={attrDraft}
                    onChange={(e) => setAttrDraft(e.target.value)}
                    placeholder="Optional laboratory or developer attribution (leave blank for default)"
                    className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                      Default Startup Mode
                    </label>
                    <select
                      value={localPrefs.defaultMode}
                      onChange={(e) =>
                        setLocalPrefs((p) => ({ ...p, defaultMode: e.target.value as WorkingMode }))
                      }
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2.5 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    >
                      <option value="research">Drug Research</option>
                      <option value="discovery">Discovery Center</option>
                      <option value="clinical">Clinical Trials & Hub</option>
                      <option value="academic">Academic Mode</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                      Citation Standard
                    </label>
                    <select
                      value={localPrefs.defaultCitationStyle}
                      onChange={(e) =>
                        setLocalPrefs((p) => ({
                          ...p,
                          defaultCitationStyle: e.target.value as CitationStyle,
                        }))
                      }
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2.5 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    >
                      <option value="Vancouver">Vancouver (ICMJE)</option>
                      <option value="APA">APA 7th Edition</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                      Default AI Engine
                    </label>
                    <select
                      value={localPrefs.defaultModelMode}
                      onChange={(e) =>
                        setLocalPrefs((p) => ({
                          ...p,
                          defaultModelMode: e.target.value as GeminiModelMode,
                        }))
                      }
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2.5 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    >
                      <option value="gemini-3.1-flash-lite">Fast Extraction · Grounded Default</option>
                      <option value="gemini-4-hydrogen">Standard · Auto-Fallback</option>
                      <option value="gemini-4-neon">Complex Interactive · Auto-Fallback</option>
                      <option value="gemini-4-carbon">High Thinking · Auto-Fallback</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                      Humanizer Writing Style
                    </label>
                    <select
                      value={localPrefs.preferredWritingStyle}
                      onChange={(e) =>
                        setLocalPrefs((p) => ({
                          ...p,
                          preferredWritingStyle: e.target.value as HumanizerStyle,
                        }))
                      }
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2.5 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    >
                      {WRITING_STYLES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 dark:border-[#233552] dark:bg-[#101B2D]">
                  {[
                    [
                      'humanizerEnabled',
                      'Natural Writing Enhancement (Humanizer AI)',
                      'Apply academic prose refinement while preserving numeric invariants.',
                    ],
                    [
                      'autoScientificVerification',
                      'Automatic Scientific Verification',
                      'Cross-verify claims against retrieved study evidence.',
                    ],
                    [
                      'autoReferenceVerification',
                      'Automatic Reference Verification',
                      'Validate PMIDs, DOIs, and NCT identifiers automatically.',
                    ],
                    [
                      'showOriginalVsRevised',
                      'Show Original vs. Revised Comparison',
                      'Keep side-by-side baseline comparison enabled in Humanizer AI.',
                    ],
                  ].map(([key, title, desc]) => (
                    <label key={key} className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={Boolean(localPrefs[key as keyof UserPreferences])}
                        onChange={(e) =>
                          setLocalPrefs((p) => ({ ...p, [key]: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-[#DCE3ED] text-[#247BFA]"
                      />
                      <span>
                        <span className="block font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {title}
                        </span>
                        <span className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">{desc}</span>
                      </span>
                    </label>
                  ))}
                </div>

                {prefMessage && (
                  <div className="rounded-xl border border-[#20B78A]/40 bg-[#20B78A]/10 px-3.5 py-2.5 text-[#158463] dark:text-[#20B78A]">
                    {prefMessage}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[40px] rounded-xl bg-[#247BFA] px-5 py-2 font-semibold text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50"
                  >
                    {token || auth.currentUser?.emailVerified
                      ? 'Save Profile Settings'
                      : 'Apply Session Settings'}
                  </button>
                </div>
              </form>
            </section>
          </div>

          {/* Right Column: Android/PWA Packaging Readiness + Quick About Card */}
          <div className="space-y-6 lg:col-span-5">
            <section className="rounded-2xl border border-[#DCE3ED] bg-white p-6 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-[#247BFA]" />
                  <h2 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Mobile & Android Packaging Readiness
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    isOnline ? 'text-[#20B78A]' : 'text-amber-600 dark:text-[#F5C84C]'
                  }`}
                >
                  {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                  <span>{isOnline ? 'Online' : 'Offline Cache'}</span>
                </span>
              </div>

              <div className="mt-4 space-y-3 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                <p className="leading-relaxed">
                  Configured for standalone PWA installation and independent Android APK / TWA packaging with adaptive Molecular A foreground/background/monochrome resources, native SplashScreen API theme XML, safe-area framing, and hardware back handling.
                </p>

                <div className="grid grid-cols-2 gap-2.5 font-mono text-[11px]">
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                    <div className="text-[#6C7D96]">Runtime Mode</div>
                    <div className="mt-0.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      {isInstalled ? 'Standalone App' : 'Browser / APK Ready'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                    <div className="text-[#6C7D96]">Adaptive Icons</div>
                    <div className="mt-0.5 font-semibold text-[#20B78A]">192px · 432px · 512px</div>
                  </div>
                </div>

                {isInstalled ? (
                  <div className="flex items-center gap-2 rounded-xl border border-[#20B78A]/40 bg-[#20B78A]/10 px-3.5 py-2.5 font-medium text-[#158463] dark:text-[#20B78A]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>Running as an installed standalone application.</span>
                  </div>
                ) : isInstallable ? (
                  <button
                    type="button"
                    onClick={install}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#247BFA] px-4 py-2 font-semibold text-white transition-colors hover:bg-[#1A68DE]"
                  >
                    <Download className="h-4 w-4" />
                    <span>Install Apotheca Intelligence App</span>
                  </button>
                ) : isIOS ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowIosGuide((v) => !v)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-4 py-2 font-semibold text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    >
                      <Monitor className="h-4 w-4 text-[#247BFA]" />
                      <span>Add to iOS Home Screen</span>
                    </button>
                    {showIosGuide && (
                      <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-[11px] leading-relaxed dark:border-[#233552] dark:bg-[#101B2D]">
                        1. Tap Share in Safari.
                        <br />
                        2. Choose Add to Home Screen for standalone full-screen launch.
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-[11px] dark:border-[#233552] dark:bg-[#101B2D]">
                    Independent runtime configured. Open About or Brand Kit tabs to download adaptive Android resources and brand assets.
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-[#DCE3ED] bg-white p-6 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
                <div className="flex items-center gap-2">
                  <Info className="h-4 w-4 text-[#F5C84C]" />
                  <h2 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    APOTHECA INTELLIGENCE
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSectionTab('about')}
                  className="text-xs font-semibold text-[#247BFA] hover:underline"
                >
                  Full About Page
                </button>
              </div>
              <div className="mt-4">
                <MolecularALogo
                  size={48}
                  variant="horizontal"
                  presentation="auto"
                  showTagline
                />
                <p className="mt-3 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                  An AI-powered scientific intelligence platform designed to support pharmaceutical research, biomedical discovery, scientific literature analysis, and multidisciplinary knowledge exploration.
                </p>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: OFFICIAL ABOUT APOTHECA INTELLIGENCE PAGE */}
      {sectionTab === 'about' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <ResearchCard className="lg:col-span-7">
            <div className="flex flex-col items-start gap-5 border-b border-[#DCE3ED] pb-6 sm:flex-row sm:items-center dark:border-[#233552]">
              <MolecularALogo size={84} variant="app-icon" presentation="dark" />
              <div>
                <div className="font-display text-2xl font-extrabold tracking-[0.12em] text-[#101B2D] dark:text-[#F5F7FA]">
                  APOTHECA
                </div>
                <div className="font-display text-xs font-bold tracking-[0.28em] text-[#247BFA]">
                  INTELLIGENCE
                </div>
                <p className="mt-2 text-sm font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                  Intelligence Across Every Science.
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-5 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Platform Mission
                </h2>
                <p className="mt-1.5">
                  An AI-powered scientific intelligence platform designed to support pharmaceutical research, biomedical discovery, scientific literature analysis, and multidisciplinary knowledge exploration.
                </p>
              </div>

              <div>
                <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Core Research Capabilities
                </h2>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    ['Evidence Comparison Engine', 'Ranks clinical studies, extracts PICO metrics, audits Crossref/PubMed integrity, and identifies methodological conflicts.'],
                    ['3D Molecular & SAR Chemistry', 'Renders verified PubChem 3D conformers, physicochemical telemetry, CYP metabolism, and analogue comparisons.'],
                    ['Disease & Therapeutic Discovery', '17-category disease profiles, 7-level pathophysiology pathways, target prioritization, ADMET screening, and repurposing hypotheses.'],
                    ['Clinical Pharmacology & Trials', 'Drug monographs, ClinicalTrials.gov v2 explorer, quantitative PK/PD simulation curves, and OpenFDA toxicology tracking.'],
                    ['Humanizer AI & Academic Studio', 'Natural scientific writing refinement preserving numeric invariants, plus lecture study packs, flashcards, and MCQs.'],
                    ['Structured Report Publishing', 'Produces verifiable PDF, DOCX, XLSX, HTML, and Markdown dossiers with read-only snapshot sharing.'],
                  ].map(([title, desc]) => (
                    <div
                      key={title}
                      className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#101B2D]"
                    >
                      <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">{title}</div>
                      <p className="mt-1 text-[11px]">{desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </ResearchCard>

          <div className="space-y-6 lg:col-span-5">
            <ResearchCard title="Version, Attribution & Governance">
              <div className="space-y-3 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                  <span>Official Brand</span>
                  <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    APOTHECA INTELLIGENCE
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                  <span>Application Version</span>
                  <span className="font-mono font-semibold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                    {APP_VERSION}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-2 dark:border-[#233552]">
                  <span>Developer Attribution</span>
                  <span className="font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                    {developerAttribution || 'Configurable in Workspace Settings'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Visual Signature</span>
                  <span className="font-mono text-[#247BFA]">The Molecular A</span>
                </div>
              </div>
            </ResearchCard>

            <ResearchCard title="Privacy & Data Protection">
              <p className="text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                Researcher authentication uses HMAC-signed in-memory session tokens, user-owned projects and reports are strictly isolated inside local SQLite storage, and diagnostic logs automatically redact bearer tokens, API keys, passwords, and email addresses.
              </p>
            </ResearchCard>

            <ResearchCard title="Responsible Scientific Use">
              <p className="text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                Apotheca Intelligence is built for scientific research, literature analysis, and educational decision support. Established peer-reviewed empirical evidence is distinguished from computational predictions and unverified hypotheses; clinical prescribing decisions must follow licensed medical review and approved regulatory labeling.
              </p>
            </ResearchCard>
          </div>
        </div>
      )}

      {/* TAB 3: BRAND ASSET PACKAGE & DESIGN GUIDELINES SHOWCASE */}
      {sectionTab === 'brand' && (
        <div className="space-y-6">
          {/* Logo Variations Matrix (All 9 Official Variations) */}
          <ResearchCard
            title="Signature Molecular A — Official Brand Asset Matrix"
            subtitle="Identical vector proportions across dark, light, monochrome, horizontal, stacked, compact, animated, Android adaptive, and 3D showcase presentations."
            action={
              <a
                href="/brand/BRAND_GUIDELINES.md"
                download="APOTHECA_INTELLIGENCE_BRAND_GUIDELINES.md"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
              >
                <Download className="h-3.5 w-3.5 text-[#247BFA]" />
                <span>Download Brand Guidelines</span>
              </a>
            }
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {/* 1. Primary Horizontal Dark */}
              <div className="flex flex-col justify-between rounded-xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
                <div className="text-[11px] font-medium text-[#AAB5C4]">
                  01. Primary Horizontal (Dark)
                </div>
                <div className="my-5 flex items-center justify-center">
                  <MolecularALogo size={44} variant="horizontal" presentation="dark" />
                </div>
                <a
                  href="/brand/logo-horizontal-dark.svg"
                  download
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#60A5FA] hover:underline"
                >
                  <span>SVG Asset</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              {/* 2. Primary Horizontal Light */}
              <div className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-5 text-[#101B2D]">
                <div className="text-[11px] font-medium text-[#4B5B73]">
                  02. Primary Horizontal (Light)
                </div>
                <div className="my-5 flex items-center justify-center">
                  <MolecularALogo size={44} variant="horizontal" presentation="light" />
                </div>
                <a
                  href="/brand/logo-horizontal-light.svg"
                  download
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#247BFA] hover:underline"
                >
                  <span>SVG Asset</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              {/* 3. Secondary Stacked Dark */}
              <div className="flex flex-col justify-between rounded-xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
                <div className="text-[11px] font-medium text-[#AAB5C4]">
                  03. Secondary Stacked (Dark)
                </div>
                <div className="my-3 flex items-center justify-center">
                  <MolecularALogo size={54} variant="stacked" presentation="dark" />
                </div>
                <a
                  href="/brand/logo-stacked-dark.svg"
                  download
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#60A5FA] hover:underline"
                >
                  <span>SVG Asset</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              {/* 4. Standalone & Light Stacked */}
              <div className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-5 text-[#101B2D]">
                <div className="text-[11px] font-medium text-[#4B5B73]">
                  04. Standalone Light & Dark
                </div>
                <div className="my-5 flex items-center justify-center gap-6">
                  <MolecularALogo size={56} variant="mark" presentation="light" />
                  <MolecularALogo size={56} variant="app-icon" presentation="dark" />
                </div>
                <div className="flex gap-3 text-[11px] font-semibold text-[#247BFA]">
                  <a href="/brand/molecular-a-light.svg" download className="hover:underline">
                    Light SVG
                  </a>
                  <a href="/brand/molecular-a-dark.svg" download className="hover:underline">
                    Dark SVG
                  </a>
                </div>
              </div>

              {/* 5. Monochrome & Small Compact Favicon */}
              <div className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#101B2D]">
                <div className="text-[11px] font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                  05. Monochrome & Compact Favicon (32px)
                </div>
                <div className="my-5 flex items-center justify-center gap-6 text-[#101B2D] dark:text-[#F5F7FA]">
                  <MolecularALogo size={54} variant="mark" presentation="monochrome" />
                  <MolecularALogo size={32} variant="compact" presentation="dark" />
                  <MolecularALogo size={20} variant="compact" presentation="dark" />
                </div>
                <div className="flex gap-3 text-[11px] font-semibold text-[#247BFA]">
                  <a href="/brand/molecular-a-monochrome.svg" download className="hover:underline">
                    Monochrome SVG
                  </a>
                  <a href="/brand/molecular-a-compact.svg" download className="hover:underline">
                    Compact SVG
                  </a>
                </div>
              </div>

              {/* 6. Animated Splash & Android Adaptive Safe-Zone */}
              <div className="flex flex-col justify-between rounded-xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
                <div className="text-[11px] font-medium text-[#AAB5C4]">
                  06. Animated & Android Adaptive Safe-Zone
                </div>
                <div className="my-4 flex items-center justify-center gap-5">
                  <MolecularALogo size={58} variant="app-icon" presentation="dark" animated />
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full border border-dashed border-[#247BFA]/60 bg-[#15233A]">
                    <MolecularALogo size={42} variant="mark" presentation="dark" />
                  </div>
                </div>
                <div className="flex gap-3 text-[11px] font-semibold text-[#60A5FA]">
                  <a href="/brand/android/ic_launcher_foreground.svg" download className="hover:underline">
                    Foreground SVG
                  </a>
                  <a href="/brand/android/ic_launcher-512.png" download className="hover:underline">
                    512px PNG
                  </a>
                </div>
              </div>
            </div>
          </ResearchCard>

          {/* Promotional 3D Molecular A + Color Palette */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <ResearchCard
              title="Promotional 3D Showcase Emblem"
              subtitle="Keynote, publication cover, and brand showcase presentation (distinct from flat UI vectors)."
              className="lg:col-span-5"
            >
              <div className="overflow-hidden rounded-xl border border-[#233552] bg-[#101B2D]">
                {!emblem3dFailed ? (
                  <img
                    src="/src/assets/images/molecular_a_3d_emblem_1796293505392.jpg"
                    alt="Apotheca Intelligence Promotional 3D Molecular A Emblem"
                    referrerPolicy="no-referrer"
                    onError={() => setEmblem3dFailed(true)}
                    className="aspect-square w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-square w-full flex-col items-center justify-center bg-[#101B2D] p-6 text-center">
                    <MolecularALogo size={112} variant="app-icon" presentation="dark" animated />
                    <span className="mt-3 font-display text-sm font-bold tracking-[0.14em] text-[#F5F7FA]">
                      APOTHECA INTELLIGENCE
                    </span>
                  </div>
                )}
              </div>
            </ResearchCard>

            <div className="space-y-6 lg:col-span-7">
              <ResearchCard title="Official Color System">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {OFFICIAL_PALETTE.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => handleCopyHex(swatch.hex)}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-left transition-colors hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className="h-10 w-10 shrink-0 rounded-lg border border-black/10"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        <div>
                          <div className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                            {swatch.name}
                          </div>
                          <div className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                            {swatch.purpose}
                          </div>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#247BFA]">
                        {copiedHex === swatch.hex ? (
                          <Check className="h-3.5 w-3.5 text-[#20B78A]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{swatch.hex}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </ResearchCard>

              <ResearchCard title="Typography & Official Navigation Iconography">
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                      <div className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                        Plus Jakarta Sans
                      </div>
                      <div className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                        Display, brand wordmark & headings
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                      <div className="text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        Public Sans
                      </div>
                      <div className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                        Scientific prose & clinical tables
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#101B2D]">
                      <div className="font-mono text-sm font-semibold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                        IBM Plex Mono
                      </div>
                      <div className="text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                        SMILES, NCT IDs, pIC50 & latency
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {OFFICIAL_NAV_ICONS.map(({ name, iconName, Icon }) => (
                      <div
                        key={name}
                        className="flex flex-col items-center rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 text-center dark:border-[#233552] dark:bg-[#101B2D]"
                      >
                        <Icon className="h-4 w-4 text-[#247BFA]" />
                        <div className="mt-1.5 text-[11px] font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {name}
                        </div>
                        <div className="font-mono text-[10px] text-[#6C7D96]">{iconName}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </ResearchCard>
            </div>
          </div>

          {/* Apotheca Connect Brand Variations */}
          <ResearchCard
            title="Apotheca Connect — Communication & Notification Identity"
            subtitle="Stay Connected to Discovery. Speech-bubble molecular relay paired with parent Apotheca Intelligence architecture."
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col justify-between rounded-xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
                <div className="text-[11px] font-medium text-[#AAB5C4]">01. Connect Standalone Icon (Dark)</div>
                <div className="my-4 flex justify-center">
                  <ConnectSymbol size={64} presentation="dark" />
                </div>
                <a href="/brand/connect/connect-icon-dark.svg" download className="text-[11px] font-semibold text-[#39C6E8] hover:underline">
                  Download Icon Dark SVG
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-5 text-[#101B2D]">
                <div className="text-[11px] font-medium text-[#4B5B73]">02. Connect Standalone Icon (Light)</div>
                <div className="my-4 flex justify-center">
                  <ConnectSymbol size={64} presentation="light" />
                </div>
                <a href="/brand/connect/connect-icon-light.svg" download className="text-[11px] font-semibold text-[#247BFA] hover:underline">
                  Download Icon Light SVG
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
                <div className="text-[11px] font-medium text-[#AAB5C4]">03. Horizontal Lockup (Dark)</div>
                <div className="my-4 flex justify-center">
                  <ConnectLogo variant="horizontal" presentation="dark" size={38} showTagline />
                </div>
                <a href="/brand/connect/connect-horizontal-dark.svg" download className="text-[11px] font-semibold text-[#39C6E8] hover:underline">
                  Download Horizontal Dark SVG
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-5 text-[#101B2D]">
                <div className="text-[11px] font-medium text-[#4B5B73]">04. Horizontal Lockup (Light)</div>
                <div className="my-4 flex justify-center">
                  <ConnectLogo variant="horizontal" presentation="light" size={38} showTagline />
                </div>
                <a href="/brand/connect/connect-horizontal-light.svg" download className="text-[11px] font-semibold text-[#247BFA] hover:underline">
                  Download Horizontal Light SVG
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#101B2D]">
                <div className="text-[11px] font-medium text-[#4B5B73] dark:text-[#AAB5C4]">05. Monochrome Emblem</div>
                <div className="my-4 flex justify-center text-[#101B2D] dark:text-[#F5F7FA]">
                  <ConnectSymbol size={56} presentation="monochrome" />
                </div>
                <a href="/brand/connect/connect-icon-monochrome.svg" download className="text-[11px] font-semibold text-[#247BFA] hover:underline">
                  Download Monochrome SVG
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[#233552] bg-[#101B2D] p-5 text-[#F5F7FA]">
                <div className="text-[11px] font-medium text-[#AAB5C4]">06. Android Status Notification Icon</div>
                <div className="my-4 flex items-center justify-center gap-5">
                  <ConnectSymbol size={28} variant="notification-icon" presentation="dark" />
                  <ConnectSymbol size={20} variant="notification-icon" presentation="dark" />
                </div>
                <div className="flex gap-3 text-[11px] font-semibold text-[#39C6E8]">
                  <a href="/brand/connect/connect-notification-small.svg" download className="hover:underline">
                    24px SVG
                  </a>
                  <a href="/brand/android/res/drawable/ic_stat_apotheca_connect.xml" download className="hover:underline">
                    Android Vector XML
                  </a>
                </div>
              </div>
            </div>
          </ResearchCard>
        </div>
      )}
    </div>
  );
}
