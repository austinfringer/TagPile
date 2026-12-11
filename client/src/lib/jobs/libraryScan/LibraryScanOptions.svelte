<script lang="ts">
  import type { JobOptionProps } from '../registry';

  let { onChange }: JobOptionProps = $props();

  $effect(() => onChange({}));
</script>

<p class="hint">A library scan has no other options.</p>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .hint {
    font-size: 11px;
    color: $color-text-dim;
  }
</style>
