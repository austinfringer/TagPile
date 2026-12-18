/** Data for the tag browser: the full tag graph of a library and the tag counts of a view
 *  or a selection. Call the `create*` functions during component initialization. Both
 *  load again after a tag change (`relationshipStamp`) and on `refresh()`. */

import {
  fetchTagCounts,
  fetchTagGraph,
  type TagCounts,
  type TagCountScope,
  type TagGraph,
} from '../api';
import { relationshipStamp } from '../contextmenu/contextmenu.svelte';

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface TagGraphLoader {
  readonly graph: TagGraph | null;
  readonly error: string | null;
  /** Loads the graph again, for example after a file got a tag. */
  refresh(): void;
}

export function createTagGraphLoader(options: { libraryId: () => number | null }): TagGraphLoader {
  let graph = $state<TagGraph | null>(null);
  let error = $state<string | null>(null);
  let version = $state(0);
  let request = 0;
  let loadedLibrary: number | null = null;

  $effect(() => {
    const libraryId = options.libraryId();
    void relationshipStamp();
    void version;
    if (libraryId === null) return;
    if (loadedLibrary !== libraryId) graph = null;
    const id = ++request;
    fetchTagGraph(libraryId)
      .then((result) => {
        if (id !== request) return;
        graph = result;
        loadedLibrary = libraryId;
        error = null;
      })
      .catch((e) => {
        if (id === request) error = errorMessage(e);
      });
  });

  return {
    get graph() {
      return graph;
    },
    get error() {
      return error;
    },
    refresh() {
      version++;
    },
  };
}

export interface TagCountsLoader {
  /** The counts of the last scope that loaded, or null before the first load. */
  readonly counts: TagCounts | null;
  /** True when the selection had more files than the server counts. */
  readonly truncated: boolean;
  refresh(): void;
}

/** The tag counts of `scope`. A new scope loads after `debounceMs`; the old counts stay on
 *  show until then. A null scope clears the counts. */
export function createTagCounts(options: {
  libraryId: () => number | null;
  scope: () => TagCountScope | null;
  debounceMs?: number;
}): TagCountsLoader {
  let counts = $state<TagCounts | null>(null);
  let truncated = $state(false);
  let version = $state(0);
  let request = 0;

  $effect(() => {
    const libraryId = options.libraryId();
    const scope = options.scope();
    void relationshipStamp();
    void version;
    if (libraryId === null || scope === null) {
      counts = null;
      return;
    }
    const timer = setTimeout(() => {
      const id = ++request;
      fetchTagCounts(libraryId, scope)
        .then((result) => {
          if (id !== request) return;
          counts = result.counts;
          truncated = result.truncated;
        })
        .catch(() => {
          // A bad search query has no counts: show none until the query is valid.
          if (id === request) counts = {};
        });
    }, options.debounceMs ?? 150);
    return () => clearTimeout(timer);
  });

  return {
    get counts() {
      return counts;
    },
    get truncated() {
      return truncated;
    },
    refresh() {
      version++;
    },
  };
}
