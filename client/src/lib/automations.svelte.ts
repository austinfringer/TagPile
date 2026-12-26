import { fetchAutomations, type AutomationSummary } from './api';

let libraryId = $state<number | null>(null);
let list = $state<AutomationSummary[] | null>(null);
let request = 0;

export function selectionAutomations(): AutomationSummary[] | null {
  return list;
}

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

export function refreshSelectionAutomations(): Promise<void> {
  return loadSelectionAutomations(libraryId);
}
