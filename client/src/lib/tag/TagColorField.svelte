<script lang="ts">
  import { DEFAULT_TAG_COLOR } from '../tagColors';

  let {
    color,
    effectiveColor = null,
    disabled = false,
    inheritLabel = 'Inherit',
    onchange,
  }: {
    /** The tag's own color, or null when the tag inherits the color of its parent chain. */
    color: string | null;
    /** The color that shows when `color` is null. Null when no parent has a color. */
    effectiveColor?: string | null;
    disabled?: boolean;
    inheritLabel?: string;
    /** Called with a color of the tag's own, or with null to inherit. */
    onchange: (next: string | null) => void;
  } = $props();

  const inherit = $derived(color === null);
  const shown = $derived(color ?? effectiveColor ?? DEFAULT_TAG_COLOR);
</script>

<span class="color-field">
  <span class="label">Color</span>
  <input
    type="color"
    aria-label="Tag color"
    value={shown}
    {disabled}
    onchange={(e) => onchange(e.currentTarget.value)}
  />
  <span class="color-value">{inherit ? `Inherited (${shown})` : shown}</span>
  <label
    class="inherit"
    title="Use the color of the parent tag. A tag with no parent color shows the default color."
  >
    <input
      type="checkbox"
      aria-label="Inherit color"
      checked={inherit}
      {disabled}
      onchange={(e) => onchange(e.currentTarget.checked ? null : shown)}
    />
    <span>{inheritLabel}</span>
  </label>
</span>

<style lang="scss">
  @use '../../styles/variables' as *;

  .color-field {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .label {
    font-size: 12px;
    color: $color-text-dim;
  }

  input[type='color'] {
    width: 32px;
    height: 28px;
    padding: 0;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
    cursor: pointer;
  }

  .color-value {
    font-family: $font-mono;
    font-size: 12px;
    color: $color-text-dim;
  }

  .inherit {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: $color-text-strong;
    cursor: pointer;
  }
</style>
