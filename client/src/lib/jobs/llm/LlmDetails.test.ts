import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '../../api';
import LlmDetails from './LlmDetails.svelte';

const job: JobSummary = {
  id: 'j1',
  type: 'llm',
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
          tool_calls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'add_tag', arguments: '{"tag":"cat","unsure":true}' },
            },
          ],
          finish_reason: 'tool_calls',
          usage: { prompt_tokens: 10 },
        },
        results: ['The tag was added.'],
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
          {
            tag: 'dog',
            value: null,
            outcome: 'invalid',
            reason: 'No tag in the library has this name or alias',
          },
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

describe('LlmDetails', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the endpoint, the outcomes, and the logs', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ previews: [], notFound: [] }))),
    );
    render(LlmDetails, { job, libraries: [] });

    expect(screen.getByText('http://llm.test/v1 / gemma')).toBeInTheDocument();
    expect(screen.getByText('? cat (applied)')).toBeInTheDocument();
    expect(screen.getByText('ocr: hello (duplicate)')).toBeInTheDocument();
    expect(screen.getByText('year: 2020 [number] (applied)')).toBeInTheDocument();
    expect(screen.getByText('dog (invalid)')).toBeInTheDocument();
    expect(screen.getAllByText('You tag images.', { exact: false })).toHaveLength(2);
    expect(screen.getByText('Thinking about cats')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('HTTP 500: boom');
    expect(screen.getByText('Tool definitions')).toBeInTheDocument();
  });

  it('shows one group for each file, with the parts of each turn in order', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ previews: [], notFound: [] }))),
    );
    render(LlmDetails, { job, libraries: [] });

    const cat = screen.getByLabelText('Requests for a/cat.png');
    expect(
      within(cat).getByText(/1 turn · 4 tool calls · 1 invalid · 1 unsure/),
    ).toBeInTheDocument();
    const applied = within(cat).getByLabelText('Tags applied to a/cat.png');
    expect(within(applied).getByText('year: 2020 [number]')).toBeInTheDocument();
    expect(within(applied).queryByText(/dog/)).toBeNull();
    const turn = within(cat).getByRole('region', { name: 'Turn 1' });
    const headings = within(turn)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(headings.slice(0, 3)).toEqual(['Reasoning', 'Output', 'Tool call: add_tag']);
    const call = within(turn).getAllByLabelText('Tool call add_tag')[0]!;
    expect(within(call).getByText('tag')).toBeInTheDocument();
    expect(within(call).getByText('true')).toBeInTheDocument();
    expect(within(call).getByText('The tag was added.')).toBeInTheDocument();
    expect(within(turn).getByText('Raw sent')).toBeInTheDocument();
    expect(within(turn).getByText('Raw received')).toBeInTheDocument();

    const broken = screen.getByLabelText('Requests for b/broken.png');
    expect(within(broken).getByText(/1 error/)).toBeInTheDocument();
  });

  it('lists the files to review and filters out the sure tags', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ previews: [], notFound: [] }))),
    );
    render(LlmDetails, { job, libraries: [] });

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
    expect(screen.queryByLabelText('Requests for b/broken.png')).toBeNull();
  });

  const recommendJob: JobSummary = {
    ...job,
    options: { libraryId: 3 },
    statusData: {
      ...job.statusData!,
      tagsRecommended: 2,
      recommendations: [
        {
          name: 'Corgi',
          description: 'A breed of [[dog]].',
          count: 2,
          files: [{ fileId: 5, path: 'a/cat.png' }],
        },
        { name: 'Dog', description: 'Exists now', count: 1, files: [{ fileId: 6, path: 'b.png' }] },
      ],
      exchanges: [
        {
          fileId: 5,
          path: 'a/cat.png',
          turn: 2,
          durationMs: 30,
          request: { messages: [] },
          applied: [
            { tool: 'add_tag', tag: 'cat', value: null, unsure: false, outcome: 'applied' },
            {
              tool: 'recommend_tag',
              tag: 'Corgi',
              value: null,
              unsure: false,
              outcome: 'recommended',
              description: 'A breed of [[dog]].',
            },
            { tool: 'get_tag', tag: 'pup', value: null, unsure: false, outcome: 'found' },
          ],
        },
      ],
    },
  };

  function stubApi(calls: { url: string; init?: RequestInit }[]) {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).endsWith('/tag-graph')) {
          return Promise.resolve(
            Response.json({
              tags: [{ tagId: 9, name: 'dog', color: '#ff0000', aliases: ['pup'] }],
              edges: [],
            }),
          );
        }
        if (String(url).endsWith('/tags') && init?.method === 'POST') {
          return Promise.resolve(
            Response.json({ tag: { tag: { tag_id: 12, library_id: 3 }, aliases: [] } }),
          );
        }
        return Promise.resolve(Response.json({ previews: [], notFound: [] }));
      }),
    );
  }

  it('lists the recommended tags and imports one', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    stubApi(calls);
    render(LlmDetails, { job: recommendJob, libraries: [] });

    const section = screen.getByRole('region', { name: 'Recommended tags' });
    expect(within(section).getByText('Recommended tags (2)')).toBeInTheDocument();
    const corgi = within(section).getByRole('listitem', { name: 'Recommended tag Corgi' });
    expect(within(corgi).getByText('from 2 requests')).toBeInTheDocument();
    expect(within(corgi).getByText('a/cat.png')).toHaveAttribute('data-file-id', '5');
    const dog = within(section).getByRole('listitem', { name: 'Recommended tag Dog' });
    await waitFor(() =>
      expect(within(dog).getByRole('button', { name: 'Open tag' })).toBeInTheDocument(),
    );

    await fireEvent.click(within(corgi).getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(within(corgi).getByRole('button', { name: 'Open tag' })).toBeInTheDocument(),
    );
    const post = calls.find((c) => c.init?.method === 'POST' && c.url.endsWith('/tags'))!;
    expect(post.url).toContain('/api/libraries/3/tags');
    expect(JSON.parse(String(post.init!.body))).toEqual({
      alias: 'Corgi',
      wikiText: 'A breed of [[dog]].',
    });
  });

  it('shows the turn and filters to the recommended tags', async () => {
    stubApi([]);
    render(LlmDetails, { job: recommendJob, libraries: [] });
    expect(screen.getByRole('region', { name: 'Turn 2' })).toBeInTheDocument();
    expect(screen.getByText(/does not have turns 1 to 1/)).toBeInTheDocument();
    expect(screen.getByText('Look up: pup (found)')).toBeInTheDocument();
    expect(screen.getByText('New tag: Corgi (recommended)')).toBeInTheDocument();

    await fireEvent.click(screen.getByLabelText('Show only recommended tags'));
    expect(screen.getByText('New tag: Corgi (recommended)')).toBeInTheDocument();
    expect(screen.queryByText('cat (applied)')).toBeNull();
    expect(screen.queryByText('Look up: pup (found)')).toBeNull();
  });

  it('renders nothing without status data', () => {
    const { container } = render(LlmDetails, {
      job: { ...job, statusData: null },
      libraries: [],
    });
    expect(container.querySelector('section')).toBeNull();
  });
});
