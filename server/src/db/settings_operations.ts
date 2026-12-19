import type { Db } from './index.ts';
import { ValidationError } from './errors.ts';

const LLM_SETTINGS_KEY = 'llm_settings';

export const DEFAULT_LLM_TIMEOUT_SECONDS = 120;
export const DEFAULT_LLM_MAX_CONCURRENT_REQUESTS = 1;
export const MAX_LLM_CONCURRENT_REQUESTS = 10;
export const DEFAULT_DECISION_BASE_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_DECISION_MODEL = 'typesafe/jev-1.16';
export const DEFAULT_APPLY_THRESHOLD = 0.8;
export const DEFAULT_UNCERTAIN_THRESHOLD = 0.5;

/** The endpoint of the Decision model job (an OpenRouter Decisions API). It uses the API key,
 *  the timeout, and the concurrent request limit of the LLM settings. A probability at or above
 *  `applyThreshold` applies the tag. A probability at or above `uncertainThreshold`, but below
 *  `applyThreshold`, is uncertain: the job does not apply the tag and lists the file for review. */
export type DecisionSettings = {
  decisionBaseUrl: string;
  decisionModel: string;
  applyThreshold: number;
  uncertainThreshold: number;
};

/** The server-wide LLM endpoint. `apiKey` is write-only: no route returns it. */
export type LlmSettings = {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutSeconds: number;
  maxConcurrentRequests: number;
} & DecisionSettings;

/** What a route may send to a client. It holds no key. */
export type LlmSettingsView = {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  timeoutSeconds: number;
  maxConcurrentRequests: number;
} & DecisionSettings;

/** The input of a save. `apiKey` omitted keeps the key, '' clears it, a string sets it. A
 *  Decision model field that is omitted keeps its saved value. */
export type LlmSettingsInput = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutSeconds: number;
  maxConcurrentRequests: number;
} & Partial<DecisionSettings>;

export const DECISION_DEFAULTS: DecisionSettings = {
  decisionBaseUrl: DEFAULT_DECISION_BASE_URL,
  decisionModel: DEFAULT_DECISION_MODEL,
  applyThreshold: DEFAULT_APPLY_THRESHOLD,
  uncertainThreshold: DEFAULT_UNCERTAIN_THRESHOLD,
};

const EMPTY: LlmSettings = {
  baseUrl: '',
  model: '',
  apiKey: '',
  timeoutSeconds: DEFAULT_LLM_TIMEOUT_SECONDS,
  maxConcurrentRequests: DEFAULT_LLM_MAX_CONCURRENT_REQUESTS,
  ...DECISION_DEFAULTS,
};

const isProbability = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/** Reads the Decision model fields of stored settings. A missing or bad field gets its default,
 *  and a pair of thresholds in the wrong order gets the default pair. */
function readDecisionSettings(stored: Partial<DecisionSettings>): DecisionSettings {
  const apply = isProbability(stored.applyThreshold)
    ? stored.applyThreshold
    : DEFAULT_APPLY_THRESHOLD;
  const uncertain = isProbability(stored.uncertainThreshold)
    ? stored.uncertainThreshold
    : DEFAULT_UNCERTAIN_THRESHOLD;
  const ordered = uncertain <= apply;
  return {
    decisionBaseUrl:
      typeof stored.decisionBaseUrl === 'string'
        ? stored.decisionBaseUrl
        : DEFAULT_DECISION_BASE_URL,
    decisionModel:
      typeof stored.decisionModel === 'string' ? stored.decisionModel : DEFAULT_DECISION_MODEL,
    applyThreshold: ordered ? apply : DEFAULT_APPLY_THRESHOLD,
    uncertainThreshold: ordered ? uncertain : DEFAULT_UNCERTAIN_THRESHOLD,
  };
}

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
      ...readDecisionSettings(stored),
    };
  } catch {
    return { ...EMPTY };
  }
}

/** Saves the settings. A Decision model field that is omitted gets its default on read. */
export function saveLlmSettings(
  db: Db,
  settings: Omit<LlmSettings, keyof DecisionSettings> & Partial<DecisionSettings>,
): void {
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
    decisionBaseUrl: settings.decisionBaseUrl,
    decisionModel: settings.decisionModel,
    applyThreshold: settings.applyThreshold,
    uncertainThreshold: settings.uncertainThreshold,
  };
}

/** Trims a base URL and checks it. An empty text is valid and clears the endpoint. */
function parseBaseUrl(raw: unknown, field: string): string {
  if (typeof raw !== 'string') throw new ValidationError(`${field} must be a string`);
  const url = raw.trim().replace(/\/+$/, '');
  if (url === '') return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ValidationError(`${field} must be a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError(`${field} must use http or https`);
  }
  return url;
}

/** Checks the Decision model fields of a request body. An omitted field stays omitted. */
function parseDecisionInput(raw: Record<string, unknown>): Partial<DecisionSettings> {
  const { decisionBaseUrl, decisionModel, applyThreshold, uncertainThreshold } = raw;
  const result: Partial<DecisionSettings> = {};
  if (decisionBaseUrl !== undefined) {
    result.decisionBaseUrl = parseBaseUrl(decisionBaseUrl, 'decisionBaseUrl');
  }
  if (decisionModel !== undefined) {
    if (typeof decisionModel !== 'string') {
      throw new ValidationError('decisionModel must be a string');
    }
    result.decisionModel = decisionModel.trim();
  }
  if (applyThreshold !== undefined) {
    if (!isProbability(applyThreshold)) {
      throw new ValidationError('applyThreshold must be a number from 0 to 1');
    }
    result.applyThreshold = applyThreshold;
  }
  if (uncertainThreshold !== undefined) {
    if (!isProbability(uncertainThreshold)) {
      throw new ValidationError('uncertainThreshold must be a number from 0 to 1');
    }
    result.uncertainThreshold = uncertainThreshold;
  }
  return result;
}

/** Checks a request body. An empty `baseUrl` is valid and clears the endpoint. */
export function parseLlmSettingsInput(raw: unknown): LlmSettingsInput {
  if (typeof raw !== 'object' || raw === null) {
    throw new ValidationError('Settings must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { baseUrl, model, apiKey, timeoutSeconds, maxConcurrentRequests } = record;
  const url = parseBaseUrl(baseUrl, 'baseUrl');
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
    ...parseDecisionInput(record),
  };
}

/** Merges a parsed input into the stored settings. Throws when the uncertain threshold is
 *  above the apply threshold. */
export function applyLlmSettingsInput(current: LlmSettings, input: LlmSettingsInput): LlmSettings {
  const settings: LlmSettings = {
    baseUrl: input.baseUrl,
    model: input.model,
    apiKey: input.apiKey === undefined ? current.apiKey : input.apiKey,
    timeoutSeconds: input.timeoutSeconds,
    maxConcurrentRequests: input.maxConcurrentRequests,
    decisionBaseUrl: input.decisionBaseUrl ?? current.decisionBaseUrl,
    decisionModel: input.decisionModel ?? current.decisionModel,
    applyThreshold: input.applyThreshold ?? current.applyThreshold,
    uncertainThreshold: input.uncertainThreshold ?? current.uncertainThreshold,
  };
  if (settings.uncertainThreshold > settings.applyThreshold) {
    throw new ValidationError('uncertainThreshold must not be above applyThreshold');
  }
  return settings;
}
