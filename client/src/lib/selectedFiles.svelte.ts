import type { SvelteMap } from 'svelte/reactivity';
import { queryFiles, type FileSummary } from './api';
import { removeFromSelection, selectionIds } from './selection.svelte';

/** The most ids in one file query (`MAX_PAGE` on the server). */
const MAX_IDS = 500;

/** Keeps the summary of every selected file in `known`. Another window can select files that
 *  this page did not load. Files that no longer exist leave the selection. Call it during
 *  component setup. */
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
      .catch(() => {
        // The tiles stay empty. The next change of the selection tries again.
      });
    return () => {
      current = false;
    };
  });
}
