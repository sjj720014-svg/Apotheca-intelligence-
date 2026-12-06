import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { APP_VERSION } from './appVersion.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface AppAutoUpdateState {
  swSupported: boolean;
  swRegistered: boolean;
  checking: boolean;
  updateAvailable: boolean;
  updateReadyToReload: boolean;
  autoReloadDeferred: boolean;
  lastCheckedAt: string | null;
  clientVersion: string;
  serverVersion: string | null;
  initialBuildId: string | null;
  latestBuildId: string | null;
  updateSource: 'service_worker' | 'server_build' | null;
  error: string | null;
}

interface VersionPayload {
  version?: string;
  buildId?: string;
}

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const MIN_FOCUS_CHECK_GAP_MS = 30 * 1000;

let updaterInitialized = false;
let busyWorkCount = 0;
let lastCheckTimestampMs = 0;
let reloadScheduled = false;
let swRegistrationRef: ServiceWorkerRegistration | null = null;
let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;

let autoUpdateState: AppAutoUpdateState = {
  swSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  swRegistered: false,
  checking: false,
  updateAvailable: false,
  updateReadyToReload: false,
  autoReloadDeferred: false,
  lastCheckedAt: null,
  clientVersion: APP_VERSION,
  serverVersion: null,
  initialBuildId: null,
  latestBuildId: null,
  updateSource: null,
  error: null,
};

const listeners = new Set<(state: AppAutoUpdateState) => void>();

function notifyListeners(): void {
  const snapshot = { ...autoUpdateState };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function patchAutoUpdateState(patch: Partial<AppAutoUpdateState>): void {
  autoUpdateState = { ...autoUpdateState, ...patch };
  notifyListeners();
}

function triggerCleanReload(): void {
  if (typeof window === 'undefined' || reloadScheduled) return;
  reloadScheduled = true;
  window.location.reload();
}

export async function applyAppUpdateNow(): Promise<boolean> {
  try {
    if (swRegistrationRef?.waiting) {
      swRegistrationRef.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (updateSwFn) {
      await updateSwFn(true);
      return true;
    }
    if (autoUpdateState.updateReadyToReload) {
      triggerCleanReload();
      return true;
    }
    return false;
  } catch (err) {
    patchAutoUpdateState({
      error: err instanceof Error ? err.message : 'Failed to apply update',
    });
    return false;
  }
}

function maybeAutoApplyWhenIdle(): void {
  if (!autoUpdateState.updateReadyToReload) return;
  if (busyWorkCount > 0) {
    if (!autoUpdateState.autoReloadDeferred) {
      patchAutoUpdateState({ autoReloadDeferred: true });
    }
    return;
  }
  patchAutoUpdateState({ autoReloadDeferred: false });
  if (typeof window !== 'undefined') {
    window.setTimeout(() => {
      if (busyWorkCount === 0 && autoUpdateState.updateReadyToReload) {
        void applyAppUpdateNow();
      }
    }, 1200);
  }
}

export function setAppAutoUpdateBusy(isBusy: boolean): void {
  busyWorkCount = isBusy ? Math.max(1, busyWorkCount) : 0;
  if (!isBusy && autoUpdateState.updateReadyToReload) {
    maybeAutoApplyWhenIdle();
  }
}

export async function checkForAppUpdatesNow(manual = false): Promise<AppAutoUpdateState> {
  if (typeof window === 'undefined') return autoUpdateState;
  const now = Date.now();
  if (!manual && now - lastCheckTimestampMs < MIN_FOCUS_CHECK_GAP_MS) {
    return autoUpdateState;
  }
  lastCheckTimestampMs = now;
  patchAutoUpdateState({ checking: true, error: null });

  try {
    if (swRegistrationRef) {
      await swRegistrationRef.update().catch(() => undefined);
      if (swRegistrationRef.waiting) {
        patchAutoUpdateState({
          updateAvailable: true,
          updateReadyToReload: true,
          updateSource: 'service_worker',
        });
      }
    }

    const res = await fetch('/api/version', { cache: 'no-store' });
    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as VersionPayload;
        const serverVer = typeof data.version === 'string' ? data.version : null;
        const buildId = typeof data.buildId === 'string' ? data.buildId : null;
        const initialBuildId = autoUpdateState.initialBuildId ?? buildId;
        const buildChanged = Boolean(
          initialBuildId && buildId && buildId !== initialBuildId
        );
        const versionChanged = Boolean(serverVer && serverVer !== APP_VERSION);

        if (buildChanged || versionChanged) {
          patchAutoUpdateState({
            serverVersion: serverVer,
            initialBuildId,
            latestBuildId: buildId,
            updateAvailable: true,
            updateReadyToReload: true,
            updateSource: autoUpdateState.updateSource ?? 'server_build',
          });
          maybeAutoApplyWhenIdle();
        } else {
          patchAutoUpdateState({
            serverVersion: serverVer,
            initialBuildId,
            latestBuildId: buildId,
          });
        }
      }
    }
  } catch (err) {
    if (manual) {
      patchAutoUpdateState({
        error: err instanceof Error ? err.message : 'Unable to check for updates',
      });
    }
  } finally {
    patchAutoUpdateState({
      checking: false,
      lastCheckedAt: new Date().toISOString(),
    });
  }

  return autoUpdateState;
}

export function initAppAutoUpdater(): void {
  if (typeof window === 'undefined' || updaterInitialized) return;
  updaterInitialized = true;

  const swSupported = 'serviceWorker' in navigator;
  patchAutoUpdateState({ swSupported });

  if (swSupported) {
    if (import.meta.env.DEV) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined);
    } else {
      try {
        let hadController = Boolean(navigator.serviceWorker.controller);
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController) {
            hadController = true;
            return;
          }
          patchAutoUpdateState({
            updateAvailable: true,
            updateReadyToReload: true,
            updateSource: 'service_worker',
          });
          maybeAutoApplyWhenIdle();
        });

        updateSwFn = registerSW({
          immediate: true,
          onRegisteredSW(_swUrl, registration) {
            swRegistrationRef = registration ?? null;
            patchAutoUpdateState({
              swRegistered: Boolean(registration),
              updateAvailable: Boolean(registration?.waiting),
              updateReadyToReload: Boolean(registration?.waiting),
            });
          },
          onNeedRefresh() {
            patchAutoUpdateState({
              updateAvailable: true,
              updateReadyToReload: true,
              updateSource: 'service_worker',
            });
            maybeAutoApplyWhenIdle();
          },
          onOfflineReady() {
            patchAutoUpdateState({ swRegistered: true });
          },
          onRegisterError(err) {
            patchAutoUpdateState({
              error: err instanceof Error ? err.message : 'Service worker registration failed',
            });
          },
        });
      } catch {
        // Non-fatal in environments where virtual:pwa-register is unavailable
      }
    }
  }

  void checkForAppUpdatesNow(true);

  window.setInterval(() => {
    void checkForAppUpdatesNow(false);
  }, POLL_INTERVAL_MS);

  window.addEventListener('focus', () => {
    void checkForAppUpdatesNow(false);
  });
  window.addEventListener('online', () => {
    void checkForAppUpdatesNow(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdatesNow(false);
    }
  });
}

export function useAppAutoUpdate(): AppAutoUpdateState {
  const [state, setState] = useState<AppAutoUpdateState>(() => ({ ...autoUpdateState }));

  useEffect(() => {
    listeners.add(setState);
    setState({ ...autoUpdateState });
    return () => {
      listeners.delete(setState);
    };
  }, []);

  return state;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}
