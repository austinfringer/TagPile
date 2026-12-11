import { Router } from 'express';
import type { Db } from '../db/index.ts';
import {
  applyLlmSettingsInput,
  getLlmSettings,
  parseLlmSettingsInput,
  presentLlmSettings,
  saveLlmSettings,
} from '../db/settings_operations.ts';
import type { LlmClient } from '../services/llmClient.ts';
import { requireAdmin, sendError } from './util.ts';

type SettingsDeps = {
  db: Db;
  llmClient: LlmClient;
};

export function settingsRouter({ db, llmClient }: SettingsDeps) {
  const router = Router();

  router.get('/settings/llm', (req, res) => {
    if (!requireAdmin(db, req, res)) return;
    res.status(200).json({ settings: presentLlmSettings(getLlmSettings(db)) });
  });

  router.put('/settings/llm', (req, res) => {
    if (!requireAdmin(db, req, res)) return;
    try {
      const input = parseLlmSettingsInput(req.body);
      const settings = applyLlmSettingsInput(getLlmSettings(db), input);
      saveLlmSettings(db, settings);
      res.status(200).json({ settings: presentLlmSettings(settings) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/settings/llm/test', async (req, res) => {
    if (!requireAdmin(db, req, res)) return;
    const settings = getLlmSettings(db);
    if (settings.baseUrl === '') {
      return res
        .status(200)
        .json({ ok: false, error: 'No endpoint is set. Save the settings first.' });
    }
    try {
      const models = await llmClient.listModels(settings);
      res.status(200).json({ ok: true, models });
    } catch (err) {
      res.status(200).json({ ok: false, error: (err as Error).message });
    }
  });

  return router;
}
