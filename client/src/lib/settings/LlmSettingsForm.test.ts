import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LlmSettingsForm from './LlmSettingsForm.svelte';

function stubFetch(hasApiKey = false) {
  const fetchFn = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/settings/llm/test') {
      return Promise.resolve(Response.json({ ok: true, models: ['gemma', 'llama'] }));
    }
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      return Promise.resolve(
        Response.json({
          settings: {
            baseUrl: body.baseUrl,
            model: body.model,
            hasApiKey: body.apiKey === undefined ? hasApiKey : body.apiKey !== '',
            timeoutSeconds: body.timeoutSeconds,
            maxConcurrentRequests: body.maxConcurrentRequests,
            decisionBaseUrl: body.decisionBaseUrl,
            decisionModel: body.decisionModel,
            applyThreshold: body.applyThreshold,
            uncertainThreshold: body.uncertainThreshold,
          },
        }),
      );
    }
    return Promise.resolve(
      Response.json({
        settings: {
          baseUrl: 'http://x/v1',
          model: 'm',
          hasApiKey,
          timeoutSeconds: 60,
          maxConcurrentRequests: 4,
          decisionBaseUrl: 'https://or.test/api/v1',
          decisionModel: 'typesafe/jev-1.16',
          applyThreshold: 0.8,
          uncertainThreshold: 0.5,
        },
      }),
    );
  });
  vi.stubGlobal('fetch', fetchFn);
  return fetchFn;
}

const putBody = (fetchFn: ReturnType<typeof stubFetch>) => {
  const call = fetchFn.mock.calls.find(([, init]) => init?.method === 'PUT');
  return JSON.parse(String(call?.[1]?.body));
};

describe('LlmSettingsForm', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads settings and saves without a key when the key field is empty', async () => {
    const fetchFn = stubFetch(true);
    render(LlmSettingsForm);
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('m'));
    expect(screen.getByLabelText('Endpoint')).toHaveValue('http://x/v1');

    expect(screen.getByLabelText('Max concurrent requests')).toHaveValue(4);

    await fireEvent.input(screen.getByLabelText('Model'), { target: { value: 'gemma' } });
    await fireEvent.input(screen.getByLabelText('Max concurrent requests'), {
      target: { value: '6' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(putBody(fetchFn)).toEqual({
      baseUrl: 'http://x/v1',
      model: 'gemma',
      timeoutSeconds: 60,
      maxConcurrentRequests: 6,
      decisionBaseUrl: 'https://or.test/api/v1',
      decisionModel: 'typesafe/jev-1.16',
      applyThreshold: 0.8,
      uncertainThreshold: 0.5,
    });
  });

  it('loads and saves the decision settings', async () => {
    const fetchFn = stubFetch();
    render(LlmSettingsForm);
    await waitFor(() =>
      expect(screen.getByLabelText('Decision model')).toHaveValue('typesafe/jev-1.16'),
    );
    expect(screen.getByLabelText('Decision endpoint')).toHaveValue('https://or.test/api/v1');
    await fireEvent.input(screen.getByLabelText('Application threshold (0 to 1)'), {
      target: { value: '0.9' },
    });
    await fireEvent.input(screen.getByLabelText('Uncertain threshold (0 to 1)'), {
      target: { value: '0.3' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Settings saved.');
    expect(putBody(fetchFn)).toMatchObject({ applyThreshold: 0.9, uncertainThreshold: 0.3 });
  });

  it('sends a new key and clears a saved key', async () => {
    const fetchFn = stubFetch(true);
    render(LlmSettingsForm);
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('m'));

    await fireEvent.input(screen.getByLabelText('API key'), { target: { value: 'secret' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Settings saved.');
    expect(putBody(fetchFn).apiKey).toBe('secret');

    await fireEvent.click(screen.getByLabelText(/Clear key on save/));
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByLabelText(/Clear key on save/)).toBeNull());
    const puts = fetchFn.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(puts[1]?.[1]?.body)).apiKey).toBe('');
  });

  it('shows the model list after a test', async () => {
    stubFetch();
    render(LlmSettingsForm);
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('m'));
    await fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText(/Models: gemma, llama/)).toBeInTheDocument();
  });

  it('shows a test failure', async () => {
    const fetchFn = stubFetch();
    render(LlmSettingsForm);
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('m'));
    fetchFn.mockImplementationOnce(() =>
      Promise.resolve(Response.json({ ok: false, error: 'HTTP 401' })),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText(/Test failed: HTTP 401/)).toBeInTheDocument();
  });
});
