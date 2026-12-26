<script lang="ts">
  import type { LibrarySummary } from './api';
  import { chooseLibrary, pickLibrary } from './libraryChoice.svelte';

  let { libraries, onChange }: { libraries: LibrarySummary[] | null; onChange?: () => void } =
    $props();

  function change(event: Event) {
    chooseLibrary(Number((event.currentTarget as HTMLSelectElement).value));
    onChange?.();
  }
</script>

{#if libraries && libraries.length > 1}
  <label class="library-picker">
    <span>Library</span>
    <select value={pickLibrary(libraries)?.library_id} onchange={change}>
      {#each libraries as library (library.library_id)}
        <option value={library.library_id}>{library.name}</option>
      {/each}
    </select>
  </label>
{/if}

<style lang="scss">
  @use '../styles/variables' as *;

  .library-picker {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    color: $color-text-dim;
  }

  select {
    min-width: 0;
    flex: 1;
    max-width: 260px;
    padding: 4px 8px;
    font-family: inherit;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
  }
</style>
