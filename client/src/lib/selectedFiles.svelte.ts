import type { SvelteMap } from 'svelte/reactivity';
import { queryFiles, type FileSummary } from './api';
import { removeFromSelection, selectionIds } from './selection.svelte';

const MAX_IDS = 500;

export function loadSelectedFiles(
  libraryId: () => number | null,
  known: SvelteMap<number, FileSummary>,
): void {
  $effect(() => {
    const library = libraryId();
    if (library === null) return;
    const missing = selectionIds()
      .filter((id) => !known.has(id))
      .slice(0, MAX_IDS);
    if (missing.length === 0) return;
    let current = true;
    queryFiles(library, missing)
      .then((res) => {
        if (!current) return;
        for (const file of res.files) known.set(file.fileId, file);
        removeFromSelection(res.notFound);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  });
}
