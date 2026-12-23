<script lang="ts">
  import { fetchLibraries, type LibrarySummary } from '../lib/api';
  import FileBrowser from '../lib/browse/FileBrowser.svelte';
  import { setActiveLibraryId } from '../lib/contextmenu/contextmenu.svelte';
  import { connectSelection } from '../lib/selection.svelte';

  let { debounceMs = 300 }: { debounceMs?: number } = $props();

  // The page shows the caller's first library.
  let libraries = $state<LibrarySummary[] | null>(null);
  let librariesError = $state<string | null>(null);
  const library = $derived(libraries?.[0] ?? null);

  $effect(() => {
    fetchLibraries()
      .then((libs) => (libraries = libs))
      .catch((e) => (librariesError = e instanceof Error ? e.message : String(e)));
  });

  $effect(() => {
    setActiveLibraryId(library?.library_id ?? null);
  });

  $effect(() => {
    if (library) connectSelection(library.library_id);
  });
</script>

<div class="browse-page">
  <h1 class="visually-hidden">Browse</h1>
  {#if librariesError}
    <p class="error">{librariesError}</p>
  {:else if libraries === null}
    <p class="placeholder">Loading library…</p>
  {:else if library === null}
    <p class="placeholder">Create a library first to browse its files.</p>
  {:else}
    {#key library.library_id}
      <FileBrowser {library} {debounceMs} stateKey="browse" />
    {/key}
  {/if}
</div>

<style lang="scss">
  @use '../styles/variables' as *;

  .browse-page {
    display: flex;
    flex-direction: column;
    height: 100vh;

    > .placeholder,
    > .error {
      margin: 0;
      padding: 16px;
      font-size: 13px;
    }
  }

  .placeholder {
    color: $color-text-dim;
  }

  .error {
    color: $color-error;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
