import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PathBar from './PathBar.svelte';

function stubComplete(directories: string[]) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ directories }));
  });
  return urls;
}

function setup(path = 'a/b') {
  const onNavigate = vi.fn();
  render(PathBar, { rootLabel: 'Photos', path, libraryId: 3, onNavigate, debounceMs: 1 });
  return onNavigate;
}

describe('PathBar', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows breadcrumbs that navigate', async () => {
    const onNavigate = setup();
    expect(screen.getAllByRole('button').map((b) => b.textContent?.trim())).toEqual([
      'Photos',
      'a',
      'b',
      'Edit',
    ]);
    await fireEvent.click(screen.getByRole('button', { name: 'a' }));
    expect(onNavigate).toHaveBeenCalledWith('a');
    await fireEvent.click(screen.getByRole('button', { name: 'Photos' }));
    expect(onNavigate).toHaveBeenLastCalledWith('');
  });

  it('opens a text input from the edit button and navigates on Enter', async () => {
    const onNavigate = setup();
    await fireEvent.click(screen.getByRole('button', { name: 'Edit path' }));
    const input = await screen.findByRole<HTMLInputElement>('combobox');
    expect(input).toHaveValue('a/b');
    await fireEvent.input(input, { target: { value: '/x//y/' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onNavigate).toHaveBeenCalledWith('x/y');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('Escape and blur cancel the edit', async () => {
    const onNavigate = setup();
    await fireEvent.click(screen.getByRole('button', { name: 'Edit path' }));
    await fireEvent.keyDown(await screen.findByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Edit path' }));
    await fireEvent.blur(await screen.findByRole('combobox'));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('completes folder names with the arrow keys, Tab, and Enter', async () => {
    const urls = stubComplete(['alpha', 'alps']);
    const onNavigate = setup('');
    await fireEvent.click(screen.getByRole('button', { name: 'Edit path' }));
    const input = await screen.findByRole<HTMLInputElement>('combobox');
    await fireEvent.input(input, { target: { value: 'x/al' } });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    expect(urls.at(-1)).toContain('path=x');
    expect(urls.at(-1)).toContain('prefix=al');

    // Tab accepts the first name.
    await fireEvent.keyDown(input, { key: 'Tab' });
    expect(input).toHaveValue('x/alpha/');

    await fireEvent.input(input, { target: { value: 'x/al' } });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    await fireEvent.keyDown(input, { key: 'ArrowDown' });
    await fireEvent.keyDown(input, { key: 'ArrowDown' });
    // Enter accepts the highlighted name and does not navigate.
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('x/alps/');
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
