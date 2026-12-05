import type {
  AiConfigVersionRecord,
  AiMaintenanceAnalysisResult,
  MonitorFrequency,
  MonitorTargetType,
  PendingUpdateItem,
  UpdateBackupCheckpoint,
  UpdateCenterOverview,
  UpdateEngineConfigRecord,
  UpdateEngineId,
  UpdateNotificationPreferences,
  UpdateScheduleFrequency,
} from '../types/apotheca.ts';
import { safeParseJsonResponse } from './apiClient.ts';

async function apiJson<T>(url: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  const res = await fetch(url, { ...options, headers });
  const json = await safeParseJsonResponse<T & { error?: string }>(
    res,
    `Request failed (${res.status})`
  );
  if (!res.ok) {
    throw new Error(json?.error || `Request failed (${res.status})`);
  }
  return json as T;
}

export async function fetchUpdateCenterOverview(
  token?: string | null,
  force = false
): Promise<UpdateCenterOverview> {
  return apiJson<UpdateCenterOverview>(
    `/api/updates/overview${force ? '?force=1' : ''}`,
    { method: 'GET' },
    token
  );
}

export async function runAllUpdateChecksApi(
  token: string,
  opts?: { force?: boolean; testLiveAi?: boolean }
): Promise<{ overview: UpdateCenterOverview }> {
  return apiJson<{ overview: UpdateCenterOverview }>(
    '/api/updates/check',
    {
      method: 'POST',
      body: JSON.stringify({
        force: Boolean(opts?.force),
        testLiveAi: Boolean(opts?.testLiveAi),
      }),
    },
    token
  );
}

export async function runSingleEngineCheckApi(
  token: string,
  engine: UpdateEngineId,
  opts?: { force?: boolean; testLiveAi?: boolean }
): Promise<{ overview: UpdateCenterOverview }> {
  return apiJson<{ overview: UpdateCenterOverview }>(
    `/api/updates/engine/${encodeURIComponent(engine)}/check`,
    {
      method: 'POST',
      body: JSON.stringify({
        force: Boolean(opts?.force),
        testLiveAi: Boolean(opts?.testLiveAi),
      }),
    },
    token
  );
}

export async function updateEngineConfigApi(
  token: string,
  engine: UpdateEngineId,
  patch: {
    enabled?: boolean;
    pausedNonCritical?: boolean;
    frequency?: UpdateScheduleFrequency;
  }
): Promise<{ engineConfig: UpdateEngineConfigRecord }> {
  return apiJson<{ engineConfig: UpdateEngineConfigRecord }>(
    `/api/updates/engine/${encodeURIComponent(engine)}/config`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    token
  );
}

export async function approvePendingUpdateApi(
  token: string,
  id: string
): Promise<{ item: PendingUpdateItem }> {
  return apiJson<{ item: PendingUpdateItem }>(
    `/api/updates/pending/${encodeURIComponent(id)}/approve`,
    { method: 'POST' },
    token
  );
}

export async function rejectPendingUpdateApi(
  token: string,
  id: string,
  reason?: string
): Promise<{ item: PendingUpdateItem }> {
  return apiJson<{ item: PendingUpdateItem }>(
    `/api/updates/pending/${encodeURIComponent(id)}/reject`,
    { method: 'POST', body: JSON.stringify({ reason }) },
    token
  );
}

export async function applyPendingUpdateApi(
  token: string,
  id: string
): Promise<{ item: PendingUpdateItem; checkpointId: string }> {
  return apiJson<{ item: PendingUpdateItem; checkpointId: string }>(
    `/api/updates/pending/${encodeURIComponent(id)}/apply`,
    { method: 'POST' },
    token
  );
}

export async function proposeAiConfigApi(
  token: string,
  payload: {
    moduleId: AiConfigVersionRecord['moduleId'];
    versionLabel: string;
    primaryModel: string;
    fallbackModel: string;
    promptSummary: string;
  }
): Promise<{ config: AiConfigVersionRecord }> {
  return apiJson<{ config: AiConfigVersionRecord }>(
    '/api/updates/ai-config/propose',
    { method: 'POST', body: JSON.stringify(payload) },
    token
  );
}

export async function activateAiConfigApi(
  token: string,
  configId: string
): Promise<{ config: AiConfigVersionRecord }> {
  return apiJson<{ config: AiConfigVersionRecord }>(
    `/api/updates/ai-config/${encodeURIComponent(configId)}/activate`,
    { method: 'POST' },
    token
  );
}

export async function followScientificTargetApi(
  token: string,
  payload: {
    targetName: string;
    targetType: MonitorTargetType;
    query?: string;
    frequency?: MonitorFrequency;
  }
): Promise<{ newAlertsCount: number }> {
  return apiJson<{ newAlertsCount: number }>(
    '/api/updates/scientific/follow',
    { method: 'POST', body: JSON.stringify(payload) },
    token
  );
}

export async function createCheckpointApi(
  token: string,
  label: string
): Promise<{ checkpoint: UpdateBackupCheckpoint }> {
  return apiJson<{ checkpoint: UpdateBackupCheckpoint }>(
    '/api/updates/checkpoints',
    { method: 'POST', body: JSON.stringify({ label }) },
    token
  );
}

export async function rollbackCheckpointApi(
  token: string,
  id: string
): Promise<{ restoredCheckpoint: UpdateBackupCheckpoint }> {
  return apiJson<{ restoredCheckpoint: UpdateBackupCheckpoint }>(
    `/api/updates/checkpoints/${encodeURIComponent(id)}/rollback`,
    { method: 'POST' },
    token
  );
}

export async function saveUpdateNotificationPrefsApi(
  token: string,
  patch: Partial<UpdateNotificationPreferences>
): Promise<{ preferences: UpdateNotificationPreferences }> {
  return apiJson<{ preferences: UpdateNotificationPreferences }>(
    '/api/updates/preferences',
    { method: 'PUT', body: JSON.stringify(patch) },
    token
  );
}

export async function runAiMaintenanceAssistantApi(
  token: string,
  payload: { focusEngine?: UpdateEngineId | 'all'; question?: string }
): Promise<{ analysis: AiMaintenanceAnalysisResult }> {
  return apiJson<{ analysis: AiMaintenanceAnalysisResult }>(
    '/api/updates/assistant/analyze',
    { method: 'POST', body: JSON.stringify(payload) },
    token
  );
}

export interface ClientSwStatus {
  supported: boolean;
  updateWaiting: boolean;
  androidNativeBridgeAvailable: boolean;
}

export async function checkClientServiceWorkerAndAndroidBridge(): Promise<ClientSwStatus> {
  const androidBridge = Boolean(
    typeof window !== 'undefined' &&
      (window as unknown as { ApothecaAndroidUpdater?: unknown }).ApothecaAndroidUpdater
  );
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return { supported: false, updateWaiting: false, androidNativeBridgeAvailable: androidBridge };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      return { supported: true, updateWaiting: false, androidNativeBridgeAvailable: androidBridge };
    }
    await reg.update().catch(() => undefined);
    return {
      supported: true,
      updateWaiting: Boolean(reg.waiting),
      androidNativeBridgeAvailable: androidBridge,
    };
  } catch {
    return { supported: true, updateWaiting: false, androidNativeBridgeAvailable: androidBridge };
  }
}

export async function activateWaitingServiceWorker(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg?.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      window.location.reload();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
