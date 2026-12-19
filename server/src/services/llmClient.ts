import type { LlmSettings } from '../db/settings_operations.ts';

export type FetchFn = typeof fetch;

export type LlmChatResult = { status: number; body: unknown };

export type LlmClient = {
  /** POSTs to `{baseUrl}/chat/completions`. It throws on a network error, a timeout, an
   *  abort, an HTTP error status, or a reply that is not JSON. */
  chat(
    settings: LlmSettings,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<LlmChatResult>;
  /** POSTs to `{decisionBaseUrl}/decisions` (the OpenRouter Decisions API) with the same key,
   *  timeout, and errors as `chat`. */
  decide(
    settings: LlmSettings,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<LlmChatResult>;
  /** GETs `{baseUrl}/models` and returns the model ids. */
  listModels(settings: LlmSettings): Promise<string[]>;
};

export class LlmRequestError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'LlmRequestError';
    this.status = status;
  }
}

const headersFor = (settings: LlmSettings, json: boolean): Record<string, string> => ({
  ...(json ? { 'Content-Type': 'application/json' } : {}),
  Accept: 'application/json',
  ...(settings.apiKey !== '' ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
});

const timeoutSignal = (settings: LlmSettings, signal?: AbortSignal): AbortSignal => {
  const timeout = AbortSignal.timeout(settings.timeoutSeconds * 1000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
};

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!response.ok) {
    throw new LlmRequestError(
      `HTTP ${response.status}: ${text.slice(0, 500) || response.statusText}`,
      response.status,
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new LlmRequestError('The reply is not valid JSON', response.status);
  }
}

export function createLlmClient(fetchFn: FetchFn = fetch): LlmClient {
  async function post(
    settings: LlmSettings,
    url: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<LlmChatResult> {
    const combined = timeoutSignal(settings, signal);
    try {
      const response = await fetchFn(url, {
        method: 'POST',
        headers: headersFor(settings, true),
        body: JSON.stringify(body),
        signal: combined,
      });
      return { status: response.status, body: await readJson(response) };
    } catch (error) {
      if (error instanceof LlmRequestError) throw error;
      if (signal?.aborted) throw new LlmRequestError('The request was halted');
      if (combined.aborted) {
        throw new LlmRequestError(`The request timed out after ${settings.timeoutSeconds} s`);
      }
      throw new LlmRequestError((error as Error).message);
    }
  }

  return {
    chat: (settings, body, signal) =>
      post(settings, `${settings.baseUrl}/chat/completions`, body, signal),

    decide: (settings, body, signal) =>
      post(settings, `${settings.decisionBaseUrl}/decisions`, body, signal),

    async listModels(settings) {
      const combined = timeoutSignal(settings);
      try {
        const response = await fetchFn(`${settings.baseUrl}/models`, {
          method: 'GET',
          headers: headersFor(settings, false),
          signal: combined,
        });
        const json = (await readJson(response)) as { data?: unknown };
        const data = Array.isArray(json?.data) ? json.data : [];
        return data
          .map((entry) => (entry as { id?: unknown })?.id)
          .filter((id): id is string => typeof id === 'string');
      } catch (error) {
        if (error instanceof LlmRequestError) throw error;
        if (combined.aborted) {
          throw new LlmRequestError(`The request timed out after ${settings.timeoutSeconds} s`);
        }
        throw new LlmRequestError((error as Error).message);
      }
    },
  };
}
