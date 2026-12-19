<script lang="ts">
  import { untrack } from 'svelte';
  import {
    fetchFile,
    fileContentUrl,
    queryFiles,
    type FileGroup,
    type FileGroupMember,
    type FileSummary,
    type QueriedFile,
  } from '../api';
  import { extensionLabel, formatBytes, formatDate } from '../format';
  import Icon from '../Icon.svelte';
  import { ensurePreviews, previewSource } from '../previews.svelte';
  import FileTagList from '../tag/FileTagList.svelte';
  import type { TagGraphIndex } from '../tagGraph/model';
  import { tagStore } from '../tagStore.svelte';
  import { viewerKind } from './viewers';
  import { FIT, ZOOM_STEP, panBy, zoomAt, type ZoomState } from './zoom';

  let {
    libraryId,
    fileIds,
    filesById,
    startIndex = 0,
    autoplay = false,
    onClose,
    onTagClick,
    tagIndex,
  }: {
    libraryId: number;
    /** The files to show, in order. */
    fileIds: number[];
    filesById: ReadonlyMap<number, FileSummary>;
    /** Index in `fileIds` to open on. */
    startIndex?: number;
    /** Starts the slideshow when the viewer opens. */
    autoplay?: boolean;
    onClose: () => void;
    /** A click on a tag in the info panel. Omit to show the tags as plain chips. */
    onTagClick?: (tagName: string) => void;
    /** The tag graph of the library. Omit it to load the graph in the info panel. */
    tagIndex?: TagGraphIndex | null;
  } = $props();

  /** Choices for the time that the slideshow shows each file. */
  const INTERVALS = [2, 3, 5, 10, 30];
  /** Number of thumbnails on each side of the current file in the filmstrip. */
  const STRIP_RADIUS = 6;

  let index = $state(untrack(() => startIndex));
  /** The file list can change under the viewer; keep the index in range. */
  const clamped = $derived(Math.min(Math.max(index, 0), fileIds.length - 1));
  const fileId = $derived(fileIds[clamped] as number | undefined);
  const file = $derived(fileId === undefined ? undefined : filesById.get(fileId));

  /** A file whose content the browser could not load or decode. */
  let failedId = $state<number | null>(null);
  const kind = $derived(fileId === failedId ? 'none' : viewerKind(file));

  function step(delta: number) {
    if (fileIds.length === 0) return;
    index = (clamped + delta + fileIds.length) % fileIds.length;
  }

  // ---- Zoom and pan (images) ----

  // ---- Group copies ----

  /** The group of the slide, loaded only when the slide has members. */
  let loadedGroup = $state<{ fileId: number; group: FileGroup | null } | null>(null);
  const hasGroup = $derived((file?.memberCount ?? 0) > 0);
  const group = $derived(
    loadedGroup !== null && loadedGroup.fileId === fileId ? loadedGroup.group : null,
  );
  /** The copy the user picked on the current slide, or null for the slide's own file. */
  let copyPick = $state<number | null>(null);
  const shownId = $derived(copyPick ?? fileId);
  const members = $derived(group?.members ?? []);
  const copyIndex = $derived(members.findIndex((member) => member.fileId === shownId));
  const shownName = $derived(
    shownId === fileId ? (file?.name ?? '') : memberName(members[copyIndex]),
  );

  function memberName(member: FileGroupMember | undefined): string {
    const path = member?.locations[0]?.path ?? '';
    return path.split(/[\\/]/).pop() ?? path;
  }

  $effect(() => {
    // A new slide starts on its own file.
    void fileId;
    copyPick = null;
  });

  $effect(() => {
    const id = fileId;
    if (id === undefined || !hasGroup) return;
    let cancelled = false;
    fetchFile(libraryId, id)
      .then((res) => {
        if (!cancelled) loadedGroup = { fileId: id, group: res.group };
      })
      .catch(() => {
        // The slide shows no copies.
      });
    return () => {
      cancelled = true;
    };
  });

  /** Shows the next or previous copy in the group, wrapping at the ends. */
  function stepCopy(delta: number) {
    if (members.length === 0) return;
    const next = (copyIndex + delta + members.length) % members.length;
    pickCopy(members[next]?.fileId ?? fileId ?? 0);
  }

  function pickCopy(id: number) {
    copyPick = id === fileId ? null : id;
  }

  $effect(() => ensurePreviews(members.map((member) => member.fileId)));

  let zoom = $state<ZoomState>(FIT);
  let stage = $state<HTMLElement | null>(null);
  /** The last pointer position of a pan in progress. */
  let drag = $state<{ x: number; y: number } | null>(null);

  $effect(() => {
    void fileId;
    zoom = FIT;
    drag = null;
  });

  const stageSize = () => ({ width: stage?.clientWidth ?? 0, height: stage?.clientHeight ?? 0 });

  /** The pointer position in pixels from the center of the stage. */
  function pointOf(event: MouseEvent): { x: number; y: number } {
    const rect = stage?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    };
  }

  function zoomBy(factor: number, point = { x: 0, y: 0 }) {
    if (kind === 'image') zoom = zoomAt(zoom, factor, point, stageSize());
  }

  function onWheel(event: WheelEvent) {
    if (kind !== 'image') return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, pointOf(event));
  }

  /** The Previous and Next buttons are on the stage; they do not zoom or pan. */
  const onButton = (event: Event) =>
    event.target instanceof Element && event.target.closest('button') !== null;

  function onDoubleClick(event: MouseEvent) {
    if (kind !== 'image' || onButton(event)) return;
    zoom = zoom.scale > 1 ? FIT : zoomAt(FIT, 2.5, pointOf(event), stageSize());
  }

  function onPointerDown(event: PointerEvent) {
    if (kind !== 'image' || zoom.scale <= 1 || event.button !== 0 || onButton(event)) return;
    drag = { x: event.clientX, y: event.clientY };
    stage?.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag) return;
    zoom = panBy(zoom, event.clientX - drag.x, event.clientY - drag.y, stageSize());
    drag = { x: event.clientX, y: event.clientY };
  }

  // ---- Slideshow ----

  let playing = $state(untrack(() => autoplay));
  let seconds = $state(5);
  let media = $state<HTMLMediaElement | null>(null);

  $effect(() => {
    if (!playing || fileIds.length < 2) return;
    void fileId;
    // Video and audio go to the next file when they end.
    if (kind === 'video' || kind === 'audio') return;
    const timer = setTimeout(() => step(1), seconds * 1000);
    return () => clearTimeout(timer);
  });

  function onMediaEnded() {
    if (playing && fileIds.length > 1) step(1);
  }

  // The browser has the next image ready when the user or the slideshow goes to it.
  $effect(() => {
    const next = fileIds[(clamped + 1) % fileIds.length];
    if (next === undefined || next === fileId) return;
    if (viewerKind(filesById.get(next)) === 'image') new Image().src = fileContentUrl(next);
  });

  // ---- Filmstrip ----

  const strip = $derived.by(() => {
    const start = Math.max(0, clamped - STRIP_RADIUS);
    return fileIds
      .slice(start, clamped + STRIP_RADIUS + 1)
      .map((id, offset) => ({ id, index: start + offset }));
  });

  $effect(() => ensurePreviews(strip.map((entry) => entry.id)));

  // ---- Info panel ----

  let infoOpen = $state(false);
  let loaded = $state<QueriedFile | null>(null);
  const detail = $derived(loaded?.fileId === fileId ? loaded : null);
  const location = $derived(detail?.locations?.[0] ?? null);
  const tagInfo = tagStore();

  $effect(() => {
    const id = fileId;
    if (!infoOpen || id === undefined) return;
    let cancelled = false;
    queryFiles(libraryId, [id], ['instances', 'locations'])
      .then((res) => {
        if (!cancelled) loaded = res.files.find((f) => f.fileId === id) ?? null;
      })
      .catch(() => {
        // The panel keeps the data that the grid already has.
      });
    return () => {
      cancelled = true;
    };
  });

  // ---- Full screen and keyboard ----

  let overlay = $state<HTMLElement | null>(null);
  let fullscreen = $state(false);

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen?.()?.catch(() => {});
    else void overlay?.requestFullscreen?.()?.catch(() => {});
  }

  $effect(() => {
    // Keyboard input goes to the viewer, not to the grid tile below it.
    overlay?.focus();
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen?.()?.catch(() => {});
    };
  });

  function toggleMedia() {
    if (!media) return;
    if (media.paused) void media.play().catch(() => {});
    else media.pause();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') return onClose();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLSelectElement) return;
    switch (event.key) {
      case 'ArrowLeft':
        step(-1);
        break;
      case 'ArrowRight':
        step(1);
        break;
      case 'Home':
        index = 0;
        break;
      case 'End':
        index = fileIds.length - 1;
        break;
      case '+':
      case '=':
        zoomBy(ZOOM_STEP);
        break;
      case '-':
        zoomBy(1 / ZOOM_STEP);
        break;
      case '0':
        zoom = FIT;
        break;
      case ' ':
        if (kind === 'video' || kind === 'audio') toggleMedia();
        else playing = !playing;
        break;
      case '[':
      case ']':
        if (members.length === 0) return;
        stepCopy(event.key === ']' ? 1 : -1);
        break;
      case 'i':
      case 'I':
        infoOpen = !infoOpen;
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
</script>

<svelte:window onkeydown={onKeydown} />
<svelte:document onfullscreenchange={() => (fullscreen = document.fullscreenElement !== null)} />

<div
  class="viewer"
  role="dialog"
  aria-modal="true"
  aria-label="File viewer"
  tabindex="-1"
  bind:this={overlay}
>
  <header class="bar">
    <span class="name" title={file?.path}>{file?.name ?? (fileId ? `#${fileId}` : '')}</span>
    <span class="count">{fileIds.length === 0 ? 0 : clamped + 1} of {fileIds.length}</span>
    <div class="tools">
      {#if kind === 'image'}
        <button
          type="button"
          class="tool"
          aria-label="Zoom out"
          title="Zoom out (-)"
          disabled={zoom.scale <= 1}
          onclick={() => zoomBy(1 / ZOOM_STEP)}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          class="tool readout"
          aria-label="Reset zoom"
          title="Fit to screen (0)"
          onclick={() => (zoom = FIT)}
        >
          {Math.round(zoom.scale * 100)}%
        </button>
        <button
          type="button"
          class="tool"
          aria-label="Zoom in"
          title="Zoom in (+)"
          onclick={() => zoomBy(ZOOM_STEP)}
        >
          <Icon name="plus" />
        </button>
        <span class="divider"></span>
      {/if}
      {#if fileIds.length > 1}
        <button
          type="button"
          class="tool"
          class:on={playing}
          aria-label={playing ? 'Stop slideshow' : 'Start slideshow'}
          title={playing ? 'Stop slideshow (Space)' : 'Start slideshow (Space)'}
          onclick={() => (playing = !playing)}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <select aria-label="Seconds per file" title="Seconds per file" bind:value={seconds}>
          {#each INTERVALS as interval (interval)}
            <option value={interval}>{interval} s</option>
          {/each}
        </select>
        <span class="divider"></span>
      {/if}
      <button
        type="button"
        class="tool"
        class:on={infoOpen}
        aria-label="File information"
        aria-pressed={infoOpen}
        title="File information (I)"
        onclick={() => (infoOpen = !infoOpen)}
      >
        <Icon name="information-circle" />
      </button>
      <button
        type="button"
        class="tool"
        class:on={fullscreen}
        aria-label="Full screen"
        aria-pressed={fullscreen}
        title="Full screen (F)"
        onclick={toggleFullscreen}
      >
        <Icon name="arrows-pointing-out" />
      </button>
      <button
        type="button"
        class="tool"
        aria-label="Close viewer"
        title="Close (Esc)"
        onclick={onClose}
      >
        <Icon name="x-mark" />
      </button>
    </div>
  </header>

  <div class="body">
    <div
      class="stage"
      class:zoomed={kind === 'image' && zoom.scale > 1}
      class:dragging={drag !== null}
      role="presentation"
      bind:this={stage}
      onwheel={onWheel}
      ondblclick={onDoubleClick}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={() => (drag = null)}
      onpointercancel={() => (drag = null)}
    >
      {#key fileId}
        {#if fileId === undefined}
          <p class="fallback">No files to show.</p>
        {:else if kind === 'image'}
          <img
            class="media"
            src={fileContentUrl(shownId ?? fileId)}
            alt={shownName}
            draggable="false"
            style:transform="translate({zoom.x}px, {zoom.y}px) scale({zoom.scale})"
            onerror={() => (failedId = fileId)}
          />
        {:else if kind === 'video'}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            class="media"
            src={fileContentUrl(fileId)}
            controls
            autoplay={playing}
            bind:this={media}
            onended={onMediaEnded}
            onerror={() => (failedId = fileId)}
          ></video>
        {:else if kind === 'audio'}
          <div class="fallback">
            <span class="extension">{extensionLabel(file)}</span>
            <audio
              src={fileContentUrl(fileId)}
              controls
              autoplay={playing}
              bind:this={media}
              onended={onMediaEnded}
              onerror={() => (failedId = fileId)}
            ></audio>
          </div>
        {:else}
          <div class="fallback">
            <span class="extension">{extensionLabel(file)}</span>
            <p>
              {fileId === failedId
                ? 'The browser cannot show this file.'
                : 'There is no viewer for this file type.'}
            </p>
          </div>
        {/if}
      {/key}

      {#if fileIds.length > 1}
        <button
          type="button"
          class="arrow previous"
          aria-label="Previous file"
          onclick={() => step(-1)}
        >
          <Icon name="chevron-left" size={24} />
        </button>
        <button type="button" class="arrow next" aria-label="Next file" onclick={() => step(1)}>
          <Icon name="chevron-right" size={24} />
        </button>
      {/if}
    </div>

    {#if infoOpen && fileId !== undefined}
      <aside class="info" aria-label="File information">
        <dl>
          <dt>File name</dt>
          <dd>{file?.name ?? `#${fileId}`}</dd>
          <dt>Path</dt>
          <dd>{file?.path ?? '—'}</dd>
          <dt>File type</dt>
          <dd>{extensionLabel(file, file?.type ?? '—')}</dd>
          <dt>File size</dt>
          <dd>{file ? formatBytes(file.size) : '—'}</dd>
          <dt>Creation date</dt>
          <dd>{formatDate(location?.created_at)}</dd>
          <dt>Modification date</dt>
          <dd>{formatDate(location?.modified_at)}</dd>
        </dl>
        <h2>Tags</h2>
        {#if detail === null}
          <p class="dim">Loading…</p>
        {:else if detail.instances === undefined || detail.instances.length === 0}
          <p class="dim">This file has no tags.</p>
        {:else}
          <FileTagList
            instances={detail.instances}
            fileId={detail.fileId}
            {tagInfo}
            index={tagIndex}
            {libraryId}
            onTagClick={onTagClick ? (tag) => onTagClick(tag.name) : undefined}
          />
          {#if onTagClick}
            <p class="dim">Click a tag to add it to the search.</p>
          {/if}
        {/if}
      </aside>
    {/if}
  </div>

  {#if kind === 'image' && members.length > 0}
    <nav class="copies" aria-label="Copies of this file">
      <span class="copy-count">Copy {copyIndex + 1} of {members.length}</span>
      {#each members as member, position (member.fileId)}
        {@const source = previewSource(member.fileId)}
        <button
          type="button"
          class="copy"
          class:current={member.fileId === shownId}
          aria-label="Show copy {position + 1}"
          aria-current={member.fileId === shownId ? 'true' : undefined}
          title={memberName(member)}
          onclick={() => pickCopy(member.fileId)}
        >
          {#if source}
            <img src={source} alt="" />
          {:else}
            <span>{member.extension ?? ''}</span>
          {/if}
        </button>
      {/each}
    </nav>
  {/if}

  {#if fileIds.length > 1}
    <nav class="strip" aria-label="Files in the viewer">
      {#each strip as entry (entry.id)}
        {@const source = previewSource(entry.id)}
        {@const entryFile = filesById.get(entry.id)}
        <button
          type="button"
          class="thumb"
          class:current={entry.index === clamped}
          aria-label="Show {entryFile?.name ?? `#${entry.id}`}"
          aria-current={entry.index === clamped ? 'true' : undefined}
          title={entryFile?.name}
          onclick={() => (index = entry.index)}
        >
          {#if source}
            <img src={source} alt="" />
          {:else}
            <span>{extensionLabel(entryFile)}</span>
          {/if}
        </button>
      {/each}
    </nav>
  {/if}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .viewer {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    flex-direction: column;
    color: $color-text-strong;
    background: #000;
    outline: none;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: $color-ribbon-bg;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    font-size: 12px;
    color: $color-text-dim;
    white-space: nowrap;
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;

    select {
      height: 32px;
      padding: 0 8px;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      background: $color-chip-bg;
      border: 0;
      border-radius: 2px;
    }
  }

  .divider {
    width: 1px;
    height: 20px;
    margin: 0 6px;
    background: $color-border;
  }

  .tool {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    height: 32px;
    padding: 0 6px;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    color: $color-text-inactive;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover:not(:disabled) {
      color: $color-text-strong;
      background: $color-border;
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    &.on {
      color: $color-jobs-accent;
    }

    &.readout {
      min-width: 52px;
    }
  }

  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;

    &.zoomed {
      cursor: grab;
    }

    &.dragging {
      cursor: grabbing;
    }
  }

  .media {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .fallback {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: center;
    justify-content: center;
    margin: 0;
    font-size: 13px;
    color: $color-text-dim;

    p {
      margin: 0;
    }

    audio {
      width: min(480px, 80%);
    }
  }

  .extension {
    font-size: 48px;
    font-weight: 600;
  }

  .arrow {
    position: absolute;
    top: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 64px;
    padding: 0;
    color: $color-text-strong;
    background: rgb(0 0 0 / 45%);
    border: 0;
    border-radius: 2px;
    opacity: 0.6;
    transform: translateY(-50%);
    cursor: pointer;

    &:hover,
    &:focus-visible {
      opacity: 1;
    }

    &.previous {
      left: 8px;
    }

    &.next {
      right: 8px;
    }
  }

  .info {
    flex-shrink: 0;
    width: 300px;
    padding: 12px;
    overflow-y: auto;
    background: $color-sidebar-bg;

    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 4px 12px;
      margin: 0 0 16px;
      font-size: 11px;
    }

    dt {
      font-weight: 500;
      color: $color-text-dim;
    }

    dd {
      margin: 0;
      font-weight: 600;
      text-align: right;
      overflow-wrap: anywhere;
    }

    h2 {
      margin: 0 0 6px;
      font-size: 12px;
      font-weight: 600;
    }
  }

  .dim {
    margin: 0;
    font-size: 11px;
    color: $color-text-dim;
  }

  .copies {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 6px 12px;
    overflow-x: auto;
    background: $color-ribbon-bg;
  }

  .copy-count {
    margin-right: 6px;
    font-size: 12px;
    color: $color-text-dim;
    white-space: nowrap;
  }

  .copy {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    overflow: hidden;
    font-family: inherit;
    font-size: 10px;
    font-weight: 600;
    color: $color-text-dim;
    background: $color-panel-bg;
    border: 2px solid transparent;
    border-radius: 2px;
    opacity: 0.6;
    cursor: pointer;

    &:hover,
    &.current {
      opacity: 1;
    }

    &.current {
      border-color: $color-jobs-accent;
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .strip {
    display: flex;
    gap: 6px;
    justify-content: center;
    padding: 8px 12px;
    background: $color-ribbon-bg;
  }

  .thumb {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    padding: 0;
    overflow: hidden;
    font-family: inherit;
    font-size: 10px;
    font-weight: 600;
    color: $color-text-dim;
    background: $color-panel-bg;
    border: 2px solid transparent;
    border-radius: 2px;
    opacity: 0.6;
    cursor: pointer;

    &:hover,
    &.current {
      opacity: 1;
    }

    &.current {
      border-color: $color-jobs-accent;
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }
</style>
