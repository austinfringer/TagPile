import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import JsonImportOptions from './JsonImportOptions.svelte';

describe('JsonImportOptions', () => {
  afterEach(() => cleanup());

  it('adds direct paths, each with its own creation options', async () => {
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
    await fireEvent.click(screen.getByLabelText('Create if missing for JSON path 2'));

    //The color inherits by default; path 1 keeps no creation options.
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [
          { path: 'author.name', direct: true },
          { path: 'people', direct: true, createIfMissing: true, color: null },
        ],
      }),
    );
    expect(screen.getByLabelText('Inherit color for JSON path 2')).toBeChecked();
    expect(screen.queryByLabelText('Color for created tags of JSON path 2')).toBeNull();
    expect(screen.queryByLabelText('Parent for created tags of JSON path 1')).toBeNull();

    await fireEvent.click(screen.getByLabelText('Inherit color for JSON path 2'));
    await fireEvent.input(screen.getByLabelText('Color for created tags of JSON path 2'), {
      target: { value: '#00ff00' },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [
          { path: 'author.name', direct: true },
          { path: 'people', direct: true, createIfMissing: true, color: '#00ff00' },
        ],
      }),
    );

    const table = screen.getByRole('table', { name: 'JSON paths' });
    //Header, two path rows, and one creation row for each direct path.
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(within(table).getByRole('columnheader', { name: 'JSON path' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Tag to apply' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Direct' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
  });

  it('restores the creation options of each path', async () => {
    const onChange = vi.fn();
    render(JsonImportOptions, {
      libraryId: 3,
      initial: {
        paths: [
          { path: 'author.name', tagId: 7, tagName: 'Author' },
          {
            path: 'people',
            direct: true,
            createIfMissing: true,
            parentTagId: 9,
            parentName: 'People',
            color: '#123456',
          },
          { path: 'genres', direct: true, createIfMissing: true, color: null },
        ],
      },
      onChange,
    });

    expect(screen.getByLabelText('JSON path 1')).toHaveValue('author.name');
    expect(screen.getByText('Author')).toBeInTheDocument();
    expect(screen.getByLabelText('Create if missing for JSON path 2')).toBeChecked();
    expect(screen.getByText('People')).toBeInTheDocument();
    expect(screen.getByLabelText('Color for created tags of JSON path 2')).toHaveValue('#123456');
    expect(screen.getByLabelText('Inherit color for JSON path 3')).toBeChecked();

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [
          { path: 'author.name', tagId: 7, tagName: 'Author' },
          {
            path: 'people',
            direct: true,
            createIfMissing: true,
            parentTagId: 9,
            parentName: 'People',
            color: '#123456',
          },
          { path: 'genres', direct: true, createIfMissing: true, color: null },
        ],
      }),
    );
  });

  it('moves the legacy job-wide creation options to each direct path', async () => {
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

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        paths: [
          { path: 'author.name', tagId: 7, tagName: 'Author' },
          {
            path: 'people',
            direct: true,
            createIfMissing: true,
            parentTagId: 9,
            parentName: 'People',
            color: '#123456',
          },
        ],
      }),
    );
  });
});
