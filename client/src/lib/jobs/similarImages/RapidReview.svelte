<script lang="ts">
  //Rapid review: one candidate pair at a time, decided with the arrow keys.
  //The smaller file is always on the left. Left or Right merges the pair and keeps that
  //side's cover picture. Down marks the pair as not similar. Up skips the pair; it stays pending for later.
  //Backslash switches to the overlay view: both images on one canvas, with bright color where they differ.
  import { onMount } from 'svelte';
  import {
    ApiError,
    fetchSimilarCandidates,
    locationContentUrl,
    mergeCandidate,
    rejectCandidate,
    type SimilarCandidate,
  } from '../../api';
  import { formatBytes } from '../../format';
  import Icon from '../../Icon.svelte';
  import type { IconName } from '../../icons';
  import { showToast } from '../../toast.svelte';
  import { overlayDivergence, overlaySize } from './divergence';

  let { libraryId, onClose }: { libraryId: number; onClose: (changed: boolean) => void } = $props();

  const PAGE_SIZE = 50;

  type Action = 'left' | 'right' | 'reject' | 'skip';

  let queue = $state<SimilarCandidate[]>([]);
  let total = $state(0);
  //Skipped pairs stay pending at the front of the server's list, so the next page starts
  //after them.
  let skipped = $state(0);
  let decided = $state(0);
  let loading = $state(true);
  let busy = $state(false);
  let changed = false;
  let sizes = $state<Record<number, { width: number; height: number }>>({});
  let overlay = $state<HTMLDivElement>();
  let overlayMode = $state(false);
  let diffCanvas = $state<HTMLCanvasElement>();
  let diffError = $state('');

  const current = $derived(queue[0] ?? null);
  //Smaller file on the left; a tie keeps the server's order.
  const sides = $derived(
    current
      ? current.fileB.size < current.fileA.size
        ? ([current.fileB, current.fileA] as const)
        : ([current.fileA, current.fileB] as const)
      : null,
  );
  const remaining = $derived(Math.max(0, total - skipped));

  async function load() {
    loading = true;
    try {
      const page = await fetchSimilarCandidates(libraryId, PAGE_SIZE, skipped);
      total = page.total;
      queue = page.candidates;
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not load candidates', 'error');
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    overlay?.focus();
    void load();
  });

  //Load the cover images of the next pair early, so the next decision shows at once.
  $effect(() => {
    const next = queue[1];
    if (!next) return;
    new Image().src = locationContentUrl(next.fileA.coverLocationId);
    new Image().src = locationContentUrl(next.fileB.coverLocationId);
  });

  function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load an image'));
      img.src = url;
    });
  }

  //Draw the overlay when the view is on and the pair changes. A newer run cancels an older one.
  $effect(() => {
    const order = sides;
    const canvas = diffCanvas;
    if (!overlayMode || !order || !canvas) return;
    let cancelled = false;
    diffError = '';
    void (async () => {
      try {
        const [left, right] = await Promise.all(
          order.map((file) => loadImage(locationContentUrl(file.coverLocationId))),
        );
        if (cancelled || !left || !right) return;
        const { width, height } = overlaySize(left.naturalWidth, left.naturalHeight);
        canvas.width = width;
        canvas.height = height;
        const read = (img: HTMLImageElement) => {
          const scratch = document.createElement('canvas');
          scratch.width = width;
          scratch.height = height;
          const context = scratch.getContext('2d', { willReadFrequently: true })!;
          context.drawImage(img, 0, 0, width, height);
          return context.getImageData(0, 0, width, height);
        };
        const a = read(left);
        const b = read(right);
        const out = canvas.getContext('2d')!.createImageData(width, height);
        overlayDivergence(a.data, b.data, out.data);
        canvas.getContext('2d')!.putImageData(out, 0, 0);
      } catch (error) {
        if (!cancelled) diffError = error instanceof Error ? error.message : 'Could not compare';
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  async function advance() {
    queue = queue.slice(1);
    if (queue.length === 0) await load();
  }

  async function decide(action: Action) {
    const pair = current;
    const order = sides;
    if (!pair || !order || busy) return;
    if (action === 'skip') {
      skipped++;
      await advance();
      return;
    }
    busy = true;
    const a = pair.fileA.fileId;
    const b = pair.fileB.fileId;
    try {
      if (action === 'reject') await rejectCandidate(libraryId, a, b);
      else {
        //The chosen side's cover becomes the cover of the merged file.
        const cover = order[action === 'left' ? 0 : 1].coverLocationId;
        await mergeCandidate(libraryId, a, b, cover);
      }
      changed = true;
      decided++;
      total = Math.max(0, total - 1);
    } catch (error) {
      //404: an earlier merge already joined the two files, so the pair is gone.
      if (!(error instanceof ApiError && error.status === 404)) {
        showToast(error instanceof Error ? error.message : 'The action failed', 'error');
        busy = false;
        return;
      }
      total = Math.max(0, total - 1);
    }
    busy = false;
    await advance();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose(changed);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '\\') {
      event.preventDefault();
      overlayMode = !overlayMode;
      return;
    }
    const action: Action | undefined = (
      {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowDown: 'reject',
        ArrowUp: 'skip',
      } as Record<string, Action>
    )[event.key];
    if (!action) return;
    event.preventDefault();
    void decide(action);
  }

  function onImageLoad(fileId: number, event: Event) {
    const img = event.currentTarget as HTMLImageElement;
    sizes = { ...sizes, [fileId]: { width: img.naturalWidth, height: img.naturalHeight } };
  }

  const KEYS: { action: Action; icon: IconName; label: string }[] = [
    { action: 'left', icon: 'arrow-left', label: 'Left is cover' },
    { action: 'skip', icon: 'arrow-up', label: 'Skip' },
    { action: 'reject', icon: 'arrow-down', label: 'Not a match' },
    { action: 'right', icon: 'arrow-right', label: 'Right is cover' },
  ];
</script>

<svelte:window onkeydown={onKeydown} />

<div
  class="rapid"
  role="dialog"
  aria-modal="true"
  aria-label="Rapid review"
  tabindex="-1"
  bind:this={overlay}
>
  <header class="bar">
    <Icon name="bolt" />
    <span class="title">Rapid review</span>
    <span class="count">
      {remaining} left{decided > 0 ? ` / ${decided} decided` : ''}{skipped > 0
        ? ` / ${skipped} skipped`
        : ''}
    </span>
    <button
      type="button"
      class="close"
      aria-label="Close rapid review"
      title="Close (Esc)"
      onclick={() => onClose(changed)}
    >
      <Icon name="x-mark" />
    </button>
  </header>

  {#if current && sides}
    {#if overlayMode}
      <div class="overlay" aria-busy={busy}>
        <div class="frame">
          <canvas bind:this={diffCanvas} aria-label="Overlay of both images, color shows divergence"
          ></canvas>
        </div>
        <p class="hint">
          {diffError ||
            'Overlay: grey where the images agree, bright color where they differ. More saturation means a larger difference.'}
        </p>
      </div>
    {/if}
    <div class="pair" class:hidden={overlayMode} aria-busy={busy}>
      {#each sides as file, side (side)}
        <figure class="side">
          <div class="frame">
            <img
              src={locationContentUrl(file.coverLocationId)}
              alt={file.name}
              onload={(event) => onImageLoad(file.fileId, event)}
            />
          </div>
          <figcaption>
            <span class="side-label">{side === 0 ? 'Left' : 'Right'}</span>
            <span class="name" title={file.path}>{file.name}</span>
            <span class="meta">
              {#if sizes[file.fileId]}
                {sizes[file.fileId]!.width} × {sizes[file.fileId]!.height} ·
              {/if}
              {file.extension ?? '?'} · {formatBytes(file.size)}{file.variantCount > 1
                ? ` · ${file.variantCount} versions`
                : ''}
            </span>
            <span class="path" title={file.path}>{file.path}</span>
          </figcaption>
        </figure>
      {/each}
    </div>
    <p class="distance">Distance {current.distance}</p>
  {:else if loading}
    <p class="empty">Loading…</p>
  {:else}
    <div class="empty">
      <p>
        {skipped > 0 ? 'No more pairs. The skipped pairs stay pending.' : 'No pairs to review.'}
      </p>
      <button type="button" onclick={() => onClose(changed)}>Close</button>
    </div>
  {/if}

  <footer class="keys">
    <button
      type="button"
      class="key"
      class:active={overlayMode}
      title="Toggle overlay view (\)"
      onclick={() => (overlayMode = !overlayMode)}
    >
      <span class="cap">\</span>
      Overlay
    </button>
    {#each KEYS as key (key.action)}
      <button
        type="button"
        class="key"
        class:merge={key.action === 'left' || key.action === 'right'}
        class:reject={key.action === 'reject'}
        disabled={!current || busy}
        onclick={() => decide(key.action)}
      >
        <span class="cap"><Icon name={key.icon} /></span>
        {key.label}
      </button>
    {/each}
  </footer>
</div>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .rapid {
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
    gap: 10px;
    padding: 8px 12px;
    background: $color-ribbon-bg;
  }

  .title {
    font-size: 14px;
    font-weight: 600;
  }

  .count {
    flex: 1;
    font-size: 12px;
    color: $color-text-dim;
  }

  .pair {
    display: grid;
    flex: 1;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    min-height: 0;
    padding: 12px;

    &[aria-busy='true'] {
      opacity: 0.6;
    }
  }

  .hidden {
    display: none;
  }

  .overlay {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
    padding: 12px;

    &[aria-busy='true'] {
      opacity: 0.6;
    }

    .frame {
      canvas {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }
    }
  }

  .hint {
    margin: 0;
    font-size: 12px;
    text-align: center;
    color: $color-text-dim;
  }

  .key.active .cap {
    background: $color-chip-bg;
    border-color: $color-text-strong;
  }

  .side {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
    margin: 0;
  }

  .frame {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    min-height: 0;
    background: #111;

    img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
  }

  figcaption {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
  }

  .side-label {
    font-size: 11px;
    color: $color-text-dim;
    text-transform: uppercase;
  }

  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .meta,
  .path {
    color: $color-text-dim;
    overflow-wrap: anywhere;
  }

  .distance {
    margin: 0;
    font-size: 12px;
    text-align: center;
    color: $color-text-dim;
  }

  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    margin: 0;
    font-size: 14px;
    color: $color-text-dim;

    p {
      margin: 0;
    }
  }

  .keys {
    display: flex;
    justify-content: center;
    gap: 10px;
    padding: 10px 12px;
    background: $color-ribbon-bg;
  }

  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
  }

  .close {
    padding: 4px;
    background: transparent;
  }

  .cap {
    display: inline-flex;
    padding: 2px;
    border: 1px solid $color-text-dim;
    border-radius: 3px;
  }

  .key.merge .cap {
    border-color: $color-ok;
  }

  .key.reject .cap {
    border-color: $color-error;
  }
</style>
