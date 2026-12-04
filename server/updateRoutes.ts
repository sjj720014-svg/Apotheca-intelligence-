import type { Express } from 'express';
import type {
  AiConfigVersionRecord,
  MonitorFrequency,
  MonitorTargetType,
  UpdateEngineId,
  UpdateNotificationPreferences,
  UpdateScheduleFrequency,
} from '../src/types/apotheca.ts';
import { APP_VERSION } from '../src/utils/appVersion.ts';
import { createRateLimiter, requireAuthMiddleware } from './auth.ts';
import { proposeAndValidateAiConfig, activateAiConfigWithCheckpoint } from './engineAiUpdater.ts';
import { followScientificTarget } from './engineScientificUpdater.ts';
import {
  createDatabaseBackupCheckpoint,
  restoreDatabaseBackupCheckpoint,
} from './updateBackupAndSecurity.ts';
import {
  getUpdateNotificationPrefs,
  listUpdateCheckpoints,
  listUpdateHistoryLogs,
  saveUpdateNotificationPrefs,
} from './updateDb.ts';
import {
  applyPendingUpdateItem,
  approvePendingUpdateItem,
  configureEngineSchedule,
  getUpdateCenterOverview,
  rejectPendingUpdateItem,
  runAiMaintenanceAssistant,
  runAllEnginesCheck,
  runEngineCheckWithIsolation,
} from './updateOrchestrator.ts';

const updateMutationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'updates',
});

function parseEngineParam(raw: string): UpdateEngineId | null {
  return raw === 'app' || raw === 'ai' || raw === 'scientific' ? raw : null;
}

