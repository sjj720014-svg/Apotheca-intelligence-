import { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Activity, LogOut, Settings, ShieldCheck, User, X } from 'lucide-react';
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
import { readApiJson } from '../utils/apiClient.ts';

interface AuthModalProps {
  open: boolean;
  user: UserProfile | null;
  preferences: UserPreferences;
  token: string | null;
  onClose: () => void;
  onOpenDiagnostics?: () => void;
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

export function AuthModal({
  open,
  user,
  preferences,
  token,
  onClose,
  onOpenDiagnostics,
  onAuthSuccess,
  onLogout,
  onPreferencesUpdated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserProfile['role']>('researcher');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefMessage, setPrefMessage] = useState<string | null>(null);

  const [localPrefs, setLocalPrefs] = useState<UserPreferences>(preferences);

  useEffect(() => {
    setLocalPrefs(preferences);
  }, [preferences]);

  if (!open) return null;

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        mode === 'login'
          ? { email, password }
          : { email, password, displayName, role };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await readApiJson<{
        token: string;
        user: UserProfile;
        preferences: UserPreferences;
      }>(res, 'Authentication failed');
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
      const cloudPrefs = (await loadPreferencesFromFirestore()) ?? localPrefs;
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
    const hasFirebaseUser = Boolean(auth.currentUser?.emailVerified);
    if (!token && !hasFirebaseUser) {
      onPreferencesUpdated(localPrefs);
      setPrefMessage('Workspace and Humanizer preferences applied for this session.');
      return;
    }
    setLoading(true);
    try {
      let nextPrefs = localPrefs;
      if (token) {
        const res = await fetch('/api/preferences', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(localPrefs),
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
      setPrefMessage('Preferences saved to your researcher profile.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0D1625]/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Account and Workspace Preferences"
    >
      <div className="my-8 max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#DCE3ED] bg-white p-6 shadow-2xl dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-[#247BFA]" />
            <h2 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              {user ? 'Researcher Account & Settings' : 'Account & Workspace Settings'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-xl p-1.5 text-[#6C7D96] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!user ? (
          <div className="mt-4 space-y-4">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="flex min-h-[42px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-4 py-2 text-xs font-semibold text-[#101B2D] transition-colors hover:border-[#247BFA] hover:bg-white disabled:opacity-50 dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:border-[#247BFA]"
            >
              <ShieldCheck className="h-4 w-4 text-[#247BFA]" />
              <span>Continue with Google (Cloud Sync)</span>
            </button>

            <div className="flex gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                  mode === 'login'
                    ? 'bg-[#247BFA] text-white'
                    : 'bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                  mode === 'register'
                    ? 'bg-[#247BFA] text-white'
                    : 'bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]'
                }`}
              >
                Create Researcher Account
              </button>
            </div>

            <form onSubmit={handleSubmitAuth} className="space-y-3 text-xs">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="mb-1 block font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                      Full Name / Display Name
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Dr. Elena Rostova"
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                      Primary Role
                    </label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as UserProfile['role'])}
                      className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                    >
                      <option value="researcher">Pharmaceutical Researcher</option>
                      <option value="clinician">Clinical Pharmacologist / Clinician</option>
                      <option value="educator">Academic Educator / Student</option>
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className="mb-1 block font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="researcher@institution.edu"
                  className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                  Password (min. 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                />
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <span className="flex items-center gap-1 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#20B78A]" />
                  Scrypt hashed · In-memory session token
                </span>
                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[40px] rounded-xl bg-[#247BFA] px-4 py-2 font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                >
                  {loading
                    ? 'Authenticating...'
                    : mode === 'login'
                      ? 'Sign In'
                      : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 text-xs dark:border-[#233552] dark:bg-[#0D1625]">
            <div>
              <div className="text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                {user.displayName}
              </div>
              <div className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                {user.email} · Role: {user.role.toUpperCase()}
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 font-semibold text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        )}

        {/* Settings & Personalization (Available for both Guest & Authenticated Researchers) */}
        <form
          onSubmit={handleSavePrefs}
          className="mt-5 space-y-4 border-t border-[#DCE3ED] pt-4 text-xs dark:border-[#233552]"
        >
          <div className="flex items-center gap-1.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
            <Settings className="h-3.5 w-3.5 text-[#247BFA]" />
            <span>Settings & Personalization</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[#4B5B73] dark:text-[#AAB5C4]">Default Mode</label>
              <select
                value={localPrefs.defaultMode}
                onChange={(e) =>
                  setLocalPrefs((p) => ({ ...p, defaultMode: e.target.value as WorkingMode }))
                }
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="research">Research Mode</option>
                <option value="discovery">Discovery Center</option>
                <option value="clinical">Clinical Mode</option>
                <option value="academic">Academic Mode</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[#4B5B73] dark:text-[#AAB5C4]">
                Citation Style
              </label>
              <select
                value={localPrefs.defaultCitationStyle}
                onChange={(e) =>
                  setLocalPrefs((p) => ({
                    ...p,
                    defaultCitationStyle: e.target.value as CitationStyle,
                  }))
                }
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="Vancouver">Vancouver (ICMJE)</option>
                <option value="APA">APA 7th Edition</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[#4B5B73] dark:text-[#AAB5C4]">
                Reasoning Model
              </label>
              <select
                value={localPrefs.defaultModelMode}
                onChange={(e) =>
                  setLocalPrefs((p) => ({
                    ...p,
                    defaultModelMode: e.target.value as GeminiModelMode,
                  }))
                }
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="gemini-3.1-flash-lite">Fast Extraction (Recommended Default)</option>
                <option value="gemini-4-hydrogen">Standard · Auto-Fallback</option>
                <option value="gemini-4-neon">Complex Interactive · Auto-Fallback</option>
                <option value="gemini-4-carbon">High Thinking · Auto-Fallback</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[#4B5B73] dark:text-[#AAB5C4]">
                Preferred Writing Style (Humanizer AI)
              </label>
              <select
                value={localPrefs.preferredWritingStyle}
                onChange={(e) =>
                  setLocalPrefs((p) => ({
                    ...p,
                    preferredWritingStyle: e.target.value as HumanizerStyle,
                  }))
                }
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                {WRITING_STYLES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[#4B5B73] dark:text-[#AAB5C4]">
                Default Language
              </label>
              <input
                type="text"
                value={localPrefs.defaultLanguage}
                onChange={(e) =>
                  setLocalPrefs((p) => ({ ...p, defaultLanguage: e.target.value }))
                }
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-2 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 dark:border-[#233552] dark:bg-[#0D1625]">
            {[
              [
                'humanizerEnabled',
                'Natural Writing Enhancement (Humanizer AI)',
                'Apply natural academic prose polishing to generated reports and dossiers.',
              ],
              [
                'autoScientificVerification',
                'Automatic Scientific Verification',
                'Cross-check generated claims and quantitative invariants automatically.',
              ],
              [
                'autoReferenceVerification',
                'Automatic Reference Verification',
                'Validate PMIDs, DOIs, and NCT IDs against indexed registries.',
              ],
              [
                'showOriginalVsRevised',
                'Original vs. Revised Comparison',
                'Show side-by-side baseline comparison inside Humanizer AI Studio.',
              ],
            ].map(([key, title, desc]) => (
              <label key={key} className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={Boolean(localPrefs[key as keyof UserPreferences])}
                  onChange={(e) =>
                    setLocalPrefs((p) => ({ ...p, [key]: e.target.checked }))
                  }
                  className="mt-0.5 h-3.5 w-3.5 rounded border-[#DCE3ED] accent-[#247BFA]"
                />
                <span>
                  <span className="block font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                    {title}
                  </span>
                  <span className="text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">{desc}</span>
                </span>
              </label>
            ))}
          </div>

          {prefMessage && (
            <div className="rounded-xl border border-[#20B78A]/30 bg-[#20B78A]/10 px-3 py-2 text-[#138563] dark:text-[#20B78A]">
              {prefMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {onOpenDiagnostics ? (
              <button
                type="button"
                onClick={onOpenDiagnostics}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] px-3 py-2 font-semibold text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
              >
                <Activity className="h-3.5 w-3.5 text-[#247BFA]" />
                <span>Developer Diagnostics</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="submit"
              disabled={loading}
              className="min-h-[38px] rounded-xl bg-[#247BFA] px-4 py-2 font-semibold text-white hover:bg-[#1A68DE]"
            >
              {token || auth.currentUser?.emailVerified
                ? 'Save Preferences to Profile'
                : 'Apply Session Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
