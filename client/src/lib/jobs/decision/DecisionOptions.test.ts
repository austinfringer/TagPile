import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Api from '../../api';
import DecisionOptions from './DecisionOptions.svelte';
import { DEFAULT_DECISION_INSTRUCTIONS } from './questions';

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
}));

describe('DecisionOptions', () => {
  afterEach(() => cleanup());

  it('emits null until a tag is chosen', async () => {
    const onChange = vi.fn();
    render(DecisionOptions, { libraryId: 3, onChange });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    expect(screen.getByLabelText('Instructions')).toHaveValue(DEFAULT_DECISION_INSTRUCTIONS);
  });

  it('restores options and emits the question text', async () => {
    const onChange = vi.fn();
    render(DecisionOptions, {
      libraryId: 3,
      initial: {
        instructions: 'Look.',
        maxImageSize: 512,
        questions: [{ tagId: 2, tagName: 'cat' }],
      },
      onChange,
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        instructions: 'Look.',
        questions: [{ tagId: 2, tagName: 'cat' }],
        maxImageSize: 512,
      }),
    );
    await fireEvent.input(screen.getByLabelText('Text of question 1'), {
      target: { value: ' Is a {tag} here? ' },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        instructions: 'Look.',
        questions: [{ tagId: 2, tagName: 'cat', text: 'Is a {tag} here?' }],
        maxImageSize: 512,
      }),
    );
  });

  it('needs recursive for a category and lists the tags it adds', async () => {
    const onChange = vi.fn();
    render(DecisionOptions, {
      libraryId: 3,
      initial: { questions: [{ tagId: 1, tagName: 'animals' }] },
      onChange,
    });
    expect(await screen.findByText(/"animals" is a category/)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(null);

    await fireEvent.click(screen.getByLabelText('Recursive question 1'));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          questions: [{ tagId: 1, tagName: 'animals', recursive: true }],
        }),
      ),
    );
    expect(screen.getByText(/The job asks 2 questions/)).toBeInTheDocument();
    expect(screen.getByLabelText('Question tags')).toHaveTextContent('cat, dog');
  });

  it('emits null for an image size out of range', async () => {
    const onChange = vi.fn();
    render(DecisionOptions, {
      libraryId: 3,
      initial: { questions: [{ tagId: 2, tagName: 'cat' }] },
      onChange,
    });
    await fireEvent.input(screen.getByLabelText('Max image size'), { target: { value: '2000' } });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
  });
});
