import { describe, expect, it } from 'vitest';
import {
  appliedTags,
  groupByFile,
  prettyResult,
  sentParts,
  splitThink,
  turnView,
  type AppliedEntry,
  type Exchange,
} from './exchangeView';

const exchange = (over: Partial<Exchange>): Exchange => ({
  fileId: 1,
  path: 'a.png',
  durationMs: 1,
  request: { messages: [] },
  applied: [],
  ...over,
});

describe('groupByFile', () => {
  it('groups by file in first-request order and sorts the turns', () => {
    const logs = groupByFile([
      exchange({ fileId: 2, path: 'b.png', turn: 2 }),
      exchange({ fileId: 1, turn: 1 }),
      exchange({ fileId: 2, path: 'b.png', turn: 3 }),
      exchange({ fileId: 1, turn: 2 }),
    ]);
    expect(logs.map((log) => log.fileId)).toEqual([2, 1]);
    expect(logs[0]!.turns.map((t) => t.turn)).toEqual([2, 3]);
    expect(logs[0]!.earlierTurnsMissing).toBe(true);
    expect(logs[1]!.earlierTurnsMissing).toBe(false);
  });

  it('treats an exchange with no turn as turn 1', () => {
    expect(groupByFile([exchange({})])[0]!.earlierTurnsMissing).toBe(false);
  });
});

describe('appliedTags', () => {
  it('lists the added tags of all turns one time each', () => {
    const entry = (over: Partial<AppliedEntry>): AppliedEntry => ({
      tool: 'add_tag',
      tag: 'cat',
      value: null,
      valueType: null,
      unsure: false,
      outcome: 'applied',
      ...over,
    });
    const [log] = groupByFile([
      exchange({
        turn: 1,
        applied: [
          entry({}),
          entry({ tag: 'dog', outcome: 'invalid' }),
          entry({ tool: 'get_tag', tag: 'cat', outcome: 'found' }),
        ],
      }),
      exchange({
        turn: 2,
        applied: [
          entry({ outcome: 'duplicate' }),
          entry({ tag: 'color', value: 'red', valueType: 'text', unsure: true }),
          entry({ tool: 'recommend_tag', tag: 'corgi', outcome: 'recommended' }),
        ],
      }),
    ]);
    expect(appliedTags(log!).map((e) => [e.tag, e.value])).toEqual([
      ['cat', null],
      ['color', 'red'],
    ]);
  });
});

describe('splitThink', () => {
  it('splits a think block from the output', () => {
    expect(splitThink('<think> hmm </think>\nDone')).toEqual({ reasoning: 'hmm', output: 'Done' });
    expect(splitThink('<think>cut off')).toEqual({ reasoning: 'cut off', output: '' });
    expect(splitThink('Plain')).toEqual({ reasoning: null, output: 'Plain' });
  });
});

describe('turnView', () => {
  const response = {
    status: 200,
    content: 'Done',
    tool_calls: [] as unknown[],
    finish_reason: 'tool_calls',
    usage: {
      prompt_tokens: 10,
      completion_tokens: 5,
      completion_tokens_details: { reasoning_tokens: 3 },
    },
  };

  it('pairs each call with its entry and result', () => {
    const view = turnView(
      exchange({
        response: {
          ...response,
          reasoning_content: 'Why',
          tool_calls: [
            { id: 'c1', function: { name: 'add_tag', arguments: '{"tag":"cat","value":2}' } },
            { id: 'c2', function: { name: 'get_tag', arguments: 'not json' } },
          ],
        },
        applied: [
          { tool: 'add_tag', tag: 'cat', value: '2', outcome: 'applied' },
          { tool: 'get_tag', tag: null, value: null, outcome: 'invalid', reason: 'bad' },
        ],
        results: ['The tag and the value were added.', 'Error: bad'],
      }),
    );
    expect(view.reasoning).toBe('Why');
    expect(view.output).toBe('Done');
    expect(view.usage).toEqual({ prompt: 10, completion: 5, reasoning: 3, total: null });
    expect(view.calls[0]).toMatchObject({
      id: 'c1',
      name: 'add_tag',
      args: [
        { name: 'tag', value: 'cat' },
        { name: 'value', value: '2' },
      ],
      result: 'The tag and the value were added.',
    });
    expect(view.calls[1]).toMatchObject({ name: 'get_tag', args: null, rawArgs: 'not json' });
  });

  it('takes the reasoning from a think block when the reply has no reasoning field', () => {
    const view = turnView(exchange({ response: { ...response, content: '<think>x</think>y' } }));
    expect(view).toMatchObject({ reasoning: 'x', output: 'y' });
  });

  it('keeps an entry with no matching raw call', () => {
    const view = turnView(
      exchange({
        response,
        applied: [{ tool: 'add_tag', tag: 'cat', value: null, outcome: 'applied' }],
      }),
    );
    expect(view.calls[0]).toMatchObject({ name: 'add_tag', args: null, result: null });
  });
});

describe('sentParts', () => {
  it('lists the text and image parts of each message', () => {
    expect(
      sentParts([
        { role: 'system', content: 'Prompt' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Meta' },
            { type: 'image_url', image_url: { url: '[image: 1x1 JPEG, 1 KB]' } },
          ],
        },
        { role: 'tool', tool_call_id: 'c1', content: 'ok' },
      ]),
    ).toEqual([
      { role: 'system', toolCallId: null, kind: 'text', text: 'Prompt' },
      { role: 'user', toolCallId: null, kind: 'text', text: 'Meta' },
      { role: 'user', toolCallId: null, kind: 'image', text: '[image: 1x1 JPEG, 1 KB]' },
      { role: 'tool', toolCallId: 'c1', kind: 'text', text: 'ok' },
    ]);
  });
});

describe('prettyResult', () => {
  it('indents JSON and keeps other text', () => {
    expect(prettyResult('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyResult('Plain')).toBe('Plain');
  });
});
