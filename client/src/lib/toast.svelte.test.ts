import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, showToast, toasts, TOAST_MS } from './toast.svelte';

function clearToasts() {
  for (const t of [...toasts()]) dismissToast(t.id);
}

describe('toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearToasts();
    vi.useRealTimers();
  });

  it('adds a toast and removes it after TOAST_MS', () => {
    showToast('Hello', 'success');
    expect(toasts().map((t) => [t.message, t.kind])).toEqual([['Hello', 'success']]);
    vi.advanceTimersByTime(TOAST_MS);
    expect(toasts()).toHaveLength(0);
  });

  it('dismissToast removes the toast at once', () => {
    const id = showToast('Hello');
    dismissToast(id);
    expect(toasts()).toHaveLength(0);
  });

  it('drops the oldest toast when a 6th one arrives', () => {
    for (let i = 1; i <= 6; i++) showToast(`m${i}`);
    expect(toasts().map((t) => t.message)).toEqual(['m2', 'm3', 'm4', 'm5', 'm6']);
  });
});
