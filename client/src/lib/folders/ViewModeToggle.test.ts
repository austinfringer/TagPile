import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import ViewModeToggle from './ViewModeToggle.svelte';

describe('ViewModeToggle', () => {
  afterEach(cleanup);

  it('marks the current mode and switches the bound mode', async () => {
    render(ViewModeToggle, { mode: 'grid' });
    const grid = screen.getByRole('button', { name: 'Grid' });
    const folders = screen.getByRole('button', { name: 'Folders' });
    expect(grid).toHaveAttribute('aria-pressed', 'true');
    expect(folders).toHaveAttribute('aria-pressed', 'false');

    await fireEvent.click(folders);
    expect(folders).toHaveAttribute('aria-pressed', 'true');
    expect(grid).toHaveAttribute('aria-pressed', 'false');
  });
});
