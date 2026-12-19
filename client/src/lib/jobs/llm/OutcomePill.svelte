<script lang="ts">
  import Pill from '../../Pill.svelte';
  import { entryTitle, pillLabel, type AppliedEntry } from './exchangeView';

  let {
    entry,
    withOutcome = true,
    alwaysUnsure = false,
  }: { entry: AppliedEntry; withOutcome?: boolean; alwaysUnsure?: boolean } = $props();
</script>

<span
  class="outcome {entry.outcome}"
  class:unsure={alwaysUnsure || entry.unsure}
  class:recommendation={entry.tool === 'recommend_tag'}
  title={entryTitle(entry)}
>
  <Pill label={pillLabel(entry, withOutcome)} />
</span>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .outcome {
    display: inline-flex;
    border-radius: 999px;
  }

  .unsure {
    outline: 1px dashed $color-jobs-accent;
    outline-offset: 1px;
  }

  .invalid {
    opacity: 0.6;
  }

  .duplicate {
    opacity: 0.8;
  }

  .recommendation {
    outline: 1px solid $color-jobs-accent;
    outline-offset: 1px;
  }
</style>
