export interface SuggestionKeyHandlers {
  count: number;
  active: number;
  setActive: (index: number) => void;
  pick: (index: number) => void;
  dismiss: () => void;
  stopPropagation?: boolean;
}

export function handleSuggestionKey(event: KeyboardEvent, h: SuggestionKeyHandlers): boolean {
  if (h.count === 0) return false;
  const use = (action: () => void, stop = false) => {
    event.preventDefault();
    if (stop && h.stopPropagation) event.stopPropagation();
    action();
    return true;
  };
  switch (event.key) {
    case 'ArrowDown':
      return use(() => h.setActive((h.active + 1) % h.count));
    case 'ArrowUp':
      return use(() => h.setActive(h.active <= 0 ? h.count - 1 : h.active - 1));
    case 'Tab':
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      return use(() => h.pick(Math.min(Math.max(h.active, 0), h.count - 1)), true);
    case 'Enter':
      if (h.active < 0) return false;
      return use(() => h.pick(Math.min(h.active, h.count - 1)), true);
    case 'Escape':
      return use(h.dismiss, true);
    default:
      return false;
  }
}

export const optionId = (listId: string, index: number) => `${listId}-option-${index}`;
