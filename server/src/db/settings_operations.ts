import type { Db } from './index.ts';
import { ValidationError } from './errors.ts';

const LLM_SETTINGS_KEY = 'llm_settings';

export const DEFAULT_LLM_TIMEOUT_SECONDS = 120;
export const DEFAULT_LLM_MAX_CONCURRENT_REQUESTS = 1;
export const MAX_LLM_CONCURRENT_REQUESTS = 10;

/** The server-wide LLM endpoint. `apiKey` is write-only: no route returns it. */
export type LlmSettings = {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutSeconds: number;
  maxConcurrentRequests: number;
};

/** What a route may send to a client. It holds no key. */
export type LlmSettingsView = {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  timeoutSeconds: number;
  maxConcurrentRequests: number;
};

/** The input of a save. `apiKey` omitted keeps the key, '' clears it, a string sets it. */
export type LlmSettingsInput = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutSeconds: number;
  maxConcurrentRequests: number;
};

const EMPTY: LlmSettings = {
  baseUrl: '',
  model: '',
  apiKey: '',
  timeoutSeconds: DEFAULT_LLM_TIMEOUT_SECONDS,
  maxConcurrentRequests: DEFAULT_LLM_MAX_CONCURRENT_REQUESTS,
};

export function getLlmSettings(db: Db): LlmSettings {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(LLM_SETTINGS_KEY) as
    { value: string } | undefined;
  if (!row) return { ...EMPTY };
  try {
    const stored = JSON.parse(row.value) as Partial<LlmSettings>;
    return {
      baseUrl: typeof stored.baseUrl === 'string' ? stored.baseUrl : '',
      model: typeof stored.model === 'string' ? stored.model : '',
      apiKey: typeof stored.apiKey === 'string' ? stored.apiKey : '',
      timeoutSeconds:
        typeof stored.timeoutSeconds === 'number'
          ? stored.timeoutSeconds
          : DEFAULT_LLM_TIMEOUT_SECONDS,
      maxConcurrentRequests:
        typeof stored.maxConcurrentRequests === 'number' &&
        Number.isInteger(stored.maxConcurrentRequests)
          ? Math.min(Math.max(stored.maxConcurrentRequests, 1), MAX_LLM_CONCURRENT_REQUESTS)
          : DEFAULT_LLM_MAX_CONCURRENT_REQUESTS,
    };
  } catch {
    return { ...EMPTY };
  }
}

export function saveLlmSettings(db: Db, settings: LlmSettings): void {
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(LLM_SETTINGS_KEY, JSON.stringify(settings));
}

export function presentLlmSettings(settings: LlmSettings): LlmSettingsView {
  return {
    baseUrl: settings.baseUrl,
    model: settings.model,
    hasApiKey: settings.apiKey !== '',
    timeoutSeconds: settings.timeoutSeconds,
    maxConcurrentRequests: settings.maxConcurrentRequests,
  };
}

/** Checks a request body. An empty `baseUrl` is valid and clears the endpoint. */
export function parseLlmSettingsInput(raw: unknown): LlmSettingsInput {
  if (typeof raw !== 'object' || raw === null) {
    throw new ValidationError('Settings must be an object');
  }
  const { baseUrl, model, apiKey, timeoutSeconds, maxConcurrentRequests } = raw as Record<
    string,
    unknown
  >;
  if (typeof baseUrl !== 'string') throw new ValidationError('baseUrl must be a string');
  const url = baseUrl.trim().replace(/\/+$/, '');
  if (url !== '') {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ValidationError('baseUrl must be a valid URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ValidationError('baseUrl must use http or https');
    }
  }
  if (typeof model !== 'string') throw new ValidationError('model must be a string');
  if (apiKey !== undefined && typeof apiKey !== 'string') {
    throw new ValidationError('apiKey must be a string');
  }
  const timeout = timeoutSeconds ?? DEFAULT_LLM_TIMEOUT_SECONDS;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > 600) {
    throw new ValidationError('timeoutSeconds must be an integer from 1 to 600');
  }
  const concurrent = maxConcurrentRequests ?? DEFAULT_LLM_MAX_CONCURRENT_REQUESTS;
  if (
    typeof concurrent !== 'number' ||
    !Number.isInteger(concurrent) ||
    concurrent < 1 ||
    concurrent > MAX_LLM_CONCURRENT_REQUESTS
  ) {
    throw new ValidationError(
      `maxConcurrentRequests must be an integer from 1 to ${MAX_LLM_CONCURRENT_REQUESTS}`,
    );
  }
  return {
    baseUrl: url,
    model: model.trim(),
    ...(apiKey !== undefined ? { apiKey: apiKey.trim() } : {}),
    timeoutSeconds: timeout,
    maxConcurrentRequests: concurrent,
  };
}

/** Merges a parsed input into the stored settings. */
export function applyLlmSettingsInput(current: LlmSettings, input: LlmSettingsInput): LlmSettings {
  return {
    baseUrl: input.baseUrl,
    model: input.model,
    apiKey: input.apiKey === undefined ? current.apiKey : input.apiKey,
    timeoutSeconds: input.timeoutSeconds,
    maxConcurrentRequests: input.maxConcurrentRequests,
  };
}
