import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '../../api';
import SingleTurnLlmDetails from './SingleTurnLlmDetails.svelte';

const job: JobSummary = {
  id: 'j1',
  type: 'single-turn-llm',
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
    tools: [{ type: 'function', function: { name: 'add_tag' } }],
    filesToReview: 1,
    review: [
      {
        fileId: 5,
        path: 'a/cat.png',
        entries: [{ tool: 'add_tag', tag: 'cat', value: null, unsure: true, outcome: 'applied' }],
      },
    ],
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
          { tag: 'cat', value: null, unsure: true, outcome: 'applied' },
          {
            tag: 'ocr',
            value: 'hello',
            valueType: 'text',
            unsure: false,
            outcome: 'duplicate',
            reason: 'The tag is already on the file',
          },
          { tag: 'year', value: '2020', valueType: 'number', unsure: false, outcome: 'applied' },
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

describe('SingleTurnLlmDetails', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the endpoint, the outcomes, and the logs', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ previews: [], notFound: [] }))),
    );
    render(SingleTurnLlmDetails, { job, libraries: [] });

    expect(screen.getByText('http://llm.test/v1 / gemma')).toBeInTheDocument();
    expect(screen.getByText('? cat (applied)')).toBeInTheDocument();
    expect(screen.getByText('ocr: hello (duplicate)')).toBeInTheDocument();
    expect(screen.getByText('year: 2020 [number] (applied)')).toBeInTheDocument();
    expect(screen.getByText('dog (invalid)')).toBeInTheDocument();
    expect(screen.getByText('You tag images.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Thinking about cats')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('HTTP 500: boom');
    expect(screen.getByText('Tool definitions')).toBeInTheDocument();
  });

  it('lists the files to review and filters out the sure tags', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ previews: [], notFound: [] }))),
    );
    render(SingleTurnLlmDetails, { job, libraries: [] });

    const review = screen.getByRole('region', { name: 'Files to review' });
    expect(within(review).getByText('Files to review (1)')).toBeInTheDocument();
    expect(within(review).getByRole('button', { name: /a\/cat\.png/ })).toHaveAttribute(
      'data-file-id',
      '5',
    );
    expect(within(review).getByText('? cat')).toBeInTheDocument();

    await fireEvent.click(screen.getByLabelText('Show only unsure tags'));
    expect(screen.getByText('? cat (applied)')).toBeInTheDocument();
    expect(screen.queryByText('ocr: hello (duplicate)')).toBeNull();
    expect(screen.queryByText('dog (invalid)')).toBeNull();
    expect(screen.queryByLabelText('Request for b/broken.png')).toBeNull();
  });

  it('renders nothing without status data', () => {
    const { container } = render(SingleTurnLlmDetails, {
      job: { ...job, statusData: null },
      libraries: [],
    });
    expect(container.querySelector('section')).toBeNull();
  });
});
