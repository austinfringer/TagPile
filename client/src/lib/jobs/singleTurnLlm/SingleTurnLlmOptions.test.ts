import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SingleTurnLlmOptions from './SingleTurnLlmOptions.svelte';
import { DEFAULT_SINGLE_TURN_PROMPT } from './prompt';

describe('SingleTurnLlmOptions', () => {
  afterEach(() => cleanup());

  it('emits null until a tag is chosen', async () => {
    const onChange = vi.fn();
    render(SingleTurnLlmOptions, { libraryId: 3, onChange });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    expect(screen.getByLabelText('Prompt')).toHaveValue(DEFAULT_SINGLE_TURN_PROMPT);
  });

  it('emits null when the prompt is empty', async () => {
    const onChange = vi.fn();
    render(SingleTurnLlmOptions, {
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
    render(SingleTurnLlmOptions, {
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
      }),
    );
  });

  it('turns add_tag off and then accepts no tags', async () => {
    const onChange = vi.fn();
    render(SingleTurnLlmOptions, {
      libraryId: 3,
      initial: { prompt: 'Describe', tags: [] },
      onChange,
    });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    await fireEvent.click(screen.getByLabelText('Tool add_tag'));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        prompt: 'Describe',
        tools: [],
        tags: [],
        maxImageSize: 1024,
      }),
    );
  });

  it('adds and removes tag rows and rejects a bad image size', async () => {
    const onChange = vi.fn();
    render(SingleTurnLlmOptions, {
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
});
