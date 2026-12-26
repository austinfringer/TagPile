<script lang="ts">
  import TagChip from '../TagChip.svelte';

  let {
    name,
    color,
    alias,
    parentName,
    fileCount,
  }: {
    name: string;
    color: string | null;
    alias?: string | null;
    parentName?: string | null;
    fileCount: number;
  } = $props();
</script>

<TagChip {name} {color} />
{#if alias && alias !== name}<span class="meta">alias “{alias}”</span>{/if}
{#if parentName}<span class="meta">({parentName})</span>{/if}
<span class="count">{fileCount} {fileCount === 1 ? 'file' : 'files'}</span>
