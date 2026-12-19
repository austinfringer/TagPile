<script lang="ts">
  import type { FileSummary } from '../api';
  import { ensurePreviews, previewAsset, previewSource } from '../previews.svelte';

  let {
    file,
    selected = false,
    missing = false,
    size = 'medium',
    primaryFileId = null,
    onclick,
    ondblclick,
  }: {
    file: FileSummary;
    selected?: boolean;
    /** Dims the tile: the file is gone from the disk. */
    missing?: boolean;
    /** Tile size: scales the tile width and preview height. */
    size?: 'small' | 'medium' | 'large';
    /** Set when the file is a member of a group: tags and selection use the primary. */
    primaryFileId?: number | null;
    onclick?: (event: MouseEvent) => void;
    ondblclick?: (event: MouseEvent) => void;
  } = $props();

  const copies = $derived(file.memberCount + 1);

  /** The preview image from the shared store, or null when the file has none; the tile then
   *  falls back to the extension placeholder. */
  const preview = $derived(previewSource(file.fileId));

  $effect(() => ensurePreviews([file.fileId]));

  /** Hover animation. A preview can have a `strip` asset (a video has one): square frames side
   *  by side in one image, with the count in `info.frames`. The tile loads it on the first
   *  hover, then moves the background to the next frame on a timer. */
  const FRAME_MS = 450;
  const strip = $derived(previewAsset(file.fileId, 'strip'));
  const frames = $derived(Number(strip?.info.frames) || 0);
  let stripUrl = $state<string | null>(null);
  let frame = $state(0);
  let hovering = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  function stop() {
    hovering = false;
    clearInterval(timer);
    timer = undefined;
    frame = 0;
  }

  function play() {
    if (frames > 1 && hovering && timer === undefined) {
      frame = 0;
      timer = setInterval(() => (frame = (frame + 1) % frames), FRAME_MS);
    }
  }

  function onenter() {
    if (!strip || frames < 2) return;
    hovering = true;
    if (stripUrl === strip.url) return play();
    const url = strip.url;
    const image = new Image();
    image.onload = () => {
      stripUrl = url;
      play();
    };
    image.src = url;
  }

  $effect(() => stop);

  /** Uppercase extension for the preview placeholder: from the record first, else the
   *  filename suffix. */
  const extension = $derived.by(() => {
    const raw = file.extension ?? /\.([^.]+)$/.exec(file.name)?.[1] ?? null;
    return raw ? raw.toUpperCase() : null;
  });
</script>

<button
  type="button"
  class="tile"
  class:selected
  class:missing
  class:small={size === 'small'}
  class:large={size === 'large'}
  aria-pressed={selected}
  title={file.path}
  data-context="file"
  data-file-id={primaryFileId ?? file.fileId}
  data-location-file-id={primaryFileId != null ? file.fileId : undefined}
  data-file-name={file.name}
  onmouseenter={onenter}
  onmouseleave={stop}
  onclick={(e) => onclick?.(e)}
  ondblclick={(e) => ondblclick?.(e)}
>
  <span class="preview">
    {#if preview}
      <img src={preview} alt="" />
      {#if stripUrl && frame > 0}
        <span
          class="strip"
          style:background-image="url({stripUrl})"
          style:background-size="{frames * 100}% 100%"
          style:background-position="{(frame / (frames - 1)) * 100}% 0"
        ></span>
      {/if}
    {:else if extension}
      <span class="extension">{extension}</span>
    {/if}
    {#if file.memberCount > 0}
      <span class="badge" title="{copies} copies of this image">×{copies}</span>
    {:else if primaryFileId != null}
      <span class="badge" title="A copy of another file. Tags are shared with its group.">≈</span>
    {/if}
  </span>
  <span class="name">{file.name}</span>
</button>

<style lang="scss">
  @use '../../styles/variables' as *;

  .tile {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: 150px;
    padding: 0;
    overflow: hidden;
    font-family: inherit;
    background: $color-chip-bg;
    border: 2px solid transparent;
    border-radius: 2px;
    cursor: pointer;

    &.selected {
      border-color: $color-jobs-accent;
    }

    &.missing {
      opacity: 0.5;
    }

    &.small {
      width: 110px;
    }

    &.large {
      width: 220px;
    }
  }

  .preview {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    aspect-ratio: 1 / 1;
    background: $color-panel-bg;
  }

  .preview img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .badge {
    position: absolute;
    top: 3px;
    right: 3px;
    padding: 1px 4px;
    font-size: 10px;
    font-weight: 600;
    line-height: 1.2;
    color: $color-text-strong;
    pointer-events: none;
    background: $color-chip-bg;
    border-radius: 2px;
    opacity: 0.9;
  }

  .strip {
    position: absolute;
    inset: 0;
    background-repeat: no-repeat;
    pointer-events: none;
  }

  .extension {
    font-size: 16px;
    font-weight: 600;
    color: $color-text-dim;
  }

  .name {
    display: block;
    width: 100%;
    padding: 3px;
    overflow: hidden;
    font-size: 10px;
    font-weight: 600;
    line-height: 1;
    color: $color-text-strong;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
