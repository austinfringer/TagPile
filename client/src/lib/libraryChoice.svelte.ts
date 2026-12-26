import type { LibrarySummary } from './api';

const KEY = 'tagpile.library';

function load(): number | null {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return Number.isInteger(saved) && saved > 0 ? saved : null;
  } catch {
    return null;
  }
}

let chosen = $state(load());

export function chooseLibrary(libraryId: number | null): void {
  chosen = libraryId;
  try {
    if (libraryId === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(libraryId));
  } catch {}
}

export function pickLibrary(libraries: LibrarySummary[] | null): LibrarySummary | null {
  return libraries?.find((l) => l.library_id === chosen) ?? libraries?.[0] ?? null;
}
