/** Keyboard handling for an input that owns a suggestion list (a combobox). */
export interface SuggestionKeyHandlers {
  /** The number of rows in the open list. 0 means the list is closed. */
  count: number;
  /** The highlighted row. -1 means no row is highlighted. */
  active: number;
  setActive: (index: number) => void;
  pick: (index: number) => void;
  dismiss: () => void;
  /** Stop Tab, Enter, and Escape here, so a modal around the input does not also act on them. */
  stopPropagation?: boolean;
}

/** The keys of every suggestion list:
 *  - ArrowDown and ArrowUp move through the rows and wrap around.
 *  - Tab picks the highlighted row, else the first row. Shift+Tab moves the focus as usual.
 *  - Enter picks the highlighted row. With no highlighted row, the caller gets Enter.
 *  - Escape closes the list.
 *  Returns true when it used the key. */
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

/** The id of row `index` in the list with id `listId`, for `aria-activedescendant`. */
export const optionId = (listId: string, index: number) => `${listId}-option-${index}`;
