import { describe, expect, it, vi } from 'vitest';
import { handleSuggestionKey, type SuggestionKeyHandlers } from './keys';

function press(key: string, h: Partial<SuggestionKeyHandlers>, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
  const handlers: SuggestionKeyHandlers = {
    count: 3,
    active: 0,
    setActive: vi.fn(),
    pick: vi.fn(),
    dismiss: vi.fn(),
    ...h,
  };
  const used = handleSuggestionKey(event, handlers);
  return { used, event, handlers };
}

describe('handleSuggestionKey', () => {
  it('does nothing when the list is closed', () => {
    const { used, event } = press('Tab', { count: 0 });
    expect(used).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  it('wraps the arrow keys, and starts from no highlight', () => {
    expect(press('ArrowDown', { active: 2 }).handlers.setActive).toHaveBeenCalledWith(0);
    expect(press('ArrowUp', { active: 0 }).handlers.setActive).toHaveBeenCalledWith(2);
    expect(press('ArrowDown', { active: -1 }).handlers.setActive).toHaveBeenCalledWith(0);
    expect(press('ArrowUp', { active: -1 }).handlers.setActive).toHaveBeenCalledWith(2);
  });

  it('picks with Tab, the first row when none is highlighted', () => {
    const tab = press('Tab', { active: 1 });
    expect(tab.handlers.pick).toHaveBeenCalledWith(1);
    expect(tab.event.defaultPrevented).toBe(true);
    expect(press('Tab', { active: -1 }).handlers.pick).toHaveBeenCalledWith(0);
  });

  it('lets Shift+Tab move the focus', () => {
    const { used, handlers } = press('Tab', {}, { shiftKey: true });
    expect(used).toBe(false);
    expect(handlers.pick).not.toHaveBeenCalled();
  });

  it('picks with Enter only when a row is highlighted', () => {
    expect(press('Enter', { active: 2 }).handlers.pick).toHaveBeenCalledWith(2);
    const none = press('Enter', { active: -1 });
    expect(none.used).toBe(false);
    expect(none.handlers.pick).not.toHaveBeenCalled();
  });

  it('dismisses with Escape', () => {
    expect(press('Escape', {}).handlers.dismiss).toHaveBeenCalled();
  });
});
