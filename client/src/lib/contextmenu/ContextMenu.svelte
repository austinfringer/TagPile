<script lang="ts">
  import EditRelationshipModal from '../tag/EditRelationshipModal.svelte';
  import AddValueModal from '../tag/AddValueModal.svelte';
  import ExemplarModal from '../tag/ExemplarModal.svelte';
  import EditTagModal from '../tag/EditTagModal.svelte';
  import {
    closeContextMenu,
    closeStubModal,
    contextMenuState,
    openContextMenu,
    stubModal,
    type ContextMenuItem,
  } from './contextmenu.svelte';

  // Named `menu` not `state`: `$state` would collide with the rune in the checker.
  const menu = $derived(contextMenuState());
  const stub = $derived(stubModal());

  let menuEl = $state<HTMLElement>();
  let subEl = $state<HTMLElement>();
  let openSub = $state<number | null>(null);
  let flip = $state(false);
  let subShiftY = $state(0);
  const EDGE = 4;

  $effect(() => {
    void menu;
    openSub = null;
  });

  $effect(() => {
    flip = false;
    subShiftY = 0;
    if (openSub === null || !subEl) return;
    const rect = subEl.getBoundingClientRect();
    // Flip to the left only when it fits there better than on the right.
    const parent = subEl.parentElement?.getBoundingClientRect();
    flip = rect.right > window.innerWidth - EDGE && (parent ? parent.left >= rect.width : true);
    // Measured with the offset at zero, because the reset above ran first.
    const up = Math.min(0, window.innerHeight - EDGE - rect.bottom);
    subShiftY = rect.top + up < EDGE ? EDGE - rect.top : up;
  });
  /** Render offset from the click point: zero unless the menu measured past the
   *  viewport edge, in which case it shifts back into view. */
  let shift = $state<{ x: number; y: number }>({ x: 0, y: 0 });

  // Clamp after render: effects flush before paint, so the shifted position never shows.
  $effect(() => {
    const current = menu;
    const el = menuEl;
    if (!current || !el) return;
    // Use size, not position: the rect already includes any earlier shift.
    const { width, height } = el.getBoundingClientRect();
    shift = {
      x: Math.max(EDGE - current.x, Math.min(0, window.innerWidth - EDGE - width - current.x)),
      y: Math.max(EDGE - current.y, Math.min(0, window.innerHeight - EDGE - height - current.y)),
    };
  });

  $effect(() => {
    if (!menu) return;
    const close = () => closeContextMenu();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  });

  function onRightClick(event: MouseEvent) {
    // Ctrl+right-click is the escape hatch: don't intercept, show the native menu.
    if (!openContextMenu(event)) closeContextMenu();
  }

  function onWindowClick(event: MouseEvent) {
    if (menu && menuEl && !menuEl.contains(event.target as Node)) closeContextMenu();
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') closeContextMenu();
  }

  function onSubKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowLeft') {
      event.stopPropagation();
      openSub = null;
    }
  }

  function activate(item: ContextMenuItem) {
    closeContextMenu();
    item.onSelect();
  }
</script>

<svelte:window oncontextmenu={onRightClick} onclick={onWindowClick} onkeydown={onWindowKeydown} />

{#if menu}
  <div
    bind:this={menuEl}
    class="context-menu"
    role="menu"
    aria-label="Context menu"
    style:left="{menu.x + shift.x}px"
    style:top="{menu.y + shift.y}px"
  >
    {#each menu.entries as entry, i (i)}
      {#if entry === 'separator'}
        <div class="separator" role="separator"></div>
      {:else}
        {#if entry.children}
          <div class="sub-wrap" role="none" onmouseenter={() => !entry.disabled && (openSub = i)}>
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSub === i}
              disabled={entry.disabled ?? false}
              onclick={() => (openSub = openSub === i ? null : i)}
              onkeydown={(e) => e.key === 'ArrowRight' && (openSub = i)}
            >
              {entry.label}<span class="chevron" aria-hidden="true">▸</span>
            </button>
            {#if openSub === i}
              <div
                class="context-menu submenu"
                class:flip
                style:top="{-4 + subShiftY}px"
                role="menu"
                aria-label={entry.label}
                tabindex="-1"
                bind:this={subEl}
                onkeydown={onSubKeydown}
              >
                {#each entry.children as child, j (j)}
                  {#if child === 'separator'}
                    <div class="separator" role="separator"></div>
                  {:else}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={child.disabled ?? false}
                      onclick={() => activate(child)}
                    >
                      {child.label}
                    </button>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          <button
            type="button"
            role="menuitem"
            disabled={entry.disabled ?? false}
            onmouseenter={() => (openSub = null)}
            onclick={() => activate(entry)}
          >
            {entry.label}
          </button>
        {/if}
      {/if}
    {/each}
  </div>
{/if}

{#if stub?.kind === 'edit-tag'}
  <EditTagModal tagId={stub.tagId} tagName={stub.tagName} onClose={closeStubModal} />
{:else if stub?.kind === 'add-value'}
  <AddValueModal
    tagId={stub.tagId}
    tagName={stub.tagName}
    fileId={stub.fileId}
    onClose={closeStubModal}
  />
{:else if stub?.kind === 'edit-relationship'}
  <EditRelationshipModal
    tagId={stub.tagId}
    tagName={stub.tagName}
    fileId={stub.fileId}
    onClose={closeStubModal}
  />
{:else if stub?.kind === 'exemplar'}
  <ExemplarModal
    fileId={stub.fileId}
    fileName={stub.fileName}
    tagId={stub.tagId}
    tagName={stub.tagName}
    polarity={stub.polarity}
    onClose={closeStubModal}
  />
{/if}

<style lang="scss">
  @use '../../styles/variables' as *;

  .context-menu {
    position: fixed;
    z-index: 200;
    display: flex;
    flex-direction: column;
    min-width: 160px;
    padding: 4px;
    background: $color-panel-bg;
    border: 0;
    border-radius: 2px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 50%);

    button {
      padding: 6px 10px;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      text-align: left;
      background: transparent;
      border: 0;
      border-radius: 2px;
      cursor: pointer;

      &:hover:not(:disabled),
      &:focus-visible {
        background: $color-chip-bg;
        outline: none;
      }

      &:disabled {
        color: $color-muted;
        cursor: default;
      }
    }
  }

  .sub-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  .submenu {
    position: absolute;
    top: -4px;
    left: 100%;

    &.flip {
      right: 100%;
      left: auto;
    }
  }

  .chevron {
    float: right;
    margin-left: 12px;
    color: $color-text-dim;
  }

  .separator {
    height: 1px;
    margin: 4px 6px;
    background: $color-border;
  }
</style>
