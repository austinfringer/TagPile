import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import JsonImportOptions from './JsonImportOptions.svelte';

describe('JsonImportOptions', () => {
  afterEach(() => cleanup());

  it('adds independent direct paths and reports them with shared creation options', async () => {
    const onChange = vi.fn();
    render(JsonImportOptions, { libraryId: 3, onChange });

    await fireEvent.input(screen.getByLabelText('JSON path 1'), {
      target: { value: 'author.name' },
    });
    await fireEvent.click(screen.getByLabelText('Direct mode for JSON path 1'));

    expect(screen.getByLabelText('Tag to apply for JSON path 1')).toBeDisabled();
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [{ path: 'author.name', direct: true }],
      }),
    );

    await fireEvent.click(screen.getByRole('button', { name: '+ Add JSON path' }));
    await fireEvent.input(screen.getByLabelText('JSON path 2'), {
      target: { value: 'people' },
    });
    await fireEvent.click(screen.getByLabelText('Direct mode for JSON path 2'));
    await fireEvent.click(screen.getByLabelText('Create if missing'));

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [
          { path: 'author.name', direct: true },
          { path: 'people', direct: true },
        ],
        createIfMissing: true,
        color: '#e74c3c',
      }),
    );
    const table = screen.getByRole('table', { name: 'JSON paths' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('columnheader', { name: 'JSON path' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Tag to apply' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Direct' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
  });

  it('restores rows, tags, and creation options from an initial value', async () => {
    const onChange = vi.fn();
    render(JsonImportOptions, {
      libraryId: 3,
      initial: {
        paths: [
          { path: 'author.name', tagId: 7, tagName: 'Author' },
          { path: 'people', direct: true },
        ],
        createIfMissing: true,
        parentTagId: 9,
        parentName: 'People',
        color: '#123456',
      },
      onChange,
    });

    expect(screen.getByLabelText('JSON path 1')).toHaveValue('author.name');
    expect(screen.getByLabelText('JSON path 2')).toHaveValue('people');
    expect(screen.getByText('Author')).toBeInTheDocument();
    expect(screen.getByLabelText('Direct mode for JSON path 2')).toBeChecked();
    expect(screen.getByLabelText('Create if missing')).toBeChecked();
    expect(screen.getByText('People')).toBeInTheDocument();
    expect(screen.getByLabelText('Color for created tags')).toHaveValue('#123456');

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [
          { path: 'author.name', tagId: 7, tagName: 'Author' },
          { path: 'people', direct: true },
        ],
        createIfMissing: true,
        parentTagId: 9,
        parentName: 'People',
        color: '#123456',
      }),
    );
  });
});
