import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Api from '../../api';
import LlmOptions from './LlmOptions.svelte';
import { DEFAULT_LLM_PROMPT } from './prompt';

const node = (tagId: number, name: string, isCategory = false) => ({
  tagId,
  name,
  color: null,
  isCategory,
  fileCount: 0,
  parentName: null,
  aliases: [],
});

vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  fetchTagGraph: vi.fn(async () => ({
    tags: [node(1, 'animals', true), node(2, 'cat'), node(3, 'dog')],
    edges: [2, 3].map((child) => ({
      subjectTagId: child,
      tagId: 1,
      parent: true,
      primary: true,
      component: false,
      valueCount: 0,
    })),
  })),
  fetchLlmTools: vi.fn(async () =>
    ['add_tag', 'get_tag', 'recommend_tag'].map((name) => ({
      type: 'function',
      function: { name, description: `Default ${name}.`, parameters: { type: 'object' } },
    })),
  ),
}));

describe('LlmOptions', () => {
  afterEach(() => cleanup());

  it('emits null until a tag is chosen', async () => {
    const onChange = vi.fn();
    render(LlmOptions, { libraryId: 3, onChange });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    expect(screen.getByLabelText('Prompt')).toHaveValue(DEFAULT_LLM_PROMPT);
  });

  it('emits null when the prompt is empty', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { tags: [{ tagId: 1, tagName: 'cat' }] },
      onChange,
    });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({})));
    await fireEvent.input(screen.getByLabelText('Prompt'), { target: { value: '  ' } });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    await fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({})));
  });

  it('restores options and emits changes to the tools and hint', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: {
        prompt: 'Tag it',
        maxImageSize: 512,
        tools: ['add_tag'],
        tags: [{ tagId: 1, tagName: 'cat' }],
      },
      onChange,
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        prompt: 'Tag it',
        tools: ['add_tag'],
        tags: [{ tagId: 1, tagName: 'cat' }],
        maxImageSize: 512,
        maxTurns: 1,
      }),
    );

    await fireEvent.input(screen.getByLabelText('Hint for tag 1'), {
      target: { value: ' Read the text ' },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        prompt: 'Tag it',
        tools: ['add_tag'],
        tags: [{ tagId: 1, tagName: 'cat', hint: 'Read the text' }],
        maxImageSize: 512,
        maxTurns: 1,
      }),
    );
  });

  it('accepts no tags, with add_tag on or off', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { prompt: 'Describe', tags: [] },
      onChange,
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ tools: ['add_tag'] })),
    );
    await fireEvent.click(screen.getByLabelText('Tool add_tag'));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        prompt: 'Describe',
        tools: [],
        tags: [],
        maxImageSize: 1024,
        maxTurns: 1,
      }),
    );
  });

  it('adds and removes tag rows and rejects a bad image size', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { tags: [{ tagId: 1, tagName: 'cat' }] },
      onChange,
    });
    await fireEvent.click(screen.getByRole('button', { name: '+ Add tag' }));
    expect(screen.getByLabelText('Tag 2')).toBeInTheDocument();
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    await fireEvent.click(screen.getByRole('button', { name: 'Remove tag 2' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({})));
    await fireEvent.input(screen.getByLabelText('Max image size'), { target: { value: '100' } });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
  });

  it('emits maxTurns and needs 2 turns for get_tag', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { prompt: 'Tag it', tools: ['add_tag'], tags: [{ tagId: 1, tagName: 'cat' }] },
      onChange,
    });
    await fireEvent.click(screen.getByLabelText('Tool get_tag'));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    expect(screen.getByRole('alert')).toHaveTextContent('get_tag needs 2 or more turns');
    await fireEvent.input(screen.getByLabelText('Max turns'), { target: { value: '4' } });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ tools: ['add_tag', 'get_tag'], maxTurns: 4 }),
      ),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await fireEvent.input(screen.getByLabelText('Max turns'), { target: { value: '21' } });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
  });

  it('restores maxTurns from a saved job', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { prompt: 'Tag it', tools: ['recommend_tag'], tags: [], maxTurns: 3 },
      onChange,
    });
    expect(screen.getByLabelText('Max turns')).toHaveValue(3);
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ tools: ['recommend_tag'], maxTurns: 3 }),
      ),
    );
  });

  it('edits a tool description and shows the tool JSON', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { prompt: 'Tag it', tools: ['add_tag'], tags: [] },
      onChange,
    });
    const box = screen.getByLabelText('Description of add_tag');
    await waitFor(() => expect(box).toHaveValue('Default add_tag.'));
    expect(screen.queryByLabelText('Description of get_tag')).toBeNull();
    await fireEvent.input(box, { target: { value: 'Tag the file.' } });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ toolDescriptions: { add_tag: 'Tag the file.' } }),
      ),
    );
    const json = JSON.parse(screen.getByLabelText('Tool JSON').textContent ?? '');
    expect(json).toEqual([
      expect.objectContaining({
        function: expect.objectContaining({ name: 'add_tag', description: 'Tag the file.' }),
      }),
    ]);
    await fireEvent.click(screen.getByRole('button', { name: 'Reset add_tag to default' }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ toolDescriptions: expect.anything() }),
      ),
    );
  });

  it('restores a saved tool description', async () => {
    render(LlmOptions, {
      libraryId: 3,
      initial: { tools: ['add_tag'], tags: [], toolDescriptions: { add_tag: 'Saved.' } },
      onChange: vi.fn(),
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Description of add_tag')).toHaveValue('Saved.'),
    );
  });

  it('emits recursive and shows the expanded tags', async () => {
    const onChange = vi.fn();
    render(LlmOptions, {
      libraryId: 3,
      initial: { tools: ['add_tag'], tags: [{ tagId: 1, tagName: 'animals' }] },
      onChange,
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ tags: [{ tagId: 1, tagName: 'animals' }] }),
      ),
    );
    expect(screen.queryByLabelText('Expanded tags')).toBeNull();
    await fireEvent.click(screen.getByLabelText('Recursive tag 1'));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ tags: [{ tagId: 1, tagName: 'animals', recursive: true }] }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Expanded tags')).toHaveTextContent('cat, dog'),
    );
  });
});
