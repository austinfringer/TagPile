<script lang="ts">
  import TagChip from '../TagChip.svelte';

  let {
    name,
    color,
    alias,
    parentName,
    fileCount,
  }: {
    /** The primary alias. */
    name: string;
    color: string | null;
    /** The alias that matched, when it is not the primary alias. */
    alias?: string | null;
    parentName?: string | null;
    fileCount: number;
  } = $props();
</script>

<!-- One tag row of a suggestion list. The row parts get their styles from SuggestionList. -->
<TagChip {name} {color} />
{#if alias && alias !== name}<span class="meta">alias “{alias}”</span>{/if}
{#if parentName}<span class="meta">({parentName})</span>{/if}
<span class="count">{fileCount} {fileCount === 1 ? 'file' : 'files'}</span>
