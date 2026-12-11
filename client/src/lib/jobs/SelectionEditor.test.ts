import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SelectionEditor from './SelectionEditor.svelte';

describe('SelectionEditor', () => {
  afterEach(() => cleanup());

  it('selects the whole library by default for a directory-only job', async () => {
    const onChange = vi.fn();
    render(SelectionEditor, {
      support: { directories: true, files: false },
      value: null,
      onChange,
    });

    expect(screen.getByRole('radio', { name: 'Whole library' })).toBeChecked();
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({ directories: ['.'], ignorePaths: [] }, true),
    );
  });

  it('emits each folder line for the folders choice', async () => {
    const onChange = vi.fn();
    render(SelectionEditor, {
      support: { directories: true, files: true },
      value: { directories: ['.'], ignorePaths: [] },
      onChange,
    });

    await fireEvent.click(screen.getByRole('radio', { name: 'These folders' }));
    await fireEvent.input(screen.getByRole('textbox', { name: 'Folders' }), {
      target: { value: 'a\nb/c' },
    });

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        { directories: ['a', 'b/c'], ignorePaths: [] },
        true,
      ),
    );
  });

  it('marks a parent-directory segment invalid', async () => {
    const onChange = vi.fn();
    render(SelectionEditor, {
      support: { directories: true, files: false },
      value: null,
      onChange,
    });

    await fireEvent.click(screen.getByRole('radio', { name: 'These folders' }));
    await fireEvent.input(screen.getByRole('textbox', { name: 'Folders' }), {
      target: { value: '../x' },
    });

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({ directories: ['../x'], ignorePaths: [] }, false),
    );
  });

  it('hides the no-default choice when files are unsupported', () => {
    render(SelectionEditor, {
      support: { directories: true, files: false },
      value: null,
      onChange: vi.fn(),
    });

    expect(
      screen.queryByRole('radio', { name: 'No default (choose files when it runs)' }),
    ).not.toBeInTheDocument();
  });

  it('emits the ignore list', async () => {
    const onChange = vi.fn();
    render(SelectionEditor, {
      support: { directories: true, files: false },
      value: null,
      onChange,
    });

    await fireEvent.input(screen.getByRole('textbox', { name: 'Ignore list' }), {
      target: { value: '*.tmp\n\nnode_modules' },
    });

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        { directories: ['.'], ignorePaths: ['*.tmp', 'node_modules'] },
        true,
      ),
    );
  });

  it('restores a starting value', () => {
    render(SelectionEditor, {
      support: { directories: true, files: true },
      value: { directories: ['a', 'b/c'], ignorePaths: ['*.tmp'] },
      onChange: vi.fn(),
    });

    expect(screen.getByRole('radio', { name: 'These folders' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'Folders' })).toHaveValue('a\nb/c');
    expect(screen.getByRole('textbox', { name: 'Ignore list' })).toHaveValue('*.tmp');
  });
});