export function registerUpdateRoutes(app: Express): void {
  app.get('/api/updates/overview', async (req, res) => {
    try {
      const forceAudit = req.query.force === '1' || req.query.force === 'true';
      const overview = await getUpdateCenterOverview({
        userId: req.user?.id ?? null,
        forceAudit,
      });
      res.json(overview);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load Update Center overview.',
      });
    }
  });

  app.get('/api/updates/history', (req, res) => {
    const engineParam =
      typeof req.query.engine === 'string' ? parseEngineParam(req.query.engine) : null;
    const limit = Math.max(10, Math.min(200, Number(req.query.limit || 60)));
    res.json({
      history: listUpdateHistoryLogs(limit, engineParam ?? undefined),
    });
  });

  app.get('/api/updates/checkpoints', (_req, res) => {
    res.json({
      checkpoints: listUpdateCheckpoints(40),
    });
  });

  app.get('/api/updates/preferences', (req, res) => {
    res.json({
      preferences: getUpdateNotificationPrefs(req.user?.id ?? null),
    });
  });

  app.post('/api/updates/check', requireAuthMiddleware, updateMutationLimiter, async (req, res) => {
    const user = req.user!;
    try {
      const results = await runAllEnginesCheck({
        actorUserId: user.id,
        actorName: user.displayName,
        force: req.body?.force === true,
        testLiveAi: req.body?.testLiveAi === true,
      });
      const overview = await getUpdateCenterOverview({ userId: user.id, forceAudit: false });
      res.json({ results, overview });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Update ecosystem check failed.',
      });
    }
  });

  app.post(
    '/api/updates/engine/:engine/check',
    requireAuthMiddleware,
    updateMutationLimiter,
    async (req, res) => {
      const engine = parseEngineParam(req.params.engine);
      if (!engine) {
        res.status(400).json({ error: 'Invalid update engine identifier.' });
        return;
      }
      const user = req.user!;
      try {
        const result = await runEngineCheckWithIsolation({
          engine,
          actorUserId: user.id,
          actorName: user.displayName,
          force: req.body?.force === true,
          testLiveAi: req.body?.testLiveAi === true,
        });
        const overview = await getUpdateCenterOverview({ userId: user.id, forceAudit: false });
        res.json({ result, overview });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : `Check failed for ${engine} engine.`,
        });
      }
    }
  );

  app.patch(
    '/api/updates/engine/:engine/config',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const engine = parseEngineParam(req.params.engine);
      if (!engine) {
        res.status(400).json({ error: 'Invalid update engine identifier.' });
        return;
      }
      const user = req.user!;
      const frequencyRaw = req.body?.frequency;
      const frequency: UpdateScheduleFrequency | undefined =
        frequencyRaw === 'hourly' ||
        frequencyRaw === 'daily' ||
        frequencyRaw === 'weekly' ||
        frequencyRaw === 'manual'
          ? frequencyRaw
          : undefined;

      try {
        const updated = configureEngineSchedule({
          engine,
          enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
          pausedNonCritical:
            typeof req.body?.pausedNonCritical === 'boolean'
              ? req.body.pausedNonCritical
              : undefined,
          frequency,
          actorUserId: user.id,
          actorName: user.displayName,
        });
        res.json({ engineConfig: updated });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to update engine schedule.',
        });
      }
    }
  );

  app.post(
    '/api/updates/pending/:id/approve',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      try {
        const item = approvePendingUpdateItem({
          id: req.params.id,
          actorUserId: user.id,
          actorName: user.displayName,
        });
        res.json({ item });
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Pending update not found.',
        });
      }
    }
  );

  app.post(
    '/api/updates/pending/:id/reject',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : undefined;
      try {
        const item = rejectPendingUpdateItem({
          id: req.params.id,
          actorUserId: user.id,
          actorName: user.displayName,
          reason,
        });
        res.json({ item });
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Pending update not found.',
        });
      }
    }
  );

  app.post(
    '/api/updates/pending/:id/apply',
    requireAuthMiddleware,
    updateMutationLimiter,
    async (req, res) => {
      const user = req.user!;
      try {
        const result = await applyPendingUpdateItem({
          id: req.params.id,
          actorUserId: user.id,
          actorName: user.displayName,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to apply update.';
        const status = /approval/i.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400;
        res.status(status).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/updates/ai-config/propose',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      const versionLabel =
        typeof req.body?.versionLabel === 'string' ? req.body.versionLabel.trim() : '';
      const primaryModel =
        typeof req.body?.primaryModel === 'string' ? req.body.primaryModel.trim() : '';
      const fallbackModel =
        typeof req.body?.fallbackModel === 'string' ? req.body.fallbackModel.trim() : '';
      const promptSummary =
        typeof req.body?.promptSummary === 'string' ? req.body.promptSummary.trim() : '';
      const moduleId = (req.body?.moduleId || 'platform_default') as AiConfigVersionRecord['moduleId'];

      if (!versionLabel || !primaryModel || !fallbackModel || !promptSummary) {
        res.status(400).json({
          error: 'versionLabel, primaryModel, fallbackModel, and promptSummary are required.',
        });
        return;
      }

      const config = proposeAndValidateAiConfig({
        moduleId,
        versionLabel,
        primaryModel,
        fallbackModel,
        promptSummary,
        actorUserId: user.id,
        actorName: user.displayName,
      });
      res.status(config.validationPassed ? 201 : 200).json({ config });
    }
  );

  app.post(
    '/api/updates/ai-config/:id/activate',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      try {
        const config = activateAiConfigWithCheckpoint({
          configId: req.params.id,
          actorUserId: user.id,
          actorName: user.displayName,
        });
        res.json({ config });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to activate AI configuration.',
        });
      }
    }
  );

  app.post(
    '/api/updates/scientific/follow',
    requireAuthMiddleware,
    updateMutationLimiter,
    async (req, res) => {
      const user = req.user!;
      const targetName =
        typeof req.body?.targetName === 'string' ? req.body.targetName.trim() : '';
      if (!targetName || targetName.length < 2) {
        res.status(400).json({ error: 'Provide a drug, disease, compound, trial, or topic to follow.' });
        return;
      }

      const allowedTypes = new Set<MonitorTargetType>([
        'medication',
        'disease',
        'drug_class',
        'clinical_trial',
        'category',
        'topic',
      ]);
      const targetType: MonitorTargetType = allowedTypes.has(req.body?.targetType)
        ? req.body.targetType
        : 'topic';
      const frequency: MonitorFrequency =
        req.body?.frequency === 'daily' || req.body?.frequency === 'monthly'
          ? req.body.frequency
          : 'weekly';

      try {
        const result = await followScientificTarget({
          targetName,
          targetType,
          query: typeof req.body?.query === 'string' ? req.body.query.trim() : undefined,
          frequency,
          userId: user.id,
        });
        res.status(201).json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to follow research target.',
        });
      }
    }
  );

  app.post(
    '/api/updates/checkpoints',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      const label =
        typeof req.body?.label === 'string' && req.body.label.trim()
          ? req.body.label.trim()
          : `Manual Checkpoint (${new Date().toLocaleDateString()})`;
      try {
        const checkpoint = createDatabaseBackupCheckpoint({
          engine: 'all',
          label,
          checkpointType: 'manual',
          versionTag: `v${APP_VERSION}`,
          createdBy: user.displayName,
        });
        res.status(201).json({ checkpoint });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to create backup checkpoint.',
        });
      }
    }
  );

  app.post(
    '/api/updates/checkpoints/:id/rollback',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      try {
        const result = restoreDatabaseBackupCheckpoint({
          checkpointId: req.params.id,
          actorUserId: user.id,
          actorName: user.displayName,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Rollback failed.',
        });
      }
    }
  );

  app.put(
    '/api/updates/preferences',
    requireAuthMiddleware,
    updateMutationLimiter,
    (req, res) => {
      const user = req.user!;
      const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const patch: Partial<UpdateNotificationPreferences> = {};
      if (typeof b.inAppEnabled === 'boolean') patch.inAppEnabled = b.inAppEnabled;
      if (typeof b.connectFeedEnabled === 'boolean') patch.connectFeedEnabled = b.connectFeedEnabled;
      if (typeof b.notifyOnAppUpdates === 'boolean') patch.notifyOnAppUpdates = b.notifyOnAppUpdates;
      if (typeof b.notifyOnAiUpdates === 'boolean') patch.notifyOnAiUpdates = b.notifyOnAiUpdates;
      if (typeof b.notifyOnScientificUpdates === 'boolean') {
        patch.notifyOnScientificUpdates = b.notifyOnScientificUpdates;
      }
      if (typeof b.notifyOnRetractions === 'boolean') {
        patch.notifyOnRetractions = b.notifyOnRetractions;
      }
      if (
        b.frequency === 'realtime' ||
        b.frequency === 'daily_digest' ||
        b.frequency === 'weekly_digest'
      ) {
        patch.frequency = b.frequency;
      }
      if (b.minPriority === 'all' || b.minPriority === 'important' || b.minPriority === 'critical') {
        patch.minPriority = b.minPriority;
      }

      const preferences = saveUpdateNotificationPrefs(patch, user.id);
      res.json({ preferences });
    }
  );

  app.post(
    '/api/updates/assistant/analyze',
    requireAuthMiddleware,
    updateMutationLimiter,
    async (req, res) => {
      const user = req.user!;
      const focusRaw = typeof req.body?.focusEngine === 'string' ? req.body.focusEngine : 'all';
      const focusEngine: UpdateEngineId | 'all' =
        focusRaw === 'app' || focusRaw === 'ai' || focusRaw === 'scientific' ? focusRaw : 'all';
      const question =
        typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 600) : undefined;

      try {
        const analysis = await runAiMaintenanceAssistant({
          focusEngine,
          question,
          userId: user.id,
        });
        res.json({ analysis });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'AI Maintenance analysis failed.',
        });
      }
    }
  );
}
