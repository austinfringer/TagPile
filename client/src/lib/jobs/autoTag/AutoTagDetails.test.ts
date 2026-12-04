import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '../../api';
import AutoTagDetails from './AutoTagDetails.svelte';

const job: JobSummary = {
  id: 'j1',
  type: 'auto-tag',
  status: 'complete',
  userId: null,
  automationId: null,
  automationName: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:01Z',
  startedAt: '2026-01-01T00:00:00Z',
  completedAt: '2026-01-01T00:00:01Z',
  error: null,
  options: null,
  statusData: {
    state: 'complete',
    endpoint: { baseUrl: 'http://llm.test/v1', model: 'gemma' },
    tools: { type: 'function', function: { name: 'apply_tag' } },
    exchanges: [
      {
        fileId: 5,
        path: 'a/cat.png',
        durationMs: 120,
        request: { messages: [{ role: 'system', content: 'You tag images.' }] },
        response: {
          status: 200,
          content: 'Done',
          reasoning_content: 'Thinking about cats',
          tool_calls: [{ id: 'c1' }],
          finish_reason: 'tool_calls',
          usage: { prompt_tokens: 10 },
        },
        applied: [
          { tag: 'cat', value: null, outcome: 'applied' },
          {
            tag: 'ocr',
            value: 'hello',
            outcome: 'duplicate',
            reason: 'The value is already on the file',
          },
          { tag: 'dog', value: null, outcome: 'invalid', reason: 'The tag is not in the list' },
        ],
      },
      {
        fileId: 6,
        path: 'b/broken.png',
        durationMs: 5,
        request: { messages: [] },
        error: 'HTTP 500: boom',
        applied: [],
      },
    ],
  },
  canManage: true,
};

describe('AutoTagDetails', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the endpoint, the outcomes, and the logs', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ previews: [], notFound: [] }))),
    );
    render(AutoTagDetails, { job, libraries: [] });

    expect(screen.getByText('http://llm.test/v1 / gemma')).toBeInTheDocument();
    expect(screen.getByText('cat (applied)')).toBeInTheDocument();
    expect(screen.getByText('ocr: hello (duplicate)')).toBeInTheDocument();
    expect(screen.getByText('dog (invalid)')).toBeInTheDocument();
    expect(screen.getByText('You tag images.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Thinking about cats')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('HTTP 500: boom');
    expect(screen.getByText('Tool definition')).toBeInTheDocument();
  });

  it('renders nothing without status data', () => {
    const { container } = render(AutoTagDetails, {
      job: { ...job, statusData: null },
      libraries: [],
    });
    expect(container.querySelector('section')).toBeNull();
  });
});
