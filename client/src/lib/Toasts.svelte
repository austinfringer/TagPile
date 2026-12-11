<script lang="ts">
  import { dismissToast, toasts } from './toast.svelte';
</script>

<div class="toasts" role="status" aria-live="polite">
  {#each toasts() as toast (toast.id)}
    <div class="toast {toast.kind}">
      <span class="message">{toast.message}</span>
      <button type="button" aria-label="Dismiss" onclick={() => dismissToast(toast.id)}>×</button>
    </div>
  {/each}
</div>

<style lang="scss">
  @use '../styles/variables' as *;

  /* Sits above the fixed .sticky-error at the bottom-right of the Tag page. */
  .toasts {
    position: fixed;
    right: 16px;
    bottom: 64px;
    z-index: 300;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 360px;
    pointer-events: none;
  }

  .toast {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: $color-panel-bg;
    color: $color-text-strong;
    border: 1px solid $color-border;
    border-left: 3px solid $color-border;
    border-radius: 6px;
    pointer-events: auto;

    &.success {
      border-left-color: $color-ok;
    }

    &.error {
      color: $color-error;
    }
  }

  .message {
    flex: 1;
  }

  button {
    background: none;
    border: none;
    color: inherit;
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
  }
</style>
