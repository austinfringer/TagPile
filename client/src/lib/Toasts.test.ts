import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import Toasts from './Toasts.svelte';
import { dismissToast, showToast, toasts } from './toast.svelte';

afterEach(() => {
  cleanup();
  for (const t of [...toasts()]) dismissToast(t.id);
});

describe('Toasts', () => {
  it('shows a toast message', async () => {
    render(Toasts);
    showToast('Hello');
    expect(await screen.findByText('Hello')).toBeTruthy();
  });

  it('removes a toast on Dismiss', async () => {
    render(Toasts);
    showToast('Hello');
    await fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Hello')).toBeNull();
  });
});
