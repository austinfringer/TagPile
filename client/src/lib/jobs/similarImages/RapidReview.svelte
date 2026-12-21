<script lang="ts">
  //Rapid review: one candidate pair at a time, decided with the arrow keys.
  //The smaller file is always on the left. Left or Right merges the pair and keeps that
  //side's cover picture. Down marks the pair as not similar. Up skips the pair; it stays pending for later.
  //A merge or a rejection changes other pairs on the server (a pair of a merged file moves to the
  //survivor, a rejection moves with it). So after each of them the queue is fetched again, and
  //the review never shows a pair that the server no longer holds.
  //Z undoes the last decision (up to 10): a merge is restored on the server, a rejection goes back
  //to pending, a skip returns to the queue, and the undone pair shows again.
  //A "Canon" badge marks a file that already holds more than one version: it is the canonical
  //file of its group, and the other side is folded into it.
  //Backslash switches to the overlay view: both images on one canvas, with bright color where they differ.
  import { onMount } from 'svelte';
  import {
    ApiError,
    fetchSimilarCandidates,
    locationContentUrl,
    mergeCandidate,
    rejectCandidate,
    undoMerge,
    unrejectCandidate,
    type SimilarCandidate,
  } from '../../api';
  import { formatBytes } from '../../format';
  import Icon from '../../Icon.svelte';
  import type { IconName } from '../../icons';
  import { showToast } from '../../toast.svelte';
  import { overlayDivergence, overlaySize } from './divergence';

  let { libraryId, onClose }: { libraryId: number; onClose: (changed: boolean) => void } = $props();

  //A small page: the queue is fetched again after each merge or rejection.
  const PAGE_SIZE = 4;
  const MAX_HISTORY = 10;

  type Action = 'left' | 'right' | 'reject' | 'skip';
  type Done = {
    kind: 'merge' | 'reject' | 'skip';
    pair: SimilarCandidate;
    /** Set for a merge: the server's handle for the undo. */
    undoId?: string;
  };

  let queue = $state<SimilarCandidate[]>([]);
  let total = $state(0);
  //Keys (`fileA-fileB`, smaller id first) of the pairs skipped in this session. The server
  //leaves them out of the list and the total.
  let skippedKeys = $state<string[]>([]);
  let decided = $state(0);
  //The last decisions, newest last.
  let history = $state<Done[]>([]);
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
  const skipped = $derived(skippedKeys.length);
  const remaining = $derived(total);

  const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

  async function load() {
    loading = true;
    try {
      const page = await fetchSimilarCandidates(libraryId, PAGE_SIZE, 0, skippedKeys);
      total = page.total;
      queue = page.candidates;
    } catch (error) {
      //A stale queue could show a pair that is gone, so show none.
      queue = [];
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

  function remember(entry: Done) {
    history = [...history, entry].slice(-MAX_HISTORY);
  }

  async function undo() {
    const entry = history[history.length - 1];
    if (!entry || busy) return;
    busy = true;
    const { pair } = entry;
    try {
      if (entry.kind === 'merge') {
        if (!entry.undoId) throw new Error('This merge cannot be undone');
        await undoMerge(libraryId, entry.undoId);
        decided = Math.max(0, decided - 1);
      } else if (entry.kind === 'reject') {
        await unrejectCandidate(libraryId, pair.fileA.fileId, pair.fileB.fileId);
        decided = Math.max(0, decided - 1);
      } else {
        const key = pairKey(pair.fileA.fileId, pair.fileB.fileId);
        skippedKeys = skippedKeys.filter((k) => k !== key);
      }
    } catch (error) {
      //404: the server no longer holds the pair or the merge. The entry cannot work again.
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
        history = history.slice(0, -1);
      }
      showToast(error instanceof Error ? error.message : 'Could not undo', 'error');
      busy = false;
      return;
    }
    history = history.slice(0, -1);
    await load();
    //Show the undone pair first, then the rest.
    const key = pairKey(pair.fileA.fileId, pair.fileB.fileId);
    queue = [pair, ...queue.filter((p) => pairKey(p.fileA.fileId, p.fileB.fileId) !== key)];
    busy = false;
  }

  async function decide(action: Action) {
    const pair = current;
    const order = sides;
    if (!pair || !order || busy) return;
    if (action === 'skip') {
      //A skip changes nothing on the server, so the queue stays valid.
      skippedKeys = [...skippedKeys, pairKey(pair.fileA.fileId, pair.fileB.fileId)];
      remember({ kind: 'skip', pair });
      total = Math.max(0, total - 1);
      await advance();
      return;
    }
    busy = true;
    const a = pair.fileA.fileId;
    const b = pair.fileB.fileId;
    try {
      if (action === 'reject') {
        await rejectCandidate(libraryId, a, b);
        remember({ kind: 'reject', pair });
      } else {
        //The chosen side's cover becomes the cover of the merged file.
        const cover = order[action === 'left' ? 0 : 1].coverLocationId;
        const merged = await mergeCandidate(libraryId, a, b, cover);
        remember({ kind: 'merge', pair, undoId: merged.undoId });
      }
      changed = true;
      decided++;
    } catch (error) {
      //404: the pair is gone (another merge joined the files, or another session decided it).
      //The fetch below shows the pairs that remain.
      if (!(error instanceof ApiError && error.status === 404)) {
        showToast(error instanceof Error ? error.message : 'The action failed', 'error');
        busy = false;
        return;
      }
    }
    await load();
    busy = false;
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose(changed);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'z' || event.key === 'Z') {
      event.preventDefault();
      void undo();
      return;
    }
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

  {#snippet canonBadge(file: SimilarCandidate['fileA'])}
    <span class="badges">
      {#if file.variantCount > 1}
        <span class="canon" title="Already holds {file.variantCount} versions">Canon</span>
      {/if}
    </span>
  {/snippet}

  {#snippet details(file: SimilarCandidate['fileA'], side: number)}
    <div class="details">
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
    </div>
  {/snippet}

  {#if current && sides}
    {#if overlayMode}
      <div class="overlay" aria-busy={busy}>
        <div class="stage">
          {#each sides as file, side (side)}
            {#if side === 1}
              <div class="frame">
                <canvas
                  bind:this={diffCanvas}
                  aria-label="Overlay of both images, color shows divergence"
                ></canvas>
              </div>
            {/if}
            <div class="aside" class:left={side === 0} class:right={side === 1}>
              {@render canonBadge(file)}
              {@render details(file, side)}
            </div>
          {/each}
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
          {@render canonBadge(file)}
          <div class="frame">
            <img
              src={locationContentUrl(file.coverLocationId)}
              alt={file.name}
              onload={(event) => onImageLoad(file.fileId, event)}
            />
          </div>
          <figcaption>
            {@render details(file, side)}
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
    <button
      type="button"
      class="key"
      title="Undo the last decision (Z)"
      disabled={history.length === 0 || busy}
      onclick={undo}
    >
      <span class="cap">Z</span>
      Undo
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
      flex: 1;
      min-width: 0;

      canvas {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }
    }
  }

  //Image in the middle; each file's badge and data sit beside it, next to the image.
  .stage {
    display: flex;
    flex: 1;
    gap: 12px;
    min-height: 0;
  }

  .aside {
    display: flex;
    flex: 0 0 220px;
    flex-direction: column;
    gap: 6px;
    min-width: 0;

    &.left {
      align-items: flex-end;
      text-align: right;
    }

    &.right {
      align-items: flex-start;
      text-align: left;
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

  .columns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  //The row keeps its height with no badge, so the images stay level.
  .badges {
    display: flex;
    align-items: center;
    min-height: 22px;
  }

  .details {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
  }

  .canon {
    padding: 2px 8px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 700;
    color: #eaffef;
    background: #1f8a46;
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
