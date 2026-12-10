import { fetchAutomations, type AutomationSummary } from './api';

let libraryId = $state<number | null>(null);
let list = $state<AutomationSummary[] | null>(null);
let request = 0;

/** Automations that accept a selection (files or folders) of the active library; null while loading. */
export function selectionAutomations(): AutomationSummary[] | null {
  return list;
}

/** Loads the list for `id`. A newer call wins; older replies are dropped. An error gives []. */
export async function loadSelectionAutomations(
  id: number | null,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  libraryId = id;
  list = null;
  const mine = ++request;
  if (id === null) return;
  let result: AutomationSummary[];
  try {
    result = await fetchAutomations({ libraryId: id, acceptsSelection: true }, fetchFn);
  } catch {
    result = [];
  }
  if (mine === request) list = result;
}

/** Loads the list again for the current library (after a save or a delete). */
export function refreshSelectionAutomations(): Promise<void> {
  return loadSelectionAutomations(libraryId);
}
